// Day 24: inline keyword-lint findings in /admin/kb, paraphrase multi-turn sweep, run-multiturn import safety.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, cpSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const E = await import('../src/engine.js');
const { listKb } = await import('../src/kbreview.js');
const { replay } = await import('./qa-explore/run-multiturn.mjs');

test('listKb: every entry carries lint[]; shipped clients are clean', () => {
  for (const id of ['demo', 'sapa', 'riverbend']) { const k = listKb(id); assert.equal(k.lint_total, 0, id); assert.ok(k.kb.every(e => Array.isArray(e.lint))); }
});

test('listKb: duplicate + generic keywords are reported on the entries that own them', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kbl-')); cpSync(join(ROOT, 'config/clients'), dir, { recursive: true });
  const f = join(dir, 'demo.json'), c = JSON.parse(readFileSync(f, 'utf8'));
  c.kb.find(e => e.id === 'tax').keywords.push('receipt'); c.kb.find(e => e.id === 'about').keywords.push('my donation');
  return import('node:fs').then(fs => { fs.writeFileSync(f, JSON.stringify(c)); const k = listKb('demo', { dir });
    const by = id => k.kb.find(e => e.id === id).lint;
    assert.ok(by('tax').some(x => x.type === 'duplicate' && x.keyword === 'receipt' && x.other === 'receipt'));
    assert.ok(by('receipt').some(x => x.type === 'duplicate' && x.other === 'tax'));
    assert.ok(by('about').some(x => x.keyword === 'my donation'));
    assert.ok(k.lint_total >= 2); });
});

test('/admin/kb page renders the inline keyword check', () => {
  assert.match(readFileSync(join(ROOT, 'src/kbreview.js'), 'utf8'), /Keyword check: /);
});

test('multi-turn sweep (Day 24): 10 paraphrase chats, 0 misses', async () => {
  const chats = JSON.parse(readFileSync(join(ROOT, 'test/qa-explore/demo-day24.json'), 'utf8'));
  assert.ok(chats.length >= 10);
  assert.deepEqual(await replay(E.loadClients().demo, chats), []);
});
