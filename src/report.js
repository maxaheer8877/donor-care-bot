// Weekly report from data/chat-log.jsonl.
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const DATA = () => process.env.DATA_DIR || join(dirname(fileURLToPath(import.meta.url)), '..', 'data');

export function weeklyReport(client_id, { since = new Date(Date.now() - 7 * 864e5), rows } = {}) {
  if (!rows) { const f = join(DATA(), 'chat-log.jsonl'); rows = existsSync(f) ? readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : []; }
  rows = rows.filter(r => (!r.client || r.client === client_id) && new Date(r.at) >= since);
  const chats = rows.filter(r => ['answer', 'question', 'escalate', 'crisis'].includes(r.type));
  const sessions = new Set(chats.map(r => r.sid));
  const escalated = new Set(rows.filter(r => r.type === 'ticket' || r.type === 'escalate' || r.type === 'crisis').map(r => r.sid));
  const intents = {}, cats = {};
  for (const r of chats) if (r.type === 'answer' && r.intent) intents[r.intent] = (intents[r.intent] || 0) + 1;
  for (const r of rows.filter(r => r.type === 'ticket')) cats[r.category] = (cats[r.category] || 0) + 1;
  const fb = rows.filter(r => r.type === 'feedback');
  const resolved = [...sessions].filter(s => !escalated.has(s)).length;
  const top = o => Object.entries(o).sort((a, b) => b[1] - a[1]);
  return {
    conversations: sessions.size,
    resolved_without_human: resolved,
    resolution_rate: sessions.size ? Math.round(100 * resolved / sessions.size) : 0,
    tickets: rows.filter(r => r.type === 'ticket').length,
    tickets_by_category: top(cats),
    top_intents: top(intents).slice(0, 5),
    unanswered: chats.filter(r => r.unmatched || r.q).length, // first miss + second miss that escalates as 'unresolved'
    csat_replies: rows.filter(r => r.type === 'csat').length,
    csat_resolved_pct: (n => n.length ? Math.round(100 * n.filter(r => r.resolved).length / n.length) : null)(rows.filter(r => r.type === 'csat')),
    helpful_pct: fb.length ? Math.round(100 * fb.filter(f => f.helpful).length / fb.length) : null,
  };
}

export function reportText(name, r) {
  return [`*${name} donor care bot, last 7 days*`,
    `Conversations: ${r.conversations} · resolved without a human: ${r.resolution_rate}%`,
    `Tickets: ${r.tickets}${r.tickets_by_category.length ? ' (' + r.tickets_by_category.map(([k, v]) => `${k} ${v}`).join(', ') + ')' : ''}`,
    `Top questions: ${r.top_intents.map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}`,
    `Unanswered questions to add to the KB: ${r.unanswered}`,
    `Rated helpful: ${r.helpful_pct ?? 'n/a'}${r.helpful_pct != null ? '%' : ''}`,
    `Donors who said their ticket was resolved: ${r.csat_replies ? `${r.csat_resolved_pct}% (${r.csat_replies} ${r.csat_replies === 1 ? 'reply' : 'replies'})` : 'no replies yet'}`].join('\n');
}

// Unanswered-question review: donor messages with no KB match (already redacted when logged), grouped, newest first.
export function unansweredQuestions(client_id, { since = new Date(Date.now() - 30 * 864e5), rows, limit = 50 } = {}) {
  if (!rows) { const f = join(DATA(), 'chat-log.jsonl'); rows = existsSync(f) ? readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : []; }
  const groups = new Map();
  for (const r of rows) {
    if (!r.q || (client_id && r.client !== client_id) || new Date(r.at) < since) continue;
    const key = r.q.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').replace(/\s+/g, ' ').trim();
    if (!key) continue;
    const g = groups.get(key) || { text: r.q, count: 0, last_at: r.at };
    g.count++; if (r.at > g.last_at) { g.last_at = r.at; g.text = r.q; }
    groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) => b.count - a.count || b.last_at.localeCompare(a.last_at)).slice(0, limit);
}
