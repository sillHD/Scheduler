import { randomUUID } from 'node:crypto';
import { transaction } from './store.mjs';

export const timezone = 'America/Bogota';
const localDate = new Intl.DateTimeFormat('en-CA', { timeZone: timezone });
const localTime = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
export const today = (now = new Date()) => localDate.format(now);
export const timeNow = (now = new Date()) => localTime.format(now);
export const templates = Object.freeze({
  manana: Object.freeze({ label: 'Mañana', start: '07:00', end: '14:00' }),
  tarde: Object.freeze({ label: 'Tarde', start: '14:00', end: '22:00' }),
  refuerzo: Object.freeze({ label: 'Refuerzo', start: '16:00', end: '22:00' }),
  personalizado: Object.freeze({ label: 'Personalizado', start: '', end: '' })
});

export function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

export function requireOwner(user) {
  if (user?.role !== 'owner') fail(403, 'Esta operación requiere permisos de administración.');
}

export function addDays(value, count) {
  const date = new Date(value + 'T12:00:00Z');
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}

export function monday(value) {
  const day = new Date(value + 'T12:00:00Z').getUTCDay();
  return addDays(value, -((day + 6) % 7));
}

export function validDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(Date.parse(value)) && addDays(value, 0) === value
    && value >= '2000-01-01' && value <= '2099-12-31';
}

export function validWeek(value) {
  if (!validDate(value) || monday(value) !== value) fail(400, 'La semana debe comenzar en lunes.');
  return value;
}

export function minutes(value) {
  if (typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return null;
  const [hours, mins] = value.split(':').map(Number);
  return hours * 60 + mins;
}

const columns = 'a.id,a.week_start AS weekStart,a.employee_id AS employeeId,a.work_date AS date,a.shift_type AS shiftType,a.starts_at AS start,a.ends_at AS end';

export function scheduling(db) {
  const week = (key) => db.prepare('SELECT status,published_at AS publishedAt,revision FROM schedules WHERE week_start=?').get(key)
    ?? { status: 'draft', publishedAt: null, revision: 0 };
  const assignment = (id) => db.prepare('SELECT ' + columns + ', a.version FROM assignments a WHERE a.id=?').get(id);
  const team = () => db.prepare('SELECT id,name,role,initials,color,active FROM employees ORDER BY name,id').all();
  const activeTeam = () => team().filter((employee) => employee.active);
  const ensureWeek = (key) => db.prepare("INSERT OR IGNORE INTO schedules(week_start,status) VALUES(?,'draft')").run(key);
  const audit = (actor, action, id, data, source = 'app') =>
    db.prepare('INSERT INTO audit_log(actor_id,action,assignment_id,payload,created_at) VALUES(?,?,?,?,?)')
      .run(actor.id, action, id, JSON.stringify({ ...data, source }), new Date().toISOString());

  function readRows(user, start, end, employeeId) {
    const table = user.role === 'owner' ? 'assignments' : 'published_assignments';
    const filter = user.role === 'employee' ? user.employeeId : employeeId;
    return db.prepare('SELECT ' + columns + ', e.name AS employeeName' + (table === 'assignments' ? ',a.version' : '') +
      ' FROM ' + table + ' a JOIN employees e ON e.id=a.employee_id WHERE a.work_date BETWEEN ? AND ? ' +
      (filter ? 'AND a.employee_id=? ' : '') + 'ORDER BY a.work_date,a.starts_at,e.name,a.id')
      .all(...(filter ? [start, end, filter] : [start, end]));
  }

  function schedule(user, key) {
    validWeek(key);
    const state = week(key);
    const assignments = readRows(user, key, addDays(key, 6));
    const totals = Object.create(null);
    for (const row of assignments) {
      totals[row.employeeId] = (totals[row.employeeId] || 0) + minutes(row.end) - minutes(row.start);
    }
    const employees = user.role === 'owner'
      ? team().filter((employee) => employee.active || Object.hasOwn(totals, employee.id))
      : team().filter((employee) => employee.id === user.employeeId);
    const now = new Date();
    const nextShift = user.role === 'employee' ? db.prepare(
      'SELECT ' + columns + ' FROM published_assignments a WHERE a.employee_id=? ' +
      'AND (a.work_date>? OR (a.work_date=? AND a.starts_at>=?)) ORDER BY a.work_date,a.starts_at LIMIT 1'
    ).get(user.employeeId, today(now), today(now), timeNow(now)) ?? null : null;
    return {
      weekStart: key, status: user.role === 'owner' ? state.status : (state.publishedAt ? 'published' : 'unpublished'),
      revision: user.role === 'owner' ? state.revision : undefined,
      publishedAt: state.publishedAt, employees, assignments, shifts: templates, totals, nextShift
    };
  }

  function calculate(user, action, input, id) {
    requireOwner(user);
    const before = action === 'create' ? null : assignment(id);
    if (action !== 'create' && !before) fail(404, 'El turno ya no existe.');
    if (action === 'remove') return { action, before, after: null };
    const employeeId = input.employeeId ?? before?.employeeId;
    const date = input.date ?? before?.date;
    const shiftType = input.shiftType ?? before?.shiftType;
    const template = Object.hasOwn(templates, shiftType) ? templates[shiftType] : null;
    const employee = typeof employeeId === 'string'
      ? db.prepare('SELECT name,active FROM employees WHERE id=?').get(employeeId) : null;
    if (!employee || (!employee.active && before?.employeeId !== employeeId) || !template || !validDate(date)) {
      fail(400, 'Selecciona una persona, una fecha y un turno válidos.');
    }
    const defaults = before?.shiftType === shiftType ? before : template;
    const start = input.start ?? defaults.start;
    const end = input.end ?? defaults.end;
    if (minutes(start) === null || minutes(end) === null || minutes(start) >= minutes(end)) {
      fail(400, 'La salida debe ser posterior a la entrada del mismo día.');
    }
    const conflict = db.prepare('SELECT id FROM assignments WHERE employee_id=? AND work_date=? AND starts_at<? AND ends_at>? AND id<>?')
      .get(employeeId, date, end, start, before?.id ?? '');
    if (conflict) fail(409, 'Ese turno se cruza con otra asignación de la persona.');
    return { action, before, after: { employeeId, date, shiftType, start, end, weekStart: monday(date) } };
  }

  function apply(user, operation, source = 'app') {
    requireOwner(user);
    const { action, before, after } = operation;
    const now = new Date().toISOString();
    const id = before?.id ?? randomUUID();
    const keys = new Set([before?.weekStart, after?.weekStart].filter(Boolean));
    for (const key of keys) ensureWeek(key);
    if (action === 'create') {
      db.prepare('INSERT INTO assignments(id,week_start,employee_id,work_date,shift_type,starts_at,ends_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)')
        .run(id, after.weekStart, after.employeeId, after.date, after.shiftType, after.start, after.end, now, now);
    } else if (action === 'change') {
      db.prepare('UPDATE assignments SET week_start=?,employee_id=?,work_date=?,shift_type=?,starts_at=?,ends_at=?,updated_at=?,version=version+1 WHERE id=?')
        .run(after.weekStart, after.employeeId, after.date, after.shiftType, after.start, after.end, now, id);
    } else {
      db.prepare('DELETE FROM assignments WHERE id=?').run(id);
    }
    for (const key of keys) db.prepare("UPDATE schedules SET status='draft',revision=revision+1 WHERE week_start=?").run(key);
    const result = assignment(id) ?? null;
    const verb = { create: 'created', change: 'updated', remove: 'removed' }[action];
    audit(user, 'assignment.' + verb, id, { before, after: result, weekStarts: [...keys] }, source);
    return { assignment: result, scheduleStatus: 'draft' };
  }

  function mutate(user, action, input, id) {
    return transaction(db, () => {
      const current = action === 'create' ? null : assignment(id);
      if (current && current.version !== input.version) fail(409, 'El turno cambió. Actualiza la semana e inténtalo de nuevo.');
      return apply(user, calculate(user, action, input, id));
    });
  }

  function publish(user, key, revision) {
    requireOwner(user);
    validWeek(key);
    return transaction(db, () => {
      const state = week(key);
      if (revision !== undefined && state.revision !== revision) fail(409, 'La semana cambió. Revísala antes de publicar.');
      if (state.status === 'published') return { weekStart: key, status: 'published' };
      ensureWeek(key);
      db.prepare('DELETE FROM published_assignments WHERE week_start=?').run(key);
      db.prepare('INSERT INTO published_assignments SELECT id,week_start,employee_id,work_date,shift_type,starts_at,ends_at FROM assignments WHERE week_start=?').run(key);
      db.prepare("UPDATE schedules SET status='published',published_at=?,revision=revision+1 WHERE week_start=?")
        .run(new Date().toISOString(), key);
      audit(user, 'schedule.published', null, { weekStart: key });
      return { weekStart: key, status: 'published' };
    });
  }

  function saveEmployee(user, input, id = randomUUID()) {
    requireOwner(user);
    return transaction(db, () => {
      const before = db.prepare('SELECT * FROM employees WHERE id=?').get(id);
      const name = input.name ?? before?.name;
      const role = input.role ?? before?.role;
      if (typeof name !== 'string' || !name.trim() || name.length > 80 ||
          typeof role !== 'string' || !role.trim() || role.length > 60 ||
          (input.active !== undefined && typeof input.active !== 'boolean')) {
        fail(400, 'Escribe un nombre y un cargo válidos.');
      }
      const active = input.active === undefined ? (before?.active ?? 1) : Number(input.active);
      const initials = name.trim().split(/\s+/).slice(0, 2).map((part) => [...part][0].toUpperCase()).join('');
      db.prepare(`INSERT INTO employees(id,name,role,initials,color,active) VALUES(?,?,?,?,'sage',?)
        ON CONFLICT(id) DO UPDATE SET name=excluded.name,role=excluded.role,initials=excluded.initials,active=excluded.active`)
        .run(id, name.trim(), role.trim(), initials, active);
      db.prepare('UPDATE users SET name=? WHERE employee_id=?').run(name.trim(), id);
      if (!active) {
        for (const table of ['sessions', 'grants', 'bot_identities']) {
          db.prepare('DELETE FROM ' + table + ' WHERE user_id IN (SELECT id FROM users WHERE employee_id=?)').run(id);
        }
      }
      const employee = db.prepare('SELECT * FROM employees WHERE id=?').get(id);
      audit(user, before ? 'employee.updated' : 'employee.created', null, { before, after: employee });
      return employee;
    });
  }

  return { week, team, activeTeam, audit, schedule, readRows, assignment, calculate, apply, mutate, publish, saveEmployee };
}

export function seedDemo(db, service) {
  const people = [
    ['emp-laura', 'Laura Torres', 'Panadería', 'LT', 'coral'],
    ['emp-carlos', 'Carlos Ramírez', 'Barra', 'CR', 'blue'],
    ['emp-pedro', 'Pedro Salas', 'Caja', 'PS', 'sage'],
    ['emp-valentina', 'Valentina Ruiz', 'Panadería', 'VR', 'plum']
  ];
  const owner = { id: 'user-owner', role: 'owner' };
  const weekStart = monday(today());
  transaction(db, () => {
    if (db.prepare("SELECT 1 FROM migrations WHERE id='demo-seed'").get()) return;
    db.prepare("INSERT OR IGNORE INTO users(id,name,role) VALUES(?, 'María · Administración','owner')").run(owner.id);
    for (const person of people) {
      db.prepare('INSERT OR IGNORE INTO employees(id,name,role,initials,color) VALUES(?,?,?,?,?)').run(...person);
      db.prepare("INSERT OR IGNORE INTO users(id,name,role,employee_id) VALUES(?,?,'employee',?)").run('user-' + person[0], person[1], person[0]);
    }
    if (!db.prepare('SELECT 1 FROM schedules WHERE week_start=?').get(weekStart)) {
      const shifts = [
        ['emp-laura', 0, 'manana'], ['emp-carlos', 0, 'tarde'], ['emp-pedro', 1, 'manana'], ['emp-valentina', 2, 'refuerzo'],
        ['emp-laura', 3, 'tarde'], ['emp-carlos', 4, 'manana'], ['emp-pedro', 5, 'refuerzo'], ['emp-valentina', 6, 'manana']
      ];
      for (const [employeeId, offset, shiftType] of shifts) {
        const operation = service.calculate(owner, 'create', { employeeId, date: addDays(weekStart, offset), shiftType });
        service.apply(owner, operation, 'seed');
      }
    }
    db.prepare("INSERT INTO migrations VALUES ('demo-seed')").run();
  });
}
