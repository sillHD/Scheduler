import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { once } from 'node:events';

const directory = await mkdtemp(resolve(tmpdir(), 'miga-turnos-'));
process.env.DATABASE_PATH = resolve(directory, 'integration.sqlite');
process.env.HOST = '127.0.0.1';
const { server } = await import('../server.mjs');
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const baseUrl = `http://127.0.0.1:${server.address().port}`;

function client(cookie = '') {
  return (path, options = {}) => fetch(`${baseUrl}${path}`, {
    ...options,
    headers: { ...(options.body ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}), ...(options.headers || {}) }
  });
}
async function login(userId) {
  const response = await client()('/api/session', { method: 'POST', body: JSON.stringify({ userId }) });
  assert.equal(response.status, 200);
  const cookie = response.headers.get('set-cookie').split(';')[0];
  return { response, api: client(cookie) };
}
function nextWeek() {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
  const date = new Date(`${today}T12:00:00-05:00`);
  const weekday = date.getUTCDay();
  date.setUTCDate(date.getUTCDate() - ((weekday + 6) % 7) + 7);
  return date.toISOString().slice(0, 10);
}
function addDays(value, days) {
  const date = new Date(`${value}T12:00:00-05:00`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

test('owner assigns and publishes a week that an employee can only view personally', async () => {
  const { api: ownerApi } = await login('user-owner');
  const weekStart = nextWeek();
  const lauraDate = addDays(weekStart, 1);
  const carlosDate = addDays(weekStart, 3);

  const lauraAssignment = await ownerApi('/api/assignments', {
    method: 'POST', body: JSON.stringify({ employeeId: 'emp-laura', date: lauraDate, shiftType: 'tarde' })
  });
  assert.equal(lauraAssignment.status, 201);
  const firstPayload = await lauraAssignment.json();
  assert.equal(firstPayload.assignment.start, '14:00');
  assert.equal(firstPayload.assignment.end, '22:00');
  assert.equal(firstPayload.scheduleStatus, 'draft');

  const overlap = await ownerApi('/api/assignments', {
    method: 'POST', body: JSON.stringify({ employeeId: 'emp-laura', date: lauraDate, shiftType: 'refuerzo' })
  });
  assert.equal(overlap.status, 409);

  const carlosAssignment = await ownerApi('/api/assignments', {
    method: 'POST', body: JSON.stringify({ employeeId: 'emp-carlos', date: carlosDate, shiftType: 'refuerzo' })
  });
  assert.equal(carlosAssignment.status, 201);

  const { api: employeeApi } = await login('user-emp-laura');
  const draftResponse = await employeeApi(`/api/schedule?weekStart=${weekStart}`);
  assert.equal(draftResponse.status, 200);
  const draftSchedule = await draftResponse.json();
  assert.equal(draftSchedule.status, 'unpublished');
  assert.equal(draftSchedule.assignments.length, 0);

  const invalidWeek = await ownerApi(`/api/schedule?weekStart=${addDays(weekStart, 1)}`);
  assert.equal(invalidWeek.status, 400);

  const publish = await ownerApi('/api/schedules/publish', {
    method: 'POST', body: JSON.stringify({ weekStart })
  });
  assert.equal(publish.status, 200);

  const employeeScheduleResponse = await employeeApi(`/api/schedule?weekStart=${weekStart}`);
  assert.equal(employeeScheduleResponse.status, 200);
  const employeeSchedule = await employeeScheduleResponse.json();
  assert.equal(employeeSchedule.status, 'published');
  assert.equal(employeeSchedule.employees.length, 1);
  assert.equal(employeeSchedule.employees[0].id, 'emp-laura');
  assert.equal(employeeSchedule.assignments.length, 1);
  assert.equal(employeeSchedule.assignments[0].employeeId, 'emp-laura');

  const deniedMutation = await employeeApi('/api/assignments', {
    method: 'POST', body: JSON.stringify({ employeeId: 'emp-laura', date: addDays(weekStart, 5), shiftType: 'manana' })
  });
  assert.equal(deniedMutation.status, 403);
});

test.after(async () => {
  await new Promise((resolveClose) => server.close(resolveClose));
  await rm(directory, { recursive: true, force: true });
});
