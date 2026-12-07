// Day 30: day-range sentences ("Monday to Friday") through the same range logic as months (Claude on + off, guard
// rows), and a server-level multi-turn replay for the KB client (demo: ask-first + follow-ups over /api/chat).
import test from 'node:test'; import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join, dirname } from 'node:path'; import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'd30-')); delete process.env.ANTHROPIC_API_KEY; delete process.env.EMBEDDINGS_URL;
const ABOUT = `<!doctype html><html><head><title>About us | Hope Relief</title></head><body><main><h1>About us</h1>
<p>Our volunteers run a community kitchen every Saturday from 10am to 2pm at the Riverside Hall.</p>
<a href="/about/office">Donor care office</a></main></body></html>`;
const OFFICE = `<!doctype html><html><head><title>Donor care office</title></head><body><main><h1>Donor care office</h1>
<p>Our donor care office is open Monday to Friday from 9am to 5pm for questions about gifts and receipts.</p>
<p>The office is based at 12 Example Street.</p></main></body></html>`;
const { mockSite } = await import('./fixtures/mock-site.mjs'); const site = await mockSite({ '/about': ABOUT, '/about/office': OFFICE });
const demo = JSON.parse(readFileSync(join(ROOT, 'config/clients/demo.json'), 'utf8'));
const web = { ...structuredClone(demo), client_id: 'web30', allowed_domains: [...demo.allowed_domains, '127.0.0.1'],
  knowledge: { source: 'website', start_url: site.base + '/', allowed_paths: ['/about', '/programs'], max_pages: 10 } };
const CFG = mkdtempSync(join(tmpdir(), 'd30cfg-'));
writeFileSync(join(CFG, 'demo.json'), readFileSync(join(ROOT, 'config/clients/demo.json'))); writeFileSync(join(CFG, 'web30.json'), JSON.stringify(web));
process.env.CLIENTS_DIR = CFG;
const K = await import('../src/knowledge.js'); const E = await import('../src/engine.js');
test.after(() => site.close());
await K.syncKnowledge(web); for (const p of K.listPages('web30')) K.reviewPage('web30', p.id, { approve: true, by: 'test' });
const SRC = 'Our donor care office is open Monday to Friday from 9am to 5pm for questions about gifts and receipts.';

test('daysCovered expands day ranges (wrapping the week), weekdays and weekends', () => {
  const d = s => [...K.daysCovered(s)].sort();
  assert.deepEqual(d(SRC), ['friday', 'monday', 'thursday', 'tuesday', 'wednesday', 'weekday']);
  assert.deepEqual(d('Open Friday through Monday.'), ['friday', 'monday', 'saturday', 'sunday', 'weekend']);
  assert.deepEqual(d('Open on weekends.'), ['saturday', 'sunday', 'weekend']);
  assert.deepEqual(d('Open weekdays only.'), ['friday', 'monday', 'thursday', 'tuesday', 'wednesday', 'weekday']);
  assert.deepEqual(d('every Saturday'), ['saturday']);
});
test('timeGrounded days (guard rows): yes only inside the range, no only outside it, no invented days', () => {
  const ok = (r, q) => assert.ok(K.timeGrounded(r, SRC, q), r + ' | ' + q), bad = (r, q) => assert.equal(K.timeGrounded(r, SRC, q), false, r + ' | ' + q);
  ok('Yes, the office is open Monday to Friday, so Wednesday is fine.', 'is the office open on wednesday?');
  ok('Yes, it is open on weekdays, Monday to Friday from 9am to 5pm.', 'is the office open on weekdays?');
  ok('No, it is not open on Saturdays; it is open Monday to Friday.', 'is the office open on saturday?');
  ok('No, it is open Monday to Friday only.', 'is the office open at the weekend?');
  bad('No, it is open Monday to Friday.', 'is the office open on wednesday?'); // day inside range -> never "no"
  bad('Yes, it is open on Saturdays.', 'is the office open on saturday?'); // outside -> never "yes"
  bad('Yes, it is open Monday to Friday.', 'is the office open on sunday?');
  bad('It is open Monday to Saturday.', 'which days is the office open?'); // invented day
  bad('Yes, it is open on Wednesdays.', 'is the office open on wednesday?'); // must restate a day the page states
  // month rules unchanged
  assert.ok(K.timeGrounded('Yes, December is included: it runs from November to February.', 'The winter appeal runs from November to February each year.', 'is it on in december?'));
});
test('Claude off: day-range questions answer the verbatim office sentence', async () => {
  for (const q of ['is the office open on wednesday?', 'is the donor care office open on saturdays?', 'what days is the office open?']) {
    const r = await E.handleMessage({ text: q, client: web, state: {}, history: [] });
    assert.equal(r.intent, 'knowledge', q); assert.match(r.text, /Monday to Friday from 9am to 5pm/, q);
  }
});
test('Claude on (mock): grounded day-range replies used, ungrounded ones fall back to the page sentence', async () => {
  const real = globalThis.fetch; let reply = ''; const calls = [];
  globalThis.fetch = async (u, o) => { if (String(u).includes('anthropic')) { calls.push(JSON.parse(o.body)); return { ok: true, json: async () => ({ content: [{ text: reply }] }) }; } return real(u, o); };
  process.env.ANTHROPIC_API_KEY = 'k';
  const ask = q => E.handleMessage({ text: q, client: web, state: {}, history: [] });
  try {
    reply = 'Yes, the office is open Monday to Friday from 9am to 5pm, so Wednesday works.'; let r = await ask('is the office open on wednesday?');
    assert.equal(r.text, reply); assert.match(calls.at(-1).system, /Monday to Friday/);
    reply = 'No, the office is open Monday to Friday from 9am to 5pm.'; r = await ask('is the office open on saturday?'); assert.equal(r.text, reply);
    for (const [bad, q] of [['No, it is open Monday to Friday.', 'is the office open on wednesday?'], ['Yes, it is open on Saturdays too.', 'is the office open on saturday?'], ['It is open Monday to Saturday.', 'what days is the office open?']]) {
      reply = bad; r = await ask(q); assert.equal(r.intent, 'knowledge', bad); assert.match(r.text, /Monday to Friday from 9am to 5pm/, bad); assert.notEqual(r.text, bad);
    }
  } finally { globalThis.fetch = real; delete process.env.ANTHROPIC_API_KEY; }
});
test('server-level multi-turn for the KB client (demo): ask-first, follow-ups, fresh session', async () => {
  const { route } = await import('../src/server.js');
  const srv = createServer(route); await new Promise(r => srv.listen(0, r)); const base = `http://localhost:${srv.address().port}`;
  const say = (text, session_id) => fetch(base + '/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_id: 'demo', text, session_id }) }).then(r => r.json());
  try {
    let r = await say('I need my tax receipt'); const sid = r.session_id; assert.ok(sid); assert.match(r.text, /how did you give/i);
    r = await say('I gave online', sid); assert.match(r.text, /Receipts/);
    r = await say('how do I cancel my monthly gift?', sid); assert.match(r.text, /monthly gift/);
    r = await say('and if I want to pause it?', sid); assert.match(r.text, /[Pp]aus/);
    // a fresh session has no pending ask-first question to answer
    r = await say('I gave online'); assert.doesNotMatch(r.text || '', /under Receipts/);
  } finally { srv.close(); srv.closeAllConnections?.(); }
});
