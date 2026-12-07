import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, copyFileSync, readFileSync, writeFileSync, readdirSync, cpSync, existsSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'd9-'));
const CFG = mkdtempSync(join(tmpdir(), 'd9cfg-'));
for (const f of ['demo.json', 'riverbend.json']) copyFileSync(join(ROOT, 'config/clients', f), join(CFG, f));
const QAD = mkdtempSync(join(tmpdir(), 'd9qa-')); cpSync(join(ROOT, 'config/qa'), QAD, { recursive: true });
process.env.CLIENTS_DIR = CFG; process.env.QA_DIR = QAD; // edits write to temp copies, never the real config/QA files
process.env.ADMIN_KEY = 'admin-test'; process.env.DCM_PASSWORD = 'test-pass'; delete process.env.CSAT_WEBHOOK_SECRET;
const { loadClients, handleMessage } = await import('../src/engine.js');
const { audit, readAudit } = await import('../src/audit.js');
const { addQaQuestion, QA_CATEGORIES } = await import('../src/qaedit.js');
const { qaSetFor, runQa } = await import('../src/qa.js');
const { createDraft } = await import('../src/kbdraft.js');
const T = await import('../src/tickets.js');
const { route, clients, publicConfig } = await import('../src/server.js');
const c = () => loadClients();

// ---- 1. QA set editor ----
test('QA editor: validates, requires the bot to pass it, dedupes, redacts, backs up, appends', async () => {
  const demo = c().demo, n0 = (await qaSetFor('demo')).length;
  assert.equal((await addQaQuestion(demo, { message: '', type: 'answer', expect: 'faq' })).error, 'message_required');
  assert.equal((await addQaQuestion(demo, { message: 'hi', type: 'question', expect: '' })).error, 'bad_type');
  assert.equal((await addQaQuestion(demo, { message: 'hi', type: 'answer', expect: 'evil' })).error, 'unknown_link');
  assert.equal((await addQaQuestion(demo, { message: 'hi', type: 'escalate', expect: 'nonsense' })).error, 'unknown_category');
  assert.equal((await addQaQuestion(demo, { message: 'hi', type: 'crisis', expect: 'human' })).error, 'unknown_category');
  assert.equal((await addQaQuestion(demo, { message: '  WHAT is your   EIN? ', type: 'answer', expect: 'faq' })).error, 'duplicate');
  // The bot doesn't know about galas yet: refused, with a hint to fix the KB first
  const f = await addQaQuestion(demo, { message: 'do you have a gala dinner?', type: 'answer', expect: 'impact' });
  assert.equal(f.error, 'bot_fails_it'); assert.match(f.hint, /Fix the KB/);
  assert.equal((await qaSetFor('demo')).length, n0); assert.ok(!existsSync(join(QAD, 'backups')) || readdirSync(join(QAD, 'backups')).length === 0);
  const ok = await addQaQuestion(demo, { message: 'can I give my zakat online? card 4111 1111 1111 1111', type: 'answer', expect: 'zakat' }, { by: 'ahmed' });
  assert.equal(ok.ok, true, JSON.stringify(ok)); assert.equal(ok.total, n0 + 1); assert.match(ok.row[0], /\[card removed\]/);
  const after = await qaSetFor('demo'); assert.equal(after.length, n0 + 1); assert.deepEqual(after.at(-1), ok.row);
  assert.equal(JSON.parse(readFileSync(ok.backup, 'utf8')).length, n0); // backup = previous file
  assert.equal((await runQa(demo, after)).pct, 100);
  assert.ok(QA_CATEGORIES.includes('offline_gift') && QA_CATEGORIES.includes('crisis'));
});
test('QA editor: question can come from a ticket (first donor message)', async () => {
  const { ticket } = await T.createTicket({ client: c().demo, category: 'refund_dispute', priority: 'high', name: 'Q', email: 'q@example.com', transcript: [{ role: 'donor', text: 'I need my money back, I was double charged' }, { role: 'bot', text: 'x' }] });
  assert.equal((await addQaQuestion(c().demo, { ticket_id: 'DC-0000000', type: 'escalate', expect: 'refund_dispute' })).error, 'ticket_not_found');
  const r = await addQaQuestion(c().demo, { ticket_id: ticket.id, type: 'escalate', expect: 'refund_dispute' });
  assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.row[0], 'I need my money back, I was double charged');
});

// ---- 2. Audit log ----
test('audit: append-only rows, newest first, client + action filters, unknown action refused, card numbers redacted', () => {
  const t0 = new Date('2026-11-12T10:00:00Z');
  audit({ who: 'ahmed', action: 'kb_edit', client: 'demo', target: 'about', detail: 'QA 100% -> 100%' }, t0);
  audit({ who: 'ayesha', action: 'ticket_close', client: 'riverbend', target: 'DC-1234567', detail: 'card 4111111111111111' }, new Date(+t0 + 1000));
  assert.throws(() => audit({ who: 'x', action: 'delete_everything' }), /unknown_audit_action/);
  const all = readAudit(); assert.equal(all[0].who, 'ayesha'); assert.match(all[0].detail, /\[card removed\]/);
  assert.deepEqual(readAudit({ client: 'demo' }).map(r => r.action).filter(a => a === 'ticket_close'), []);
  assert.equal(readAudit({ action: 'kb_edit' }).every(r => r.action === 'kb_edit'), true);
  const raw = readFileSync(join(process.env.DATA_DIR, 'audit.jsonl'), 'utf8').trim().split('\n');
  assert.equal(raw.length >= 2, true); assert.doesNotMatch(raw.join(''), /4111111111111111/);
});
test('HTTP: approve, reject, edit, restore, QA add and ticket close are all audited; QA + audit APIs need the admin key', async () => {
  const srv = createServer(route); await new Promise(r => srv.listen(0, r));
  const base = `http://localhost:${srv.address().port}`, A = { 'x-admin-key': 'admin-test', 'content-type': 'application/json' };
  const D = { authorization: 'Basic ' + Buffer.from('ayesha:test-pass').toString('base64') };
  const P = (p, b, h = A) => fetch(base + p, { method: 'POST', headers: h, body: JSON.stringify(b || {}) });
  try {
    assert.equal((await fetch(base + '/admin/api/audit')).status, 404);
    assert.equal((await fetch(base + '/admin/api/qa/demo')).status, 404);
    assert.equal((await fetch(base + '/admin/api/qa/nobody', { headers: A })).status, 404);
    const good = createDraft(c().demo, { question: 'Do you take matching gifts from employers?', answer: 'Our team can help you set up an employer matching gift.', link: 'contact', keywords: ['matching gift', 'employer match'] }).draft;
    const bad = createDraft(c().demo, { question: 'gala?', answer: 'See our impact page.', link: 'impact', keywords: ['gala'] }).draft;
    assert.equal((await P(`/admin/api/kb-drafts/${good.draft_id}/approve`, { by: 'ahmed' }).then(r => r.json())).ok, true);
    assert.equal((await P(`/admin/api/kb-drafts/${bad.draft_id}/reject`, { by: 'ahmed', reason: 'Not our event' }).then(r => r.json())).ok, true);
    assert.equal((await P('/admin/api/kb/demo/about/edit', { by: 'bilal', answer: 'Read about who we are and what we do.' }).then(r => r.json())).ok, true);
    // QA add over HTTP, now that the approved entry answers it
    const q = await P('/admin/api/qa/demo', { by: 'ahmed', message: 'does my employer match my gift?', type: 'answer', expect: 'contact' }).then(r => r.json());
    assert.equal(q.ok, true, JSON.stringify(q));
    const qf = await P('/admin/api/qa/demo', { message: 'blorp', type: 'answer', expect: 'faq' }); assert.equal(qf.status, 400);
    const ql = await fetch(base + '/admin/api/qa/demo', { headers: A }).then(r => r.json());
    assert.equal(ql.questions.at(-1)[0], 'does my employer match my gift?'); assert.ok(ql.links.includes('contact')); assert.ok(ql.categories.includes('human'));
    const { backups } = await fetch(base + '/admin/api/backups/demo', { headers: A }).then(r => r.json());
    assert.equal((await P(`/admin/api/backups/demo/${backups[0].name}/restore`, { by: 'ahmed' }).then(r => r.json())).ok, true);
    const t1 = (await T.createTicket({ client: c().demo, category: 'human', priority: 'medium', name: 'A', email: 'a1@example.com' })).ticket;
    const t2 = (await T.createTicket({ client: c().demo, category: 'human', priority: 'medium', name: 'B', email: 'b1@example.com' })).ticket;
    assert.equal((await fetch(base + '/dcm/api/close/' + t1.id, { method: 'POST', headers: D })).status, 200);
    assert.equal((await P('/admin/close/' + t2.id, {})).status, 200);
    const { entries } = await fetch(base + '/admin/api/audit?client=demo', { headers: A }).then(r => r.json());
    const acts = entries.map(e => e.action);
    for (const a of ['kb_approve', 'kb_reject', 'kb_edit', 'qa_add', 'kb_restore', 'ticket_close']) assert.ok(acts.includes(a), a);
    assert.equal(entries.find(e => e.action === 'kb_edit').who, 'bilal');
    assert.equal(entries.find(e => e.action === 'ticket_close' && e.target === t1.id).who, 'ayesha');
    assert.match(entries.find(e => e.action === 'kb_reject').detail, /Not our event/);
    assert.equal(acts.filter(a => a === 'qa_add').length, 1); // failed QA add not audited
    const only = await fetch(base + '/admin/api/audit?action=ticket_close', { headers: A }).then(r => r.json());
    assert.ok(only.entries.length >= 2 && only.entries.every(e => e.action === 'ticket_close'));
    const page = await fetch(base + '/admin/kb').then(r => r.text());
    assert.match(page, /Audit log/); assert.match(page, /QA questions/); assert.match(page, /Use as QA question/);
  } finally { srv.close(); srv.closeAllConnections?.(); }
});

// ---- 3. Second (fictional) client: multi-client isolation ----
test('multi-client: riverbend loads with its own links, KB, QA set (100%), hours and no Arabic', async () => {
  const r = c().riverbend; assert.equal(r.org_name, 'Riverbend Community Pantry');
  assert.deepEqual(publicConfig(r).languages, ['en']); assert.equal(publicConfig(r).dcm, undefined);
  const qa = await qaSetFor('riverbend'); assert.ok(qa.length >= 15);
  assert.equal((await runQa(r, qa)).pct, 100);
  // Every link a riverbend reply can produce stays on riverbend's whitelist, never the demo's
  for (const [q] of qa) { const x = await handleMessage({ text: q, client: r, state: {} }); for (const l of x.links || []) assert.match(new URL(l.url).hostname, /riverbend\.example\.net$/, q); }
  const zk = await handleMessage({ text: 'Can I pay my zakat here?', client: r, state: {} }); assert.equal(zk.unmatched, true); // demo-only KB entry
  const mg = await handleMessage({ text: 'I want to give $3,000', client: r, state: {} }); assert.equal(mg.category, 'major_gift'); // own threshold (2500)
  assert.equal((await handleMessage({ text: 'I want to give $3,000', client: c().demo, state: {} })).category, undefined);
});
test('multi-client over HTTP: config, chat, tickets to the right DCM, /dcm client filter, /demo?client=', async () => {
  const srv = createServer(route); await new Promise(r => srv.listen(0, r));
  const base = `http://localhost:${srv.address().port}`;
  const D = { authorization: 'Basic ' + Buffer.from('ayesha:test-pass').toString('base64') };
  const P = (p, b) => fetch(base + p, { method: 'POST', body: JSON.stringify(b) }).then(r => r.json());
  try {
    assert.deepEqual((await fetch(base + '/health').then(r => r.json())).clients.sort(), ['demo', 'riverbend']);
    const cfg = await fetch(base + '/api/config/riverbend').then(r => r.json()); assert.equal(cfg.bot_name, 'Sam'); assert.equal(cfg.position, 'bottom-left');
    const a = await P('/api/chat', { client_id: 'riverbend', text: 'where do I drop off canned food' });
    assert.equal(a.links[0].url, 'https://riverbend.example.net/drop-off');
    const e = await P('/api/chat', { client_id: 'riverbend', text: 'I want a refund' });
    const tk = await P('/api/escalate', { client_id: 'riverbend', session_id: e.session_id, name: 'Rae', email: 'rae@example.com' });
    assert.ok(tk.ok); assert.match(tk.text, /DC-\d+/);
    const d = await P('/api/chat', { client_id: 'demo', text: 'I want a refund' });
    await P('/api/escalate', { client_id: 'demo', session_id: d.session_id, name: 'Dee', email: 'dee@example.com' });
    const t = T.loadTickets().find(x => x.id === tk.ticket_id);
    assert.equal(t.client_id, 'riverbend'); assert.equal(t.assignee, 'donors@riverbend.example.net');
    // SLA in riverbend's own time zone and hours: due at 4pm Chicago on a Mon-Thu
    const local = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', weekday: 'short', hour: 'numeric', hour12: false }).formatToParts(new Date(t.due_at));
    assert.equal(local.find(p => p.type === 'hour').value, '16'); assert.ok(['Mon', 'Tue', 'Wed', 'Thu'].includes(local.find(p => p.type === 'weekday').value));
    const out = readFileSync(join(process.env.DATA_DIR, 'outbox.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
    assert.ok(out.some(m => m.to === 'donors@riverbend.example.net' && m.subject.includes(tk.ticket_id)));
    assert.ok(!out.some(m => m.to === 'donorcare@hoperelief.example.org' && m.subject.includes(tk.ticket_id)));
    const rb = await fetch(base + '/dcm/api/tickets?client=riverbend', { headers: D }).then(r => r.json());
    assert.ok(rb.tickets.length >= 1 && rb.tickets.every(x => x.client_id === 'riverbend'));
    const dm = await fetch(base + '/dcm/api/tickets?client=demo', { headers: D }).then(r => r.json());
    assert.ok(dm.tickets.every(x => x.client_id === 'demo'));
    const kd = await fetch(base + '/dcm/api/kb-drafts?client=riverbend', { headers: D }).then(r => r.json());
    assert.ok(kd.links.some(l => l.key === 'food_drive')); assert.ok(!kd.links.some(l => l.key === 'zakat'));
    const html = await fetch(base + '/demo?client=riverbend').then(r => r.text());
    assert.match(html, /data-client-id="riverbend"/); assert.match(html, /Riverbend Community Pantry/);
    assert.match(await fetch(base + '/demo?client=<script>').then(r => r.text()), /data-client-id="demo"/); // unknown id -> demo
  } finally { srv.close(); srv.closeAllConnections?.(); }
});

// ---- Bug found today: .dockerignore excluded all of test/, so the Dockerfile's COPY test/qa-set.js would fail the build ----
test('Docker: .dockerignore keeps test/qa-set.js (copied by the Dockerfile) and still drops the rest of test/', () => {
  const ig = readFileSync(join(ROOT, '.dockerignore'), 'utf8').split('\n').map(s => s.trim());
  assert.ok(ig.includes('!test/qa-set.js')); assert.ok(!ig.includes('test')); assert.ok(ig.includes('test/*'));
  assert.match(readFileSync(join(ROOT, 'Dockerfile'), 'utf8'), /COPY test\/qa-set\.js/);
});
