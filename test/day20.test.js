// Day 20: tie-break fix. The engine rule (first-mentioned strong match wins) is unchanged; the demo KB's generic
// "my donations" history keyword became specific phrases ("see/show/view my donations"), so the tax question no
// longer hits history. Plus the
// e2e sandbox client for synced knowledge.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const E = await import('../src/engine.js');
const demo = E.loadClients(join(ROOT, 'config/clients')).demo;

test('single question: "are my donations tax deductible?" goes to tax, not history', () => {
  for (const q of ['are my donations tax deductible?', 'Are my donations tax-deductible', 'can I deduct my donations from tax?'])
    assert.equal(E.retrieve(q, demo).item.id, 'tax', q);
});
test('history phrasings still go to history', () => {
  for (const q of ['show me my donations', 'can I see my donations', 'my donation history', 'list of my donations this year'])
    assert.equal(E.retrieve(q, demo).item.id, 'history', q);
});
test('multi-intent questions still answer the first-mentioned topic and keep the second link', () => {
  const r = E.retrieve('where is my receipt and how do i cancel my monthly gift', demo);
  assert.equal(r.item.id, 'receipt'); // both are portal links, so no second link here
  const r2 = E.retrieve('I want to see my donation history, also is it tax deductible?', demo);
  assert.equal(r2.item.id, 'history'); assert.equal(r2.second?.id, 'tax');
});
test('full reply for the tax question links the FAQ', async () => {
  const r = await E.handleMessage({ text: 'are my donations tax deductible?', client: demo, state: {} });
  assert.equal(r.type, 'answer'); assert.equal(r.kb_id, 'tax');
});
test('e2e sandbox adds the fictional kbsite client only when a mock site is given', async () => {
  const { makeSandbox, listSpecs } = await import('./e2e/run-all.mjs');
  const a = makeSandbox(); assert.ok(!existsSync(join(a.clients, 'kbsite.json'))); rmSync(a.tmp, { recursive: true, force: true });
  const b = makeSandbox('http://127.0.0.1:9'); const k = JSON.parse(readFileSync(join(b.clients, 'kbsite.json'), 'utf8'));
  assert.equal(k.knowledge.source, 'website'); assert.ok(k.allowed_domains.includes('127.0.0.1')); assert.match(k.org_name, /Hope Relief/);
  rmSync(b.tmp, { recursive: true, force: true });
  assert.ok(listSpecs().includes('knowledge.cjs'));
});
