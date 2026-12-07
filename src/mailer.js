// Drains data/outbox.jsonl to an email webhook (n8n, Make, or any Gmail/SMTP relay).
// Each message is POSTed as JSON {to, from, subject, body}. Sent ones move to outbox-sent.jsonl.
import { readFileSync, writeFileSync, appendFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gmailConfig, sendViaGmail } from './setup.js';

const DATA = () => process.env.DATA_DIR || join(dirname(fileURLToPath(import.meta.url)), '..', 'data');

// No webhook but Gmail connected in /admin/setup (or GMAIL_* env) -> send through Gmail instead.
export async function drainOutbox({ webhook = process.env.EMAIL_WEBHOOK_URL, fetchImpl = fetch } = {}) {
  const box = join(DATA(), 'outbox.jsonl');
  const gmail = !webhook && gmailConfig();
  if ((!webhook && !gmail) || !existsSync(box)) return { sent: 0, failed: 0, queued: existsSync(box) ? readFileSync(box, 'utf8').trim().split('\n').filter(Boolean).length : 0 };
  const lines = readFileSync(box, 'utf8').trim().split('\n').filter(Boolean);
  const keep = []; let sent = 0, failed = 0;
  for (const l of lines) {
    const m = JSON.parse(l);
    try {
      if (gmail) await sendViaGmail(m, { fetchImpl });
      else { const r = await fetchImpl(webhook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(m) });
        if (!r.ok) throw new Error('status ' + r.status); }
      appendFileSync(join(DATA(), 'outbox-sent.jsonl'), JSON.stringify({ ...m, sent_at: new Date().toISOString() }) + '\n'); sent++;
    } catch (e) {
      m.attempts = (m.attempts || 0) + 1; m.last_error = String(e.message || e);
      if (m.attempts < 5) keep.push(JSON.stringify(m)); else appendFileSync(join(DATA(), 'outbox-dead.jsonl'), JSON.stringify(m) + '\n');
      failed++;
    }
  }
  writeFileSync(box, keep.length ? keep.join('\n') + '\n' : '');
  return { sent, failed, queued: keep.length };
}
