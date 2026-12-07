import test from 'node:test';
import assert from 'node:assert/strict';
import { loadClients, handleMessage } from '../src/engine.js';
const clients = loadClients();

async function chat(c, msgs) { const state = {}; const out = []; for (const m of msgs) out.push(await handleMessage({ text: m, client: c, state })); return out; }

test('typed yes after an ask-first offer opens the form (no second question)', async () => {
  for (const id of Object.keys(clients)) {
    for (const yes of ['yes', 'Yes please', 'sure!', 'ok', 'go ahead']) {
      const [a, b] = await chat(clients[id], ['I want to leave a gift in my will', yes]);
      assert.equal(a.confirm, true, id);
      assert.equal(b.type, 'escalate', `${id} ${yes}`); assert.equal(b.category, 'major_gift'); assert.ok(!b.confirm);
    }
  }
});
test('typed no keeps chatting with menu chips; no ticket form', async () => {
  for (const no of ['no', 'No thanks', 'not now', 'nope.']) {
    const [, b] = await chat(clients.demo, ['I want to leave a gift in my will', no]);
    assert.equal(b.type, 'answer', no); assert.match(b.text, /No problem/); assert.ok(b.quick_replies.length);
  }
});
test('pending confirm is single-use and a real question still answers normally', async () => {
  const [, b, c] = await chat(clients.demo, ['I want to leave a gift in my will', 'is my donation tax deductible?', 'yes']);
  assert.equal(b.type, 'answer'); assert.notEqual(c.category, 'major_gift');
  const [, d] = await chat(clients.demo, ['I want to leave a gift in my will', 'actually someone is threatening me']);
  assert.equal(d.type, 'crisis');
});
test('urgent hand-offs do not set a pending confirm', async () => {
  const state = {}; await handleMessage({ text: 'I want a refund', client: clients.demo, state });
  assert.ok(!state.pendingConfirm);
});
test('server: typed yes returns collect without confirm', async () => {
  const { route } = await import('../src/server.js');
  const { createServer } = await import('node:http');
  const srv = createServer(route).listen(0); const base = `http://127.0.0.1:${srv.address().port}`;
  const post = b => fetch(base + '/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then(r => r.json());
  const a = await post({ client_id: 'demo', text: 'I want to leave a gift in my will' });
  assert.equal(a.confirm, true);
  const b = await post({ client_id: 'demo', session_id: a.session_id, text: 'yes please' });
  assert.equal(b.collect, true); assert.ok(!b.confirm);
  srv.close();
});
test('SAPA multi-turn sweep (day 13) and demo sweep (day 12) replay with 0 fails', async () => {
  const { replay } = await import('./qa-explore/run-multiturn.mjs');
  const { readFileSync } = await import('node:fs');
  for (const [id, f] of [['sapa', 'sapa-day13.json'], ['demo', 'demo-day12.json']])
    assert.deepEqual(await replay(clients[id], JSON.parse(readFileSync(new URL('./qa-explore/' + f, import.meta.url)))), [], id);
});
