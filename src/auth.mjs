import { createHash, randomBytes, randomUUID, scrypt, scryptSync, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { fail, requireOwner } from './scheduling.mjs';
import { transaction } from './store.mjs';

const derive = promisify(scrypt);
const randomToken = () => randomBytes(24).toString('base64url');
const digest = (value) => createHash('sha256').update(value).digest('hex');
const sessionSeconds = 7 * 86400;
const userFields = 'u.id,u.name,u.role,u.employee_id AS employeeId';
const active = "(u.role='owner' OR EXISTS (SELECT 1 FROM employees e WHERE e.id=u.employee_id AND e.active=1))";

export function sameSecret(left, right) {
  return typeof left === 'string' && typeof right === 'string'
    && timingSafeEqual(Buffer.from(digest(left)), Buffer.from(digest(right)));
}

function normalizedLogin(value) {
  if (typeof value !== 'string' || !/^[a-z0-9._@+-]{3,100}$/i.test(value.trim())) fail(400, 'Escribe un usuario válido.');
  return value.trim().toLowerCase();
}

function checkPassword(value) {
  if (typeof value !== 'string' || value.length < 12 || value.length > 128) fail(400, 'La contraseña debe tener entre 12 y 128 caracteres.');
}

async function hashPassword(value) {
  checkPassword(value);
  const salt = randomBytes(16).toString('hex');
  const key = await derive(value, salt, 64);
  return salt + ':' + key.toString('hex');
}

export function authentication(db, config, audit) {
  const { demo, secureCookies } = config;
  const lookup = (id) => db.prepare('SELECT ' + userFields + ' FROM users u WHERE u.id=? AND ' + active).get(id);
  const readCookie = (req) => /(?:^|;\s*)miga_session=([A-Za-z0-9_-]{32})(?:;|$)/.exec(req.headers.cookie ?? '')?.[1];
  const rate = new Map();
  const dummyHash = Buffer.alloc(64);

  if (!demo && !db.prepare("SELECT 1 FROM users u JOIN credentials c ON c.user_id=u.id WHERE u.role='owner'").get()) {
    const login = normalizedLogin(config.ownerLogin);
    checkPassword(config.ownerPassword);
    const salt = randomBytes(16).toString('hex');
    const hash = salt + ':' + scryptSync(config.ownerPassword, salt, 64).toString('hex');
    transaction(db, () => {
      const id = randomUUID();
      db.prepare("INSERT INTO users(id,name,role) VALUES(?,?,'owner')").run(id, 'Administración');
      db.prepare('INSERT INTO credentials VALUES(?,?,?)').run(id, login, hash);
    });
  }

  function limit(key, count = 10, window = 600_000) {
    const now = Date.now();
    if (rate.size >= 2000) {
      for (const [entry, state] of rate) if (state.until <= now) rate.delete(entry);
      if (rate.size >= 2000 && !rate.has(key)) fail(429, 'Demasiadas solicitudes. Inténtalo más tarde.');
    }
    let state = rate.get(key);
    if (!state || state.until <= now) {
      state = { attempts: 0, until: now + window };
      rate.set(key, state);
    }
    if (state.attempts >= count) fail(429, 'Demasiados intentos. Inténtalo más tarde.');
    state.attempts++;
  }

  function session(req) {
    const token = readCookie(req);
    if (!token) return null;
    return db.prepare('SELECT ' + userFields + ' FROM sessions s JOIN users u ON u.id=s.user_id ' +
      'WHERE s.token=? AND s.expires_at>? AND ' + active).get(digest(token), new Date().toISOString()) ?? null;
  }

  function cookie(res, token, seconds) {
    res.setHeader('Set-Cookie', 'miga_session=' + token + '; HttpOnly; SameSite=Lax; Path=/; Max-Age=' +
      seconds + (secureCookies ? '; Secure' : ''));
  }

  function logout(req, res) {
    const token = readCookie(req);
    if (token) db.prepare('DELETE FROM sessions WHERE token=?').run(digest(token));
    cookie(res, '', 0);
  }

  async function login(req, res, input) {
    limit('login:' + req.socket.remoteAddress, 40);
    let user;
    if (demo && typeof input.userId === 'string') {
      user = lookup(input.userId);
    } else {
      const username = normalizedLogin(input.login);
      if (typeof input.password !== 'string' || input.password.length > 128) fail(401, 'Usuario o contraseña incorrectos.');
      limit('account:' + username);
      const record = db.prepare('SELECT user_id,password_hash FROM credentials WHERE login=?').get(username);
      const [salt, hash] = record?.password_hash?.split(':') ?? ['unused', dummyHash.toString('hex')];
      const actual = await derive(input.password, salt, 64);
      const current = record && db.prepare('SELECT password_hash FROM credentials WHERE user_id=?').get(record.user_id);
      if (timingSafeEqual(actual, Buffer.from(hash, 'hex')) && record?.password_hash && current?.password_hash === record.password_hash) {
        user = lookup(record.user_id);
        if (user) rate.delete('account:' + username);
      }
    }
    if (!user) fail(401, 'Usuario o contraseña incorrectos.');
    const token = randomToken();
    const previous = readCookie(req);
    if (previous) db.prepare('DELETE FROM sessions WHERE token=?').run(digest(previous));
    db.prepare('DELETE FROM sessions WHERE expires_at<=?').run(new Date().toISOString());
    db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(digest(token), user.id, new Date(Date.now() + sessionSeconds * 1000).toISOString());
    cookie(res, token, sessionSeconds);
    return user;
  }

  function grant(userId, kind, duration) {
    const token = randomToken();
    db.prepare('DELETE FROM grants WHERE (user_id=? AND kind=?) OR expires_at<=?').run(userId, kind, Date.now());
    db.prepare('INSERT INTO grants VALUES(?,?,?,?)').run(digest(token), userId, kind, Date.now() + duration);
    return token;
  }

  function consume(code, kind) {
    if (typeof code !== 'string' || !/^[A-Za-z0-9_-]{32}$/.test(code)) fail(400, 'El código no es válido o venció.');
    const token = digest(code);
    const row = db.prepare('DELETE FROM grants WHERE token=? AND kind=? AND expires_at>? RETURNING user_id').get(token, kind, Date.now());
    const user = row && lookup(row.user_id);
    if (!user) fail(400, 'El código no es válido o venció.');
    return user;
  }

  function invite(actor, employeeId, input) {
    requireOwner(actor);
    const loginName = normalizedLogin(input.login);
    return transaction(db, () => {
      const employee = db.prepare('SELECT name FROM employees WHERE id=? AND active=1').get(employeeId);
      if (!employee) fail(404, 'No encontramos a esa persona activa.');
      let user = db.prepare('SELECT id FROM users WHERE employee_id=?').get(employeeId);
      if (!user) {
        user = { id: randomUUID() };
        db.prepare("INSERT INTO users VALUES(?,?,'employee',?)").run(user.id, employee.name, employeeId);
      }
      const existing = db.prepare('SELECT user_id FROM credentials WHERE login=?').get(loginName);
      if (existing && existing.user_id !== user.id) fail(409, 'Ese usuario ya está en uso.');
      db.prepare('INSERT INTO credentials VALUES(?,?,NULL) ON CONFLICT(user_id) DO UPDATE SET login=excluded.login')
        .run(user.id, loginName);
      audit(actor, 'employee.invited', null, { employeeId });
      return { code: grant(user.id, 'activate', 86400_000), login: loginName };
    });
  }

  async function activate(req, input) {
    limit('activate:' + req.socket.remoteAddress);
    const hash = await hashPassword(input.password);
    return transaction(db, () => {
      const user = consume(input.code, 'activate');
      db.prepare('UPDATE credentials SET password_hash=? WHERE user_id=?').run(hash, user.id);
      db.prepare('DELETE FROM sessions WHERE user_id=?').run(user.id);
      db.prepare('DELETE FROM bot_identities WHERE user_id=?').run(user.id);
      db.prepare("DELETE FROM grants WHERE user_id=? AND kind LIKE 'link:%'").run(user.id);
      return { activated: true };
    });
  }

  function linked(provider, sender) {
    return db.prepare('SELECT ' + userFields + ' FROM bot_identities b JOIN users u ON u.id=b.user_id ' +
      'WHERE b.provider=? AND b.sender=? AND ' + active).get(provider, sender);
  }

  function link(provider, sender, code) {
    return transaction(db, () => {
      const user = consume(code, 'link:' + provider);
      const existing = linked(provider, sender);
      if (existing && existing.id !== user.id) fail(409, 'Esta cuenta de mensajería ya está vinculada.');
      db.prepare('DELETE FROM bot_identities WHERE provider=? AND user_id=?').run(provider, user.id);
      for (const table of ['confirmations', 'conversations', 'message_receipts']) {
        db.prepare('DELETE FROM ' + table + ' WHERE scope=?').run(JSON.stringify([provider, user.id, sender]));
      }
      db.prepare('INSERT INTO bot_identities VALUES(?,?,?)').run(provider, sender, user.id);
      audit(user, 'account.bot_linked', null, { provider }, provider);
      return user;
    });
  }

  return { session, login, logout, invite, activate, linked, link, grant, limit };
}
