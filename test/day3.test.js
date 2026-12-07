import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'd3-'));
process.env.DCM_PASSWORD = 'test-pass';
const { loadClients, handleMessage, fixTypos, lev } = await import('../src/engine.js');
const { dcmAuth } = await import('../src/dcm.js');
const { route } = await import('../src/server.js');
const c = loadClients().demo;
const ask = (text, state = {}) => handleMessage({ text, client: c, state });
const ca = { ...c, arabic_enabled: true }; // Arabic is off for launch; these tests keep the later-phase code working
const askAr = (text, state = {}) => handleMessage({ text, client: ca, state });

test('typos: transpositions and risk words are corrected, plurals kept', () => {
  assert.equal(lev('reciept', 'receipt'), 1);
  assert.equal(fixTypos('i want a refnud'), 'i want a refund');
  assert.equal(fixTypos('past donations'), 'past donations');
  assert.equal(fixTypos('hello there'), 'hello there');
});
test('multi-intent: answers both with two whitelisted links', async () => {
  const r = await ask('my card was declined, also is it tax deductible?');
  assert.deepEqual(r.links.map(l => l.url), [c.links.donate.url, c.links.faq.url]);
  assert.match(r.text, /FAQ/);
});
test('multi-intent: escalation beats answers', async () => {
  assert.equal((await ask('I need a refund and a receipt')).type, 'escalate');
});
test('Arabic: reply in Arabic with same link and lang flag', async () => {
  const r = await askAr('كيف أدفع الزكاة؟');
  assert.equal(r.lang, 'ar'); assert.equal(r.links[0].url, c.links.zakat.url); assert.match(r.text, /الزكاة/);
  const q = await askAr('أريد إيصال تبرعي');
  assert.equal(q.type, 'question'); assert.equal(q.lang, 'ar');
  const a = await askAr('عبر الموقع', q.state);
  assert.equal(a.type, 'answer'); assert.equal(a.lang, 'ar'); assert.equal(a.links[0].url, c.links.portal_fru.url);
});
test('Arabic crisis: urgent + emergency number', async () => {
  const r = await ask('أنا في خطر'); assert.equal(r.type, 'crisis'); assert.match(r.text, /911/);
});
test('bug fix: "Another way" quick reply routes to offline, not website', async () => {
  const q = await ask('I need my receipt');
  const r = await ask('Another way', q.state);
  assert.equal(r.category, 'offline_gift');
});
test('DCM auth: disabled without password, denies wrong password', () => {
  const req = p => ({ headers: { authorization: 'Basic ' + Buffer.from('dcm:' + p).toString('base64') } });
  assert.equal(dcmAuth(req('x'), ''), 'disabled');
  assert.equal(dcmAuth(req('nope'), 'test-pass'), 'denied');
  assert.equal(dcmAuth({ headers: {} }, 'test-pass'), 'denied');
  assert.equal(dcmAuth(req('test-pass'), 'test-pass'), 'ok');
});
test('DCM view: lists open tickets and closes one', async () => {
  const srv = createServer(route); await new Promise(r => srv.listen(0, r));
  const base = `http://localhost:${srv.address().port}`;
  const H = { authorization: 'Basic ' + Buffer.from('dcm:test-pass').toString('base64') };
  try {
    const r1 = await fetch(base + '/api/chat', { method: 'POST', body: JSON.stringify({ client_id: 'demo', text: 'I was double charged' }) }).then(r => r.json());
    await fetch(base + '/api/escalate', { method: 'POST', body: JSON.stringify({ client_id: 'demo', session_id: r1.session_id, name: 'Test Donor', email: 'td@example.com' }) });
    assert.equal((await fetch(base + '/dcm/api/tickets')).status, 401);
    const page = await fetch(base + '/dcm', { headers: H }); assert.equal(page.status, 200); assert.match(await page.text(), /Open donor care tickets/);
    const { tickets } = await fetch(base + '/dcm/api/tickets?client=demo', { headers: H }).then(r => r.json());
    assert.equal(tickets.length, 1); assert.equal(tickets[0].category, 'refund_dispute');
    assert.equal((await fetch(base + '/dcm/api/close/' + tickets[0].id, { method: 'POST', headers: H })).status, 200);
    const after = await fetch(base + '/dcm/api/tickets', { headers: H }).then(r => r.json());
    assert.equal(after.tickets.length, 0);
    const ar = await fetch(base + '/api/chat', { method: 'POST', body: JSON.stringify({ client_id: 'demo', text: 'كيف يمكنني التطوع؟' }) }).then(r => r.json());
    assert.equal(ar.lang, 'en'); // Arabic off for launch: English reply
  } finally { srv.close(); srv.closeAllConnections?.(); }
});
test('bug fix: SLA due is exactly closing time, no stray minutes', async () => {
  const T = await import('../src/tickets.js');
  const due = T.slaDue('high', c, new Date('2026-11-05T23:37:12Z')); // Thu 6:37pm ET -> Fri 5:00pm ET
  assert.equal(due.toISOString(), '2026-11-06T22:00:00.000Z');
});
