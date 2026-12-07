// Who gets the bot's emails, editable in /admin/dashboard (no config edit, survives deploys):
// Donor Care Manager (tickets, alerts, donor confirmations "from") and Backup Manager (SLA breaches, guard alerts).
// Stored in DATA_DIR/settings/<client>.json next to the dashboard settings; empty = the client config value.
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const DATA = () => process.env.DATA_DIR || join(dirname(fileURLToPath(import.meta.url)), '..', 'data');
export const EMAIL_RE = /^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$/;
export function contactOverrides(client_id) {
  const f = join(DATA(), 'settings', `${client_id}.json`);
  if (!/^[\w-]+$/.test(client_id) || !existsSync(f)) return {};
  try { const s = JSON.parse(readFileSync(f, 'utf8')); return s.contacts || {}; } catch { return {}; }
}
// Returns the client with dcm/backup replaced by the saved contacts (only valid emails are applied).
export function withContacts(client) {
  const base = client._base || { dcm: { ...client.dcm }, backup: { ...client.backup } };
  const o = contactOverrides(client.client_id);
  const c = { ...client, dcm: { ...base.dcm }, backup: { ...base.backup } };
  Object.defineProperty(c, '_base', { value: base });
  if (EMAIL_RE.test(o.dcm_email || '')) c.dcm.email = o.dcm_email;
  if (o.dcm_name) c.dcm.name = String(o.dcm_name).slice(0, 60);
  if (EMAIL_RE.test(o.backup_email || '')) c.backup.email = o.backup_email;
  if (o.backup_name) c.backup.name = String(o.backup_name).slice(0, 60);
  // Day 34: knowledge source chosen in /admin/dashboard (kb | drive folder | website), else the config value.
  if (!('_kbase' in base)) base._kbase = client.knowledge;
  const k = knowledgeOverride(client.client_id);
  c.knowledge = k ? (k.source === 'kb' ? undefined : k) : base._kbase;
  if (!c.knowledge) delete c.knowledge;
  return c;
}
// Apply saved contacts to a live client object in place (server keeps one object per client).
export function refreshContacts(client) { const n = withContacts(client); client.dcm = n.dcm; client.backup = n.backup; if (n.knowledge) client.knowledge = n.knowledge; else delete client.knowledge; if (!client._base) Object.defineProperty(client, '_base', { value: n._base }); return client; }
export function knowledgeOverride(client_id) {
  const f = join(DATA(), 'settings', `${client_id}.json`);
  if (!/^[\w-]+$/.test(client_id) || !existsSync(f)) return null;
  try { return JSON.parse(readFileSync(f, 'utf8')).knowledge || null; } catch { return null; }
}
