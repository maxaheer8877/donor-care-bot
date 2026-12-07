import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'dcs-'));
const { route } = await import('../src/server.js');
const srv = createServer(route); await new Promise(r => srv.listen(0, r));
const base = `http://localhost:${srv.address().port}`;
const post = (p, b) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then(r => r.json());

test('config, chat, escalate end to end', async () => {
  const cfg = await fetch(base + '/api/config/demo').then(r => r.json());
  assert.equal(cfg.bot_name, 'Noor'); assert.equal(cfg.dcm, undefined);
  const r1 = await post('/api/chat', { client_id: 'demo', text: 'I want a refund' });
  assert.equal(r1.collect, true);
  const r2 = await post('/api/escalate', { client_id: 'demo', session_id: r1.session_id, name: 'Ali', email: 'ali@x.com' });
  assert.ok(r2.ok); assert.match(r2.text, /DC-\d+/);
  const w = await fetch(base + '/widget.js'); assert.equal(w.status, 200);
  assert.equal((await fetch(base + '/api/config/nope')).status, 404);
  srv.close(); srv.closeAllConnections?.();
});
