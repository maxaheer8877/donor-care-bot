// Weekly report to Slack. SLACK_REPORT_WEBHOOK_URL (or the n8n "weekly report" workflow) receives {text}.
// No webhook set: the message is written to data/slack-outbox.jsonl so nothing is lost and it can be checked locally.
import { appendFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { weeklyReport, reportText } from './report.js';

const DATA = () => process.env.DATA_DIR || join(dirname(fileURLToPath(import.meta.url)), '..', 'data');

export async function postWeeklyReport(client, { webhook = process.env.SLACK_REPORT_WEBHOOK_URL, fetchImpl = fetch, rows } = {}) {
  const r = weeklyReport(client.client_id, rows ? { rows } : {});
  const text = reportText(client.org_name, r);
  if (!webhook) { appendFileSync(join(DATA(), 'slack-outbox.jsonl'), JSON.stringify({ at: new Date().toISOString(), client: client.client_id, text }) + '\n'); return { delivered: false, fallback: 'file', text }; }
  const res = await fetchImpl(webhook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }) });
  if (!res.ok) { appendFileSync(join(DATA(), 'slack-outbox.jsonl'), JSON.stringify({ at: new Date().toISOString(), client: client.client_id, text, error: 'status ' + res.status }) + '\n'); return { delivered: false, fallback: 'file', status: res.status, text }; }
  return { delivered: true, text };
}
