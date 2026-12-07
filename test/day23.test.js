// Day 23: strict KB lint in `npm run check` + setup self-check; vector stats + re-embed when EMBEDDINGS_MODEL changes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'd23-')); delete process.env.ANTHROPIC_API_KEY; delete process.env.EMBEDDINGS_URL; delete process.env.EMBEDDINGS_MODEL;
let inputs = 0, down = false;
const emb = createServer((req, res) => { let b = ''; req.on('data', d => b += d); req.on('end', () => {
  if (down) { res.writeHead(500); return res.end(); }
  const { input } = JSON.parse(b); inputs += input.length; res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ data: input.map(t => ({ embedding: [/kitchen|meal/i.test(t) ? 1 : 0, /gala/i.test(t) ? 1 : 0, 0.3] })) })); }); });
await new Promise(r => emb.listen(0, r)); test.after(() => emb.close());
const FOLDER = mkdtempSync(join(tmpdir(), 'd23docs-'));
const demo = JSON.parse(readFileSync(join(ROOT, 'config/clients/demo.json'), 'utf8'));
const client = { ...structuredClone(demo), client_id: 'emb23', knowledge: { source: 'drive', local_folder: FOLDER } };
const K = await import('../src/knowledge.js'), L = await import('../src/kblint.js'), S = await import('../src/setup.js');
const PAD = ' Volunteers and supporters are always welcome to join us and learn more about this part of our work.';
const write = (n, body) => writeFileSync(join(FOLDER, n), `url: https://${demo.allowed_domains[0]}/${n.replace('.md', '')}\n${body}${PAD}`);

test('vector stats: off without EMBEDDINGS_URL; re-embed refused', async () => {
  const v = K.vectorStats('emb23'); assert.equal(v.enabled, false); assert.equal(v.count, 0); assert.equal(v.needs_reembed, false);
  assert.deepEqual(await K.reembed('emb23'), { ok: false, error: 'embeddings_not_configured' });
});

test('model change: old vectors counted as stale, re-embed replaces them, nothing pending is embedded', async () => {
  write('kitchen.md', 'Our community kitchen serves meals every Saturday morning.');
  write('gala.md', 'The annual gala raises funds for our programs.');
  assert.equal((await K.syncKnowledge(client)).ok, true);
  const pages = K.listPages('emb23'); K.reviewPage('emb23', pages.find(p => /kitchen/i.test(p.url)).id, { approve: true, by: 't' });
  process.env.EMBEDDINGS_URL = `http://127.0.0.1:${emb.address().port}/v1/embeddings`; process.env.EMBEDDINGS_MODEL = 'model-a';
  const r1 = await K.reembed('emb23'); assert.equal(r1.ok, true); assert.equal(r1.embedded, 1, 'only the approved page'); assert.equal(r1.removed, 0);
  assert.equal(K.vectorStats('emb23').count, 1);
  assert.equal((await K.reembed('emb23')).embedded, 0, 'second run: nothing to do');
  process.env.EMBEDDINGS_MODEL = 'model-b';
  const st = K.vectorStats('emb23'); assert.equal(st.count, 0); assert.equal(st.stale, 1); assert.equal(st.needs_reembed, true);
  down = true; const bad = await K.reembed('emb23'); assert.equal(bad.ok, false); assert.equal(bad.error, 'embeddings_unreachable'); down = false;
  inputs = 0; const r2 = await K.reembed('emb23'); assert.equal(r2.ok, true); assert.equal(r2.embedded, 1); assert.equal(inputs, 1);
  const st2 = K.vectorStats('emb23'); assert.equal(st2.count, 1); assert.equal(st2.stale, 0); assert.equal(st2.needs_reembed, false);
  K._clearEmbeddingCache(); inputs = 0; const hit = await K.semanticSearch('emb23', 'kitchen meal?'); assert.ok(hit.length >= 1); assert.equal(inputs, 1, 'only the query after re-embed');
  delete process.env.EMBEDDINGS_URL; delete process.env.EMBEDDINGS_MODEL;
});

test('npm run check runs the strict KB lint first, and strict lint passes on all clients today', () => {
  const s = readFileSync(join(ROOT, 'scripts/check.mjs'), 'utf8'); assert.match(s, /'kb lint \(strict\)', \['src\/kblint\.js', '--strict'\]/);
  assert.equal(L.lintAll().length, 0);
});

test('setup self-check: wizard starter KB lints clean; a generic keyword would be flagged', () => {
  const INTAKE = { org_name: 'Cedar Lane Pantry', website: 'https://cedarlane.example.org', timezone: 'America/Chicago', days: [1, 2, 3, 4, 5], start: 9, end: 17, bot_name: 'Pip',
    links: { donate: 'https://cedarlane.example.org/donate', contact: 'https://cedarlane.example.org/contact', faq: 'https://cedarlane.example.org/faq', preferences: 'https://cedarlane.example.org/email' },
    dcm: { name: 'Sam', email: 'sam@cedarlane.example.org' }, backup: { name: 'Jo', email: 'jo@cedarlane.example.org' } };
  const r = S.buildClient(INTAKE); assert.ok(!r.errors, JSON.stringify(r.errors));
  assert.deepEqual(L.lintKb(r.client).filter(x => !L.isAllowed(x, L.loadAllow())), [], 'starter KB from the template is clean');
  r.client.kb[0].keywords.push('my donation');
  assert.ok(L.lintKb(r.client).some(x => x.keyword === 'my donation'), 'generic keyword is reported');
});
