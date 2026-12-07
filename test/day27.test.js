// Day 27: soft time gate with Claude (timeGrounded), excerpt trimming (no unrelated next sentence), and a
// multi-turn sweep over the soft-gate + follow-up paths on a synced sandbox client.
// page of the previous answer, KB answers still win, guard still blocks mid-chat; stray link labels dropped from chunks;
// e2e runner has the embeddings sandbox (stale vectors + seeded duplicate keyword) and the reembed spec.
import test from 'node:test'; import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join, dirname } from 'node:path'; import { fileURLToPath } from 'node:url';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'd27-')); delete process.env.ANTHROPIC_API_KEY; delete process.env.EMBEDDINGS_URL;
const { mockSite } = await import('./fixtures/mock-site.mjs'); const site = await mockSite();
const demo = JSON.parse(readFileSync(join(ROOT, 'config/clients/demo.json'), 'utf8'));
const web = { ...structuredClone(demo), client_id: 'web27', allowed_domains: [...demo.allowed_domains, '127.0.0.1'],
  knowledge: { source: 'website', start_url: site.base + '/', allowed_paths: ['/about', '/programs'], max_pages: 10 } };
const CFG = mkdtempSync(join(tmpdir(), 'd27cfg-')); writeFileSync(join(CFG, 'web27.json'), JSON.stringify(web)); process.env.CLIENTS_DIR = CFG;
const K = await import('../src/knowledge.js'); const E = await import('../src/engine.js');
test.after(() => site.close());
await K.syncKnowledge(web); for (const p of K.listPages('web27')) K.reviewPage('web27', p.id, { approve: true, by: 'test' });
const pageOf = id => K.listPages('web27').find(p => 'web:' + p.id === id)?.url || '';
const pathOf = r => r.intent === 'knowledge' ? new URL(pageOf(r.kb_id)).pathname : '';
async function replay(chats) {
  const fails = [];
  for (const chat of chats) { const state = {}, history = [];
    for (const [msg, exp, must, mustNot] of chat.turns) {
      const r = await E.handleMessage({ text: msg, client: web, state, history }); history.push({ role: 'user', text: msg }, { role: 'bot', text: r.text });
      const [k, v] = exp.split(/:(.*)/), url = pathOf(r);
      let ok = k === 'page' ? url === v && (r.links || []).some(l => new URL(l.url).pathname === v)
        : k === 'notpage' ? !url.startsWith(v) : k === 'kb' ? r.kb_id === v : k === 'smalltalk' ? r.intent === 'smalltalk'
        : k === 'miss' ? !!r.unmatched : r.type === k;
      if (ok && must && !r.text.toLowerCase().includes(must.toLowerCase())) ok = false;
      if (ok && mustNot && r.text.toLowerCase().includes(mustNot.toLowerCase())) ok = false;
      if (!ok) fails.push({ chat: chat.name, msg, exp, got: `${r.type}:${r.intent}:${r.kb_id}:${url}`, text: r.text.slice(0, 140) });
    } }
  return fails;
}
test('excerpt: next sentence only when it shares a non-time word; headings still get their sentence', () => {
  const t = 'Our volunteers run a community kitchen every Saturday from 10am to 2pm at the Riverside Hall. The gala dinner takes place every spring. Tickets for the gala dinner go on sale in February.';
  assert.doesNotMatch(K.excerpt(t, 'who runs the community kitchen'), /gala/);
  assert.doesNotMatch(K.excerpt(t, 'is the kitchen open on sundays ' + K.timeSentenceTerms), /gala/);
  assert.match(K.excerpt(t, 'when is the gala dinner'), /spring\. Tickets/);
  assert.match(K.excerpt('About us. Our volunteers run a community kitchen.', 'zzz'), /volunteers/);
});
test('timeGrounded: only days/times on the page sentence; no "yes" to a day the page does not state', () => {
  const src = 'Our volunteers run a community kitchen every Saturday from 10am to 2pm at the Riverside Hall.';
  assert.ok(K.timeGrounded('No, it runs on Saturdays from 10am to 2pm.', src, 'is the kitchen open on sundays?'));
  assert.ok(K.timeGrounded('Yes, every Saturday from 10am.', src, 'is the kitchen open on saturdays?'));
  assert.equal(K.timeGrounded('Yes, it is open on Sundays too.', src, 'is the kitchen open on sundays?'), false);
  assert.equal(K.timeGrounded('Yes, every Saturday.', src, 'is the kitchen open on sundays?'), false);
  assert.equal(K.timeGrounded('It runs on weekends.', src, 'open on weekends?'), false);
  assert.equal(K.timeGrounded('The kitchen is run by volunteers.', src, 'open on sundays?'), false);
});
test('soft gate with Claude on: grounded "No, Saturdays" used; ungrounded day / yes / numbers fall back to the page sentence', async () => {
  const real = globalThis.fetch, calls = []; let reply;
  globalThis.fetch = async (url, opts) => { if (!String(url).includes('api.anthropic.com')) return real(url, opts);
    calls.push(JSON.parse(opts.body)); return { ok: true, json: async () => ({ content: [{ text: reply }] }) }; };
  process.env.ANTHROPIC_API_KEY = 'test-key';
  const ask = q => E.handleMessage({ text: q, client: web, state: {}, history: [] });
  try {
    reply = 'No, the community kitchen runs every Saturday from 10am to 2pm.';
    let r = await ask('is the kitchen open on sundays?'); assert.equal(r.intent, 'knowledge'); assert.equal(r.text, reply); assert.equal(pathOf(r), '/about');
    const c = calls.at(-1); assert.match(c.system, /day or time/); assert.doesNotMatch(c.messages[0].content, /gala/i, 'only the page sentence is sent');
    for (const bad of ['Yes, it is open on Sundays.', 'Yes, every Saturday.', 'It runs on weekends at the hall.', 'No, it runs every Saturday from 9am.', 'No, it runs on Saturdays, see https://x.example']) {
      reply = bad; r = await ask('is the kitchen open on sundays?'); assert.equal(r.intent, 'knowledge', bad); assert.match(r.text, /every Saturday from 10am to 2pm/, bad); assert.notEqual(r.text, bad);
    }
    reply = 'NONE'; r = await ask('is the kitchen open on sundays?'); assert.notEqual(r.intent, 'knowledge');
    // non-soft questions are unaffected by the time check
    reply = 'Our volunteers run the community kitchen.'; r = await ask('who runs the community kitchen?'); assert.equal(r.text, reply); assert.doesNotMatch(calls.at(-1).system, /day or time/);
  } finally { globalThis.fetch = real; delete process.env.ANTHROPIC_API_KEY; }
});
test('soft-gate + follow-up multi-turn sweep (Day 27): 10 chats, 0 misses', async () => {
  const chats = JSON.parse(readFileSync(join(ROOT, 'test/qa-explore/kbsite-day27.json'), 'utf8'));
  assert.equal(chats.length, 10); assert.deepEqual(await replay(chats), []);
});
