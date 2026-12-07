// SAPA test setup (config/clients/sapa.json + config/qa/sapa.json). Test contacts only: Ahmed's email as DCM + backup.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'sapa-'));
const { loadClients, handleMessage, validateReply } = await import('../src/engine.js');
const { runQa, qaSetFor } = await import('../src/qa.js');
const { route } = await import('../src/server.js');
const s = loadClients().sapa;
const ask = (text, state = {}) => handleMessage({ text, client: s, state });

test(`SAPA QA set passes >= 95%`, async () => {
  const set = await qaSetFor('sapa'); assert.ok(set.length >= 60);
  const r = await runQa(s, set); console.log(`SAPA QA accuracy ${r.pct}% (${r.passed}/${r.total})`);
  assert.ok(r.pct >= 95, r.fails.join('\n'));
});
test('SAPA: every link is on sapa-usa.org and passes the validator; every KB answer is clean', () => {
  for (const [k, l] of Object.entries(s.links)) assert.ok(s.allowed_domains.some(d => new URL(l.url).hostname === d || new URL(l.url).hostname.endsWith('.' + d)), k);
  for (const e of s.kb) {
    const link = e.link === 'portal' ? s.links.portal_fru : s.links[e.link]; assert.ok(link, e.id);
    assert.equal(validateReply({ text: e.answer, links: [link] }, s).ok, true, e.id);
  }
});
test('SAPA: guide-only and safe (no promises, Zakat rulings deferred, crisis urgent)', async () => {
  const z = await ask('Can I pay my zakat here?'); assert.match(z.text, /scholar/);
  const c = await ask('I want to cancel my monthly donation, I gave on the website'); assert.doesNotMatch(c.text, /cancell?ed/i);
  const cr = await ask('I feel unsafe'); assert.equal(cr.priority, 'urgent'); assert.match(cr.text, /911/);
  assert.equal((await ask('There is a charge I did not authorize')).category, 'refund_dispute'); // bug fixed today (engine)
  const card = await ask('my card 4111 1111 1111 1111 was declined'); assert.match(card.text, /never share card numbers/); assert.doesNotMatch(card.text, /4111/);
});
test('SAPA + Fundraise Up: portal steps, magic-link login help, LaunchGood handed off without a link', async () => {
  const r = await ask('how do I get my tax receipt? I gave on your website');
  assert.equal(r.links[0].url, 'https://portal.sapa-usa.org/login'); assert.match(r.steps.join(' '), /Download all receipts/);
  const m = await ask('I want to change the amount of my monthly gift, gave online');
  assert.ok(m.steps.length >= 3 && m.steps.length <= 5, 'quick guide has 3-5 steps'); assert.match(m.steps.join(' '), /View details/); assert.match(m.steps.join(' '), /pause/);
  assert.doesNotMatch(m.text + m.steps.join(' '), /\b(cancell?ed|approved|refunded)\b/i);
  for (const id of ['recurring_change', 'update_details', 'receipt', 'history']) assert.ok(s.kb.find(k => k.id === id).steps.length >= 3, id);
  assert.equal((await ask('Can I pay my zakat here?')).steps, undefined); // no guide where there is no portal link
  const l = await ask("I can't log in to my donor account");
  assert.equal(l.type, 'escalate'); assert.equal(l.category, 'portal_access'); assert.match(l.steps.join(' '), /Get login link/); assert.match(l.steps.join(' '), /24 hours/);
  assert.equal(l.links[0].url, 'https://portal.sapa-usa.org/login');
  const lg = await ask('I gave on LaunchGood, how do I get my receipt');
  assert.equal(lg.type, 'answer'); assert.match(lg.text, /LaunchGood account/); assert.deepEqual(lg.links, []);
  const q = await ask('I need my receipt'); assert.equal(q.type, 'question'); assert.deepEqual(q.quick_replies, ['SAPA website', 'LaunchGood', 'Another way']);
  assert.match((await ask('LaunchGood', q.state)).text, /processed and receipted by LaunchGood/);
  assert.equal((await ask('SAPA website', (await ask('I need my receipt')).state)).links[0].url, 'https://portal.sapa-usa.org/login');
  assert.equal((await ask('Another way', (await ask('I need my receipt')).state)).category, 'offline_gift');
  // Demo client still has its own LaunchGood link (unchanged behaviour)
  const d = await handleMessage({ text: 'I gave on LaunchGood, where is my receipt?', client: loadClients().demo, state: {} });
  assert.equal(d.links[0].url, loadClients().demo.links.portal_lg.url);
});
test('SAPA over HTTP: config hides contacts, ticket goes to the test DCM email, /demo?client=sapa', async () => {
  const srv = createServer(route); await new Promise(r => srv.listen(0, r));
  const base = `http://localhost:${srv.address().port}`;
  const P = (p, b) => fetch(base + p, { method: 'POST', body: JSON.stringify(b) }).then(r => r.json());
  try {
    const cfg = await fetch(base + '/api/config/sapa').then(r => r.json());
    assert.equal(cfg.org_name, 'SAPA'); assert.equal(cfg.dcm, undefined); assert.doesNotMatch(JSON.stringify(cfg), /[\w.+-]+@[\w-]+\.[\w.]+/); // no email addresses leak
    const e = await P('/api/chat', { client_id: 'sapa', text: 'I was double charged' });
    const t = await P('/api/escalate', { client_id: 'sapa', session_id: e.session_id, name: 'Test Donor', email: 'tester@example.com' });
    assert.ok(t.ok); assert.match(t.text, /DC-\d+/);
    const out = readFileSync(join(process.env.DATA_DIR, 'outbox.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
    assert.ok(out.some(m => m.to === s.dcm.email && m.subject.includes(t.ticket_id)));
    assert.match(await fetch(base + '/demo?client=sapa').then(r => r.text()), /data-client-id="sapa"/);
  } finally { srv.close(); srv.closeAllConnections?.(); }
});
