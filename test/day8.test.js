import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, copyFileSync, readFileSync, writeFileSync, readdirSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'd8-'));
const CFG = mkdtempSync(join(tmpdir(), 'd8cfg-')); copyFileSync(join(ROOT, 'config/clients/demo.json'), join(CFG, 'demo.json'));
process.env.CLIENTS_DIR = CFG; // edits/restores write here, never to the real config
process.env.ADMIN_KEY = 'admin-test'; process.env.DCM_PASSWORD = 'test-pass'; process.env.CSAT_WEBHOOK_SECRET = 'csat-test';
const { loadClients, handleMessage } = await import('../src/engine.js');
const { editEntry, listKb, listBackups, restoreBackup } = await import('../src/kbreview.js');
const { qaSetFor, validQaRows, runQa } = await import('../src/qa.js');
const { QA } = await import('./qa-set.js');
const T = await import('../src/tickets.js');
const { csatSummary, toCsv } = await import('../src/dcm.js');
const { route, clients } = await import('../src/server.js');
const c = () => loadClients().demo;

// ---- 1. Per-client QA sets ----
test('QA sets: config/qa/demo.json is seeded from the demo set and passes; other clients read their own file', async () => {
  const seeded = JSON.parse(readFileSync(join(ROOT, 'config/qa/demo.json'), 'utf8'));
  assert.deepEqual(seeded, QA); // seeded copy is identical to the shared demo set
  assert.equal((await qaSetFor('demo')).length, QA.length);
  assert.equal((await runQa(c(), await qaSetFor('demo'))).pct, 100);
  assert.deepEqual(await qaSetFor('nobody'), []); assert.deepEqual(await qaSetFor('../etc'), []);
  const dir = mkdtempSync(join(tmpdir(), 'd8qa-'));
  writeFileSync(join(dir, 'acme.json'), JSON.stringify([['How do I volunteer?', 'answer', 'volunteer'], ['bad row'], ['x', 'nonsense', 'y'], ['refund', 'escalate', 'refund_dispute']]));
  writeFileSync(join(dir, 'broken.json'), '{not json');
  process.env.QA_DIR = dir;
  try {
    assert.deepEqual(await qaSetFor('acme'), [['How do I volunteer?', 'answer', 'volunteer'], ['refund', 'escalate', 'refund_dispute']]);
    assert.deepEqual(await qaSetFor('broken'), []);
    assert.equal((await qaSetFor('demo')).length, QA.length); // no demo file there -> falls back to test/qa-set.js
  } finally { delete process.env.QA_DIR; }
  assert.equal(validQaRows('nope').length, 0);
});

// ---- 2. Edit a live entry + rollback ----
test('KB edit: gated by validator + QA, backs up, live; bad edits write nothing', async () => {
  const before = readFileSync(join(CFG, 'demo.json'), 'utf8');
  assert.equal((await editEntry('demo', 'nope', { answer: 'x' })).error, 'not_found');
  assert.deepEqual((await editEntry('demo', 'volunteer', { answer: 'Your spot is guaranteed.' })).reasons, ['banned_phrase']);
  assert.equal((await editEntry('demo', 'volunteer', { link: 'evil' })).error, 'unknown_link');
  assert.equal((await editEntry('demo', 'volunteer', {})).error, 'no_change');
  // Keyword edit that steals "declined" from payment_failed: QA drops, nothing written
  const bad = await editEntry('demo', 'volunteer', { keywords: ['volunteer', 'declined', 'zakat', 'refund'] });
  assert.equal(bad.error, 'qa_failed'); assert.match(bad.problems.join(' '), /dropped/);
  assert.equal(readFileSync(join(CFG, 'demo.json'), 'utf8'), before);
  assert.deepEqual(listBackups('demo'), []);

  const ok = await editEntry('demo', 'volunteer', { answer: 'You can sign up to volunteer with us here.', keywords: 'volunteer, help out, get involved, volunteering' }, { by: 'ahmed' });
  assert.equal(ok.ok, true, JSON.stringify(ok)); assert.equal(ok.qa.after, 100); assert.match(ok.entry._edited, /by ahmed/);
  assert.equal(readFileSync(ok.backup, 'utf8'), before);
  const r = await handleMessage({ text: 'How can I volunteer?', client: c(), state: {} });
  assert.equal(r.text, 'You can sign up to volunteer with us here.');
  const live = listKb('demo'); assert.equal(live.kb.find(k => k.id === 'volunteer').edited.includes('ahmed'), true); assert.ok(live.links.some(l => l.key === 'contact'));
  assert.ok(c().kb.find(k => k.id === 'volunteer').answer_ar, 'Arabic draft kept on edit');
});
test('KB rollback: restores a backup after QA, backs up current first, rejects bad names', async () => {
  const [b] = listBackups('demo'); assert.ok(b); assert.equal(b.kb_entries, 12);
  assert.equal((await restoreBackup('demo', '../demo.json')).error, 'bad_name');
  assert.equal((await restoreBackup('demo', 'other-1.json')).error, 'bad_name');
  assert.equal((await restoreBackup('demo', 'demo-missing.json')).error, 'not_found');
  // A backup that would fail QA is refused
  const broken = structuredClone(c()); broken.kb = broken.kb.filter(k => k.id !== 'receipt' && k.id !== 'history' && k.id !== 'recurring_change');
  writeFileSync(join(CFG, 'backups', 'demo-broken.json'), JSON.stringify(broken));
  const rb = await restoreBackup('demo', 'demo-broken.json'); assert.equal(rb.error, 'qa_failed');
  assert.equal(c().kb.find(k => k.id === 'volunteer').answer, 'You can sign up to volunteer with us here.');
  const n0 = readdirSync(join(CFG, 'backups')).length;
  const rs = await restoreBackup('demo', b.name, { by: 'ahmed' });
  assert.equal(rs.ok, true, JSON.stringify(rs)); assert.equal(rs.qa.after, 100);
  assert.equal(readdirSync(join(CFG, 'backups')).length, n0 + 1); // the edited config was backed up before restore
  assert.equal(c().kb.find(k => k.id === 'volunteer').answer, 'You can sign up to volunteer here.');
  assert.equal(readFileSync(rs.backup, 'utf8').includes('volunteer with us here'), true); // so the restore can be undone
});
test('HTTP: KB edit + restore behind ADMIN_KEY, live without restart; admin page has both sections', async () => {
  const srv = createServer(route); await new Promise(r => srv.listen(0, r));
  const base = `http://localhost:${srv.address().port}`, A = { 'x-admin-key': 'admin-test', 'content-type': 'application/json' };
  const chat = t => fetch(base + '/api/chat', { method: 'POST', body: JSON.stringify({ client_id: 'demo', text: t }) }).then(r => r.json());
  try {
    assert.equal((await fetch(base + '/admin/api/kb/demo')).status, 404);
    assert.equal((await fetch(base + '/admin/api/kb/nobody', { headers: A })).status, 404);
    const kb = await fetch(base + '/admin/api/kb/demo', { headers: A }).then(r => r.json()); assert.equal(kb.kb.length, 12);
    assert.equal((await fetch(base + '/admin/api/kb/demo/about/edit', { method: 'POST', body: '{"answer":"New mission text."}' })).status, 404); // no key
    const ed = await fetch(base + '/admin/api/kb/demo/about/edit', { method: 'POST', headers: A, body: JSON.stringify({ answer: 'Read about who we are and what we do.', by: 'ahmed' }) }).then(r => r.json());
    assert.equal(ed.ok, true, JSON.stringify(ed)); assert.equal(ed.client, undefined);
    assert.equal(clients.demo.kb.find(k => k.id === 'about').answer, 'Read about who we are and what we do.');
    assert.equal((await chat('What is your mission?')).text, 'Read about who we are and what we do.');
    const bad = await fetch(base + '/admin/api/kb/demo/about/edit', { method: 'POST', headers: A, body: JSON.stringify({ answer: 'See https://evil.com' }) });
    assert.equal(bad.status, 400);
    const { backups } = await fetch(base + '/admin/api/backups/demo', { headers: A }).then(r => r.json());
    const latest = backups[0]; assert.ok(latest);
    const rs = await fetch(base + `/admin/api/backups/demo/${latest.name}/restore`, { method: 'POST', headers: A }).then(r => r.json());
    assert.equal(rs.ok, true, JSON.stringify(rs));
    assert.equal((await chat('What is your mission?')).text, 'You can read about our mission and work here.');
    assert.equal((await fetch(base + '/admin/api/backups/demo/..%2Fdemo.json/restore', { method: 'POST', headers: A })).status, 404);
    const page = await fetch(base + '/admin/kb').then(r => r.text());
    assert.match(page, /Live knowledge base/); assert.match(page, /Config backups/); assert.match(page, /Save and run QA/);
  } finally { srv.close(); srv.closeAllConnections?.(); }
});

// ---- 3. n8n workflow #3 (inbound replies -> /api/csat), run against the bot with a mock IMAP item ----
// Tiny n8n expression evaluator: enough for "={{ expr }}" and "text {{ expr }} text" templates used in our export.
function n8nEval(v, $json, $env) {
  if (typeof v !== 'string' || !v.startsWith('=')) return v;
  const s = v.slice(1), whole = s.match(/^\{\{([\s\S]+)\}\}$/);
  const ev = e => new Function('$json', '$env', `return (${e});`)($json, $env);
  return whole ? ev(whole[1]) : s.replace(/\{\{([\s\S]+?)\}\}/g, (_, e) => ev(e));
}
async function runCsatWorkflow(wf, item, $env) {
  const by = Object.fromEntries(wf.nodes.map(n => [n.name, n]));
  const guard = by['Only resolved? replies'].parameters.conditions.conditions[0];
  const subject = n8nEval(guard.leftValue, item, $env);
  if (!new RegExp(guard.rightValue, 'i').test(subject)) return { skipped: true };
  const p = by['Post reply to bot'].parameters;
  const headers = Object.fromEntries(p.headerParameters.parameters.map(h => [h.name, n8nEval(h.value, item, $env)]));
  const r = await fetch(n8nEval(p.url, item, $env), { method: p.method, headers: { 'content-type': 'application/json', ...headers }, body: n8nEval(p.jsonBody, item, $env) });
  return { status: r.status, body: await r.json() };
}
test('n8n workflow 3: valid, inactive, IMAP -> guard -> POST /api/csat; mock run records YES, skips other mail, NO reopens', async () => {
  const wf = JSON.parse(readFileSync(join(ROOT, 'integrations/n8n/donor-care-workflows.json'), 'utf8'));
  assert.equal(wf.length, 3);
  const w = wf[2]; assert.equal(w.active, false);
  assert.ok(w.nodes.some(n => n.type === 'n8n-nodes-base.emailReadImap' && n.credentials.imap.id === 'PLUG_IN_IMAP_CREDENTIAL'));
  const post = w.nodes.find(n => n.name === 'Post reply to bot'); assert.match(post.parameters.url, /\/api\/csat$/);
  assert.deepEqual(w.connections['Donor Care inbox'].main[0].map(l => l.node), ['Only resolved? replies']);
  assert.deepEqual(w.connections['Only resolved? replies'].main[0].map(l => l.node), ['Post reply to bot']);

  const srv = createServer(route); await new Promise(r => srv.listen(0, r));
  const $env = { BOT_BASE_URL: `http://localhost:${srv.address().port}`, BOT_CSAT_SECRET: 'csat-test' };
  try {
    const yes = (await T.createTicket({ client: c(), category: 'human', priority: 'medium', name: 'Y', email: 'happy@example.com' })).ticket;
    const no = (await T.createTicket({ client: c(), category: 'refund_dispute', priority: 'high', name: 'N', email: 'sad@example.com' })).ticket;
    T.closeTicket(yes.id); T.closeTicket(no.id);
    // Shapes match n8n's IMAP node "simple" output: from, subject, textPlain
    const y = await runCsatWorkflow(w, { from: 'Happy Donor <happy@example.com>', subject: `Re: Was your request ${yes.id} resolved?`, textPlain: 'Yes thanks!\n\nOn Mon, Donor Care wrote:\n> Reply YES or NO' }, $env);
    assert.equal(y.status, 200); assert.equal(y.body.resolved, true);
    assert.equal((await runCsatWorkflow(w, { from: 'news@example.com', subject: 'Weekly newsletter', textPlain: 'yes' }, $env)).skipped, true);
    assert.equal((await runCsatWorkflow(w, { from: 'x@example.com', subject: `Fwd: Was your request ${yes.id} resolved?`, textPlain: 'no' }, $env)).status, 403);
    const n = await runCsatWorkflow(w, { from: 'sad@example.com', subject: `RE: Was your request ${no.id} resolved?`, text: 'No, still charged twice' }, $env);
    assert.equal(n.body.reopened, true);
    assert.equal((await runCsatWorkflow(w, { from: 'sad@example.com', subject: `Re: Was your request ${no.id} resolved?`, textPlain: 'no' }, { ...$env, BOT_CSAT_SECRET: 'wrong' })).status, 401);

    // /dcm shows the reopened ticket with a badge, CSAT summary, and CSV column
    const H = { authorization: 'Basic ' + Buffer.from('ayesha:test-pass').toString('base64') };
    const list = await fetch($env.BOT_BASE_URL + '/dcm/api/tickets', { headers: H }).then(r => r.json());
    const t = list.tickets.find(x => x.id === no.id); assert.equal(t.csat.resolved, false); assert.ok(t.reopened_at);
    assert.ok(!list.tickets.some(x => x.id === yes.id));
    assert.deepEqual([list.csat.replies, list.csat.resolved_pct, list.csat.not_resolved], [2, 50, 1]);
    const csv = await fetch($env.BOT_BASE_URL + '/dcm/api/tickets.csv', { headers: H }).then(r => r.text());
    assert.match(csv.split('\r\n')[0], /,csat$/); assert.match(csv, /not resolved \(reopened\)/);
    const page = await fetch($env.BOT_BASE_URL + '/dcm', { headers: H }).then(r => r.text());
    assert.match(page, /donor says not resolved/); assert.match(page, /said resolved/);
  } finally { srv.close(); srv.closeAllConnections?.(); }
});
test('CSAT summary: window and client filter', () => {
  const now = new Date('2026-11-11T12:00:00Z'), at = d => new Date(now - d * 864e5).toISOString();
  const tickets = [{ client_id: 'demo', csat: { resolved: true, at: at(1) } }, { client_id: 'demo', csat: { resolved: false, at: at(2) } },
    { client_id: 'demo', csat: { resolved: true, at: at(45) } }, { client_id: 'other', csat: { resolved: true, at: at(1) } }, { client_id: 'demo' }];
  assert.deepEqual(csatSummary('demo', { now, tickets }), { days: 30, replies: 2, resolved: 1, not_resolved: 1, resolved_pct: 50 });
  assert.equal(csatSummary('none', { now, tickets }).resolved_pct, null);
  assert.match(toCsv([{ id: 'DC-1', csat: { resolved: true } }]), /,resolved\r\n$/);
});
