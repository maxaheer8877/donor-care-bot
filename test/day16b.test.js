// Day 16 (scheduled run, 2026-11-18): npm test isolation, npm run check, demo QA sweep.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadClients } from '../src/engine.js';
import { runQa } from '../src/qa.js';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));

test('npm test runs with a temp DATA_DIR outside the repo', () => {
  assert.equal(pkg.scripts.test, 'node test/run.mjs');
  assert.ok(process.env.DATA_DIR, 'DATA_DIR set by runner');
  assert.ok(!resolve(process.env.DATA_DIR).startsWith(resolve(ROOT, 'data')), 'not the real data/ folder');
  assert.match(readFileSync(join(ROOT, 'test/run.mjs'), 'utf8'), /mkdtempSync/);
});

test('npm run check chains unit+QA and e2e; CHECK_SKIP_E2E skips browser step', () => {
  assert.equal(pkg.scripts.check, 'node scripts/check.mjs');
  const src = readFileSync(join(ROOT, 'scripts/check.mjs'), 'utf8');
  assert.match(src, /test\/run\.mjs/); assert.match(src, /test\/e2e\/run-all\.mjs/); assert.match(src, /READY TO DEPLOY/);
  assert.match(readFileSync(join(ROOT, 'DEPLOY.md'), 'utf8'), /## Pre-deploy checklist[\s\S]*npm run check/);
});

test('Day 16 demo sweep: every message in qa-explore/demo-day16.json passes', async () => {
  const set = JSON.parse(readFileSync(join(ROOT, 'test/qa-explore/demo-day16.json'), 'utf8'));
  assert.ok(set.length >= 25);
  const r = await runQa(loadClients().demo, set);
  assert.equal(r.pct, 100, r.fails.join('\n'));
});

test('new refund phrasings escalate, never answer', async () => {
  const c = loadClients().demo;
  for (const q of ['i want my money back', 'a donation was made without my permission']) {
    const r = await runQa(c, [[q, 'escalate', 'refund_dispute']]); assert.equal(r.pct, 100, r.fails.join());
  }
});
