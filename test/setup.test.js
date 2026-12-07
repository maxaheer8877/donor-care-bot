// Setup wizard: intake -> new client (starter KB + QA), AI + Gmail connections (encrypted, masked), Gmail sending.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createServer as netServer } from 'node:net';
import { mkdtempSync, readFileSync, existsSync, appendFileSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'setup-')); process.env.ADMIN_KEY = 'admin-test-setup'; delete process.env.ANTHROPIC_API_KEY; delete process.env.EMAIL_WEBHOOK_URL;
for (const k of ['GMAIL_USER', 'GMAIL_APP_PASSWORD', 'GMAIL_REFRESH_TOKEN']) delete process.env[k];
const S = await import('../src/setup.js');
const { route, clients } = await import('../src/server.js');
const E = await import('../src/engine.js');
const { drainOutbox } = await import('../src/mailer.js');
const srv = createServer(route); await new Promise(r => srv.listen(0, r));
const base = `http://127.0.0.1:${srv.address().port}`, A = { 'x-admin-key': 'admin-test-setup', 'content-type': 'application/json' };
test.after(() => srv.close());
const call = async (p, method = 'GET', b) => { const r = await fetch(base + p, { method, headers: A, body: b && JSON.stringify(b) }); return { status: r.status, j: await r.json().catch(() => ({})) }; };
const INTAKE = { org_name: 'Maple Grove Shelter', website: 'https://maplegrove.example.org', extra_domains: 'give.maplegrove.example.org', timezone: 'America/Chicago',
  days: [1, 2, 3, 4, 5], start: 9, end: 17, bot_name: 'Ivy', primary_color: '#1F5E3B', accent_color: '#E0A526',
  links: { donate: 'https://maplegrove.example.org/donate', contact: 'https://maplegrove.example.org/contact', portal: 'https://give.maplegrove.example.org/account', faq: 'https://maplegrove.example.org/faq', preferences: 'https://maplegrove.example.org/email', volunteer: 'https://maplegrove.example.org/volunteer' },
  dcm: { name: 'Dana', email: 'dana@maplegrove.example.org' }, backup: { name: 'Lee', email: 'lee@maplegrove.example.org' } };

test('intake checklist covers every setup area and downloads as markdown', async () => {
  const sections = S.CHECKLIST.map(s => s.section).join(' ');
  for (const w of ['Organisation', 'Links', 'People', 'Knowledge', 'Connections', 'Sign-off']) assert.match(sections, new RegExp(w));
  assert.ok(S.CHECKLIST.flatMap(s => s.items).some(i => /App Password/.test(i)) && S.CHECKLIST.flatMap(s => s.items).some(i => /Anthropic/.test(i)));
  const r = await fetch(base + '/admin/setup/checklist.md'); assert.equal(r.status, 200); assert.match(await r.text(), /- \[ \] Donate page/);
  const p = await (await fetch(base + '/admin/setup')).text(); assert.match(p, /Set up a nonprofit/); assert.match(p, /Intake checklist/);
});

test('validation: required fields, https, links only on the nonprofit domains, emails, time zone, no duplicate id', () => {
  const e = S.buildClient({}).errors.join(' | ');
  for (const w of ['org_name', 'website', 'links.donate', 'links.contact', 'dcm.email', 'backup.email']) assert.match(e, new RegExp(w.replace('.', '\\.')));
  const bad = S.buildClient({ ...INTAKE, website: 'http://maplegrove.example.org', links: { ...INTAKE.links, faq: 'https://evil.example.com/faq' }, timezone: 'Mars/Base' }).errors.join(' | ');
  assert.match(bad, /https/); assert.match(bad, /timezone/);
  assert.match(S.buildClient({ ...INTAKE, links: { ...INTAKE.links, faq: 'https://evil.example.com/faq' } }).errors.join(), /link "faq"/);
  assert.match(S.buildClient(INTAKE, { existing: { 'maple-grove-shelter': {} } }).errors.join(), /already exists/);
});

test('built client: starter KB only for given links, org name swapped in, no Arabic, starter QA passes', async () => {
  const { client, qa } = S.buildClient(INTAKE);
  assert.equal(client.client_id, 'maple-grove-shelter'); assert.deepEqual(client.allowed_domains, ['maplegrove.example.org', 'give.maplegrove.example.org']);
  assert.ok(!client.kb.some(e => ['zakat', 'about', 'where_money'].includes(e.id))); assert.ok(client.kb.some(e => e.id === 'receipt'));
  assert.ok(!JSON.stringify(client).includes('Hope Relief')); assert.ok(!Object.keys(client.kb[0]).some(k => k.endsWith('_ar')));
  const { runQa } = await import('../src/qa.js'); const r = await runQa(client, qa);
  assert.ok(qa.length >= 40, 'starter QA has ' + qa.length); assert.ok(r.pct >= 95, r.fails.slice(0, 5).join('\n'));
});

test('wizard API: admin only; creates the client, live in chat right away, saved under DATA_DIR, audited', async () => {
  assert.equal((await fetch(base + '/admin/api/setup/client', { method: 'POST', body: '{}' })).status, 404);
  const r = await call('/admin/api/setup/client', 'POST', INTAKE);
  assert.equal(r.status, 200, JSON.stringify(r.j)); assert.ok(r.j.qa.pct >= 95); assert.match(r.j.snippet, /data-client-id="maple-grove-shelter"/);
  assert.ok(Array.isArray(r.j.lint), 'Day 23: self-check includes keyword lint');
  assert.ok(existsSync(join(process.env.DATA_DIR, 'clients', 'maple-grove-shelter.json')) && existsSync(join(process.env.DATA_DIR, 'qa', 'maple-grove-shelter.json')));
  const c = clients['maple-grove-shelter']; assert.ok(c);
  const a = await E.handleMessage({ text: 'how do I unsubscribe from your emails?', client: c, state: {} }); assert.equal(a.links[0].url, 'https://maplegrove.example.org/email');
  const x = await E.handleMessage({ text: 'I want a refund now', client: c, state: {} }); assert.equal(x.type, 'escalate');
  assert.equal((await call('/admin/api/setup/client', 'POST', INTAKE)).status, 400, 'duplicate refused');
  assert.ok(E.loadClients()['maple-grove-shelter'], 'reloads after restart');
  const au = readFileSync(join(process.env.DATA_DIR, 'audit.jsonl'), 'utf8'); assert.match(au, /client_setup/);
});

test('AI connection: key validated, encrypted at rest, masked in status, applied to the engine; test call; disconnect', async () => {
  assert.equal((await call('/admin/api/integrations', 'PUT', { ai: { key: 'nope' } })).status, 400);
  const key = 'sk-ant-api03-' + 'x'.repeat(30) + 'WXYZ';
  const s = await call('/admin/api/integrations', 'PUT', { ai: { key } }); assert.equal(s.status, 200);
  const st = (await call('/admin/api/integrations')).j; assert.equal(st.ai.connected, true); assert.equal(st.ai.key, '••••WXYZ'); assert.ok(!JSON.stringify(st).includes(key));
  assert.ok(!readFileSync(join(process.env.DATA_DIR, 'integrations.json'), 'utf8').includes(key), 'encrypted at rest');
  assert.equal(process.env.ANTHROPIC_API_KEY, key);
  let seen; const ok = await S.testAi({ fetchImpl: async (u, o) => { seen = o.headers['x-api-key']; return new Response('{"content":[{"text":"OK"}]}', { status: 200 }); } });
  assert.equal(ok.ok, true); assert.equal(seen, key);
  assert.equal((await S.testAi({ fetchImpl: async () => new Response('{}', { status: 401 }) })).error, 'key_rejected');
  await call('/admin/api/integrations', 'PUT', { ai: { disconnect: true } }); assert.equal(process.env.ANTHROPIC_API_KEY, undefined);
});

test('Gmail OAuth: refresh token -> access token -> users.me.messages.send with a proper MIME message; outbox drains via Gmail', async () => {
  const sent = []; const g = createServer((req, res) => { let b = ''; req.on('data', d => b += d); req.on('end', () => {
    if (req.url === '/token') { const p = new URLSearchParams(b); res.writeHead(p.get('refresh_token') === 'rt-good' ? 200 : 400, { 'content-type': 'application/json' }); return res.end('{"access_token":"at-1","expires_in":3600}'); }
    if (req.url === '/gmail/v1/users/me/messages/send' && req.headers.authorization === 'Bearer at-1') { sent.push(Buffer.from(JSON.parse(b).raw.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString()); res.writeHead(200); return res.end('{"id":"m1"}'); }
    res.writeHead(401); res.end('{}'); }); });
  await new Promise(r => g.listen(0, r)); const gb = `http://127.0.0.1:${g.address().port}`;
  process.env.GOOGLE_TOKEN_URL = gb + '/token'; process.env.GMAIL_API_BASE = gb;
  try {
    assert.equal((await call('/admin/api/integrations', 'PUT', { gmail: { mode: 'oauth', user: 'bad' } })).status, 400);
    assert.equal((await call('/admin/api/integrations', 'PUT', { gmail: { mode: 'oauth', user: 'care@maplegrove.example.org', from_name: 'Maple Grove Donor Care', client_id: 'cid', client_secret: 'cs-secret-123', refresh_token: 'rt-good' } })).status, 200);
    const st = (await call('/admin/api/integrations')).j; assert.equal(st.gmail.mode, 'oauth'); assert.equal(st.delivery, 'gmail'); assert.ok(!JSON.stringify(st).includes('rt-good'));
    const t = await call('/admin/api/integrations/test-gmail', 'POST', { to: 'dana@maplegrove.example.org' }); assert.equal(t.j.ok, true, JSON.stringify(t.j));
    assert.match(sent[0], /From: Maple Grove Donor Care <care@maplegrove.example.org>/); assert.match(sent[0], /To: dana@maplegrove.example.org/); assert.match(sent[0], /Subject: Donor Care Bot: Gmail connected/);
    appendFileSync(join(process.env.DATA_DIR, 'outbox.jsonl'), JSON.stringify({ to: 'dana@maplegrove.example.org', subject: 'New ticket T-1', body: 'A donor needs help' }) + '\n');
    const d = await drainOutbox(); assert.equal(d.sent, 1); assert.match(sent[1], /New ticket T-1/);
    assert.equal((await call('/admin/api/integrations/test-gmail', 'POST', { to: 'x' })).status, 400);
  } finally { g.close(); delete process.env.GOOGLE_TOKEN_URL; delete process.env.GMAIL_API_BASE; }
});

test('Gmail App Password (SMTP): login, envelope, data; wrong password reported; disconnect -> outbox only', async () => {
  const got = []; let pass = 'abcdefghijklmnop';
  const smtp = netServer(sock => { let stage = 'cmd', data = ''; sock.write('220 mock ESMTP\r\n'); let step = 0;
    sock.on('data', d => { for (const line of String(d).split('\r\n').filter((l, i, a) => l || i < a.length - 1)) {
      if (stage === 'data') { if (line === '.') { stage = 'cmd'; got.push(data); sock.write('250 queued\r\n'); } else data += line + '\n'; continue; }
      step++;
      if (/^EHLO/.test(line)) sock.write('250-mock\r\n250 AUTH LOGIN\r\n');
      else if (line === 'AUTH LOGIN') sock.write('334 VXNlcm5hbWU6\r\n');
      else if (step === 3) { got.push('user:' + Buffer.from(line, 'base64')); sock.write('334 UGFzc3dvcmQ6\r\n'); }
      else if (step === 4) sock.write(Buffer.from(line, 'base64').toString() === pass ? '235 ok\r\n' : '535 bad\r\n');
      else if (/^MAIL FROM|^RCPT TO/.test(line)) { got.push(line); sock.write('250 ok\r\n'); }
      else if (line === 'DATA') { stage = 'data'; sock.write('354 go\r\n'); }
      else if (line === 'QUIT') { sock.write('221 bye\r\n'); sock.end(); }
    } }); });
  await new Promise(r => smtp.listen(0, r));
  Object.assign(process.env, { SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtp.address().port), SMTP_INSECURE: '1' });
  try {
    assert.equal((await call('/admin/api/integrations', 'PUT', { gmail: { mode: 'smtp', user: 'care@maplegrove.example.org', app_password: 'short' } })).status, 400);
    assert.equal((await call('/admin/api/integrations', 'PUT', { gmail: { mode: 'smtp', user: 'care@maplegrove.example.org', app_password: 'abcd efgh ijkl mnop' } })).status, 200);
    assert.ok(!readFileSync(join(process.env.DATA_DIR, 'integrations.json'), 'utf8').includes('abcdefghijklmnop'));
    const t = await S.testGmail('dana@maplegrove.example.org'); assert.equal(t.ok, true, JSON.stringify(t));
    assert.ok(got.includes('user:care@maplegrove.example.org')); assert.ok(got.includes('RCPT TO:<dana@maplegrove.example.org>'));
    assert.ok(got.some(x => /Subject: Donor Care Bot: Gmail connected/.test(x)));
    pass = 'other'; assert.equal((await S.testGmail('dana@maplegrove.example.org')).error, 'gmail_login_rejected');
    const E2 = await import('../src/guard.js'); // the saved app password counts as a secret for the reply leak check
    assert.equal(process.env.GMAIL_SAVED_SECRET, 'abcdefghijklmnop'); assert.ok(E2);
  } finally { smtp.close(); for (const k of ['SMTP_HOST', 'SMTP_PORT', 'SMTP_INSECURE']) delete process.env[k]; }
  await call('/admin/api/integrations', 'PUT', { gmail: { disconnect: true } });
  assert.equal((await call('/admin/api/integrations')).j.delivery, 'outbox_only');
  assert.equal((await drainOutbox()).sent, 0);
});
