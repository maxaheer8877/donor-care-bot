// Day 28: soft time gate for month/season questions, multi-chunk page excerpts (Claude off), guard rows.
import test from 'node:test'; import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join, dirname } from 'node:path'; import { fileURLToPath } from 'node:url';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'd28-')); delete process.env.ANTHROPIC_API_KEY; delete process.env.EMBEDDINGS_URL;
const filler = n => Array.from({ length: n }, (_, i) => `Our caseworkers visit partner shelter number ${i + 1} to check on supplies and families every week.`).join(' ');
const WINTER = `<!doctype html><html><head><title>Winter appeal</title></head><body><main><h1>Winter appeal</h1>
<p>The winter appeal provides warm blankets and heating support to families during the coldest months.</p>
<p>${filler(8)}</p>
<p>The winter appeal runs from November to February each year. Volunteers for the winter appeal can sign up on the volunteer page.</p></main></body></html>`;
const { mockSite } = await import('./fixtures/mock-site.mjs'); const site = await mockSite({ '/programs/winter': WINTER });
const demo = JSON.parse(readFileSync(join(ROOT, 'config/clients/demo.json'), 'utf8'));
const web = { ...structuredClone(demo), client_id: 'web28', allowed_domains: [...demo.allowed_domains, '127.0.0.1'],
  knowledge: { source: 'website', start_url: site.base + '/', allowed_paths: ['/about', '/programs'], max_pages: 10 } };
const CFG = mkdtempSync(join(tmpdir(), 'd28cfg-')); writeFileSync(join(CFG, 'web28.json'), JSON.stringify(web)); process.env.CLIENTS_DIR = CFG;
const K = await import('../src/knowledge.js'); const E = await import('../src/engine.js');
test.after(() => site.close());
await K.syncKnowledge(web); for (const p of K.listPages('web28')) K.reviewPage('web28', p.id, { approve: true, by: 'test' });
const ask = q => E.handleMessage({ text: q, client: web, state: {}, history: [] });
const pathOf = r => r.intent === 'knowledge' ? new URL(K.listPages('web28').find(p => 'web:' + p.id === r.kb_id).url).pathname : '';

test('winter page is synced as several chunks', () => {
  assert.ok(K.listPages('web28').find(p => p.url.endsWith('/programs/winter')).chunks >= 2);
});
test('month/season questions -> the page season sentence, verbatim', async () => {
  for (const q of ['is the winter appeal running in july?', 'is the winter appeal on in december?', 'which months does the winter appeal run?']) {
    const r = await ask(q); assert.equal(r.intent, 'knowledge', q); assert.equal(pathOf(r), '/programs/winter', q);
    assert.match(r.text, /November to February/, q); assert.doesNotMatch(r.text, /^\s*(yes|no)\b/i, q);
  }
});
test('month guard rows: no month on the page / no content word -> not a soft answer', async () => {
  assert.equal(K.softTimeHit({ score: 1, title: 'Winter appeal', text: 'The winter appeal provides warm blankets during the coldest months.' }, 'is the winter appeal running in july?'), false, 'season name only is not a date');
  for (const q of ['is the shelter open in july?', 'is the office open in august?', 'can i get my receipt in march?']) {
    const r = await ask(q); assert.ok(!(r.intent === 'knowledge' && /November to February/.test(r.text)), q);
  }
  assert.equal(K.softTimeHit({ score: 1, title: 'x', text: 'Gifts in May are matched.' }, 'may i ask about the kitchen?'), false, '"may" as a verb is not a month question');
});
test('multi-chunk excerpt (Claude off): 2 best sentences across chunks of the same page, page order, no filler', async () => {
  const r = await ask('what does the winter appeal give families?');
  assert.equal(r.intent, 'knowledge'); assert.equal(pathOf(r), '/programs/winter');
  assert.match(r.text, /blankets/); assert.doesNotMatch(r.text, /shelter number/);
  const pid = K.listPages('web28').find(p => p.url.endsWith('/programs/winter')).id;
  const ex = K.pageExcerpt('web28', pid, 'what does the winter appeal provide and when does the winter appeal run');
  assert.match(ex, /blankets[\s\S]*November to February/, 'sentences from both chunks, in page order');
  assert.equal(K.pageExcerpt('web28', 'nope', 'winter'), null);
});
test('Claude on: multi-chunk path is skipped (Claude gets the chunks as before)', async () => {
  const real = globalThis.fetch; globalThis.fetch = async (u, o) => String(u).includes('anthropic') ? { ok: true, json: async () => ({ content: [{ text: 'Volunteers can sign up on the volunteer page.' }] }) } : real(u, o);
  process.env.ANTHROPIC_API_KEY = 'k';
  try { const r = await ask('what does the winter appeal give families?'); assert.equal(r.text, 'Volunteers can sign up on the volunteer page.'); }
  finally { globalThis.fetch = real; delete process.env.ANTHROPIC_API_KEY; }
});
test('follow-up works with the server transcript shape (role "donor"), not only "user"', async () => {
  const state = {}, history = [];
  let r = await E.handleMessage({ text: 'is the kitchen open on sundays?', client: web, state, history }); assert.match(r.text, /every Saturday/);
  history.push({ role: 'donor', text: 'is the kitchen open on sundays?' }, { role: 'bot', text: r.text });
  r = await E.handleMessage({ text: 'where is it held?', client: web, state: r.state, history }); assert.match(r.text, /Riverside Hall/);
});
