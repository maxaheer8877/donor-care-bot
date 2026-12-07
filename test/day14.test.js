// Day 14: built-in mascot assets, admin sign-in/switcher UI, SAPA operations pass (chat -> ticket -> close -> CSAT -> audit).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';

const D = mkdtempSync(join(tmpdir(), 'dcb14-')), Q = mkdtempSync(join(tmpdir(), 'dcb14q-'));
cpSync(new URL('../config/qa', import.meta.url).pathname, Q, { recursive: true });
process.env.DATA_DIR = D; process.env.QA_DIR = Q; process.env.ADMIN_KEY = 'machine-key-14';
process.env.ADMIN_USERS = 'ahmed:ahmed-token-0123456789';
process.env.CSAT_WEBHOOK_SECRET = 'csat-secret-14';
const { route } = await import('../src/server.js');
const { assetPng, ASSETS } = await import('../src/assets.js');

async function withServer(fn) {
  const srv = createServer(route).listen(0); const base = `http://localhost:${srv.address().port}`;
  try { await fn(base); } finally { srv.close(); }
}
const post = (base, p, body, h = {}) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', ...h }, body: JSON.stringify(body) });

test('built-in avatar PNGs are valid and served without files on disk', async () => {
  for (const n of Object.keys(ASSETS)) assert.deepEqual([...assetPng(n).subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(assetPng('../etc/passwd'), null); assert.equal(assetPng('toString'), null);
  await withServer(async base => {
    const r = await fetch(base + '/assets/givemate-192.png');
    assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'image/png');
    assert.ok((await r.arrayBuffer()).byteLength > 100);
    assert.equal((await fetch(base + '/assets/nope.png')).status, 404);
  });
});

test('every client avatar_url under /assets resolves', async () => {
  const { clients } = await import('../src/server.js');
  await withServer(async base => {
    for (const c of Object.values(clients)) if (c.avatar_url?.startsWith('/assets/')) assert.equal((await fetch(base + c.avatar_url)).status, 200, c.client_id);
  });
});

test('admin page has named sign-in, sign-out and a client switcher; clients API names the user', async () => {
  await withServer(async base => {
    const html = await (await fetch(base + '/admin/kb')).text();
    for (const s of ['id="so"', 'id="who"', 'Signed in as', 'dcb_client', 'id="cl"']) assert.ok(html.includes(s), s);
    const j = await (await fetch(base + '/admin/api/clients', { headers: { 'x-admin-key': 'ahmed-token-0123456789' } })).json();
    assert.equal(j.you, 'ahmed'); assert.ok(j.clients.some(c => c.client_id === 'sapa'));
    assert.equal((await (await fetch(base + '/admin/api/clients', { headers: { 'x-admin-key': 'machine-key-14' } })).json()).you, null);
    assert.equal((await fetch(base + '/admin/api/clients', { headers: { 'x-admin-key': 'wrong' } })).status, 404);
  });
});

test('SAPA operations pass: chat -> ticket -> close -> CSAT, audit logged, never auto-acts', async () => {
  await withServer(async base => {
    const c1 = await (await post(base, '/api/chat', { client_id: 'sapa', text: 'I was charged twice by mistake' })).json();
    assert.equal(c1.type, 'escalate'); assert.equal(c1.collect, true); assert.ok(!/refunded|approved/i.test(c1.text));
    const t = await (await post(base, '/api/escalate', { client_id: 'sapa', session_id: c1.session_id, name: 'Test Donor', email: 'test.donor@example.org', details: 'card 4111 1111 1111 1111' })).json();
    assert.ok(t.ok && /^DC-\d+$/.test(t.ticket_id));
    assert.equal((await post(base, '/api/csat', { ticket_id: t.ticket_id, from: 'test.donor@example.org', text: 'YES' }, { 'x-csat-secret': 'csat-secret-14' })).status, 409); // not closed yet
    assert.equal((await post(base, '/admin/close/' + t.ticket_id, {}, { 'x-admin-key': 'machine-key-14' })).status, 200);
    assert.equal((await post(base, '/api/csat', { ticket_id: t.ticket_id, from: 'someone@else.org', text: 'YES' }, { 'x-csat-secret': 'csat-secret-14' })).status, 403);
    const cs = await (await post(base, '/api/csat', { ticket_id: t.ticket_id, from: 'test.donor@example.org', text: 'YES' }, { 'x-csat-secret': 'csat-secret-14' })).json();
    assert.equal(cs.resolved, true);
    const au = await (await fetch(base + '/admin/api/audit?client=sapa', { headers: { 'x-admin-key': 'machine-key-14' } })).json();
    assert.ok(au.entries.some(e => e.action === 'ticket_close' && e.target === t.ticket_id));
    const { loadTickets } = await import('../src/tickets.js');
    const tk = loadTickets().find(x => x.id === t.ticket_id);
    assert.equal(tk.category, 'refund_dispute'); assert.ok(!JSON.stringify(tk).includes('4111 1111'));
  });
});
