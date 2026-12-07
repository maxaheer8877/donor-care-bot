// Day 15: `npm run e2e` runner — sandboxed config/data copies, spec selection, server boots on the sandbox.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { makeSandbox, listSpecs, startServer } from './e2e/run-all.mjs';

test('e2e runner: package script, all specs listed, E2E_ONLY subset', () => {
  assert.equal(JSON.parse(readFileSync('package.json', 'utf8')).scripts.e2e, 'node test/e2e/run-all.mjs');
  const all = listSpecs('');
  for (const s of ['browser.cjs', 'conversation.cjs', 'sapa.cjs', 'ux.cjs', 'dcm-sapa.cjs']) assert.ok(all.includes(s), s);
  assert.deepEqual(listSpecs('ux, dcm-sapa.cjs'), ['dcm-sapa.cjs', 'ux.cjs']);
});

test('e2e runner: sandbox copies clients + QA, writes there never touch config/', async () => {
  const before = readFileSync('config/qa/demo.json', 'utf8');
  const sb = makeSandbox();
  try {
    assert.ok(existsSync(join(sb.clients, 'sapa.json')) && existsSync(join(sb.qa, 'sapa.json')) && existsSync(sb.data));
    writeFileSync(join(sb.qa, 'demo.json'), '[]');
    assert.equal(readFileSync('config/qa/demo.json', 'utf8'), before);
    const { proc, base } = await startServer(sb, 8000 + Math.floor(Math.random() * 900));
    try {
      const r = await (await fetch(base + '/api/chat', { method: 'POST', body: JSON.stringify({ client_id: 'sapa', text: 'where is my receipt' }) })).json();
      assert.ok(r.text);
      assert.ok(existsSync(join(sb.data, 'chat-log.jsonl')), 'chat log goes to the sandbox DATA_DIR');
      assert.equal((await fetch(base + '/dcm')).status, 401); // DCM_PASSWORD set by the runner
    } finally { proc.kill(); }
  } finally { rmSync(sb.tmp, { recursive: true, force: true }); }
});
