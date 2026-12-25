import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createApplication } from '../server.mjs';

// These credentials are only for isolated local fixtures.
const inboundSecret = 'scheduler-n8n-fixture-inbound';
const modelSecret = 'scheduler-n8n-fixture-model';
const image = 'n8nio/n8n:' + (process.env.N8N_VERSION || '2.10.4');
const folder = await mkdtemp(resolve('test', '.n8n-'));
const container = 'scheduler-n8n-check-' + process.pid;
const localBinary = process.env.SCHEDULER_N8N_BIN;
const workflowId = 'SchedulerFixture1';
const inboundCredential = 'SchedulerInboundFixture';
const modelCredential = 'SchedulerModelFixture';
const credentials = [
  { id: inboundCredential, name: 'Scheduler inbound fixture', type: 'httpHeaderAuth', data: { name: 'x-scheduler-secret', value: inboundSecret } },
  { id: modelCredential, name: 'Scheduler model fixture', type: 'httpHeaderAuth', data: { name: 'Authorization', value: 'Bearer ' + modelSecret } }
];
const settings = {
  N8N_DIAGNOSTICS_ENABLED: 'false',
  N8N_VERSION_NOTIFICATIONS_ENABLED: 'false',
  N8N_ENFORCE_SETTINGS_FILE_PERMISSIONS: 'true',
  N8N_LOG_LEVEL: 'warn',
  N8N_SECURE_COOKIE: 'false',
  N8N_LISTEN_ADDRESS: '127.0.0.1'
};
const dockerEnvironment = Object.entries(settings).flatMap(([key, value]) => ['-e', key + '=' + value]);
const mount = ['--mount', 'type=bind,source=' + folder + ',target=/fixture'];
const user = process.getuid ? ['--user', process.getuid() + ':' + process.getgid()] : [];

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', timeout: 120_000, ...options });
  if (result.error || result.status !== 0) throw new Error(result.error?.message ?? (result.stdout + result.stderr).trim());
  return result.stdout.trim();
}

const docker = (args) => run('docker', args);

async function start(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return 'http://127.0.0.1:' + server.address().port;
}

async function stop(server) {
  if (server?.listening) await new Promise((done) => server.close(done));
}

let hits = 0;
const model = createServer(async (req, res) => {
  try {
    assert.equal(req.url, '/api/v1/chat/completions');
    assert.equal(req.headers.authorization, 'Bearer ' + modelSecret);
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const input = JSON.parse(Buffer.concat(chunks));
    assert.ok(input.model.startsWith('deepseek/'));
    assert.equal(input.tool_choice, 'required');
    assert.ok(input.tools.some((tool) => tool.function.name === 'preview_assign_shift'));
    assert.equal(input.messages.at(-1).content, 'Asigna a Carlos mañana en refuerzo');
    hits++;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({
      choices: [{ message: { tool_calls: [{
        function: {
          name: 'preview_assign_shift',
          arguments: JSON.stringify({ employee: 'Carlos', date: 'mañana', shiftType: 'refuerzo' })
        }
      }] } }]
    }));
  } catch (error) {
    res.writeHead(422);
    res.end(error.message);
  }
});

let app;
let containerStarted = false;
let child;
let childLog = '';
try {
  const modelUrl = await start(model);
  const workflow = JSON.parse(await readFile(new URL('../n8n/interpretation.json', import.meta.url)));
  workflow.id = workflowId;
  workflow.nodes[0].credentials = { httpHeaderAuth: { id: inboundCredential, name: credentials[0].name } };
  workflow.nodes[1].credentials = { httpHeaderAuth: { id: modelCredential, name: credentials[1].name } };
  workflow.nodes[1].parameters.url = modelUrl + '/api/v1/chat/completions';
  await writeFile(resolve(folder, 'credentials.json'), JSON.stringify(credentials), { mode: 0o600 });
  await writeFile(resolve(folder, 'workflow.json'), JSON.stringify(workflow), { mode: 0o600 });
  await writeFile(resolve(folder, 'prepare.sh'), [
    'set -eu',
    'n8n import:credentials --input=/fixture/credentials.json',
    'n8n import:workflow --input=/fixture/workflow.json',
    'n8n publish:workflow --id=' + workflowId
  ].join('\n') + '\n');
  const probe = createServer();
  const n8nBase = await start(probe);
  await stop(probe);
  const port = new URL(n8nBase).port;
  if (localBinary) {
    const env = { ...process.env, ...settings, N8N_USER_FOLDER: folder, N8N_PORT: port };
    run(localBinary, ['import:credentials', '--input=' + resolve(folder, 'credentials.json')], { env });
    run(localBinary, ['import:workflow', '--input=' + resolve(folder, 'workflow.json')], { env });
    run(localBinary, ['publish:workflow', '--id=' + workflowId], { env });
    child = spawn(localBinary, ['start'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    for (const stream of [child.stdout, child.stderr]) {
      stream.on('data', (chunk) => { childLog = (childLog + chunk).slice(-6000); });
    }
  } else {
    const cli = ['run', '--rm', ...user, ...dockerEnvironment, ...mount, '-e', 'N8N_USER_FOLDER=/fixture', '--entrypoint', '/bin/sh', image];
    docker([...cli, '/fixture/prepare.sh']);
    docker(['run', '-d', '--name', container, '--network', 'host', ...user, ...dockerEnvironment, ...mount,
      '-e', 'N8N_USER_FOLDER=/fixture', '-e', 'N8N_PORT=' + port, image, 'start']);
    containerStarted = true;
  }
  let ready = false;
  for (let attempt = 0; attempt < 45 && !ready; attempt++) {
    try { ready = (await fetch(n8nBase + '/healthz/readiness', { signal: AbortSignal.timeout(1000) })).ok; }
    catch { /* n8n is starting */ }
    if (!ready) await delay(1000);
  }
  assert.equal(ready, true, 'n8n did not become ready');
  const webhookUrl = n8nBase + '/webhook/scheduler-interpret';
  const denied = await fetch(webhookUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.ok([401, 403].includes(denied.status), 'n8n accepted a request without credentials');

  ({ server: app } = await createApplication({
    APP_MODE: 'demo', DATABASE_PATH: resolve(folder, 'scheduler.sqlite'),
    N8N_WEBHOOK_URL: webhookUrl, N8N_WEBHOOK_SECRET: inboundSecret
  }, { clock: () => new Date('2090-11-22T18:00:00Z') }));
  const base = await start(app);
  const signIn = await fetch(base + '/api/session', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ userId: 'user-owner' })
  });
  assert.equal(signIn.status, 200);
  const cookie = signIn.headers.get('set-cookie').split(';')[0];
  const send = async (text) => {
    const response = await fetch(base + '/api/assistant', {
      method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ text })
    });
    const payload = await response.json();
    assert.equal(response.status, 200, JSON.stringify(payload));
    return payload;
  };
  const preview = await send('Asigna a Carlos mañana en refuerzo');
  assert.match(preview.text, /Carlos Ramírez.*16:00–22:00/);
  assert.ok(preview.confirmationId);
  await send('CONFIRMAR ' + preview.confirmationId);
  await send('CONFIRMAR ' + preview.confirmationId);
  const { entries } = await fetch(base + '/api/audit', { headers: { cookie } }).then((reply) => reply.json());
  assert.equal(entries.filter((entry) => entry.action === 'assignment.created' && entry.payload.source === 'web').length, 1);
  assert.equal(hits, 1);
  console.log('n8n import, webhook authentication, model tool call, preview and single confirmed write verified.');
} catch (error) {
  if (containerStarted) console.error(docker(['logs', '--tail', '30', container]));
  if (childLog) console.error(childLog);
  throw error;
} finally {
  await stop(app);
  if (containerStarted) docker(['rm', '-f', container]);
  if (child && child.exitCode === null && child.signalCode === null) {
    child.kill();
    await once(child, 'exit');
  }
  await stop(model);
  await rm(folder, { recursive: true, force: true });
}
