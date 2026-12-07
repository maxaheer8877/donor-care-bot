// Day 33: per-day hour ranges ("Monday to Friday 9am to 5pm and Saturday 10am to 2pm"), the follow-up sweep
// (elliptical KB + offline follow-ups, test/qa-explore/demo-day33.json) and the engine path with Claude on (mock fetch).
import test from 'node:test'; import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join, dirname } from 'node:path'; import { fileURLToPath } from 'node:url';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'd33-')); delete process.env.ANTHROPIC_API_KEY; delete process.env.EMBEDDINGS_URL;
const SENT = 'Our donor care office is open Monday to Friday from 9am to 5pm and on Saturday from 10am to 2pm.';
const OFFICE = `<!doctype html><html><head><title>Donor care office</title></head><body><main><h1>Donor care office</h1>
<p>${SENT}</p><p>The office is based at 12 Example Street.</p></main></body></html>`;
const { mockSite } = await import('./fixtures/mock-site.mjs'); const site = await mockSite({ '/about/office': OFFICE });
const demo = JSON.parse(readFileSync(join(ROOT, 'config/clients/demo.json'), 'utf8'));
const web = { ...structuredClone(demo), client_id: 'web33', allowed_domains: [...demo.allowed_domains, '127.0.0.1'],
  knowledge: { source: 'website', start_url: site.base + '/about/office', allowed_paths: ['/about'], max_pages: 5 } };
const CFG = mkdtempSync(join(tmpdir(), 'd33cfg-'));
writeFileSync(join(CFG, 'demo.json'), JSON.stringify(demo)); writeFileSync(join(CFG, 'web33.json'), JSON.stringify(web));
process.env.CLIENTS_DIR = CFG;
const K = await import('../src/knowledge.js'); const E = await import('../src/engine.js');
const { replay } = await import('./qa-explore/run-multiturn.mjs');
test.after(() => site.close());
await K.syncKnowledge(web); for (const p of K.listPages('web33')) K.reviewPage('web33', p.id, { approve: true, by: 'test' });

test('hoursRanges keeps the days of each clause', () => {
  const all = K.hoursRanges(SENT); assert.equal(all.length, 2);
  assert.deepEqual(K.hoursRanges(SENT, 'saturday').map(r => [r[0], r[1]]), [[600, 840]]);
  assert.deepEqual(K.hoursRanges(SENT, 'tuesday').map(r => [r[0], r[1]]), [[540, 1020]]);
  assert.equal(K.hoursRanges(SENT, 'sunday').length, 0);
  assert.equal(K.hoursRanges('Open 9am to 5pm.', 'sunday').length, 1, 'no days stated = every day');
  assert.deepEqual(K.hoursRanges('Saturday: 10am - 2pm. Weekdays: 9am - 5pm.', 'saturday').map(r => [r[0], r[1]]), [[600, 840]]);
});
test('timeGrounded picks the range for the asked day (guard rows)', () => {
  const rows = [
    ['Yes, 4pm works on Tuesday: Monday to Friday 9am to 5pm.', 'is the office open at 4pm on tuesday?', true],
    ['Yes, 4pm works on Saturday: Saturday 10am to 2pm.', 'is the office open at 4pm on saturday?', false],
    ['No, on Saturday it closes at 2pm.', 'is the office open at 4pm on saturday?', true],
    ['Yes, 11am works: Saturday 10am to 2pm.', 'open at 11am on saturday?', true],
    ['No, on Saturday it is open 10am to 2pm.', 'open at 11am on saturday?', false],
    ['No, the office closes at 5pm on Friday.', 'is the office open at 6pm on friday?', true],
    ['Yes, open at 6pm on Friday.', 'is the office open at 6pm on friday?', false],
  ];
  for (const [reply, q, want] of rows) assert.equal(K.timeGrounded(reply, SENT, q), want, `${q} / ${reply}`);
});
test('Claude on (mock), engine path: Saturday hours questions use the Saturday range', async () => {
  const real = globalThis.fetch; let reply = '';
  globalThis.fetch = async (u, o) => String(u).includes('anthropic') ? { ok: true, json: async () => ({ content: [{ text: reply }] }) } : real(u, o);
  process.env.ANTHROPIC_API_KEY = 'k';
  const ask = q => E.handleMessage({ text: q, client: web, state: {}, history: [] });
  try {
    reply = 'No, on Saturday the office closes at 2pm; it is open Saturday from 10am to 2pm.';
    let r = await ask('is the office open at 4pm on saturday?'); assert.equal(r.intent, 'knowledge'); assert.equal(r.text, reply);
    reply = 'Yes, 4pm works on Saturday.'; r = await ask('is the office open at 4pm on saturday?');
    assert.notEqual(r.text, reply); assert.match(r.text, /10am to 2pm/);
    reply = 'Yes, 4pm works: it is open Monday to Friday from 9am to 5pm.'; r = await ask('is the office open at 4pm on tuesday?'); assert.equal(r.text, reply);
  } finally { globalThis.fetch = real; delete process.env.ANTHROPIC_API_KEY; }
});
test('Claude off: Saturday question answers the verbatim hours sentence', async () => {
  const r = await E.handleMessage({ text: 'is the office open on saturday afternoon?', client: web, state: {}, history: [] });
  assert.equal(r.intent, 'knowledge'); assert.match(r.text, /Saturday from 10am to 2pm/);
});
test('follow-up sweep (10 chats: elliptical KB, offline, switches, crisis, card number) has no misses', async () => {
  const chats = JSON.parse(readFileSync(join(ROOT, 'test/qa-explore/demo-day33.json'), 'utf8')); assert.equal(chats.length, 10);
  assert.deepEqual(await replay(demo, chats), []);
});
