// Day 25: multi-turn sweep over a synced-knowledge client (mock site, approved pages): pronoun follow-ups stay on the
// page of the previous answer, KB answers still win, guard still blocks mid-chat; stray link labels dropped from chunks;
// e2e runner has the embeddings sandbox (stale vectors + seeded duplicate keyword) and the reembed spec.
import test from 'node:test'; import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join, dirname } from 'node:path'; import { fileURLToPath } from 'node:url';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'd25-')); delete process.env.ANTHROPIC_API_KEY; delete process.env.EMBEDDINGS_URL;
const { mockSite } = await import('./fixtures/mock-site.mjs'); const site = await mockSite();
const demo = JSON.parse(readFileSync(join(ROOT, 'config/clients/demo.json'), 'utf8'));
const web = { ...structuredClone(demo), client_id: 'web25', allowed_domains: [...demo.allowed_domains, '127.0.0.1'],
  knowledge: { source: 'website', start_url: site.base + '/', allowed_paths: ['/about', '/programs'], max_pages: 10 } };
const CFG = mkdtempSync(join(tmpdir(), 'd25cfg-')); writeFileSync(join(CFG, 'web25.json'), JSON.stringify(web)); process.env.CLIENTS_DIR = CFG;
const K = await import('../src/knowledge.js'); const E = await import('../src/engine.js');
test.after(() => site.close());
await K.syncKnowledge(web); for (const p of K.listPages('web25')) K.reviewPage('web25', p.id, { approve: true, by: 'test' });
const pageOf = id => K.listPages('web25').find(p => 'web:' + p.id === id)?.url || '';
export async function replaySynced(chats) {
  const fails = [];
  for (const chat of chats) { const state = {}, history = [];
    for (const [msg, exp] of chat.turns) {
      const r = await E.handleMessage({ text: msg, client: web, state, history }); history.push({ role: 'user', text: msg }, { role: 'bot', text: r.text });
      const [k, v] = exp.split(/:(.*)/); const url = r.intent === 'knowledge' ? new URL(pageOf(r.kb_id)).pathname : '';
      const ok = k === 'page' ? url === v && (r.links || []).some(l => new URL(l.url).pathname === v)
        : k === 'notpage' ? !url.startsWith(v) : k === 'kb' ? r.kb_id === v : k === 'smalltalk' ? r.intent === 'smalltalk'
        : k === 'miss' ? !!r.unmatched : r.type === k;
      if (!ok) fails.push({ chat: chat.name, msg, exp, got: `${r.type}:${r.intent}:${r.kb_id}:${url}` });
    } }
  return fails;
}
test('synced-knowledge multi-turn sweep (Day 25): 10 chats, 0 misses', async () => {
  const chats = JSON.parse(readFileSync(join(ROOT, 'test/qa-explore/kbsite-day25.json'), 'utf8'));
  assert.equal(chats.length, 10); assert.deepEqual(await replaySynced(chats), []);
});
test('follow-up carry only applies after a synced answer and only onto the same page', async () => {
  const s = {}; const r = await E.handleMessage({ text: 'where is it held?', client: web, state: s, history: [] }); assert.ok(r.unmatched);
  const s2 = { lastTopic: 'kb:receipt' }; const r2 = await E.handleMessage({ text: 'where is it held?', client: web, state: s2, history: [{ role: 'user', text: 'who runs the kitchen?' }] });
  assert.notEqual(r2.intent, 'knowledge', 'no carry when the previous answer was a KB answer');
});
test('chunker drops stray link labels but keeps headings and sentences', () => {
  const c = K.chunk('About us. Tickets for the gala dinner go on sale in February on the events page. Winter appeal');
  assert.equal(c.length, 1); assert.ok(!/Winter appeal$/.test(c[0])); assert.ok(c[0].startsWith('About us.'));
});
test('e2e runner: embeddings sandbox with stale vectors + kblint client, reembed spec listed', async () => {
  const R = await import('./e2e/run-all.mjs');
  assert.ok(R.listSpecs('reembed').includes('reembed.cjs')); assert.equal(typeof R.seedStaleVectors, 'function');
  const sb = R.makeSandbox('http://127.0.0.1:9', { lint: true });
  const c = JSON.parse(readFileSync(join(sb.clients, 'kblint.json'), 'utf8')); const L = await import('../src/kblint.js');
  assert.ok(L.lintKb(c).some(x => x.type === 'duplicate'), 'seeded duplicate keyword is found');
  assert.ok(readFileSync(join(ROOT, 'test/e2e/run-all.mjs'), 'utf8').includes("EMBEDDINGS_URL: ''"), 'main e2e server keeps embeddings off');
});
