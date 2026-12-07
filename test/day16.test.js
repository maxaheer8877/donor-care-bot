import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'd16-'));
process.env.ADMIN_KEY = 'admin-test';
const D = process.env.DATA_DIR;
const { loadClients } = await import('../src/engine.js');
const DB = await import('../src/dashboard.js');
const T = await import('../src/tickets.js');
const { route } = await import('../src/server.js');
const c = loadClients().demo; // America/New_York
const outbox = () => existsSync(join(D, 'outbox.jsonl')) ? readFileSync(join(D, 'outbox.jsonl'), 'utf8').trim().split('\n').map(JSON.parse) : [];

test('region: CDN country header wins, else browser time zone, junk ignored', () => {
  assert.equal(DB.regionOf({ 'cf-ipcountry': 'PK' }, 'Asia/Karachi'), 'PK');
  assert.equal(DB.regionOf({}, 'America/New_York'), 'America · New York');
  assert.equal(DB.regionOf({}, '<script>'), null); assert.equal(DB.regionOf({ 'cf-ipcountry': 'XX' }, ''), null);
});

test('dashboard: date filter in client time zone, peak hour, regions, contacts, pending', () => {
  const rows = [
    { at: '2026-11-10T14:05:00Z', client: 'demo', sid: 'a', type: 'answer', region: 'America · New York' }, // 9am ET
    { at: '2026-11-10T14:06:00Z', client: 'demo', sid: 'a', type: 'answer', region: 'America · New York' }, // same chat
    { at: '2026-11-10T14:30:00Z', client: 'demo', sid: 'b', type: 'escalate', region: 'Europe · London' },
    { at: '2026-11-11T03:00:00Z', client: 'demo', sid: 'c', type: 'answer' }, // 10pm ET on Nov 10
    { at: '2026-11-12T15:00:00Z', client: 'demo', sid: 'd', type: 'answer' }, // outside range
    { at: '2026-11-10T15:00:00Z', client: 'other', sid: 'x', type: 'answer' },
  ];
  const tickets = [
    { id: 'DC-1', client_id: 'demo', email: 'amina@example.com', name: 'Amina', created_at: '2026-11-10T14:31:00Z', due_at: '2026-11-11T22:00:00Z', status: 'open', category: 'refund_dispute', priority: 'high', assignee: 'dcm' },
    { id: 'DC-2', client_id: 'demo', email: 'omar@example.com', name: 'Omar', created_at: '2026-11-01T10:00:00Z', due_at: '2026-11-03T22:00:00Z', status: 'open', category: 'human', priority: 'medium', assignee: 'dcm' },
    { id: 'DC-3', client_id: 'demo', email: 'z@example.com', created_at: '2026-11-10T16:00:00Z', due_at: '2026-11-12T22:00:00Z', status: 'closed', category: 'human', priority: 'medium' },
  ];
  const d = DB.dashboard(c, { from: '2026-11-10', to: '2026-11-10', now: new Date('2026-11-12T12:00:00Z'), rows, tickets });
  assert.equal(d.summary.conversations, 3); assert.equal(d.summary.messages, 4); assert.equal(d.summary.resolved_by_bot_pct, 67);
  assert.equal(d.hours[9], 2); assert.equal(d.hours[22], 1); assert.equal(d.summary.peak_hour, 9);
  assert.deepEqual(d.regions, [{ region: 'America · New York', n: 1 }, { region: 'Europe · London', n: 1 }, { region: 'Unknown', n: 1 }]);
  assert.deepEqual(d.contacts.map(x => x.email), ['z@example.com', 'amina@example.com']); assert.equal(d.summary.unique_donors, 2);
  assert.deepEqual(d.pending.map(p => [p.id, p.overdue]), [['DC-2', true], ['DC-1', true]]); // pending ignores the date filter
  assert.deepEqual(d.days, [{ day: '2026-11-10', n: 3 }]);
  const wk = DB.dashboard(c, { now: new Date('2026-11-12T12:00:00Z'), rows, tickets });
  assert.equal(wk.from, '2026-11-06'); assert.equal(wk.to, '2026-11-12'); assert.equal(wk.days.length, 7); assert.equal(wk.summary.conversations, 4);
  const sw = DB.dashboard(c, { from: '2026-11-12', to: '2026-11-10', rows, tickets }); assert.equal(sw.from, '2026-11-10'); // swapped dates fixed
});

test('settings: validates emails, rep emails drive DCM alerts, default falls back to config', async () => {
  assert.deepEqual(DB.repEmails(c), [c.dcm.email]);
  assert.equal(DB.saveSettings('demo', { rep_emails: 'ok@x.org, not-an-email' }).error, 'invalid_email');
  assert.equal(DB.saveSettings('demo', { report_hour: 25 }).error, 'invalid_hour');
  const r = DB.saveSettings('demo', { rep_emails: 'Ayesha@HopeRelief.example.org; omar@hoperelief.example.org ayesha@hoperelief.example.org', report_emails: ['ed@hoperelief.example.org'], report_hour: 7 });
  assert.deepEqual(r.settings.rep_emails, ['ayesha@hoperelief.example.org', 'omar@hoperelief.example.org']);
  await T.createTicket({ client: c, category: 'human', priority: 'medium', name: 'Sara', email: 'sara@example.com' });
  const to = outbox().filter(m => /^New ticket/.test(m.subject)).map(m => m.to);
  assert.deepEqual(to, ['ayesha@hoperelief.example.org', 'omar@hoperelief.example.org']);
  DB.saveSettings('demo', { rep_emails: '' }); assert.deepEqual(DB.repEmails(c), [c.dcm.email]);
});

test('daily report: sent once per local day at report_hour, to each recipient', () => {
  writeFileSync(join(D, 'chat-log.jsonl'), JSON.stringify({ at: '2026-11-15T15:00:00Z', client: 'demo', sid: 's1', type: 'answer', region: 'America · Chicago' }) + '\n');
  DB.saveSettings('demo', { report_emails: 'ed@hoperelief.example.org, board@hoperelief.example.org', report_hour: 8 });
  const before = outbox().length;
  assert.deepEqual(DB.dailyReportTick({ demo: c }, new Date('2026-11-16T12:00:00Z')), []); // 7am ET: too early
  assert.deepEqual(DB.dailyReportTick({ demo: c }, new Date('2026-11-16T13:30:00Z')), [['demo', 2]]); // 8:30am ET
  assert.deepEqual(DB.dailyReportTick({ demo: c }, new Date('2026-11-16T15:00:00Z')), []); // already sent today
  const sent = outbox().slice(before);
  assert.deepEqual(sent.map(m => m.to), ['ed@hoperelief.example.org', 'board@hoperelief.example.org']);
  assert.match(sent[0].subject, /2026-11-15/); assert.match(sent[0].body, /Conversations: 1/); assert.match(sent[0].body, /America · Chicago 1/);
});

test('HTTP: dashboard + settings need an admin token; region logged from widget tz; CSV export; send-report', async () => {
  const srv = createServer(route); await new Promise(r => srv.listen(0, r));
  const base = `http://localhost:${srv.address().port}`, A = { 'x-admin-key': 'admin-test', 'content-type': 'application/json' };
  try {
    const page = await fetch(base + '/admin/dashboard').then(r => r.text()); assert.match(page, /Donor Care Dashboard/); assert.match(page, /Peak contact time/);
    assert.equal((await fetch(base + '/admin/api/dashboard/demo')).status, 404);
    assert.equal((await fetch(base + '/admin/api/settings/demo', { method: 'PUT', body: '{}' })).status, 404);
    const r1 = await fetch(base + '/api/chat', { method: 'POST', body: JSON.stringify({ client_id: 'demo', text: 'I want a refund', tz: 'Asia/Karachi' }) }).then(r => r.json());
    await fetch(base + '/api/escalate', { method: 'POST', body: JSON.stringify({ client_id: 'demo', session_id: r1.session_id, name: '=Evil', email: 'zara@example.com' }) });
    const d = await fetch(base + '/admin/api/dashboard/demo', { headers: A }).then(r => r.json());
    assert.ok(d.regions.some(x => x.region === 'Asia · Karachi')); assert.ok(d.contacts.some(x => x.email === 'zara@example.com')); assert.ok(d.pending.length >= 1); assert.ok(d.settings);
    const csv = await fetch(base + '/admin/api/dashboard/demo?format=csv', { headers: A }).then(r => r.text());
    assert.match(csv, /zara@example\.com/); assert.match(csv, /'=Evil/);
    const bad = await fetch(base + '/admin/api/settings/demo', { method: 'PUT', headers: A, body: JSON.stringify({ report_emails: 'nope' }) });
    assert.equal(bad.status, 400);
    const ok = await fetch(base + '/admin/api/settings/demo', { method: 'PUT', headers: A, body: JSON.stringify({ report_emails: 'ed@hoperelief.example.org', rep_emails: 'ayesha@hoperelief.example.org', report_hour: 9 }) }).then(r => r.json());
    assert.equal(ok.ok, true);
    const audit = await fetch(base + '/admin/api/audit?action=settings_update', { headers: A }).then(r => r.json());
    assert.equal(audit.entries[0].action, 'settings_update');
    const sr = await fetch(base + '/admin/api/dashboard/demo/send-report', { method: 'POST', headers: A }).then(r => r.json());
    assert.deepEqual([sr.ok, sr.sent], [true, 1]);
    assert.equal((await fetch(base + '/admin/api/dashboard/nope', { headers: A })).status, 404);
  } finally { srv.close(); srv.closeAllConnections?.(); }
});
