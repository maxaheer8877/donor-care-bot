// Admin audit log (Day 9): one append-only file, data/audit.jsonl. Every Aeon/DCM change that affects what donors
// see or what happens to a ticket is recorded: who, when, what. Lines are never rewritten (retention does not touch it).
import { appendFileSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { redact } from './engine.js';

const DATA = () => process.env.DATA_DIR || join(dirname(fileURLToPath(import.meta.url)), '..', 'data');
const FILE = () => join(DATA(), 'audit.jsonl');
export const AUDIT_ACTIONS = ['kb_approve', 'kb_reject', 'kb_edit', 'kb_restore', 'qa_add', 'qa_remove', 'qa_replace', 'ticket_close', 'settings_update', 'login', 'login_failed', 'user_add', 'user_update', 'guard_block', 'knowledge_sync', 'knowledge_reembed', 'knowledge_approve', 'knowledge_reject', 'client_setup', 'integration_update'];

export function audit({ who = 'unknown', action, client = null, target = null, detail = '' }, now = new Date()) {
  if (!AUDIT_ACTIONS.includes(action)) throw new Error('unknown_audit_action');
  const row = { at: now.toISOString(), who: String(who).slice(0, 80), action, client, target: target == null ? null : String(target).slice(0, 120), detail: redact(String(detail)).slice(0, 300) };
  appendFileSync(FILE(), JSON.stringify(row) + '\n');
  return row;
}

// Newest first. Filters: client (rows with no client are shown for every client), action, limit.
export function readAudit({ client, action, limit = 100 } = {}) {
  if (!existsSync(FILE())) return [];
  const rows = [];
  for (const l of readFileSync(FILE(), 'utf8').split('\n')) { if (!l) continue; try { rows.push(JSON.parse(l)); } catch {} }
  return rows.filter(r => (!client || !r.client || r.client === client) && (!action || r.action === action)).reverse().slice(0, Math.max(1, Math.min(500, limit)));
}
