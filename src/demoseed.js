// Day 35: dummy data so the dashboard can be explored on a demo server. Fictional only (example.org donors,
// the fictional demo client "Hope Relief Foundation"). Runs on boot when DEMO_SEED=1 and the chat log is empty,
// or by hand: `DATA_DIR=... node src/demoseed.js`. Never use on a real client's server.
import { existsSync, appendFileSync, mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { insertOne } from './store.js';

const FIRST = ['Amina', 'James', 'Sofia', 'Omar', 'Grace', 'Daniel', 'Leila', 'Noah', 'Fatima', 'Ethan', 'Maya', 'Yusuf', 'Hannah', 'Ali', 'Chloe', 'Samuel'];
const LAST = ['Rahman', 'Carter', 'Nguyen', 'Haddad', 'Okafor', 'Silva', 'Khan', 'Murphy', 'Ibrahim', 'Lopez', 'Bennett', 'Ahmed'];
const TZ = ['America/New_York', 'America/Chicago', 'America/Los_Angeles', 'America/Toronto', 'Europe/London', 'America/Denver', 'Asia/Dubai', 'Australia/Sydney'];
const KB = ['receipt', 'recurring_change', 'history', 'update_details', 'tax', 'where_money', 'volunteer', 'zakat', 'payment_failed', 'unsubscribe', 'about', 'gift_status'];
const CATS = [['human', 'medium'], ['refund_dispute', 'high'], ['receipt_error', 'medium'], ['major_gift', 'high'], ['offline_gift', 'medium'], ['portal_access', 'high'], ['complaint', 'high'], ['designation', 'medium']];

export function seedDemo({ dataDir = process.env.DATA_DIR, client = 'demo', days = 30, now = new Date(), seed = 7 } = {}) {
  let x = seed; const rnd = () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648); const pick = a => a[Math.floor(rnd() * a.length)];
  mkdirSync(dataDir, { recursive: true });
  const log = join(dataDir, 'chat-log.jsonl'); if (existsSync(log) && statSync(log).size > 0) return { skipped: true };
  const zone = n => { const r = n.toLocaleString('en-US', { timeZone: TZ[0] }); return r; };
  let chats = 0, tickets = 0, n = 1000;
  for (let d = days - 1; d >= 0; d--) {
    const weekday = new Date(now - d * 864e5).getUTCDay(), count = Math.round((weekday === 0 || weekday === 6 ? 6 : 12) + rnd() * 10 + (days - d) * 0.25);
    for (let i = 0; i < count; i++) {
      // busier 10am-2pm and 7-9pm New York time (UTC-5)
      const hourLocal = pick([9, 10, 10, 11, 11, 12, 12, 13, 13, 14, 15, 16, 17, 19, 19, 20, 20, 21, 8, 22]);
      const at = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - d, hourLocal + 5, Math.floor(rnd() * 60)));
      if (at > now) continue;
      const sid = 'demo-' + (n++), region = (() => { const z = pick(TZ); const [a, ...r] = z.split('/'); return `${a} · ${r.join('/').replace(/_/g, ' ')}`; })();
      const turns = 1 + Math.floor(rnd() * 3); let t = at.getTime();
      const row = o => appendFileSync(log, JSON.stringify({ at: new Date(t += 40e3).toISOString(), client, sid, region, ...o }) + '\n');
      const r = rnd();
      if (r < 0.16) { // donor asked for a person -> ticket
        const [category, priority] = pick(CATS), fn = pick(FIRST), ln = pick(LAST);
        row({ type: 'answer', intent: pick(KB), kb: pick(KB), unmatched: false });
        row({ type: 'escalate', intent: category, unmatched: false });
        const created = new Date(t += 90e3), id = 'DC-' + (100000 + n);
        const ageDays = (now - created) / 864e5, status = ageDays > 3 ? (rnd() < 0.9 ? 'closed' : 'open') : (rnd() < 0.4 ? 'closed' : 'open');
        const due = new Date(created.getTime() + (priority === 'high' ? 1 : 2) * 864e5);
        insertOne(dataDir, { id, client_id: client, category, priority, status, identity: 'unverified', name: `${fn} ${ln}`, email: `${fn}.${ln}`.toLowerCase() + '@example.org',
          details: 'Sample request (demo data).', transcript: [{ role: 'donor', text: 'Sample conversation (demo data).' }], summary: `Sample ${category.replace(/_/g, ' ')} request (demo data).`,
          created_at: created.toISOString(), due_at: due.toISOString(), assignee: 'donorcare@hoperelief.example.org', reminded: false, breached: status === 'open' && due < now,
          ...(status === 'closed' ? { closed_at: new Date(Math.min(now, created.getTime() + rnd() * 864e5 * 1.5)).toISOString() } : {}), demo: true });
        row({ type: 'ticket', id, category, duplicate: false }); tickets++;
        if (status === 'closed' && rnd() < 0.6) row({ type: 'csat', id, resolved: rnd() < 0.85 });
      } else if (r < 0.22) {
        row({ type: 'answer', unmatched: true, q: pick(['do you have a gala this year', 'can I sponsor a child', 'is there a payroll giving option', 'where is your office']) });
        row({ type: 'answer', intent: pick(KB), kb: pick(KB), unmatched: false });
      } else if (r < 0.225) {
        row({ type: 'crisis', intent: 'crisis', unmatched: false });
      } else for (let k = 0; k < turns; k++) { const kb = pick(KB); row({ type: k === 0 && rnd() < 0.3 ? 'question' : 'answer', intent: kb, kb, unmatched: false }); }
      if (rnd() < 0.2) appendFileSync(log, JSON.stringify({ at: new Date(t + 5e3).toISOString(), type: 'feedback', sid, helpful: rnd() < 0.85, client }) + '\n');
      chats++;
    }
  }
  return { ok: true, chats, tickets };
}
if (process.argv[1] && process.argv[1].endsWith('demoseed.js')) console.log(seedDemo());
