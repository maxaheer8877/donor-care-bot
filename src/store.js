// Ticket storage. STORE=sqlite uses node:sqlite (Node 22.5+); anything else (default) uses data/tickets.json.
// If node:sqlite is unavailable (Node 20), it falls back to JSON with a warning, so the bot never stops.
// On first SQLite open, an existing tickets.json is imported and renamed tickets.json.migrated.
import { readFileSync, writeFileSync, existsSync, renameSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let sqlite = null;
try { if (process.env.STORE === 'sqlite') sqlite = require('node:sqlite'); } catch { console.warn('STORE=sqlite but node:sqlite is unavailable; using JSON file store'); }

const dbs = new Map();
function db(dir) {
  const path = join(dir, 'tickets.db');
  if (dbs.has(path)) return dbs.get(path);
  const d = new sqlite.DatabaseSync(path);
  d.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;'); // several bot instances can share one file
  d.exec(`CREATE TABLE IF NOT EXISTS tickets (id TEXT PRIMARY KEY, client_id TEXT, status TEXT, category TEXT, priority TEXT, email TEXT, due_at TEXT, created_at TEXT, data TEXT NOT NULL);
          CREATE INDEX IF NOT EXISTS t_open ON tickets(client_id, status, due_at);`);
  dbs.set(path, d);
  migrate(d, dir);
  return d;
}

export function migrate(d, dir) {
  const json = join(dir, 'tickets.json');
  if (!existsSync(json)) return 0;
  if (d.prepare('SELECT COUNT(*) AS n FROM tickets').get().n > 0) return 0;
  const rows = JSON.parse(readFileSync(json, 'utf8'));
  upsert(d, rows);
  renameSync(json, json + '.migrated');
  return rows.length;
}

function upsert(d, rows) {
  const st = d.prepare(`INSERT INTO tickets (id, client_id, status, category, priority, email, due_at, created_at, data) VALUES (?,?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET client_id=excluded.client_id, status=excluded.status, category=excluded.category, priority=excluded.priority,
    email=excluded.email, due_at=excluded.due_at, created_at=excluded.created_at, data=excluded.data`);
  d.exec('BEGIN');
  try {
    for (const t of rows) st.run(t.id, t.client_id, t.status, t.category, t.priority, (t.email || '').toLowerCase(), t.due_at, t.created_at, JSON.stringify(t));
    d.exec('COMMIT');
  } catch (e) { d.exec('ROLLBACK'); throw e; }
}

export const storeKind = () => (sqlite ? 'sqlite' : 'json');

export function readAll(dir) {
  if (sqlite) return db(dir).prepare('SELECT data FROM tickets ORDER BY created_at, id').all().map(r => JSON.parse(r.data));
  const f = join(dir, 'tickets.json');
  return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : [];
}

export function writeAll(dir, rows) {
  if (sqlite) return upsert(db(dir), rows);
  writeFileSync(join(dir, 'tickets.json'), JSON.stringify(rows, null, 2));
}

// ---- Per-ticket writes (Day 7) ----
// insertOne adds one row; updateOne re-reads ONE ticket inside a write transaction, applies fn, and writes only that row.
// fn(ticket) mutates in place; return false to skip the write. Two instances changing different (or the same) tickets
// can no longer overwrite each other, because nobody rewrites the full ticket set from a stale copy.
function rowArgs(t) { return [t.id, t.client_id, t.status, t.category, t.priority, (t.email || '').toLowerCase(), t.due_at, t.created_at, JSON.stringify(t)]; }
const UPSERT = `INSERT INTO tickets (id, client_id, status, category, priority, email, due_at, created_at, data) VALUES (?,?,?,?,?,?,?,?,?)
  ON CONFLICT(id) DO UPDATE SET client_id=excluded.client_id, status=excluded.status, category=excluded.category, priority=excluded.priority,
  email=excluded.email, due_at=excluded.due_at, created_at=excluded.created_at, data=excluded.data`;

function jsonWrite(dir, rows) { // atomic replace so a crash never leaves half a file
  const f = join(dir, 'tickets.json'), tmp = f + '.' + randomBytes(4).toString('hex') + '.tmp';
  writeFileSync(tmp, JSON.stringify(rows, null, 2)); renameSync(tmp, f);
}

export function insertOne(dir, t) {
  if (sqlite) { db(dir).prepare(UPSERT).run(...rowArgs(t)); return t; }
  const all = readAll(dir); all.push(t); jsonWrite(dir, all); return t;
}

export function updateOne(dir, id, fn) {
  if (sqlite) {
    const d = db(dir);
    d.exec('BEGIN IMMEDIATE');
    try {
      const row = d.prepare('SELECT data FROM tickets WHERE id = ?').get(id);
      if (!row) { d.exec('ROLLBACK'); return null; }
      const t = JSON.parse(row.data);
      if (fn(t) !== false) d.prepare(UPSERT).run(...rowArgs(t));
      d.exec('COMMIT'); return t;
    } catch (e) { try { d.exec('ROLLBACK'); } catch {} throw e; }
  }
  const all = readAll(dir); const t = all.find(x => x.id === id); if (!t) return null;
  if (fn(t) !== false) jsonWrite(dir, all);
  return t;
}
