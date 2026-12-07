import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'd6-'));
process.env.DCM_PASSWORD = 'test-pass';
process.env.ADMIN_KEY = 'admin-test';
delete process.env.CHAT_LOG_RETENTION_DAYS;
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const D = process.env.DATA_DIR;
const { loadClients, handleMessage } = await import('../src/engine.js');
const { route } = await import('../src/server.js');
const T = await import('../src/tickets.js');
const { createDraft, listDrafts, suggestKeywords } = await import('../src/kbdraft.js');
const { purgeChatLog, retentionDays } = await import('../src/retention.js');
const c = loadClients().demo;

// ---- 1. Docker defaults ----
test('Docker: SQLite store by default, data volume at /app/data, env example complete', () => {
  const df = readFileSync(join(ROOT, 'Dockerfile'), 'utf8');
  assert.match(df, /STORE=sqlite/); assert.match(df, /DATA_DIR=\/app\/data/); assert.doesNotMatch(df, /^VOLUME/m); assert.match(df, /mkdir -p \/app\/data/); assert.match(df, /--no-warnings/);
  const env = readFileSync(join(ROOT, '.env.example'), 'utf8');
  for (const k of ['SLACK_REPORT_WEBHOOK_URL', 'CHAT_LOG_RETENTION_DAYS', 'STORE', 'EMAIL_WEBHOOK_URL', 'DCM_PASSWORD', 'ADMIN_KEY']) assert.match(env, new RegExp('^' + k + '=', 'm'), k);
  assert.match(readFileSync(join(ROOT, 'DEPLOY.md'), 'utf8'), /-v dcb-data:\/app\/data/);
});

// ---- 2. KB drafts ----
test('KB draft: suggests keywords, validates link + answer, saves pending, never live', async () => {
  assert.deepEqual(suggestKeywords('Do you have a gala dinner? card 4111111111111111'), ['gala', 'dinner', 'card']);
  assert.equal(createDraft(c, { question: 'gala?', answer: 'x', link: 'evil' }).error, 'unknown_link');
  assert.equal(createDraft(c, { question: 'gala?', answer: '', link: 'contact' }).error, 'answer_required');
  assert.deepEqual(createDraft(c, { question: 'refund?', answer: 'Your refund is approved', link: 'contact' }).reasons, ['banned_phrase']);
  assert.deepEqual(createDraft(c, { question: 'gala?', answer: 'See https://evil.com', link: 'contact' }).reasons, ['raw_url_in_text']);
  const { draft } = createDraft(c, { question: 'Do you have a gala dinner?', answer: 'Our events are listed on our impact page.', link: 'impact', by: 'ayesha' });
  assert.match(draft.draft_id, /^KBD-[0-9a-f]{6}$/); assert.equal(draft.status, 'pending_review'); assert.deepEqual(draft.entry.keywords, ['gala', 'dinner']);
  assert.equal(listDrafts('demo').length, 1);
  // Not live: the engine still doesn't know the answer, and the client config file is untouched
  const r = await handleMessage({ text: 'Do you have a gala dinner?', client: loadClients().demo, state: {} });
  assert.equal(r.unmatched, true);
  assert.doesNotMatch(readFileSync(join(ROOT, 'config/clients/demo.json'), 'utf8'), /gala/);
});

// ---- 3. Ticket IDs + retention ----
test('ticket IDs: random 7 digits, unique, re-rolled on clash', async () => {
  let n = 0; const seq = [1234567, 1234567, 7654321];
  assert.equal(T.newTicketId(new Set(['DC-1234567']), () => seq[n++]), 'DC-7654321');
  assert.throws(() => T.newTicketId(new Set(['DC-1111111']), () => 1111111), /exhausted/);
  const ids = new Set();
  for (let i = 0; i < 25; i++) ids.add((await T.createTicket({ client: c, category: 'human', priority: 'medium', name: 'U' + i, email: `u${i}@example.com` })).ticket.id);
  assert.equal(ids.size, 25); for (const id of ids) assert.match(id, /^DC-[1-9]\d{6}$/);
});
test('retention: purges rows older than the client window, keeps recent, default 90 days', () => {
  assert.equal(retentionDays(c), 90); assert.equal(retentionDays({ retention_days: 30 }), 30);
  const now = new Date('2026-11-09T12:00:00Z'), at = d => new Date(now - d * 864e5).toISOString();
  writeFileSync(join(D, 'chat-log.jsonl'), [
    { at: at(1), client: 'demo', q: 'recent' }, { at: at(100), client: 'demo', q: 'old' },
    { at: at(40), client: 'short', q: 'past 30' }, { at: at(10), client: 'short', q: 'within 30' },
  ].map(JSON.stringify).join('\n') + '\nnot json\n');
  const r = purgeChatLog({ demo: c, short: { retention_days: 30 } }, now);
  assert.deepEqual(r, { kept: 2, removed: 3 });
  const left = readFileSync(join(D, 'chat-log.jsonl'), 'utf8').trim().split('\n').map(JSON.parse).map(x => x.q);
  assert.deepEqual(left, ['recent', 'within 30']);
});

// ---- HTTP: DCM KB draft flow + admin purge ----
test('HTTP: unanswered -> draft KB entry in /dcm; admin purge needs key', async () => {
  const srv = createServer(route); await new Promise(r => srv.listen(0, r));
  const base = `http://localhost:${srv.address().port}`;
  const H = { authorization: 'Basic ' + Buffer.from('ayesha:test-pass').toString('base64'), 'content-type': 'application/json' };
  const P = (p, b, h = {}) => fetch(base + p, { method: 'POST', headers: h, body: JSON.stringify(b || {}) });
  try {
    await P('/api/chat', { client_id: 'demo', text: 'can I donate my old car' });
    const { questions } = await fetch(base + '/dcm/api/unanswered?client=demo', { headers: H }).then(r => r.json());
    const q = questions.find(x => /car/.test(x.text)); assert.ok(q); assert.ok(q.keywords.includes('car'));
    assert.equal((await P('/dcm/api/kb-draft', { question: q.text, answer: 'x', link: 'contact' })).status, 401);
    const bad = await P('/dcm/api/kb-draft', { client_id: 'demo', question: q.text, answer: 'We guaranteed it', link: 'contact' }, H);
    assert.equal(bad.status, 400);
    const ok = await P('/dcm/api/kb-draft', { client_id: 'demo', question: q.text, answer: 'Please contact our team about gifts of vehicles.', link: 'contact', keywords: ['donate car', 'vehicle'] }, H).then(r => r.json());
    assert.equal(ok.ok, true); assert.equal(ok.draft.created_by, 'ayesha'); assert.deepEqual(ok.draft.entry.keywords, ['donate car', 'vehicle']);
    const kd = await fetch(base + '/dcm/api/kb-drafts?client=demo', { headers: H }).then(r => r.json());
    assert.ok(kd.drafts.some(d => d.draft_id === ok.draft.draft_id)); assert.ok(kd.links.some(l => l.key === 'contact'));
    const page = await fetch(base + '/dcm', { headers: H }).then(r => r.text());
    assert.match(page, /Draft KB entry/); assert.match(page, /waiting for Aeon review/);
    assert.equal((await P('/admin/purge', {})).status, 404);
    const pr = await P('/admin/purge', {}, { 'x-admin-key': 'admin-test' }).then(r => r.json());
    assert.equal(pr.removed, 0); assert.ok(pr.kept >= 1);
  } finally { srv.close(); srv.closeAllConnections?.(); }
});
