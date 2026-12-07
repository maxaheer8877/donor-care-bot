import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'd5-'));
process.env.DCM_PASSWORD = 'test-pass';
process.env.ADMIN_KEY = 'admin-test';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const D = process.env.DATA_DIR;
const { loadClients } = await import('../src/engine.js');
const { route } = await import('../src/server.js');
const { drainOutbox } = await import('../src/mailer.js');
const { postWeeklyReport } = await import('../src/slack.js');
const { unansweredQuestions } = await import('../src/report.js');
const c = loadClients().demo;

// Mock webhook: records every JSON body it receives.
async function mockHook(status = 200) {
  const got = [];
  const s = createServer(async (req, res) => { let b = ''; for await (const x of req) b += x; got.push({ path: req.url, body: JSON.parse(b || '{}') }); res.writeHead(status); res.end('ok'); });
  await new Promise(r => s.listen(0, r));
  return { url: `http://localhost:${s.address().port}`, got, close: () => { s.close(); s.closeAllConnections?.(); } };
}

// ---- 1. n8n export + mock webhooks ----
test('n8n export: workflows are valid and wired end to end', () => {
  const wf = JSON.parse(readFileSync(join(ROOT, 'integrations/n8n/donor-care-workflows.json'), 'utf8'));
  assert.ok(wf.length >= 2);
  for (const w of wf) {
    const names = new Set(w.nodes.map(n => n.name));
    assert.equal(names.size, w.nodes.length, 'unique node names');
    for (const [from, out] of Object.entries(w.connections)) {
      assert.ok(names.has(from), from);
      for (const branch of out.main) for (const l of branch) assert.ok(names.has(l.node), l.node);
    }
    assert.equal(w.active, false); // ships inactive until credentials are plugged in
    assert.doesNotMatch(JSON.stringify(w), /xox[bp]-|hooks\.slack\.com\/services\/T/); // no real secrets
  }
  const relay = wf[0], rep = wf[1];
  assert.ok(relay.nodes.some(n => n.type === 'n8n-nodes-base.webhook' && n.parameters.httpMethod === 'POST'));
  assert.ok(relay.nodes.some(n => n.type === 'n8n-nodes-base.emailSend' && /body\.to/.test(n.parameters.toEmail)));
  assert.ok(rep.nodes.some(n => n.type === 'n8n-nodes-base.scheduleTrigger'));
  assert.ok(rep.nodes.some(n => /\/admin\/report\//.test(n.parameters.url || '')));
});
test('email relay: outbox drains to a mock n8n webhook with {to, from, subject, body}', async () => {
  const h = await mockHook();
  try {
    writeFileSync(join(D, 'outbox.jsonl'), JSON.stringify({ to: 'donor@example.com', from: c.dcm.email, subject: 'We got it', body: 'Hi' }) + '\n');
    const r = await drainOutbox({ webhook: h.url + '/donor-care-email' });
    assert.equal(r.sent, 1); assert.equal(h.got[0].path, '/donor-care-email');
    assert.deepEqual(Object.keys(h.got[0].body).filter(k => k !== 'at').sort(), ['body', 'from', 'subject', 'to']);
  } finally { h.close(); }
});
test('weekly report: posts to a mock Slack webhook; falls back to a file when unset or failing', async () => {
  const at = new Date().toISOString();
  const rows = [{ at, client: 'demo', sid: 'a', type: 'answer', intent: 'receipt' }, { at, client: 'demo', sid: 'b', type: 'escalate' }, { at, client: 'demo', sid: 'b', type: 'ticket', category: 'human' }];
  const h = await mockHook();
  try {
    const ok = await postWeeklyReport(c, { webhook: h.url, rows });
    assert.equal(ok.delivered, true); assert.match(h.got[0].body.text, /Hope Relief Foundation donor care bot/); assert.match(h.got[0].body.text, /50%/);
  } finally { h.close(); }
  const off = await postWeeklyReport(c, { webhook: '', rows });
  assert.equal(off.fallback, 'file');
  const bad = await mockHook(500);
  try { const r = await postWeeklyReport(c, { webhook: bad.url, rows }); assert.equal(r.delivered, false); assert.equal(r.status, 500); } finally { bad.close(); }
  const lines = readFileSync(join(D, 'slack-outbox.jsonl'), 'utf8').trim().split('\n');
  assert.equal(lines.length, 2);
});

// ---- 2. Notes + assign, both stores ----
const STORE_SCRIPT = `
  import { mkdtempSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
  process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'n-'));
  const { loadClients } = await import(${JSON.stringify(join(ROOT, 'src/engine.js'))});
  const T = await import(${JSON.stringify(join(ROOT, 'src/tickets.js'))});
  const S = await import(${JSON.stringify(join(ROOT, 'src/store.js'))});
  const c = loadClients().demo;
  const { ticket } = await T.createTicket({ client: c, category: 'human', priority: 'medium', name: 'N', email: 'n@x.com' });
  T.addNote(ticket.id, { by: 'ayesha', text: 'Card 4111 1111 1111 1111 mentioned on call' });
  T.assignTicket(ticket.id, 'ayesha');
  T.assignTicket(ticket.id, 'ayesha'); // same person again: no duplicate history note
  const t = T.loadTickets().find(x => x.id === ticket.id);
  console.log(JSON.stringify({ kind: S.storeKind(), assignee: t.assignee, notes: t.notes.length, first: t.notes[0].text, sys: t.notes[1].system, missing: T.addNote('DC-9999', { text: 'x' }) }));
`;
for (const store of ['sqlite', '']) test(`notes + assign persist (${store || 'json'} store), card numbers redacted`, () => {
  const r = spawnSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', STORE_SCRIPT], { env: { ...process.env, STORE: store }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr); const o = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.equal(o.kind, store || 'json'); assert.equal(o.assignee, 'ayesha'); assert.equal(o.notes, 2); assert.equal(o.sys, true);
  assert.match(o.first, /\[card removed\]/); assert.doesNotMatch(o.first, /4111/); assert.equal(o.missing, null);
});

// ---- 3. Unanswered questions ----
test('unanswered: groups repeats, skips other clients and old rows', () => {
  const now = Date.now(), at = d => new Date(now - d * 864e5).toISOString();
  const rows = [
    { at: at(1), client: 'demo', q: 'Do you have a gala dinner?' }, { at: at(0), client: 'demo', q: 'do you have a GALA dinner' },
    { at: at(2), client: 'demo', q: 'Can I donate my car' }, { at: at(1), client: 'other', q: 'secret other client' },
    { at: at(40), client: 'demo', q: 'too old' }, { at: at(0), client: 'demo', type: 'answer' },
  ];
  const u = unansweredQuestions('demo', { rows });
  assert.deepEqual(u.map(x => [x.text, x.count]), [['do you have a GALA dinner', 2], ['Can I donate my car', 1]]);
});
test('DCM over HTTP: unanswered list (redacted), notes, assign to me, Slack report route', async () => {
  const srv = createServer(route); await new Promise(r => srv.listen(0, r));
  const base = `http://localhost:${srv.address().port}`;
  const H = u => ({ authorization: 'Basic ' + Buffer.from(u + ':test-pass').toString('base64'), 'content-type': 'application/json' });
  const P = (p, b, h = {}) => fetch(base + p, { method: 'POST', headers: h, body: JSON.stringify(b || {}) });
  try {
    const u1 = await P('/api/chat', { client_id: 'demo', text: 'blorp card 4111111111111111' }).then(r => r.json());
    await P('/api/chat', { client_id: 'demo', session_id: u1.session_id, text: 'is there a gala dinner' }); // 2nd miss -> unresolved escalation, still logged
    await P('/api/chat', { client_id: 'demo', text: 'how do i get my receipt' }); // matched: not logged as a question
    const r = await P('/api/chat', { client_id: 'demo', text: 'I want a refund' }).then(r => r.json());
    const tk = await P('/api/escalate', { client_id: 'demo', session_id: r.session_id, name: 'Zara', email: 'zara@example.com' }).then(r => r.json());

    assert.equal((await fetch(base + '/dcm/api/unanswered')).status, 401);
    const { questions } = await fetch(base + '/dcm/api/unanswered?client=demo', { headers: H('ayesha') }).then(r => r.json());
    assert.deepEqual(questions.map(q => q.text).sort(), ['blorp card [card removed]', 'is there a gala dinner']);
    assert.doesNotMatch(readFileSync(join(D, 'chat-log.jsonl'), 'utf8'), /4111111111111111/);

    assert.equal((await P('/dcm/api/note/' + tk.ticket_id, { text: '  ' }, H('ayesha'))).status, 400);
    const n = await P('/dcm/api/note/' + tk.ticket_id, { text: 'Checked Stripe, waiting on bank' }, H('ayesha')).then(r => r.json());
    assert.equal(n.notes.at(-1).by, 'ayesha');
    const a = await P('/dcm/api/assign/' + tk.ticket_id, {}, H('ayesha')).then(r => r.json());
    assert.equal(a.assignee, 'ayesha');
    assert.equal((await P('/dcm/api/assign/DC-9999', {}, H('ayesha'))).status, 404);
    const list = await fetch(base + '/dcm/api/tickets', { headers: H('ayesha') }).then(r => r.json());
    assert.equal(list.me, 'ayesha'); const t = list.tickets.find(x => x.id === tk.ticket_id);
    assert.equal(t.assignee, 'ayesha'); assert.equal(t.notes.length, 2);
    // Notes are internal: never in donor-facing responses or donor emails
    const out = readFileSync(join(D, 'outbox.jsonl'), 'utf8');
    assert.doesNotMatch(out, /Checked Stripe/);
    const page = await fetch(base + '/dcm', { headers: H('ayesha') }).then(r => r.text());
    assert.match(page, /Assign to me/); assert.match(page, /Internal notes/); assert.match(page, /couldn't answer/);

    assert.equal((await P('/admin/report/demo/slack', {})).status, 404); // no admin key
    const rep = await P('/admin/report/demo/slack', {}, { 'x-admin-key': 'admin-test' }).then(r => r.json());
    assert.equal(rep.fallback, 'file'); assert.match(rep.text, /Unanswered questions to add to the KB: 2/);
  } finally { srv.close(); srv.closeAllConnections?.(); }
});
