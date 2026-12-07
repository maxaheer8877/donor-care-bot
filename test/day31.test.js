// Day 31: elliptical KB follow-ups ("what about changing the amount?") stay on the previous entry only when related;
// clock-time ranges ("9am to 5pm") through timeGrounded (never "yes" outside the hours, never "no" inside them);
// office-hours page (day + clock time) answered verbatim with Claude off; e2e sandbox adds kboffice.
import test from 'node:test'; import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join, dirname } from 'node:path'; import { fileURLToPath } from 'node:url';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'd31-')); delete process.env.ANTHROPIC_API_KEY; delete process.env.EMBEDDINGS_URL;
const { mockSite } = await import('./fixtures/mock-site.mjs'); const site = await mockSite();
const demo = JSON.parse(readFileSync(join(ROOT, 'config/clients/demo.json'), 'utf8'));
const office = { ...structuredClone(demo), client_id: 'off31', allowed_domains: [...demo.allowed_domains, '127.0.0.1'],
  knowledge: { source: 'website', start_url: site.base + '/office', allowed_paths: ['/office'], max_pages: 3 } };
const CFG = mkdtempSync(join(tmpdir(), 'd31cfg-'));
writeFileSync(join(CFG, 'demo.json'), JSON.stringify(demo)); writeFileSync(join(CFG, 'off31.json'), JSON.stringify(office));
process.env.CLIENTS_DIR = CFG;
const K = await import('../src/knowledge.js'); const E = await import('../src/engine.js');
test.after(() => site.close());

async function chat(client, msgs, state = { channel: 'website' }) {
  const h = [], out = [];
  for (const m of msgs) { const r = await E.handleMessage({ text: m, client, state, history: h }); h.push({ role: 'donor', text: m }, { role: 'bot', text: r.text }); out.push(r); }
  return out;
}
const kb = r => r.kb_id || r.intent || r.category || (r.unmatched ? 'miss' : '');

test('elliptical KB follow-ups stay on the previous entry when related', async () => {
  for (const [first, follow, want] of [
    ['how do I change my monthly gift?', 'what about changing the amount?', 'recurring_change'],
    ['how do I change my monthly gift?', 'and what about cancelling?', 'recurring_change'],
    ['how do I change my monthly gift?', 'how about lowering the amount?', 'recurring_change'],
  ]) { const r = await chat(demo, [first, follow]); assert.equal(kb(r[0]), want); assert.equal(kb(r[1]), want, follow); }
});
test('guard rows: new topics still switch, unrelated ellipses never stick, no carry without a previous answer', async () => {
  let r = await chat(demo, ['how do I change my monthly gift?', 'what about my tax receipt?']); assert.equal(kb(r[1]), 'receipt');
  r = await chat(demo, ['how do I change my monthly gift?', 'what about volunteers?']); assert.equal(kb(r[1]), 'volunteer');
  r = await chat(demo, ['how do I change my monthly gift?', 'what about volunteering?']); assert.notEqual(kb(r[1]), 'recurring_change');
  r = await chat(demo, ['how do I change my monthly gift?', 'what about the weather?']); assert.notEqual(kb(r[1]), 'recurring_change');
  r = await chat(demo, ['how do I change my monthly gift?', 'what about your football team?']); assert.notEqual(kb(r[1]), 'recurring_change');
  r = await chat(demo, ['what about changing the amount?']); assert.equal(r[0].unmatched, true);
  assert.ok(E.ELLIPSIS_RE.test('and for bank transfers?')); assert.ok(!E.ELLIPSIS_RE.test('how do I change the amount?'));
});
test('timeGrounded clock times: yes only inside the hours, no only outside them', () => {
  const S = 'Our donor care office is open Monday to Friday from 9am to 5pm for questions about gifts and receipts.';
  assert.deepEqual(K.hoursRanges(S), [[540, 1020]]); assert.deepEqual(K.hoursRanges('open 9:30am - 12:30pm'), [[570, 750]]);
  const ok = (r, q) => assert.ok(K.timeGrounded(r, S, q), r + ' | ' + q), bad = (r, q) => assert.equal(K.timeGrounded(r, S, q), false, r + ' | ' + q);
  ok('Yes, it is open Monday to Friday until 5pm, so 4pm on Friday works.', 'is the office open at 4pm on friday?');
  ok('No, it closes at 5pm; it is open 9am to 5pm Monday to Friday.', 'is the office open at 6pm on friday?');
  ok('No, it is open Monday to Friday from 9am to 5pm, not on Saturday.', 'is the office open at 10am on saturday?');
  bad('No, it is open 9am to 5pm.', 'is the office open at 4pm on friday?'); // inside the hours -> never "no"
  bad('Yes, it is open at 6pm on Friday.', 'is the office open at 6pm on friday?'); // outside -> never "yes"
  bad('Yes, open at 10am on Saturday, 9am to 5pm.', 'is the office open at 10am on saturday?'); // day outside the range
  bad('Yes, it is open until 7pm on Monday.', 'is the office open late on monday?'); // invented time
  bad('No, it opens at 8am.', 'is the office open at 8am?'); // time not on the page in a reply
});
test('office page, Claude off: day + clock-time questions get the verbatim hours sentence with the page link', async () => {
  await K.syncKnowledge(office); for (const p of K.listPages('off31')) K.reviewPage('off31', p.id, { approve: true, by: 'test' });
  for (const q of ['is the donor care office open on saturdays?', 'is the office open at 6pm on friday?', 'what are the office hours?']) {
    const [r] = await chat(office, [q]);
    assert.match(r.text, /Monday to Friday from 9am to 5pm/, q); assert.ok(r.links.some(l => /\/office/.test(l.url || l)), q);
  }
});
test('e2e sandbox adds kboffice (office page only) and lists the officehours spec', async () => {
  const { makeSandbox, listSpecs } = await import('./e2e/run-all.mjs');
  const a = makeSandbox(); assert.ok(!existsSync(join(a.clients, 'kboffice.json'))); rmSync(a.tmp, { recursive: true, force: true });
  const b = makeSandbox('http://127.0.0.1:9'); const k = JSON.parse(readFileSync(join(b.clients, 'kboffice.json'), 'utf8'));
  assert.deepEqual(k.knowledge.allowed_paths, ['/office']); assert.match(k.knowledge.start_url, /\/office$/); rmSync(b.tmp, { recursive: true, force: true });
  assert.ok(listSpecs().includes('officehours.cjs'));
});
