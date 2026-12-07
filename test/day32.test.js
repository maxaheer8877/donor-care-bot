// Day 32: offline-gift follow-ups after a KB answer ("and for bank transfers?", "and for cheques?") -> offline answer,
// and the clock-time soft gate through the full engine path with Claude on (mock fetch), incl. "open late?" questions.
import test from 'node:test'; import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join, dirname } from 'node:path'; import { fileURLToPath } from 'node:url';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'd32-')); delete process.env.ANTHROPIC_API_KEY; delete process.env.EMBEDDINGS_URL;
const OFFICE = `<!doctype html><html><head><title>Donor care office</title></head><body><main><h1>Donor care office</h1>
<p>Our donor care office is open Monday to Friday from 9am to 5pm for questions about gifts and receipts.</p>
<p>The office is based at 12 Example Street.</p></main></body></html>`;
const { mockSite } = await import('./fixtures/mock-site.mjs'); const site = await mockSite({ '/about/office': OFFICE });
const demo = JSON.parse(readFileSync(join(ROOT, 'config/clients/demo.json'), 'utf8'));
const web = { ...structuredClone(demo), client_id: 'web32', allowed_domains: [...demo.allowed_domains, '127.0.0.1'],
  knowledge: { source: 'website', start_url: site.base + '/about/office', allowed_paths: ['/about'], max_pages: 5 } };
const CFG = mkdtempSync(join(tmpdir(), 'd32cfg-'));
writeFileSync(join(CFG, 'demo.json'), JSON.stringify(demo)); writeFileSync(join(CFG, 'web32.json'), JSON.stringify(web));
process.env.CLIENTS_DIR = CFG;
const K = await import('../src/knowledge.js'); const E = await import('../src/engine.js');
test.after(() => site.close());
await K.syncKnowledge(web); for (const p of K.listPages('web32')) K.reviewPage('web32', p.id, { approve: true, by: 'test' });

async function chat(client, turns) {
  const state = {}; const history = []; const out = [];
  for (const text of turns) { const r = await E.handleMessage({ text, client, state, history }); history.push({ role: 'donor', text }, { role: 'bot', text: r.text }); out.push(r); }
  return out;
}

test('detectChannel understands plural offline methods', () => {
  for (const s of ['and for bank transfers?', 'and for cheques?', 'what about checks?', 'and via wires?', 'and for DAFs?']) assert.equal(E.detectChannel(s), 'offline', s);
  assert.equal(E.detectChannel('what about volunteering?'), null);
});
test('offline follow-ups after a receipt/tax/monthly answer go to the offline-gift hand-off', async () => {
  for (const [first, follow] of [['I need my tax receipt', 'and for bank transfers?'], ['I need my tax receipt', 'and for cheques?'], ['are donations tax deductible?', 'what about cheques?'], ['how do I pause my monthly gift?', 'and if I paid by bank transfer?']]) {
    const turns = /receipt|monthly/.test(first) ? [first, 'I gave online', follow] : [first, follow];
    const r = (await chat(demo, turns)).at(-1);
    assert.equal(r.category, 'offline_gift', `${first} -> ${follow}: ${r.text}`); assert.equal(r.type, 'escalate');
  }
});
test('guard rows: non-offline ellipses still behave as before', async () => {
  let r = (await chat(demo, ['I need my tax receipt', 'I gave online', 'what about volunteers?'])).at(-1); assert.equal(r.kb_id || r.intent, 'volunteer');
  r = (await chat(demo, ['I need my tax receipt', 'I gave online', 'what about the weather?'])).at(-1); assert.notEqual(r.category, 'offline_gift'); assert.notEqual(r.kb_id, 'receipt');
  r = (await chat(demo, ['how do I change my monthly gift?', 'I gave online', 'what about changing the amount?'])).at(-1); assert.equal(r.kb_id || r.intent, 'recurring_change');
});
test('Claude on (mock), engine path: clock-time + "open late?" questions grounded on the hours sentence', async () => {
  const real = globalThis.fetch; let reply = ''; const calls = [];
  globalThis.fetch = async (u, o) => { if (String(u).includes('anthropic')) { calls.push(JSON.parse(o.body)); return { ok: true, json: async () => ({ content: [{ text: reply }] }) }; } return real(u, o); };
  process.env.ANTHROPIC_API_KEY = 'k';
  const ask = q => E.handleMessage({ text: q, client: web, state: {}, history: [] });
  try {
    reply = 'No, the office closes at 5pm; it is open Monday to Friday from 9am to 5pm.';
    for (const q of ['is the office open at 6pm on friday?', 'is the office open late?', 'is the donor care office open after 5pm?']) {
      const r = await ask(q); assert.equal(r.intent, 'knowledge', q); assert.equal(r.text, reply, q); assert.match(JSON.stringify(calls.at(-1)), /9am to 5pm/, q);
    }
    reply = 'Yes, 4pm works: the office is open Monday to Friday from 9am to 5pm.'; let r = await ask('is the office open at 4pm on tuesday?'); assert.equal(r.text, reply);
    for (const [bad, q] of [['Yes, it is open until 8pm.', 'is the office open late?'], ['Yes, it is open at 6pm on Friday.', 'is the office open at 6pm on friday?'], ['No, it is closed at 4pm.', 'is the office open at 4pm on tuesday?']]) {
      reply = bad; r = await ask(q); assert.equal(r.intent, 'knowledge', bad); assert.notEqual(r.text, bad); assert.match(r.text, /9am to 5pm/, bad);
    }
    reply = 'NONE'; r = await ask('is the office open late?'); assert.notEqual(r.text, 'NONE');
  } finally { globalThis.fetch = real; delete process.env.ANTHROPIC_API_KEY; }
});
