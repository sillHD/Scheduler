import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { resolve, extname, normalize, sep } from 'node:path';
import { randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('.', import.meta.url)));
const host = process.env.HOST || '0.0.0.0';
const port = Number(process.env.PORT || 3000);
const databasePath = resolve(root, process.env.DATABASE_PATH || './data/scheduling.sqlite');
const cookieName = 'miga_session';
const mimeTypes = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8', '.svg': 'image/svg+xml' };

await mkdir(resolve(databasePath, '..'), { recursive: true });
const db = new DatabaseSync(databasePath);
db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
db.exec(`
  CREATE TABLE IF NOT EXISTS employees (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL, initials TEXT NOT NULL, color TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS schedules (
    week_start TEXT PRIMARY KEY, status TEXT NOT NULL CHECK(status IN ('draft','published')), published_at TEXT
  );
  CREATE TABLE IF NOT EXISTS assignments (
    id TEXT PRIMARY KEY, week_start TEXT NOT NULL REFERENCES schedules(week_start), employee_id TEXT NOT NULL REFERENCES employees(id),
    work_date TEXT NOT NULL, shift_type TEXT NOT NULL, starts_at TEXT NOT NULL, ends_at TEXT NOT NULL,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS assignments_week_date ON assignments(week_start, work_date);
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('owner','employee')), employee_id TEXT REFERENCES employees(id)
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), expires_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT, actor_id TEXT NOT NULL, action TEXT NOT NULL, assignment_id TEXT, payload TEXT NOT NULL, created_at TEXT NOT NULL
  );
`);

const people = [
  ['emp-laura', 'Laura Torres', 'Panadería', 'LT', 'coral'],
  ['emp-carlos', 'Carlos Ramírez', 'Barra', 'CR', 'blue'],
  ['emp-pedro', 'Pedro Salas', 'Caja', 'PS', 'sage'],
  ['emp-valentina', 'Valentina Ruiz', 'Panadería', 'VR', 'plum']
];
const insertEmployee = db.prepare('INSERT OR IGNORE INTO employees(id,name,role,initials,color) VALUES(?,?,?,?,?)');
for (const person of people) insertEmployee.run(...person);
db.prepare("INSERT OR IGNORE INTO users(id,name,role) VALUES('user-owner','María · Administración','owner')").run();
const insertUser = db.prepare("INSERT OR IGNORE INTO users(id,name,role,employee_id) VALUES(?,?, 'employee', ?)");
for (const [id, name, , , ,] of people) insertUser.run(`user-${id}`, name, id);

export const shiftTemplates = {
  manana: { label: 'Mañana', start: '07:00', end: '14:00' },
  tarde: { label: 'Tarde', start: '14:00', end: '22:00' },
  refuerzo: { label: 'Refuerzo', start: '16:00', end: '22:00' }
};

function bogotaToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
function mondayOf(dateString) {
  const date = new Date(`${dateString}T12:00:00-05:00`);
  const day = date.getUTCDay();
  date.setUTCDate(date.getUTCDate() - ((day + 6) % 7));
  return date.toISOString().slice(0, 10);
}
function shiftDate(weekStart, offset) {
  const date = new Date(`${weekStart}T12:00:00-05:00`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}
function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
function minutes(value) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return null;
  const [hours, mins] = value.split(':').map(Number);
  return hours * 60 + mins;
}
function json(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}
async function bodyJson(req) {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  if (raw.length > 20_000) throw Object.assign(new Error('El contenido es demasiado grande.'), { status: 413 });
  try { return raw ? JSON.parse(raw) : {}; } catch { throw Object.assign(new Error('El formato enviado no es válido.'), { status: 400 }); }
}
function cookieToken(req) {
  const value = (req.headers.cookie || '').split(';').map((part) => part.trim()).find((part) => part.startsWith(`${cookieName}=`));
  return value ? decodeURIComponent(value.slice(cookieName.length + 1)) : '';
}
function getUser(req) {
  const token = cookieToken(req);
  if (!token) return null;
  return db.prepare(`SELECT users.id, users.name, users.role, users.employee_id AS employeeId
    FROM sessions JOIN users ON users.id = sessions.user_id WHERE sessions.token = ? AND sessions.expires_at > ?`).get(token, new Date().toISOString()) || null;
}
function requireOwner(user) {
  if (!user) throw Object.assign(new Error('Inicia sesión para continuar.'), { status: 401 });
  if (user.role !== 'owner') throw Object.assign(new Error('Esta operación requiere permisos de administración.'), { status: 403 });
}
function ensureSchedule(weekStart) {
  db.prepare("INSERT OR IGNORE INTO schedules(week_start,status) VALUES(?, 'draft')").run(weekStart);
  return db.prepare('SELECT week_start AS weekStart, status, published_at AS publishedAt FROM schedules WHERE week_start = ?').get(weekStart);
}
function scheduleFor(user, weekStart) {
  const schedule = ensureSchedule(weekStart);
  const employeeRows = user.role === 'owner'
    ? db.prepare('SELECT id,name,role,initials,color FROM employees WHERE active=1 ORDER BY name').all()
    : db.prepare('SELECT id,name,role,initials,color FROM employees WHERE id=? AND active=1').all(user.employeeId);
  const visibleStatus = user.role === 'owner' ? schedule.status : (schedule.status === 'published' ? 'published' : 'unpublished');
  const assignments = schedule.status === 'published' || user.role === 'owner'
    ? db.prepare(`SELECT a.id,a.employee_id AS employeeId,a.work_date AS date,a.shift_type AS shiftType,
      a.starts_at AS start,a.ends_at AS end,e.name AS employeeName,e.initials,e.color
      FROM assignments a JOIN employees e ON e.id=a.employee_id WHERE a.week_start=? ${user.role === 'employee' ? 'AND a.employee_id=?' : ''} ORDER BY a.work_date,a.starts_at,e.name`)
      .all(...(user.role === 'employee' ? [weekStart, user.employeeId] : [weekStart]))
    : [];
  return { weekStart, status: visibleStatus, publishedAt: schedule.published_at || null, employees: employeeRows, assignments, shifts: shiftTemplates };
}
function audit(actorId, action, assignmentId, payload) {
  db.prepare('INSERT INTO audit_log(actor_id,action,assignment_id,payload,created_at) VALUES(?,?,?,?,?)')
    .run(actorId, action, assignmentId || null, JSON.stringify(payload), new Date().toISOString());
}
function assignmentById(id) {
  return db.prepare(`SELECT id,week_start AS weekStart,employee_id AS employeeId,work_date AS date,shift_type AS shiftType,starts_at AS start,ends_at AS end
    FROM assignments WHERE id=?`).get(id);
}

function seedCurrentWeek() {
  const weekStart = mondayOf(bogotaToday());
  ensureSchedule(weekStart);
  const schedule = db.prepare('SELECT status FROM schedules WHERE week_start=?').get(weekStart);
  if (db.prepare('SELECT COUNT(*) AS count FROM assignments WHERE week_start=?').get(weekStart).count > 0) return;
  const seed = [
    ['emp-laura', 0, 'manana'], ['emp-carlos', 0, 'tarde'], ['emp-pedro', 1, 'manana'], ['emp-valentina', 2, 'refuerzo'],
    ['emp-laura', 3, 'tarde'], ['emp-carlos', 4, 'manana'], ['emp-pedro', 5, 'refuerzo'], ['emp-valentina', 6, 'manana']
  ];
  const insert = db.prepare('INSERT INTO assignments(id,week_start,employee_id,work_date,shift_type,starts_at,ends_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)');
  const now = new Date().toISOString();
  for (const [employeeId, day, shiftType] of seed) {
    const template = shiftTemplates[shiftType];
    insert.run(`seed-${weekStart}-${employeeId}-${day}`, weekStart, employeeId, shiftDate(weekStart, day), shiftType, template.start, template.end, now, now);
  }
  db.prepare("UPDATE schedules SET status='published',published_at=? WHERE week_start=?").run(now, weekStart);
}
seedCurrentWeek();

async function handleApi(req, res, url) {
  const user = getUser(req);
  if (url.pathname === '/api/session' && req.method === 'GET') return json(res, 200, { user });
  if (url.pathname === '/api/session' && req.method === 'POST') {
    const input = await bodyJson(req);
    const demoUser = db.prepare('SELECT id,name,role,employee_id AS employeeId FROM users WHERE id=?').get(input.userId);
    if (!demoUser) return json(res, 404, { error: 'No encontramos ese usuario de demostración.' });
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    db.prepare('INSERT INTO sessions(token,user_id,expires_at) VALUES(?,?,?)').run(token, demoUser.id, expiresAt);
    res.setHeader('set-cookie', `${cookieName}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800`);
    return json(res, 200, { user: demoUser });
  }
  if (url.pathname === '/api/session' && req.method === 'DELETE') {
    const token = cookieToken(req);
    if (token) db.prepare('DELETE FROM sessions WHERE token=?').run(token);
    res.setHeader('set-cookie', `${cookieName}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
    return json(res, 200, { user: null });
  }
  if (!user) return json(res, 401, { error: 'Inicia sesión para continuar.' });
  if (url.pathname === '/api/employees' && req.method === 'GET') {
    requireOwner(user);
    const employees = db.prepare('SELECT id,name,role,initials,color FROM employees WHERE active=1 ORDER BY name').all();
    return json(res, 200, { employees });
  }
  if (url.pathname === '/api/schedule' && req.method === 'GET') {
    const requested = url.searchParams.get('weekStart') || mondayOf(bogotaToday());
    if (!validDate(requested) || mondayOf(requested) !== requested) return json(res, 400, { error: 'La semana debe comenzar en lunes.' });
    return json(res, 200, scheduleFor(user, requested));
  }
  if (url.pathname === '/api/assignments' && req.method === 'POST') {
    requireOwner(user);
    const input = await bodyJson(req);
    const employee = db.prepare('SELECT id FROM employees WHERE id=? AND active=1').get(input.employeeId);
    const template = shiftTemplates[input.shiftType];
    if (!employee || !template || !validDate(input.date)) return json(res, 400, { error: 'Selecciona una persona, una fecha y un turno válidos.' });
    const weekStart = mondayOf(input.date);
    const start = template.start;
    const end = template.end;
    const collision = db.prepare(`SELECT id FROM assignments WHERE employee_id=? AND work_date=? AND NOT (ends_at<=? OR starts_at>=?)`)
      .get(input.employeeId, input.date, start, end);
    if (collision) return json(res, 409, { error: 'Ese turno se cruza con otra asignación de la persona.' });
    const schedule = ensureSchedule(weekStart);
    if (schedule.status === 'published') {
      db.prepare("UPDATE schedules SET status='draft',published_at=NULL WHERE week_start=?").run(weekStart);
    }
    const id = randomBytes(12).toString('hex');
    const now = new Date().toISOString();
    db.prepare('INSERT INTO assignments(id,week_start,employee_id,work_date,shift_type,starts_at,ends_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)')
      .run(id, weekStart, input.employeeId, input.date, input.shiftType, start, end, now, now);
    const assignment = assignmentById(id);
    audit(user.id, 'assignment.created', id, assignment);
    return json(res, 201, { assignment, scheduleStatus: 'draft' });
  }
  if (url.pathname === '/api/schedules/publish' && req.method === 'POST') {
    requireOwner(user);
    const input = await bodyJson(req);
    if (!validDate(input.weekStart) || mondayOf(input.weekStart) !== input.weekStart) return json(res, 400, { error: 'Selecciona una semana válida.' });
    const schedule = ensureSchedule(input.weekStart);
    if (schedule.status !== 'published') {
      db.prepare("UPDATE schedules SET status='published',published_at=? WHERE week_start=?").run(new Date().toISOString(), input.weekStart);
      audit(user.id, 'schedule.published', null, { weekStart: input.weekStart });
    }
    return json(res, 200, { weekStart: input.weekStart, status: 'published' });
  }
  return json(res, 404, { error: 'No encontramos esa operación.' });
}

async function serveStatic(req, res, pathname) {
  const requestPath = pathname === '/' ? '/index.html' : decodeURIComponent(pathname);
  const publicPaths = new Set(['/index.html', '/styles.css', '/layout.css', '/app.js', '/manifest.webmanifest', '/icon.svg', '/service-worker.js']);
  if (!publicPaths.has(requestPath)) return json(res, 404, { error: 'No encontramos esa página.' });
  const normalized = normalize(requestPath).replace(/^([.][.][/\\])+/, '');
  const filePath = resolve(root, `.${normalized}`);
  if (!filePath.startsWith(`${root}${sep}`) && filePath !== root) return json(res, 403, { error: 'Ruta inválida.' });
  try {
    const contents = await readFile(filePath);
    res.writeHead(200, { 'content-type': mimeTypes[extname(filePath)] || 'application/octet-stream', 'cache-control': filePath.endsWith('service-worker.js') ? 'no-cache' : 'public, max-age=300' });
    res.end(contents);
  } catch {
    json(res, 404, { error: 'No encontramos esa página.' });
  }
}

export const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    if (url.pathname.startsWith('/api/')) await handleApi(req, res, url);
    else if (req.method === 'GET') await serveStatic(req, res, url.pathname);
    else json(res, 405, { error: 'Método no permitido.' });
  } catch (error) {
    json(res, error.status || 500, { error: error.status ? error.message : 'Ocurrió un error inesperado.' });
    if (!error.status) console.error(error);
  }
});

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  server.listen(port, host, () => console.log(`Miga Turnos disponible en http://${host}:${port}`));
}
