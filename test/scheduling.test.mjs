import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { once } from 'node:events';
import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { openStore } from '../src/store.mjs';
import { scheduling } from '../src/scheduling.mjs';
import { createApplication } from '../server.mjs';
import { addDays, monday, today, timeNow } from '../src/scheduling.mjs';
import { resolveDate } from '../src/agent.mjs';

async function harness(t, overrides = {}, hooks = {}) {
  const directory = await mkdtemp(resolve('test', '.database-'));
  const env = { APP_MODE: 'demo', DATABASE_PATH: resolve(directory, 'test.sqlite'), ...overrides };
  const { server } = await createApplication(env, hooks);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  t.after(async () => {
    await new Promise((done) => server.close(done));
    await rm(directory, { recursive: true, force: true });
  });
  function client() {
    let cookie;
    return async (path, method = 'GET', body, headers) => {
      const response = await fetch(base + path, {
        method, headers: { ...(cookie ? { cookie } : {}), ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
        body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body)
      });
      const set = response.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0];
      return { status: response.status, data: (response.headers.get('content-type')?.includes('application/json') ? await response.json() : await response.text()), response };
    };
  }
  return { client, env };
}
const nextWeek = () => addDays(monday(today()), 7);
const weekPath = (date) => '/api/schedule?weekStart=' + monday(date);
const create = (api, date, employeeId = 'emp-laura', shiftType = 'manana', times = {}) =>
  api('/api/assignments', 'POST', { employeeId, date, shiftType, ...times });
const publish = async (api, date) => {
  const { data } = await api(weekPath(date));
  return api('/api/schedules/publish', 'POST', { weekStart: monday(date), revision: data.revision });
};
const signInDemo = async (api, userId) => assert.equal((await api('/api/session', 'POST', { userId })).status, 200);

test('manual scheduling preserves employee publication through edit, removal and republishing', async (t) => {
  const { client } = await harness(t);
  const owner = client();
  const laura = client();
  const date = addDays(nextWeek(), 1);
  await signInDemo(owner, 'user-owner');
  await signInDemo(laura, 'user-emp-laura');
  const first = await create(owner, date, 'emp-laura', 'manana', { start: '08:15', end: '13:45' });
  assert.equal(first.status, 201);
  assert.equal((await create(owner, date, 'emp-laura', 'manana', { start: '13:30', end: '14:00' })).status, 409);
  assert.equal((await create(owner, date, 'emp-laura', 'tarde', { start: '13:45', end: '15:00' })).status, 201);
  assert.equal((await create(owner, date, 'emp-carlos')).status, 201);
  assert.equal((await create(owner, '2026-02-30')).status, 400);
  assert.equal((await create(owner, date, 'emp-laura', 'manana', { start: '21:00', end: '07:00' })).status, 400);
  assert.deepEqual((await laura(weekPath(date))).data.assignments, []);
  assert.equal((await create(laura, date)).status, 403);
  assert.equal((await laura('/api/employees')).status, 403);
  assert.equal((await laura('/api/audit')).status, 403);
  assert.equal((await publish(owner, date)).status, 200);
  const initial = (await laura(weekPath(date))).data;
  assert.equal(initial.status, 'published');
  assert.equal(initial.assignments.length, 2);
  assert.ok(initial.assignments.every(({ employeeId }) => employeeId === 'emp-laura'));
  assert.equal(initial.nextShift.employeeId, 'emp-laura');
  const { id, version } = first.data.assignment;
  const edit = await owner('/api/assignments/' + id, 'PATCH', { start: '09:00', version });
  assert.equal(edit.data.assignment.start, '09:00');
  assert.equal((await owner('/api/assignments/' + id, 'DELETE', { version })).status, 409);
  assert.equal((await owner('/api/assignments/' + id, 'DELETE', { version: edit.data.assignment.version })).status, 200);
  assert.deepEqual((await laura(weekPath(date))).data.assignments, initial.assignments);
  const draft = (await owner(weekPath(date))).data;
  assert.equal(draft.status, 'draft');
  assert.equal(draft.totals['emp-laura'], 75);
  assert.deepEqual(draft.shifts.manana, { label: 'Mañana', start: '07:00', end: '14:00' });
  assert.equal((await owner('/api/schedules/publish', 'POST', { weekStart: monday(date), revision: draft.revision - 1 })).status, 409);
  await publish(owner, date);
  assert.equal((await laura(weekPath(date))).data.assignments.length, 1);
  const history = (await owner('/api/audit')).data.entries;
  assert.ok(history.some((row) => row.action === 'assignment.updated' && row.payload.before.start === '08:15'));
  assert.ok(history.some((row) => row.action === 'assignment.removed' && row.assignmentId === id));
  assert.equal((await owner('/data/scheduling.sqlite')).status, 404);
});

test('real accounts require credentials, activation is one use and deactivation revokes access', async (t) => {
  const password = 'Example account passphrase';
  const { client } = await harness(t, { APP_MODE: 'production', APP_ORIGIN: 'https://scheduler.example.test', OWNER_LOGIN: 'admin', OWNER_PASSWORD: password });
  const sameOrigin = { origin: 'https://scheduler.example.test' };
  const owner = client();
  const worker = client();
  assert.deepEqual((await worker('/api/session')).data.profiles, []);
  assert.equal((await owner('/api/session', 'POST', { login: 'admin', password })).status, 403);
  const login = await owner('/api/session', 'POST', { login: 'admin', password }, sameOrigin);
  assert.equal(login.status, 200);
  assert.match(login.response.headers.get('set-cookie'), /HttpOnly.*Secure/);
  const { data } = await owner('/api/employees', 'POST', { name: 'Ana Silva', role: 'Barra' }, sameOrigin);
  const employeePath = '/api/employees/' + data.employee.id;
  const invite = await owner(employeePath + '/invite', 'POST', { login: 'ana' }, sameOrigin);
  const activation = { code: invite.data.code, password };
  assert.equal((await worker('/api/activate', 'POST', activation, sameOrigin)).status, 200);
  assert.equal((await worker('/api/activate', 'POST', activation, sameOrigin)).status, 400);
  assert.equal((await worker('/api/session', 'POST', { login: 'ana', password }, sameOrigin)).status, 200);
  assert.equal((await worker('/api/employees')).status, 403);
  assert.equal((await owner(employeePath, 'PATCH', { active: false }, sameOrigin)).status, 200);
  assert.equal((await worker('/api/schedule')).status, 401);
});

test('Bogotá dates differ from UTC across midnight and the Sunday week boundary', () => {
  const instant = new Date('2026-06-08T04:59:00Z');
  assert.equal(today(instant), '2026-06-07');
  assert.equal(timeNow(instant), '23:59');
  assert.equal(resolveDate('mañana', today(instant)), '2026-06-08');
  assert.equal(resolveDate('viernes', today(instant)), '2026-06-12');
  assert.equal(monday(today(instant)), '2026-06-01');
  assert.equal(monday(today(new Date('2026-06-08T05:00:00Z'))), '2026-06-08');
});

test('Spanish assistant clarifies, previews, rejects stale/expired codes and writes only once', async (t) => {
  const date = nextWeek();
  let now = new Date(addDays(date, -1) + 'T23:00:00Z');
  const { client } = await harness(t, {}, { clock: () => now });
  const owner = client();
  const worker = client();
  await signInDemo(owner, 'user-owner');
  await signInDemo(worker, 'user-emp-laura');
  const chat = (input, api = owner) => api('/api/assistant', 'POST', { text: input });
  const clarification = await chat('Pon a Laura en la mañana.');
  assert.match(clarification.data.text, /para qué día/i);
  const preview = await chat('Mañana');
  assert.match(preview.data.text, /Laura Torres.+07:00–14:00/);
  const code = 'CONFIRMAR ' + preview.data.confirmationId;
  assert.ok(preview.data.confirmationId);
  assert.deepEqual((await owner(weekPath(date))).data.assignments, []);
  assert.equal((await chat(code, worker)).status, 403);
  assert.equal((await chat(code)).status, 200);
  assert.equal((await chat(code)).status, 200);
  assert.equal((await owner(weekPath(date))).data.assignments.length, 1);
  assert.equal((await worker(weekPath(date))).data.assignments.length, 0);
  await publish(owner, date);
  assert.match((await chat('¿Quién trabaja mañana?', worker)).data.text, /Laura Torres/);
  assert.match((await chat('Cambia la entrada de Laura mañana a las 8.')).data.text, /24 horas/);
  const update = await chat('Entrada 08:00');
  assert.match(update.data.text, /08:00–14:00/);
  await create(owner, date, 'emp-carlos');
  assert.equal((await chat('CONFIRMAR ' + update.data.confirmationId)).status, 409);
  const remove = await chat('Quita el turno de Laura mañana.');
  now = new Date(now.getTime() + 301_000);
  assert.equal((await chat('CONFIRMAR ' + remove.data.confirmationId)).status, 409);
  const movedDate = addDays(date, 7);
  const move = await chat('Cambia el turno de Laura del ' + date + ' al ' + movedDate + '.');
  assert.ok(move.data.confirmationId);
  assert.equal((await chat('CONFIRMAR ' + move.data.confirmationId)).status, 200);
  assert.equal((await owner(weekPath(movedDate))).data.assignments.length, 1);
  const newRemove = await chat('Quita el turno de Laura del ' + movedDate + '.');
  assert.equal((await chat('CONFIRMAR ' + newRemove.data.confirmationId)).status, 200);
  assert.equal((await owner(weekPath(date))).data.assignments.length, 1);
  assert.equal((await owner(weekPath(movedDate))).data.assignments.length, 0);
});

test('signed WhatsApp events link an account and use the same confirmations and published data as the app', async (t) => {
  const appSecret = 'fixture-meta-signing-secret';
  const whatsapp = {
    APP_MODE: 'local', OWNER_LOGIN: 'admin', OWNER_PASSWORD: 'Example account passphrase',
    MESSAGING_PROVIDER: 'whatsapp', WHATSAPP_ACCESS_TOKEN: 'fixture-access-token', WHATSAPP_VERIFY_TOKEN: 'fixture-verification',
    WHATSAPP_PHONE_NUMBER_ID: '1234567', WHATSAPP_APP_SECRET: appSecret, WHATSAPP_GRAPH_VERSION: 'v25.0',
    N8N_WEBHOOK_URL: 'https://fixtures.invalid/interpret', N8N_WEBHOOK_SECRET: 'fixture-workflow-secret'
  };
  const date = nextWeek();
  const outbound = [];
  let failNextSend = false;
  const { client } = await harness(t, whatsapp, {
    interpret: async () => ({ action: 'create', employee: 'Ana Silva', date, shiftType: 'refuerzo' }),
    sendMessage: async (_settings, sender, text) => {
      if (failNextSend) {
        failNextSend = false;
        throw Object.assign(new Error('Fixture transport failure'), { status: 502 });
      }
      outbound.push({ sender, text });
    }
  });
  const owner = client();
  const hook = '/api/webhooks/whatsapp';
  const sender = '570000000001';
  const event = async (messageId, text, valid = true) => {
    const raw = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: {
      metadata: { phone_number_id: whatsapp.WHATSAPP_PHONE_NUMBER_ID },
      messages: [{ id: messageId, from: sender, type: 'text', text: { body: text } }]
    } }] }] });
    const signature = valid ? 'sha256=' + createHmac('sha256', appSecret).update(raw).digest('hex') : 'invalid';
    return client()(hook, 'POST', raw, { 'x-hub-signature-256': signature });
  };
  assert.equal((await client()(hook + '?hub.mode=subscribe&hub.verify_token=fixture-verification&hub.challenge=123')).data, '123');
  assert.equal((await owner('/api/session', 'POST', { login: 'admin', password: whatsapp.OWNER_PASSWORD })).status, 200);
  const { data } = await owner('/api/employees', 'POST', { name: 'Ana Silva', role: 'Caja' });
  assert.equal((await event('msg-0', 'Asigna a Ana', false)).status, 403);
  await event('msg-1', 'Asigna a Ana');
  assert.match(outbound.at(-1).text, /vinculación/);
  const link = await owner('/api/messaging/link', 'POST');
  await event('msg-2', 'VINCULAR ' + link.data.code);
  assert.match(outbound.at(-1).text, /Cuenta vinculada/);
  await event('msg-3', 'Asigna a Ana en refuerzo');
  const confirmation = /CONFIRMAR [A-F0-9]{10}/.exec(outbound.at(-1).text)?.[0];
  assert.ok(confirmation);
  assert.deepEqual((await owner(weekPath(date))).data.assignments, []);
  failNextSend = true;
  assert.equal((await event('msg-4', confirmation)).status, 502);
  assert.equal((await owner(weekPath(date))).data.assignments.length, 1);
  assert.equal((await event('msg-4', confirmation)).status, 200);
  const sent = outbound.length;
  await event('msg-4', confirmation);
  assert.equal(outbound.length, sent);
  await event('msg-5', confirmation);
  const rows = (await owner(weekPath(date))).data.assignments;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].employeeId, data.employee.id);
  assert.equal(rows[0].start, '16:00');
  const audit = (await owner('/api/audit')).data.entries;
  assert.equal(audit.filter((entry) => entry.action === 'assignment.created' && entry.payload.source === 'whatsapp').length, 1);
});

test('n8n adapter sends a protected Spanish interpretation request and ignores unknown fields', async (t) => {
  let request;
  const fake = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    request = { secret: req.headers['x-scheduler-secret'], body: JSON.parse(Buffer.concat(chunks)) };
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ action: 'create', employee: 'Laura', date: nextWeek(), shiftType: 'refuerzo', actor: 'admin', sql: 'unused' }));
  });
  fake.listen(0, '127.0.0.1');
  await once(fake, 'listening');
  t.after(() => new Promise((done) => fake.close(done)));
  const { client } = await harness(t, { N8N_WEBHOOK_URL: 'http://127.0.0.1:' + fake.address().port, N8N_WEBHOOK_SECRET: 'fixture-secret' });
  const owner = client();
  await signInDemo(owner, 'user-owner');
  const { data } = await owner('/api/assistant', 'POST', { text: 'Asigna a Laura el viernes en refuerzo' });
  assert.equal(request.secret, 'fixture-secret');
  assert.match(request.body.messages.at(-1).content, /^Asigna/);
  assert.ok(data.confirmationId);
  assert.deepEqual((await owner(weekPath(nextWeek()))).data.assignments, []);
});

test('opening a milestone 1 database preserves published shifts and migration is repeatable', async (t) => {
  const dir = await mkdtemp(resolve('test', '.database-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = resolve(dir, 'legacy.sqlite');
  const key = nextWeek();
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE schedules (week_start TEXT PRIMARY KEY,status TEXT NOT NULL,published_at TEXT);
    CREATE TABLE assignments (id TEXT PRIMARY KEY,week_start TEXT,employee_id TEXT,work_date TEXT,
      shift_type TEXT,starts_at TEXT,ends_at TEXT,created_at TEXT,updated_at TEXT);
    CREATE TABLE employees (id TEXT PRIMARY KEY,name TEXT,role TEXT,initials TEXT,color TEXT,active INTEGER);
    INSERT INTO employees VALUES('legacy','Ana Silva','Caja','AS','blue',1);
  `);
  db.prepare("INSERT INTO schedules VALUES(?,'published','2026-06-01T00:00:00.000Z')").run(key);
  db.prepare("INSERT INTO assignments VALUES('legacy-shift',?,'legacy',?,'manana','07:00','14:00','','')").run(key, key);
  db.close();
  const employee = { role: 'employee', employeeId: 'legacy' };
  for (let run = 0; run < 2; run++) {
    const upgraded = openStore(path);
    try {
      const api = scheduling(upgraded);
      const saved = api.schedule(employee, key);
      assert.equal(saved.status, 'published');
      assert.equal(saved.assignments.length, 1);
      assert.equal(saved.assignments[0].id, 'legacy-shift');
      assert.equal(api.assignment('legacy-shift').version, 1);
    } finally { upgraded.close(); }
  }
});
