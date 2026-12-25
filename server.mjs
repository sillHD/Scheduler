import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { resolve, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore } from './src/store.mjs';
import { today, monday, scheduling, seedDemo, requireOwner, fail } from './src/scheduling.mjs';
import { authentication } from './src/auth.mjs';
import { whatsappConfig, verifySubscription, inboundMessages, sendWhatsApp } from './src/whatsapp.mjs';
import { assistant, n8nInterpreter } from './src/agent.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const staticFiles = new Set(['index.html', 'styles.css', 'app.js', 'manifest.webmanifest',
  'icon.svg', 'icon-192.png', 'icon-512.png', 'service-worker.js']);
const mimeTypes = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript',
  '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png' };

function configFromEnv(env) {
  const mode = env.APP_MODE ?? 'demo';
  if (!['demo', 'local', 'production'].includes(mode)) throw new Error('Invalid APP_MODE.');
  const origin = env.APP_ORIGIN ? new URL(env.APP_ORIGIN).origin : null;
  if (mode === 'production' && !origin?.startsWith('https://')) throw new Error('Production requires an HTTPS APP_ORIGIN.');
  if (env.N8N_WEBHOOK_URL && (!env.N8N_WEBHOOK_SECRET || !/^https?:\/\//.test(env.N8N_WEBHOOK_URL))) {
    throw new Error('Configure an HTTP(S) N8N_WEBHOOK_URL and N8N_WEBHOOK_SECRET.');
  }
  if (mode === 'production' && env.N8N_WEBHOOK_URL && env.N8N_WEBHOOK_SECRET.length < 32) {
    throw new Error('Production requires N8N_WEBHOOK_SECRET with at least 32 characters.');
  }
  const host = env.HOST || '127.0.0.1';
  if (mode === 'local' && !['127.0.0.1', '::1', 'localhost'].includes(host)) {
    throw new Error('Local account mode requires a loopback host.');
  }
  const whatsapp = whatsappConfig(env);
  if (whatsapp && (mode === 'demo' || !env.N8N_WEBHOOK_URL)) {
    throw new Error('WhatsApp requires real accounts and n8n.');
  }
  return {
    demo: mode === 'demo', secureCookies: mode === 'production', origin, host,
    port: Number(env.PORT || 3000),
    path: resolve(root, env.DATABASE_PATH || (mode === 'demo' ? 'data/scheduling.sqlite' : 'data/accounts.sqlite')),
    ownerLogin: env.OWNER_LOGIN, ownerPassword: env.OWNER_PASSWORD, whatsapp,
    provider: whatsapp ? 'whatsapp' : null,
    webhookUrl: env.N8N_WEBHOOK_URL, webhookSecret: env.N8N_WEBHOOK_SECRET
  };
}

function json(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function readBody(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) fail(413, 'El contenido es demasiado grande.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function bodyJson(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') fail(415, 'Envía los datos en formato JSON.');
  const body = await readBody(req, 20_000);
  let value;
  try { value = JSON.parse(body.toString('utf8')); }
  catch { fail(400, 'El formato enviado no es válido.'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(400, 'Envía un objeto JSON.');
  return value;
}

export async function createApplication(env = process.env, { interpret, clock, sendMessage = sendWhatsApp } = {}) {
  const config = configFromEnv(env);
  await mkdir(dirname(config.path), { recursive: true, mode: 0o700 });
  const db = openStore(config.path);
  const service = scheduling(db);
  if (!config.demo && db.prepare("SELECT 1 FROM users WHERE id='user-owner'").get()) {
    db.close();
    throw new Error('Use a separate database for real accounts.');
  }
  if (config.demo) seedDemo(db, service);
  const auth = authentication(db, config, service.audit);
  const enabled = config.demo || Boolean(config.webhookUrl) || Boolean(interpret);
  const agent = assistant(db, service, {
    interpret: interpret ?? (config.webhookUrl ? n8nInterpreter(config.webhookUrl, config.webhookSecret) : undefined),
    clock
  });

  const delivering = new Set();

  async function replyWhatsApp({ sender, messageId, text }) {
    const provider = 'whatsapp';
    auth.limit('bot:' + sender, 40, 60_000);
    const link = /^vincular\s+([A-Za-z0-9_-]{32})$/i.exec(text.trim());
    if (link) {
      auth.link(provider, sender, link[1]);
      return { text: 'Cuenta vinculada. Ya puedes consultar tus horarios.' };
    }
    const user = auth.linked(provider, sender);
    if (!user) return { text: 'Genera un código de vinculación en Miga Turnos y envía VINCULAR seguido del código.' };
    return agent.message({ provider, user, sender, messageId, text, resolveUser: () => auth.linked(provider, sender) });
  }

  async function webhook(req, res, url) {
    if (!config.whatsapp) fail(404, 'No encontramos esa operación.');
    if (req.method === 'GET') {
      const challenge = verifySubscription(config.whatsapp, url.searchParams);
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
      return res.end(challenge);
    }
    if (req.method !== 'POST') fail(405, 'Método no permitido.');
    const events = inboundMessages(config.whatsapp, await readBody(req, 250_000), req.headers['x-hub-signature-256']);
    for (const event of events) {
      const key = JSON.stringify([event.sender, event.messageId]);
      if (delivering.has(key)) fail(503, 'El mensaje sigue en proceso.');
      delivering.add(key);
      try {
        const read = db.prepare('SELECT reply,sent FROM whatsapp_deliveries WHERE id=?');
        const existing = read.get(key);
        if (existing?.sent) continue;
        let reply = existing?.reply;
        if (!reply) {
          try { reply = (await replyWhatsApp(event)).text; }
          catch (error) {
            if (![400, 403, 404, 409, 429].includes(error.status)) throw error;
            reply = error.message;
          }
          db.prepare('INSERT INTO whatsapp_deliveries(id,reply,created_at) VALUES(?,?,?)').run(key, reply, Date.now());
        }
        await sendMessage(config.whatsapp, event.sender, reply);
        db.prepare("UPDATE whatsapp_deliveries SET sent=1,reply='' WHERE id=?").run(key);
      } finally {
        delivering.delete(key);
      }
    }
    db.prepare('DELETE FROM whatsapp_deliveries WHERE created_at<?').run(Date.now() - 7 * 86400_000);
    return json(res, 200, { received: true });
  }

  async function api(req, res, url) {
    const { pathname } = url;
    const method = req.method;
    if (pathname === '/api/webhooks/whatsapp') return webhook(req, res, url);
    const requestOrigin = config.origin ?? 'http://' + req.headers.host;
    if (method !== 'GET' && (req.headers['sec-fetch-site'] === 'cross-site' ||
        (req.headers.origin && req.headers.origin !== requestOrigin) ||
        (config.secureCookies && req.headers.origin !== requestOrigin))) {
      fail(403, 'Origen de la solicitud no permitido.');
    }
    const user = auth.session(req);
    if (pathname === '/api/session') {
      if (method === 'GET') {
        const profiles = config.demo ? db.prepare(`SELECT u.id,u.name FROM users u LEFT JOIN employees e ON e.id=u.employee_id
          WHERE u.role='owner' OR e.active=1 ORDER BY u.role DESC,u.name`).all() : [];
        return json(res, 200, { user, demo: config.demo, profiles, assistantEnabled: enabled, assistantMock: config.demo && !config.webhookUrl, provider: config.provider });
      }
      if (method === 'POST') return json(res, 200, { user: await auth.login(req, res, await bodyJson(req)) });
      if (method === 'DELETE') {
        auth.logout(req, res);
        return json(res, 200, { user: null });
      }
    }
    if (pathname === '/api/activate' && method === 'POST') return json(res, 200, await auth.activate(req, await bodyJson(req)));
    if (!user) fail(401, 'Inicia sesión para continuar.');
    if (pathname === '/api/schedule' && method === 'GET') {
      return json(res, 200, service.schedule(user, url.searchParams.get('weekStart') ?? monday(today())));
    }
    if (pathname === '/api/schedules/publish' && method === 'POST') {
      requireOwner(user);
      const { weekStart, revision } = await bodyJson(req);
      if (!Number.isSafeInteger(revision) || revision < 0) fail(400, 'Actualiza la semana antes de publicar.');
      return json(res, 200, service.publish(user, weekStart, revision));
    }
    if (pathname === '/api/assignments' && method === 'POST') {
      requireOwner(user);
      return json(res, 201, service.mutate(user, 'create', await bodyJson(req)));
    }
    const assignment = /^\/api\/assignments\/([\w-]+)$/.exec(pathname);
    if (assignment && ['PATCH', 'DELETE'].includes(method)) {
      requireOwner(user);
      return json(res, 200, service.mutate(user, method === 'PATCH' ? 'change' : 'remove', await bodyJson(req), assignment[1]));
    }
    if (pathname === '/api/employees' && ['GET', 'POST'].includes(method)) {
      requireOwner(user);
      if (method === 'GET') return json(res, 200, { employees: service.team() });
      return json(res, 201, { employee: service.saveEmployee(user, await bodyJson(req)) });
    }
    const employee = /^\/api\/employees\/([\w-]+)(\/invite)?$/.exec(pathname);
    if (employee) {
      requireOwner(user);
      if (!service.team().some((item) => item.id === employee[1])) fail(404, 'No encontramos a esa persona.');
      if (employee[2] && method === 'POST' && !config.demo) {
        return json(res, 201, auth.invite(user, employee[1], await bodyJson(req)));
      }
      if (!employee[2] && method === 'PATCH') {
        return json(res, 200, { employee: service.saveEmployee(user, await bodyJson(req), employee[1]) });
      }
    }
    if (pathname === '/api/audit' && method === 'GET') {
      requireOwner(user);
      const rows = db.prepare('SELECT id,actor_id AS actorId,action,assignment_id AS assignmentId,payload,created_at AS createdAt FROM audit_log ORDER BY id DESC LIMIT 100').all();
      return json(res, 200, { entries: rows.map((row) => ({ ...row, payload: JSON.parse(row.payload) })) });
    }
    if (pathname === '/api/assistant' && method === 'POST' && enabled) {
      auth.limit('assistant:' + user.id, 40, 60_000);
      const input = await bodyJson(req);
      return json(res, 200, await agent.message({
        provider: 'web', user, sender: user.id, text: input.text,
        resolveUser: () => auth.session(req)
      }));
    }
    if (pathname === '/api/messaging/link' && method === 'POST' && config.provider) {
      return json(res, 201, { provider: config.provider, code: auth.grant(user.id, 'link:' + config.provider, 600_000) });
    }
    fail(404, 'No encontramos esa operación.');
  }

  const server = createServer({ requestTimeout: 25_000 }, async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'");
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname.startsWith('/api/')) return await api(req, res, url);
      if (req.method !== 'GET') fail(405, 'Método no permitido.');
      const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
      if (!staticFiles.has(name)) fail(404, 'No encontramos esa página.');
      const content = await readFile(resolve(root, name));
      res.writeHead(200, { 'content-type': mimeTypes[extname(name)], 'cache-control': 'no-cache' });
      res.end(content);
    } catch (error) {
      if (!error.status) console.error(error);
      if (!res.headersSent) json(res, error.status ?? 500, { error: error.status ? error.message : 'Ocurrió un error inesperado.' });
      else res.end();
    }
  });
  server.once('close', () => db.close());
  return { server, config };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { server, config } = await createApplication();
  server.listen(config.port, config.host, () => console.log('Miga Turnos listening on ' + config.host + ':' + config.port));
}
