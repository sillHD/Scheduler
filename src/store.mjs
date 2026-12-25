import { DatabaseSync } from 'node:sqlite';

export function openStore(path) {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  transaction(db, () => {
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

      CREATE TABLE IF NOT EXISTS migrations (id TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS published_assignments (
        id TEXT PRIMARY KEY, week_start TEXT NOT NULL REFERENCES schedules(week_start),
        employee_id TEXT NOT NULL REFERENCES employees(id), work_date TEXT NOT NULL,
        shift_type TEXT NOT NULL, starts_at TEXT NOT NULL, ends_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS published_employee ON published_assignments(employee_id, work_date, starts_at);
      CREATE TABLE IF NOT EXISTS credentials (
        user_id TEXT PRIMARY KEY REFERENCES users(id), login TEXT UNIQUE NOT NULL, password_hash TEXT
      );
      CREATE TABLE IF NOT EXISTS grants (
        token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), kind TEXT NOT NULL, expires_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS bot_identities (
        provider TEXT NOT NULL, sender TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES users(id),
        PRIMARY KEY(provider, sender), UNIQUE(provider, user_id)
      );
      CREATE TABLE IF NOT EXISTS conversations (
        scope TEXT PRIMARY KEY, history TEXT NOT NULL, expires_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS confirmations (
        id TEXT PRIMARY KEY, scope TEXT NOT NULL, actor TEXT NOT NULL, operation TEXT NOT NULL,
        expires_at INTEGER NOT NULL, result TEXT
      );
      CREATE TABLE IF NOT EXISTS whatsapp_deliveries (
        id TEXT PRIMARY KEY, reply TEXT NOT NULL, sent INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS message_receipts (
        scope TEXT NOT NULL, message_id TEXT NOT NULL, response TEXT NOT NULL, created_at INTEGER NOT NULL,
        PRIMARY KEY(scope, message_id)
      );
    `);
    if (db.prepare("SELECT 1 FROM migrations WHERE id='scheduling-v2'").get()) return;
    db.exec(`
      ALTER TABLE schedules ADD COLUMN revision INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE assignments ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
      INSERT INTO published_assignments
        SELECT a.id,a.week_start,a.employee_id,a.work_date,a.shift_type,a.starts_at,a.ends_at
        FROM assignments a JOIN schedules s ON s.week_start=a.week_start WHERE s.status='published';
      INSERT INTO migrations VALUES ('scheduling-v2');
    `);
  });
  return db;
}

export function transaction(db, work) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
