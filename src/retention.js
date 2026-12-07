// Data retention: drops chat-log rows older than the client's retention window.
// Per client: config field `retention_days`; otherwise env CHAT_LOG_RETENTION_DAYS; default 90 days.
// Tickets are NOT purged here (they are the DCM's record); only the chat log.
import { readFileSync, writeFileSync, existsSync, renameSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const DATA = () => process.env.DATA_DIR || join(dirname(fileURLToPath(import.meta.url)), '..', 'data');
export const retentionDays = client => Number(client?.retention_days) || Number(process.env.CHAT_LOG_RETENTION_DAYS) || 90;

export function purgeChatLog(clients = {}, now = new Date()) {
  const f = join(DATA(), 'chat-log.jsonl');
  if (!existsSync(f)) return { kept: 0, removed: 0 };
  const lines = readFileSync(f, 'utf8').split('\n').filter(Boolean);
  const keep = []; let removed = 0;
  for (const l of lines) {
    let r; try { r = JSON.parse(l); } catch { removed++; continue; } // corrupt line: drop it
    const days = retentionDays(clients[r.client]);
    if (now.getTime() - Date.parse(r.at) > days * 864e5) removed++; else keep.push(l);
  }
  if (removed) { const tmp = f + '.tmp'; writeFileSync(tmp, keep.length ? keep.join('\n') + '\n' : ''); renameSync(tmp, f); }
  return { kept: keep.length, removed };
}
