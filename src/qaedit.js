// QA set editor (Day 9): Aeon adds a QA question (from an unanswered question, a KB draft or a ticket) to
// config/qa/<client>.json. Rules:
//   - row must be [message, type, expected]: type 'answer' (expected = link key in the client's link library),
//     'escalate' (expected = escalation category) or 'crisis' (expected = 'crisis');
//   - the bot must already pass it with the live config (the QA set guards known-good behaviour; a failing row
//     would block every future approval). Fix the KB first, then add the question;
//   - no duplicates (case/space-insensitive); card numbers are redacted;
//   - the current file is backed up to config/qa/backups/<client>-<time>.json and written atomically.
import { readFileSync, writeFileSync, mkdirSync, renameSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { redact, TRIGGERS } from './engine.js';
import { qaDir, qaSetFor, validQaRows, runQa } from './qa.js';
import { loadTickets } from './tickets.js';

export const QA_CATEGORIES = [...new Set([...TRIGGERS.map(t => t.cat), 'offline_gift', 'unresolved'])];
const norm = s => String(s).toLowerCase().replace(/\s+/g, ' ').trim();

// Message from a ticket: the first donor line of the transcript (already redacted when stored).
export function ticketQuestion(ticket_id) {
  const t = loadTickets().find(x => x.id === ticket_id);
  return t ? (t.transcript.find(m => ['donor','user','visitor'].includes(m.role))?.text || t.details || '') : null;
}

export async function listQa(client_id) { return await qaSetFor(client_id); }

export async function addQaQuestion(client, { message, type, expect, ticket_id } = {}, { by = 'aeon', now = new Date() } = {}) {
  if (!client) return { error: 'unknown_client' };
  let msg = message;
  if (!msg && ticket_id) { msg = ticketQuestion(ticket_id); if (msg == null) return { error: 'ticket_not_found' }; }
  msg = redact(String(msg || '').trim()).slice(0, 300);
  if (!msg) return { error: 'message_required' };
  const exp = String(expect ?? '').trim();
  const row = [msg, String(type || ''), exp];
  if (!['answer', 'escalate', 'crisis'].includes(row[1]) || !validQaRows([row]).length) return { error: 'bad_type', allowed: ['answer', 'escalate', 'crisis'] };
  if (row[1] === 'answer' && !client.links[exp]) return { error: 'unknown_link', allowed: Object.keys(client.links) };
  if ((row[1] === 'escalate' || row[1] === 'crisis') && !QA_CATEGORIES.includes(exp)) return { error: 'unknown_category', allowed: QA_CATEGORIES };
  if (row[1] === 'crisis' && exp !== 'crisis') return { error: 'unknown_category', allowed: ['crisis'] };

  const current = await qaSetFor(client.client_id);
  if (current.some(r => norm(r[0]) === norm(msg))) return { error: 'duplicate' };
  const check = await runQa(client, [row]);
  if (check.fails.length) return { error: 'bot_fails_it', problems: check.fails, hint: 'Fix the KB (edit or approve a draft) first, then add the question.' };

  const next = [...current, row];
  const backup = writeQa(client.client_id, next, now);
  return { ok: true, row, total: next.length, backup, by: String(by).slice(0, 80) };
}

// Backup the current file (if any) then write rows atomically. Returns the backup path or null.
function writeQa(client_id, rows, now) {
  const dir = qaDir(); mkdirSync(join(dir, 'backups'), { recursive: true });
  const file = join(dir, `${client_id}.json`);
  let backup = null;
  if (existsSync(file)) {
    const stamp = now.toISOString().replace(/[:.]/g, '-');
    backup = join(dir, 'backups', `${client_id}-${stamp}.json`); let n = 2;
    while (existsSync(backup)) backup = join(dir, 'backups', `${client_id}-${stamp}-${n++}.json`);
    writeFileSync(backup, readFileSync(file));
  }
  const tmp = file + '.tmp';
  writeFileSync(tmp, '[\n' + rows.map(r => '  ' + JSON.stringify(r)).join(',\n') + '\n]\n'); renameSync(tmp, file);
  return backup;
}

// Day 10: remove a QA question (matched case/space-insensitively). Backed up like an add.
export async function removeQaQuestion(client, { message } = {}, { by = 'aeon', now = new Date() } = {}) {
  if (!client) return { error: 'unknown_client' };
  const current = await qaSetFor(client.client_id);
  const i = current.findIndex(r => norm(r[0]) === norm(message || ''));
  if (i < 0) return { error: 'not_found' };
  const removed = current[i], next = current.filter((_, j) => j !== i);
  const backup = writeQa(client.client_id, next, now);
  return { ok: true, removed, total: next.length, backup, by: String(by).slice(0, 80) };
}

// Day 10: replace a QA question with a new row. The new row must pass the same checks as an add
// (valid type/expect, bot passes it, not a duplicate of another row). Nothing is written if it fails.
export async function replaceQaQuestion(client, { old_message, message, type, expect } = {}, { by = 'aeon', now = new Date() } = {}) {
  if (!client) return { error: 'unknown_client' };
  const current = await qaSetFor(client.client_id);
  const i = current.findIndex(r => norm(r[0]) === norm(old_message || ''));
  if (i < 0) return { error: 'not_found' };
  const msg = redact(String(message ?? current[i][0]).trim()).slice(0, 300);
  const row = [msg, String(type ?? current[i][1]), String(expect ?? current[i][2] ?? '').trim()];
  if (!msg) return { error: 'message_required' };
  if (!['answer', 'escalate', 'crisis'].includes(row[1])) return { error: 'bad_type', allowed: ['answer', 'escalate', 'crisis'] };
  if (row[1] === 'answer' && !client.links[row[2]]) return { error: 'unknown_link', allowed: Object.keys(client.links) };
  if (row[1] !== 'answer' && !QA_CATEGORIES.includes(row[2])) return { error: 'unknown_category', allowed: QA_CATEGORIES };
  if (row[1] === 'crisis' && row[2] !== 'crisis') return { error: 'unknown_category', allowed: ['crisis'] };
  if (current.some((r, j) => j !== i && norm(r[0]) === norm(msg))) return { error: 'duplicate' };
  const check = await runQa(client, [row]);
  if (check.fails.length) return { error: 'bot_fails_it', problems: check.fails };
  const next = current.slice(); const old = next[i]; next[i] = row;
  const backup = writeQa(client.client_id, next, now);
  return { ok: true, old, row, total: next.length, backup, by: String(by).slice(0, 80) };
}

// Day 10: QA history for a client: backup files (newest first) + audit rows for qa_* actions.
export function qaBackups(client_id) {
  const dir = join(qaDir(), 'backups');
  if (!/^[\w-]+$/.test(String(client_id)) || !existsSync(dir)) return [];
  return readdirSync(dir).filter(f => f.startsWith(client_id + '-') && f.endsWith('.json') && /^\d{4}-/.test(f.slice(client_id.length + 1)))
    .sort().reverse().map(name => { let rows = 0; try { rows = validQaRows(JSON.parse(readFileSync(join(dir, name), 'utf8'))).length; } catch {} return { name, rows }; });
}
