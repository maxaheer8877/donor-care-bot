// Widget text helpers (Day 11 QA): run the real functions from public/widget.js against every approved answer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path'; import { fileURLToPath } from 'node:url';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const { loadClients } = await import('../src/engine.js');
const src = readFileSync(join(ROOT, 'public/widget.js'), 'utf8');
const a = src.indexOf('    function sentences(text)'), b = src.indexOf('    // Type text into el');
const { bubbles } = new Function(src.slice(a, b) + ';return { sentences, bubbles };')();

test('bubbles never split abbreviations or initials ("U.S.", "e.g.", "Dr.")', () => {
  assert.deepEqual(bubbles('SAPA is a U.S. nonprofit founded in 2019. It is based in Dallas.'), ['SAPA is a U.S. nonprofit founded in 2019. It is based in Dallas.']);
  assert.equal(bubbles('Declines come from e.g. a mismatch. Try again.').length, 1);
  assert.equal(bubbles('Zakat is 2.5% of wealth. Use the calculator. Ask a scholar.').length, 2);
});
test('every approved answer of every client splits cleanly: no lost text, no bubble ending in an abbreviation', () => {
  for (const [id, c] of Object.entries(loadClients())) for (const k of c.kb) {
    const parts = bubbles(k.answer);
    assert.equal(parts.join(' ').replace(/\s+/g, ' '), k.answer.replace(/\s+/g, ' ').trim(), `${id}/${k.id} text changed`);
    for (const p of parts) {
      assert.doesNotMatch(p, /(^|\s)([A-Z]|U\.S|e\.g|i\.e|Dr|Mr|No)\.$/, `${id}/${k.id} bubble ends on an abbreviation: "${p}"`);
      assert.ok(p.length <= 320, `${id}/${k.id} bubble too long (${p.length})`);
    }
  }
});
