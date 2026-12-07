import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { QA } from "./qa-set.js"; const QA_LEN = QA.length;
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, copyFileSync, readFileSync, readdirSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'd7-'));
const CFG = mkdtempSync(join(tmpdir(), 'd7cfg-')); copyFileSync(join(ROOT, 'config/clients/demo.json'), join(CFG, 'demo.json'));
process.env.CLIENTS_DIR = CFG; // approve writes here, never to the real config
process.env.ADMIN_KEY = 'admin-test'; process.env.DCM_PASSWORD = 'test-pass'; delete process.env.CSAT_WEBHOOK_SECRET;
const { loadClients, handleMessage, keywordAt } = await import('../src/engine.js');
const { createDraft, listDrafts } = await import('../src/kbdraft.js');
const { approveDraft, rejectDraft } = await import('../src/kbreview.js');
const { parseAnswer, emailOf } = await import('../src/csat.js');
const T = await import('../src/tickets.js');
const { route, clients } = await import('../src/server.js');
const { weeklyReport, reportText } = await import('../src/report.js');
const c = () => loadClients().demo;

// ---- 1. KB review: approve -> live (with backup + QA), reject with reason ----
test('KB approve: QA re-run, backup written, entry live; bad keywords blocked; reject needs reason', async () => {
  const { draft } = createDraft(c(), { question: 'Can I donate my old car?', answer: 'Our team can talk you through gifts of vehicles.', link: 'contact', keywords: ['car', 'vehicle'], by: 'ayesha' });
  const before = readFileSync(join(CFG, 'demo.json'), 'utf8');
  const r = await approveDraft(draft.draft_id, { by: 'ahmed' });
  assert.equal(r.ok, true, JSON.stringify(r)); assert.ok(r.qa.after >= 95); assert.equal(r.qa.total, QA_LEN); assert.equal(r.qa.answers_source_question, true);
  assert.equal(readFileSync(r.backup, 'utf8'), before); // backup = exact old config
  const live = c(); const e = live.kb.find(k => k.id === r.draft.kb_id);
  assert.equal(e.answer, 'Our team can talk you through gifts of vehicles.'); assert.match(e._source, /approved by ahmed/);
  const a = await handleMessage({ text: 'can i donate my car', client: live, state: {} });
  assert.equal(a.kb_id, e.id); assert.equal(a.links[0].url, live.links.contact.url);
  assert.equal((await approveDraft(draft.draft_id)).error, 'not_pending'); // no double approve
  assert.equal(listDrafts().find(d => d.draft_id === draft.draft_id).status, 'approved');

  // Keywords that hijack an existing answer: QA drops, nothing written, draft stays pending
  const bad = createDraft(c(), { question: 'my card was declined buying a gala ticket', answer: 'Gala tickets are listed on our impact page.', link: 'impact', keywords: ['card was declined', 'gala'] }).draft;
  const cfgBefore = readFileSync(join(CFG, 'demo.json'), 'utf8');
  const rb = await approveDraft(bad.draft_id);
  assert.equal(rb.error, 'qa_failed'); assert.ok(rb.problems.length); assert.equal(readFileSync(join(CFG, 'demo.json'), 'utf8'), cfgBefore);
  assert.equal(listDrafts().find(d => d.draft_id === bad.draft_id).status, 'pending_review');
  assert.equal(rejectDraft(bad.draft_id, { reason: '  ' }).error, 'reason_required');
  const rj = rejectDraft(bad.draft_id, { reason: 'Hijacks the card declined answer', by: 'ahmed' });
  assert.equal(rj.draft.status, 'rejected'); assert.equal(rj.draft.reject_reason, 'Hijacks the card declined answer');
  assert.equal(readdirSync(join(CFG, 'backups')).length, 1);
});

test('HTTP: /admin/kb page + API behind ADMIN_KEY; approve is live without restart', async () => {
  const srv = createServer(route); await new Promise(r => srv.listen(0, r));
  const base = `http://localhost:${srv.address().port}`, A = { 'x-admin-key': 'admin-test', 'content-type': 'application/json' };
  try {
    const page = await fetch(base + '/admin/kb').then(r => r.text()); assert.match(page, /KB drafts: Aeon review/); assert.match(page, /Approve and go live/);
    assert.equal((await fetch(base + '/admin/api/kb-drafts')).status, 404); // no key
    const { draft } = createDraft(c(), { question: 'Do you take matching gifts from employers?', answer: 'Our team can help you set up an employer matching gift.', link: 'contact', keywords: ['matching gift', 'employer match'] });
    const miss = await fetch(base + '/api/chat', { method: 'POST', body: JSON.stringify({ client_id: 'demo', text: 'does my employer match count?' }) }).then(r => r.json());
    assert.match(miss.text, /didn't quite catch/);
    const list = await fetch(base + '/admin/api/kb-drafts', { headers: A }).then(r => r.json());
    assert.ok(list.drafts.some(d => d.draft_id === draft.draft_id));
    const ap = await fetch(base + `/admin/api/kb-drafts/${draft.draft_id}/approve`, { method: 'POST', headers: A, body: '{"by":"ahmed"}' }).then(r => r.json());
    assert.equal(ap.ok, true, JSON.stringify(ap)); assert.equal(ap.client, undefined); // config not echoed
    assert.ok(clients.demo.kb.some(k => k.id === ap.draft.kb_id));
    const hit = await fetch(base + '/api/chat', { method: 'POST', body: JSON.stringify({ client_id: 'demo', text: 'does my employer match count?' }) }).then(r => r.json());
    assert.equal(hit.text, 'Our team can help you set up an employer matching gift.');
    assert.equal((await fetch(base + '/admin/api/kb-drafts/KBD-000000/reject', { method: 'POST', headers: A, body: '{"reason":"x"}' })).status, 404);
  } finally { srv.close(); srv.closeAllConnections?.(); }
});

test('bug fix: short keywords match whole words only ("car" is not in "card"), plurals still match', () => {
  assert.equal(keywordAt('my card was declined', 'car'), -1); assert.equal(keywordAt('donate my car', 'car'), 10);
  assert.equal(keywordAt('two receipts please', 'receipt'), 4); assert.equal(keywordAt('أريد الإيصال', 'إيصال'), 7);
});

// ---- 2. Per-ticket writes: two instances sharing one SQLite file never lose updates ----
const WORKER = (ids, n, who) => `
  process.env.DATA_DIR = ${JSON.stringify(process.env.DATA_DIR + '-shared')};
  const T = await import(${JSON.stringify(join(ROOT, 'src/tickets.js'))});
  for (let i = 0; i < ${n}; i++) for (const id of ${JSON.stringify(ids)}) T.addNote(id, { by: '${who}', text: '${who} ' + i });
`;
const run = (code, extra = {}) => new Promise((ok, no) => { const p = spawn(process.execPath, ['--no-warnings', '--input-type=module', '-e', code], { env: { ...process.env, STORE: 'sqlite', ...extra } }); let e = ''; p.stderr.on('data', d => e += d); p.on('exit', c => c ? no(new Error(e)) : ok()); });
test('store: two bot instances writing the same SQLite store at once lose nothing', async () => {
  mkdirSync(process.env.DATA_DIR + '-shared', { recursive: true });
  const setup = `process.env.DATA_DIR = ${JSON.stringify(process.env.DATA_DIR + '-shared')};
    const { loadClients } = await import(${JSON.stringify(join(ROOT, 'src/engine.js'))}); const T = await import(${JSON.stringify(join(ROOT, 'src/tickets.js'))});
    const c = loadClients().demo; const ids = [];
    for (const e of ['a@x.com', 'b@x.com']) ids.push((await T.createTicket({ client: c, category: 'human', priority: 'medium', name: e, email: e })).ticket.id);
    console.log(JSON.stringify(ids));`;
  const ids = await new Promise((ok, no) => { const p = spawn(process.execPath, ['--no-warnings', '--input-type=module', '-e', setup], { env: { ...process.env, STORE: 'sqlite' } }); let o = '', e = ''; p.stdout.on('data', d => o += d); p.stderr.on('data', d => e += d); p.on('exit', c => c ? no(new Error(e)) : ok(JSON.parse(o.trim().split('\n').pop()))); });
  await Promise.all([run(WORKER(ids, 30, 'one')), run(WORKER(ids, 30, 'two')), run(WORKER([ids[1]], 30, 'three'))]);
  const check = `process.env.DATA_DIR = ${JSON.stringify(process.env.DATA_DIR + '-shared')}; const T = await import(${JSON.stringify(join(ROOT, 'src/tickets.js'))});
    console.log(JSON.stringify(T.loadTickets().map(t => t.notes.length)));`;
  const counts = await new Promise((ok, no) => { const p = spawn(process.execPath, ['--no-warnings', '--input-type=module', '-e', check], { env: { ...process.env, STORE: 'sqlite' } }); let o = ''; p.stdout.on('data', d => o += d); p.on('exit', c => c ? no() : ok(JSON.parse(o.trim()))); });
  assert.deepEqual(counts, [60, 90]); // every note from every instance kept
});
test('store: SLA sweep flags inside the per-ticket write (JSON store too)', async () => {
  const { ticket } = await T.createTicket({ client: c(), category: 'human', priority: 'medium', name: 'S', email: 's@x.com', now: new Date('2026-11-02T14:00:00Z') });
  const a1 = await T.slaSweep({ demo: c() }, new Date('2026-11-30T00:00:00Z'));
  const a2 = await T.slaSweep({ demo: c() }, new Date('2026-11-30T00:00:00Z'));
  assert.ok(a1.some(a => a[1] === ticket.id)); assert.ok(!a2.some(a => a[1] === ticket.id)); // no double breach alert
  assert.equal(T.loadTickets().find(t => t.id === ticket.id).assignee, c().backup.email);
});

// ---- 3. CSAT reply capture ----
test('CSAT: parses YES/NO from replies, ignores quoted history', () => {
  assert.equal(parseAnswer('Yes, thank you!'), 'yes'); assert.equal(parseAnswer('\n  no it is still wrong'), 'no');
  assert.equal(parseAnswer('> Reply YES or NO\nYES'), 'yes'); assert.equal(parseAnswer('Not yet'), 'no');
  assert.equal(parseAnswer('who is this?'), 'unclear'); assert.equal(parseAnswer(''), 'unclear');
  assert.equal(emailOf('Sara K <Sara@Example.com>'), 'sara@example.com');
});
test('CSAT over HTTP: secret required, sender checked, YES recorded, NO reopens + alerts, counted in weekly report', async () => {
  const srv = createServer(route); await new Promise(r => srv.listen(0, r));
  const base = `http://localhost:${srv.address().port}`;
  const P = (b, h = { 'x-csat-secret': 'admin-test' }) => fetch(base + '/api/csat', { method: 'POST', headers: h, body: JSON.stringify(b) });
  try {
    const yes = (await T.createTicket({ client: c(), category: 'human', priority: 'medium', name: 'Y', email: 'yes@example.com' })).ticket;
    const no = (await T.createTicket({ client: c(), category: 'refund_dispute', priority: 'high', name: 'N', email: 'no@example.com' })).ticket;
    const open = (await T.createTicket({ client: c(), category: 'privacy', priority: 'high', name: 'O', email: 'open@example.com' })).ticket;
    T.closeTicket(yes.id); T.closeTicket(no.id);
    const subj = id => `Re: Was your request ${id} resolved?`;
    assert.equal((await P({ from: 'yes@example.com', subject: subj(yes.id), text: 'yes' }, {})).status, 401);
    assert.equal((await P({ from: 'attacker@evil.com', subject: subj(yes.id), text: 'no' })).status, 403);
    assert.equal((await P({ from: 'open@example.com', subject: subj(open.id), text: 'yes' })).status, 409);
    assert.equal((await P({ from: 'yes@example.com', subject: subj(yes.id), text: 'what?' })).status, 422);
    assert.equal((await P({ from: 'x@x.com', subject: 'hello', text: 'yes' })).status, 400);
    const y = await P({ from: 'Y Donor <YES@example.com>', subject: subj(yes.id), text: 'Yes all sorted\n\n> Reply YES or NO' }).then(r => r.json());
    assert.deepEqual([y.ok, y.resolved], [true, true]);
    assert.equal((await P({ from: 'yes@example.com', subject: subj(yes.id), text: 'no' }).then(r => r.json())).duplicate, true); // only once
    const n = await P({ from: 'no@example.com', ticket_id: no.id, text: 'No, I still see two charges' }).then(r => r.json());
    assert.deepEqual([n.resolved, n.reopened], [false, true]);
    const t = T.loadTickets().find(x => x.id === no.id);
    assert.equal(t.status, 'open'); assert.equal(t.priority, 'medium'); assert.ok(Date.parse(t.due_at) > Date.now()); assert.equal(t.csat.resolved, false);
    assert.ok(T.loadTickets().find(x => x.id === yes.id).status === 'closed');
    assert.match(readFileSync(join(process.env.DATA_DIR, 'outbox.jsonl'), 'utf8'), new RegExp('Reopened \\(donor says not resolved\\) ' + no.id));
    const rep = weeklyReport('demo'); assert.equal(rep.csat_replies, 2); assert.equal(rep.csat_resolved_pct, 50);
    assert.match(reportText('Hope Relief Foundation', rep), /resolved: 50% \(2 replies\)/);
    assert.match(reportText('X', weeklyReport('demo', { rows: [] })), /no replies yet/);
  } finally { srv.close(); srv.closeAllConnections?.(); }
});
