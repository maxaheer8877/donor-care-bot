// Day 10: named admin users, QA remove/replace/history, client list + all-clients report.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const D = mkdtempSync(join(tmpdir(), 'dcb10-')), Q = mkdtempSync(join(tmpdir(), 'dcb10q-'));
cpSync(new URL('../config/qa', import.meta.url).pathname, Q, { recursive: true });
process.env.DATA_DIR = D; process.env.QA_DIR = Q; process.env.ADMIN_KEY = 'machine-key-test';
process.env.ADMIN_USERS = 'Ahmed:ahmed-token-0123456789,bilal:short,sara:sara-token-0123456789';
const { route, adminUsers } = await import('../src/server.js');
const { createServer } = await import('node:http');

test('adminUsers parses names, lowercases, drops short tokens and bad entries', () => {
  const m = adminUsers('Ahmed:ahmed-token-0123456789,bilal:short,:x,bad name:zzzzzzzzzzzzzzzzzz,sara:sara-token-0123456789');
  assert.deepEqual([...m.values()].sort(), ['ahmed', 'sara']);
});

test('HTTP: user token records real name, ADMIN_KEY uses body.by, QA remove/replace/history, clients + report-all', async () => {
  const srv = createServer(route).listen(0); const base = `http://localhost:${srv.address().port}`;
  const call = (m, p, key, b) => fetch(base + p, { method: m, headers: { 'x-admin-key': key, 'content-type': 'application/json' }, body: b && JSON.stringify(b) });
  const U = 'ahmed-token-0123456789', M = 'machine-key-test';
  try {
    assert.equal((await call('GET', '/admin/api/clients', 'short')).status, 404); // too-short token is not a login
    const cl = await (await call('GET', '/admin/api/clients', U)).json();
    assert.equal(cl.you, 'ahmed'); assert.ok(cl.clients.some(c => c.client_id === 'demo'));
    assert.equal((await (await call('GET', '/admin/api/clients', M)).json()).you, null);

    const before = (await (await call('GET', '/admin/api/qa/demo', U)).json()).questions;
    const target = before.find(r => r[1] === 'answer');
    // replace: bad link rejected, nothing written
    assert.equal((await (await call('PUT', '/admin/api/qa/demo', U, { old_message: target[0], expect: 'nope' })).json()).error, 'unknown_link');
    assert.equal((await call('PUT', '/admin/api/qa/demo', U, { old_message: 'not a real question xyz' })).status, 404);
    const rep = await (await call('PUT', '/admin/api/qa/demo', U, { by: 'impostor', old_message: target[0], message: target[0] + ' please' })).json();
    assert.equal(rep.ok, true, JSON.stringify(rep)); assert.equal(rep.by, 'ahmed'); assert.ok(rep.backup);
    // remove via machine key with body.by
    const rm = await (await call('DELETE', '/admin/api/qa/demo', M, { by: 'n8n', message: target[0] + ' PLEASE ' })).json();
    assert.equal(rm.ok, true); assert.equal(rm.total, before.length - 1);
    assert.equal((await call('DELETE', '/admin/api/qa/demo', M, { message: target[0] + ' please' })).status, 404);

    const h = await (await call('GET', '/admin/api/qa/demo/history', U)).json();
    assert.equal(h.backups.length, 2); assert.equal(h.backups[0].rows, before.length);
    assert.deepEqual(h.changes.map(c => [c.action, c.who]), [['qa_remove', 'n8n'], ['qa_replace', 'ahmed']]);
    assert.equal((await call('GET', '/admin/api/qa/nope/history', U)).status, 404);

    const all = await (await call('GET', '/admin/report-all', U)).json();
    assert.ok(all.reports.length >= 3); assert.ok(all.reports.every(r => typeof r.text === 'string' && r.client_id));
    assert.equal((await call('GET', '/admin/report-all', 'wrong')).status, 404);
  } finally { srv.close(); }
});
