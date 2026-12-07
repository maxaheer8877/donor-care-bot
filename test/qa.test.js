// QA set: realistic donor messages. Measures how many the bot handles correctly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadClients } from '../src/engine.js';
import { QA } from './qa-set.js';
import { runQa } from '../src/qa.js';
const c = loadClients().demo;

test(`QA set: ${QA.length} donor questions`, async () => {
  const { pct, passed, total, fails } = await runQa(c, QA);
  console.log(`QA accuracy ${pct}% (${passed}/${total})`); if (fails.length) console.log(fails.join('\n'));
  assert.ok(pct >= 95, `QA accuracy ${pct}% below 95%\n` + fails.join('\n'));
});
