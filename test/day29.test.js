// Day 29: Claude-on month answers grounded in the page's season sentence (month ranges), one "visitor turn" rule for
// transcript roles (server uses "donor"), server-level multi-turn test over /api/chat, and a month/multi-chunk sweep.
import test from 'node:test'; import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join, dirname } from 'node:path'; import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'd29-')); delete process.env.ANTHROPIC_API_KEY; delete process.env.EMBEDDINGS_URL;
const filler = n => Array.from({ length: n }, (_, i) => `Our caseworkers visit partner shelter number ${i + 1} to check on supplies and families every week.`).join(' ');
const WINTER = `<!doctype html><html><head><title>Winter appeal</title></head><body><main><h1>Winter appeal</h1>
<p>The winter appeal provides warm blankets and heating support to families during the coldest months.</p>
<p>${filler(8)}</p>
<p>The winter appeal runs from November to February each year. Volunteers for the winter appeal can sign up on the volunteer page.</p></main></body></html>`;
const { mockSite } = await import('./fixtures/mock-site.mjs'); const site = await mockSite({ '/programs/winter': WINTER });
const demo = JSON.parse(readFileSync(join(ROOT, 'config/clients/demo.json'), 'utf8'));
const web = { ...structuredClone(demo), client_id: 'web29', allowed_domains: [...demo.allowed_domains, '127.0.0.1'],
  knowledge: { source: 'website', start_url: site.base + '/', allowed_paths: ['/about', '/programs'], max_pages: 10 } };
const CFG = mkdtempSync(join(tmpdir(), 'd29cfg-'));
for (const f of ['demo.json']) writeFileSync(join(CFG, f), readFileSync(join(ROOT, 'config/clients', f)));
writeFileSync(join(CFG, 'web29.json'), JSON.stringify(web)); process.env.CLIENTS_DIR = CFG;
const K = await import('../src/knowledge.js'); const E = await import('../src/engine.js'); const A = await import('../src/aiassist.js');
test.after(() => site.close());
await K.syncKnowledge(web); for (const p of K.listPages('web29')) K.reviewPage('web29', p.id, { approve: true, by: 'test' });
const pathOf = r => r.intent === 'knowledge' ? new URL(K.listPages('web29').find(p => 'web:' + p.id === r.kb_id).url).pathname : '';
const SRC = 'The winter appeal runs from November to February each year.';

test('monthsCovered expands ranges across the year end', () => {
  assert.deepEqual([...K.monthsCovered(SRC)].sort(), ['december', 'february', 'january', 'november']);
  assert.deepEqual([...K.monthsCovered('Open March through May.')].sort(), ['april', 'march', 'may']);
  assert.deepEqual([...K.monthsCovered('Tickets in February and June.')].sort(), ['february', 'june'], '"and" is a list, not a range');
});
test('timeGrounded months: yes only inside the range, no only outside it, no invented months', () => {
  const ok = (r, q) => assert.ok(K.timeGrounded(r, SRC, q), r + ' | ' + q), bad = (r, q) => assert.equal(K.timeGrounded(r, SRC, q), false, r + ' | ' + q);
  ok('No, it runs from November to February each year.', 'is the winter appeal running in july?');
  ok("No, it doesn't run in July. It runs from November to February.", 'is the winter appeal running in july?');
  ok('Yes, it runs from November to February, so December is included.', 'is the winter appeal on in december?');
  bad('No, it runs from November to February.', 'is the winter appeal on in december?');
  bad('Yes, it runs from November to February.', 'is the winter appeal running in july?');
  bad('Yes, it runs in July.', 'is the winter appeal running in july?');
  bad('It runs from March to May.', 'which months does the winter appeal run?');
  bad('It runs in December.', 'when does the winter appeal run?'); // must restate a month the page states
  // Day 27 day rules unchanged
  const day = 'Our volunteers run a community kitchen every Saturday from 10am to 2pm at the Riverside Hall.';
  assert.ok(K.timeGrounded('No, it runs on Saturdays from 10am to 2pm.', day, 'is the kitchen open on sundays?'));
  assert.equal(K.timeGrounded('Yes, it is open on Sundays too.', day, 'is the kitchen open on sundays?'), false);
});
test('Claude on (mock): grounded month replies used, ungrounded ones fall back to the page sentence', async () => {
  const real = globalThis.fetch; let reply = ''; const calls = [];
  globalThis.fetch = async (u, o) => { if (String(u).includes('anthropic')) { calls.push(JSON.parse(o.body)); return { ok: true, json: async () => ({ content: [{ text: reply }] }) }; } return real(u, o); };
  process.env.ANTHROPIC_API_KEY = 'k';
  const ask = q => E.handleMessage({ text: q, client: web, state: {}, history: [] });
  try {
    reply = 'No, the winter appeal runs from November to February each year.'; let r = await ask('is the winter appeal running in july?');
    assert.equal(r.text, reply); assert.match(calls.at(-1).system, /inside a stated range/);
    reply = 'Yes, it runs from November to February, so December is included.'; r = await ask('is the winter appeal on in december?'); assert.equal(r.text, reply);
    for (const [bad, q] of [['Yes, it runs from November to February.', 'is the winter appeal running in july?'], ['No, it runs from November to February.', 'is the winter appeal on in december?'], ['It runs from October to March.', 'which months does the winter appeal run?']]) {
      reply = bad; r = await ask(q); assert.equal(r.intent, 'knowledge', bad); assert.match(r.text, /runs from November to February each year/, bad); assert.notEqual(r.text, bad);
    }
  } finally { globalThis.fetch = real; delete process.env.ANTHROPIC_API_KEY; }
});
test('one visitor-turn rule: donor/user/visitor roles all count, bot does not', () => {
  assert.ok(['donor', 'user', 'visitor', 'Donor'].every(role => A.isDonorTurn({ role })));
  assert.equal(A.isDonorTurn({ role: 'bot' }), false);
  assert.equal(A.historyText([{ role: 'donor', text: 'a' }, { role: 'user', text: 'b' }, { role: 'bot', text: 'c' }]), 'Visitor: a\nVisitor: b\nAssistant: c');
});
test('server-level multi-turn over /api/chat: synced follow-ups keep the thread in one session', async () => {
  const { route } = await import('../src/server.js');
  const srv = createServer(route); await new Promise(r => srv.listen(0, r)); const base = `http://localhost:${srv.address().port}`;
  const say = (text, session_id) => fetch(base + '/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_id: 'web29', text, session_id }) }).then(r => r.json());
  try {
    let r = await say('is the kitchen open on sundays?'); const sid = r.session_id; assert.ok(sid); assert.match(r.text, /every Saturday/);
    r = await say('where is it held?', sid); assert.match(r.text, /Riverside Hall/);
    r = await say('is the winter appeal running in july?', sid); assert.match(r.text, /November to February/);
    r = await say('what does it provide?', sid); assert.match(r.text, /blankets/);
    // a fresh session has no thread to carry
    r = await say('where is it held?'); assert.doesNotMatch(r.text || '', /Riverside Hall/);
  } finally { srv.close(); srv.closeAllConnections?.(); }
});
test('month + multi-chunk multi-turn sweep (Day 29): 10 chats, 0 misses (server transcript roles)', async () => {
  const chats = JSON.parse(readFileSync(join(ROOT, 'test/qa-explore/kbsite-day29.json'), 'utf8')); assert.equal(chats.length, 10);
  const fails = [];
  for (const chat of chats) { let state = {}; const history = [];
    for (const [msg, exp, must, mustNot] of chat.turns) {
      const r = await E.handleMessage({ text: msg, client: web, state, history }); state = r.state || state;
      history.push({ role: 'donor', text: msg }, { role: 'bot', text: r.text });
      const [k, v] = exp.split(/:(.*)/), url = pathOf(r);
      let ok = k === 'page' ? url === v && (r.links || []).some(l => new URL(l.url).pathname === v)
        : k === 'notpage' ? !url.startsWith(v) : k === 'kb' ? r.kb_id === v : k === 'miss' ? !!r.unmatched : r.type === k;
      if (ok && must && !r.text.toLowerCase().includes(must.toLowerCase())) ok = false;
      if (ok && mustNot && r.text.toLowerCase().includes(mustNot.toLowerCase())) ok = false;
      if (!ok) fails.push({ chat: chat.name, msg, exp, got: `${r.type}:${r.intent}:${r.kb_id}:${url}`, text: (r.text || '').slice(0, 140) });
    } }
  assert.deepEqual(fails, []);
});
