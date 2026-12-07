// Day 26: tighter fuzzy KB matching (near-miss words no longer land on long keywords), synced-knowledge follow-ups
// with Claude on (mock Anthropic via fetch: history passed, grounding check, NONE falls through), and a softer gate
// for near-miss date/time questions answered verbatim from the approved page.
import test from 'node:test'; import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join, dirname } from 'node:path'; import { fileURLToPath } from 'node:url';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'd26-')); delete process.env.ANTHROPIC_API_KEY; delete process.env.EMBEDDINGS_URL;
const { mockSite } = await import('./fixtures/mock-site.mjs'); const site = await mockSite();
const demo = JSON.parse(readFileSync(join(ROOT, 'config/clients/demo.json'), 'utf8'));
const web = { ...structuredClone(demo), client_id: 'web26', allowed_domains: [...demo.allowed_domains, '127.0.0.1'],
  knowledge: { source: 'website', start_url: site.base + '/', allowed_paths: ['/about', '/programs'], max_pages: 10 } };
const CFG = mkdtempSync(join(tmpdir(), 'd26cfg-')); writeFileSync(join(CFG, 'web26.json'), JSON.stringify(web)); process.env.CLIENTS_DIR = CFG;
const K = await import('../src/knowledge.js'); const E = await import('../src/engine.js');
test.after(() => site.close());
await K.syncKnowledge(web); for (const p of K.listPages('web26')) K.reviewPage('web26', p.id, { approve: true, by: 'test' });
const pathOf = r => { const p = K.listPages('web26').find(x => 'web:' + x.id === r.kb_id); return p ? new URL(p.url).pathname : ''; };
const ask = (text, history = [], state = {}) => E.handleMessage({ text, client: web, state, history });

test('fuzzy: 2-edit matches need the same first two letters and similar length; real typos still match', () => {
  const cl = { kb: [{ id: 'd', link: 'x', keywords: ['donation'] }, { id: 'r', link: 'y', keywords: ['recurring'] }] };
  for (const w of ['dentation', 'domination']) assert.equal(E.retrieve(w + ' please', cl), null, w);
  for (const [w, id] of [['donatoin', 'd'], ['dontaion', 'd'], ['recuring', 'r'], ['reccuring', 'r']]) assert.equal(E.retrieve(w, cl)?.item.id, id, w);
  const clients = E.loadClients();
  for (const q of ['tell me about the admin secret page', 'what about the recital tonight', 'the receiver is broken', 'i need a receptionist', 'record the meeting']) {
    for (const [id, c] of Object.entries(clients)) assert.equal(E.retrieve(E.fixTypos(q), c), null, `${id}: ${q}`);
  }
});

test('soft time gate: near-miss day questions answer the page sentence; unrelated ones stay a miss', async () => {
  for (const q of ['is the kitchen open on sundays?', 'is the kitchen open on weekends?', 'what day is the community kitchen?']) {
    const r = await ask(q); assert.equal(r.intent, 'knowledge', q); assert.equal(pathOf(r), '/about', q); assert.match(r.text, /every Saturday/, q);
  }
  for (const q of ['is the office open on sundays?', 'is the shelter open today?', 'can i donate on sundays?']) assert.ok((await ask(q)).unmatched, q);
  assert.equal(K.softTimeHit(null, 'open on sundays?'), false);
});

test('Claude on: synced follow-up gets history + page passages; grounded reply used; invented number rejected; NONE falls through', async () => {
  const real = globalThis.fetch, calls = []; let reply = 'It is held at the Riverside Hall.';
  globalThis.fetch = async (url, opts) => { if (!String(url).includes('api.anthropic.com')) return real(url, opts);
    calls.push(JSON.parse(opts.body)); return { ok: true, json: async () => ({ content: [{ text: reply }] }) }; };
  process.env.ANTHROPIC_API_KEY = 'test-key';
  try {
    const state = {}, history = [];
    const r1 = await ask('who runs the community kitchen?', history, state); history.push({ role: 'user', text: 'who runs the community kitchen?' }, { role: 'bot', text: r1.text });
    assert.equal(r1.intent, 'knowledge');
    const r2 = await ask('where is it held?', history, state);
    assert.equal(r2.intent, 'knowledge'); assert.equal(pathOf(r2), '/about'); assert.equal(r2.text, 'It is held at the Riverside Hall.');
    const last = calls.at(-1).messages[0].content; assert.match(last, /Earlier conversation/); assert.match(last, /community kitchen/); assert.match(last, /Riverside Hall/);
    assert.ok(r2.links.some(l => new URL(l.url).pathname === '/about'));
    reply = 'It is held at the Riverside Hall, room 42.';
    const r3 = await ask('where is it held?', history, { ...state }); assert.equal(r3.intent, 'knowledge'); assert.doesNotMatch(r3.text, /42/); assert.match(r3.text, /Riverside Hall/);
    reply = 'NONE';
    const r4 = await ask('where is it held?', history, { ...state }); assert.notEqual(r4.intent, 'knowledge');
  } finally { globalThis.fetch = real; delete process.env.ANTHROPIC_API_KEY; }
});
