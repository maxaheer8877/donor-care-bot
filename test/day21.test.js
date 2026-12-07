// Day 21: optional embeddings (EMBEDDINGS_URL, BM25 fallback), last-synced + schedule status, KB keyword lint.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, writeFileSync, copyFileSync, readFileSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'd21-')); process.env.ADMIN_KEY = 'admin-test-21'; delete process.env.ANTHROPIC_API_KEY; delete process.env.EMBEDDINGS_URL;
const { mockSite } = await import('./fixtures/mock-site.mjs');
const site = await mockSite();
// Mock embeddings server: bag-of-concepts vectors, so "weekend food volunteering" ~ the kitchen page without shared words.
const CONCEPTS = [['kitchen', 'food', 'meal', 'meals', 'cook', 'lunch'], ['saturday', 'weekend'], ['volunteer', 'volunteers', 'volunteering', 'helpers'], ['gala', 'dinner', 'tickets', 'party'], ['winter', 'cold', 'blankets']];
const vec = t => { const w = String(t).toLowerCase().match(/[a-z]+/g) || []; return [...CONCEPTS.map(c => (w.some(x => c.includes(x)) ? 1 : 0)), 0.5]; };
let embCalls = 0, embMode = 'ok';
const emb = createServer((req, res) => { let b = ''; req.on('data', d => b += d); req.on('end', () => { embCalls++;
  if (embMode === 'down') { res.writeHead(500); return res.end('{}'); }
  const { input } = JSON.parse(b); res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ data: input.map(t => ({ embedding: vec(t) })) })); }); });
await new Promise(r => emb.listen(0, r));
const EMB = `http://127.0.0.1:${emb.address().port}/v1/embeddings`;
const CFG = mkdtempSync(join(tmpdir(), 'd21cfg-')); copyFileSync(join(ROOT, 'config/clients/demo.json'), join(CFG, 'demo.json'));
const demo = JSON.parse(readFileSync(join(ROOT, 'config/clients/demo.json'), 'utf8'));
const web = { ...structuredClone(demo), client_id: 'web21', allowed_domains: [...demo.allowed_domains, '127.0.0.1'],
  knowledge: { source: 'website', start_url: site.base + '/', allowed_paths: ['/about', '/programs'], max_pages: 10 } };
writeFileSync(join(CFG, 'web21.json'), JSON.stringify(web)); process.env.CLIENTS_DIR = CFG;
const K = await import('../src/knowledge.js');
const E = await import('../src/engine.js');
const { route } = await import('../src/server.js');
const L = await import('../src/kblint.js');
test.after(() => { site.close(); emb.close(); });
const ask = text => E.handleMessage({ text, client: web, state: {} });
const Q = 'any weekend food volunteering?';

test('embeddings off: BM25 only, semantic search not called, paraphrase stays a miss', async () => {
  await K.syncKnowledge(web);
  const about = K.listPages('web21').find(p => p.url.endsWith('/about')); K.reviewPage('web21', about.id, { approve: true, by: 't' });
  assert.equal(K.embeddingsEnabled(), false); assert.equal(await K.semanticSearch('web21', Q), null);
  assert.equal((await ask('when is the gala dinner?')).intent, 'knowledge'); // BM25 still works
  assert.equal((await ask(Q)).unmatched, true); assert.equal(embCalls, 0);
});

test('embeddings on: paraphrase with no shared words answers from the approved page, with its whitelisted link', async () => {
  process.env.EMBEDDINGS_URL = EMB; K._clearEmbeddingCache();
  const r = await ask(Q);
  assert.equal(r.intent, 'knowledge', JSON.stringify(r)); assert.match(r.text, /Saturday|kitchen/i); assert.ok(r.links[0].url.endsWith('/about'));
  const n = embCalls; await ask(Q); assert.equal(embCalls, n + 1, 'chunk vectors cached, only the query is embedded again');
  assert.equal((await ask('how do I update my card?')).intent !== 'knowledge', true, 'approved KB still wins');
});

test('embeddings never use pending/rejected pages; low similarity stays a miss; server down -> BM25 fallback', async () => {
  K._clearEmbeddingCache();
  const r = await ask('blankets for the cold season?'); // winter page is pending
  assert.notEqual(r.intent, 'knowledge');
  assert.equal((await ask('what is the capital of peru')).intent === 'knowledge', false);
  embMode = 'down'; K._clearEmbeddingCache();
  assert.equal(await K.semanticSearch('web21', Q), null);
  assert.equal((await ask(Q)).unmatched, true); assert.equal((await ask('when is the gala dinner?')).intent, 'knowledge');
  embMode = 'ok'; delete process.env.EMBEDDINGS_URL;
});

test('last synced + schedule status: recorded on sync (ok and failed), shown by the API, schedule next run', async () => {
  const srv = createServer(route); await new Promise(r => srv.listen(0, r));
  const base = `http://127.0.0.1:${srv.address().port}`, A = { 'x-admin-key': 'admin-test-21', 'content-type': 'application/json' };
  try {
    let j = await (await fetch(base + '/admin/api/knowledge/demo', { headers: A })).json();
    assert.equal(j.last_sync, null); assert.equal(j.schedule.enabled, false); assert.equal(j.search, 'bm25');
    const s = await fetch(base + '/admin/api/knowledge/web21/sync', { method: 'POST', headers: A, body: '{}' }); assert.equal(s.status, 200);
    j = await (await fetch(base + '/admin/api/knowledge/web21', { headers: A })).json();
    assert.equal(j.last_sync.ok, true); assert.equal(j.last_sync.pages, 3); assert.ok(Date.now() - Date.parse(j.last_sync.at) < 60_000);
    const f = await fetch(base + '/admin/api/knowledge/demo/sync', { method: 'POST', headers: A, body: '{}' }); assert.equal(f.status, 400);
    j = await (await fetch(base + '/admin/api/knowledge/demo', { headers: A })).json(); assert.equal(j.last_sync.ok, false); assert.equal(j.last_sync.error, 'source_is_kb');
    assert.equal((await fetch(base + '/admin/api/knowledge/web21')).status, 404, 'admin only');
  } finally { srv.close(); }
  const t = K.startKnowledgeSchedule(() => ({ web21: web }), { hours: 24, sync: async () => ({ ok: true, pages: 0 }) });
  try {
    const st = K.scheduleStatus(); assert.equal(st.enabled, true); assert.equal(st.hours, 24);
    assert.ok(Math.abs(Date.parse(st.next_at) - Date.now() - 24 * 3600_000) < 60_000);
    await t.runNow(); assert.ok(K.scheduleStatus().last_run_at);
  } finally { clearInterval(t); K._setSchedule({}); }
  assert.equal(K.scheduleStatus().enabled, false);
  const ui = (await import('../src/kbreview.js')); assert.match(JSON.stringify(Object.values(ui).map(String)), /Last synced/);
});

test('KB keyword lint: no duplicate or generic-overlap keywords in any client; catches the Day 19 bug pattern', () => {
  const fails = L.lintAll().filter(x => !x.warn); assert.deepEqual(fails, []);
  const bad = { client_id: 'x', kb: [{ id: 'history', keywords: ['my donations'] }, { id: 'tax', keywords: ['are my donations tax deductible', 'tax receipt'] }, { id: 'refund', keywords: ['tax receipt'] }] };
  const f = L.lintKb(bad);
  assert.ok(f.some(x => x.type === 'generic_overlap' && x.keyword === 'my donations' && x.inside === 'tax'));
  assert.ok(f.some(x => x.type === 'duplicate' && x.keyword === 'tax receipt'));
  assert.equal(L.isGeneric('see my donations'), false); assert.equal(L.isGeneric('my donations'), true);
});
