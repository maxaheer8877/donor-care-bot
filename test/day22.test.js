// Day 22: persisted embedding vectors (no re-embed after restart, only changed chunks re-embedded, stale pruned),
// reviewed lint allowlist (strict = no unreviewed warnings), "stop the emails" -> email preferences.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, rmSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url'; import { execFileSync } from 'node:child_process';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'd22-')); delete process.env.ANTHROPIC_API_KEY; delete process.env.EMBEDDINGS_URL;
let inputs = 0;
const emb = createServer((req, res) => { let b = ''; req.on('data', d => b += d); req.on('end', () => {
  const { input } = JSON.parse(b); inputs += input.length;
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ data: input.map(t => ({ embedding: [/kitchen|food|meal/i.test(t) ? 1 : 0, /weekend|saturday/i.test(t) ? 1 : 0, 0.3] })) })); }); });
await new Promise(r => emb.listen(0, r));
test.after(() => emb.close());
const FOLDER = mkdtempSync(join(tmpdir(), 'd22docs-'));
const demo = JSON.parse(readFileSync(join(ROOT, 'config/clients/demo.json'), 'utf8'));
const link = (demo.links && Object.values(demo.links).find(u => /^https:/.test(String(u?.url || u)))) ;
const url = String(link?.url || link);
const client = { ...structuredClone(demo), client_id: 'emb22', knowledge: { source: 'drive', local_folder: FOLDER } };
const K = await import('../src/knowledge.js');
const PAD = ' Volunteers and supporters are always welcome to join us and learn more about this part of our work.';
const write = (n, body) => writeFileSync(join(FOLDER, n), `url: https://${demo.allowed_domains[0]}/${n.replace('.md', '')}\n${body}${PAD}`);
const approveAll = () => K.listPages('emb22').forEach(p => p.status !== 'approved' && K.reviewPage('emb22', p.id, { approve: true, by: 't' }));

test('vectors persist: after a restart (memory cache cleared) only the query is embedded', async () => {
  write('kitchen.md', 'Our community kitchen serves meals every Saturday morning.');
  write('gala.md', 'The annual gala raises funds for our programs.');
  const s = await K.syncKnowledge(client); assert.equal(s.ok, true, JSON.stringify(s)); approveAll();
  process.env.EMBEDDINGS_URL = `http://127.0.0.1:${emb.address().port}/v1/embeddings`;
  K._clearEmbeddingCache(); inputs = 0;
  const r1 = await K.semanticSearch('emb22', 'weekend food?'); assert.ok(r1.length >= 1);
  const first = inputs; assert.ok(first >= 3, 'query + every chunk embedded the first time');
  assert.ok(K.vectorCount('emb22') >= 2);
  K._clearEmbeddingCache(); inputs = 0; // simulate redeploy
  const r2 = await K.semanticSearch('emb22', 'weekend food?');
  assert.equal(inputs, 1, 'only the query'); assert.equal(r2[0].text, r1[0].text);
});

test('changed page: only its new chunk is embedded; stale vector pruned on sync', async () => {
  const before = K.vectorCount('emb22');
  write('gala.md', 'The annual gala dinner is in March.');
  const s = await K.syncKnowledge(client); assert.equal(s.changed, 1); assert.ok(s.vectors_pruned >= 1);
  assert.equal(K.vectorCount('emb22'), before - s.vectors_pruned);
  approveAll(); K._clearEmbeddingCache(); inputs = 0;
  await K.semanticSearch('emb22', 'weekend food?');
  assert.equal(inputs, 1 + s.vectors_pruned, 'query + the changed chunk(s) only');
  delete process.env.EMBEDDINGS_URL;
});

test('lint: every remaining warning is reviewed (allowlist), strict mode passes; unknown generic keyword still warns', async () => {
  const L = await import('../src/kblint.js');
  assert.deepEqual(L.lintAll().filter(x => x.warn), []);
  const allow = L.loadAllow(); assert.ok(allow.length >= 3 && allow.every(a => a.client && a.entry && a.keyword && a.why));
  execFileSync(process.execPath, [join(ROOT, 'src/kblint.js'), '--strict']);
  const f = L.lintKb({ client_id: 'x', kb: [{ id: 'a', keywords: ['how can i help'] }] });
  assert.equal(f.filter(x => !L.isAllowed(x, allow)).length, 1);
});

test('"stop the emails" phrasings answer email preferences (template KB, so new wizard clients get it too)', async () => {
  const E = await import('../src/engine.js');
  for (const t of ['I want to stop the emails', 'please stop your emails', 'no more emails please']) {
    const r = await E.handleMessage({ text: t, client: demo, state: {} });
    assert.equal(r.kb_id, 'unsubscribe', t + ' -> ' + JSON.stringify(r).slice(0, 200));
  }
});
