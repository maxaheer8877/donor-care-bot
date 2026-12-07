// Day 34: Google sign-in (mock Google server: auth redirect, token exchange, tokeninfo checks, invite-only),
// Google-only users (no password), and Donor Care Manager / Backup Manager contacts editable in /admin/dashboard.
import { test } from 'node:test'; import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'd34-'));
process.env.ADMIN_KEY = 'admin-test-key-34'; delete process.env.DCM_PASSWORD; delete process.env.LEGACY_AUTH;
// Mock Google: token endpoint returns an id_token = base64 JSON of claims; tokeninfo decodes it.
let claims = {}; const seen = [];
const g = createServer(async (req, res) => {
  let b = ''; for await (const c of req) b += c; seen.push({ url: req.url, body: b });
  if (req.url === '/token') { const p = new URLSearchParams(b); if (p.get('code') !== 'good-code' || p.get('client_secret') !== 'sec') { res.writeHead(400); return res.end('{}'); }
    res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ id_token: Buffer.from(JSON.stringify(claims)).toString('base64url') })); }
  if (req.url.startsWith('/tokeninfo')) { const t = new URL(req.url, 'http://x').searchParams.get('id_token'); res.writeHead(200, { 'content-type': 'application/json' }); return res.end(Buffer.from(t, 'base64url').toString()); }
  res.writeHead(404); res.end();
});
await new Promise(r => g.listen(0, r)); const G = `http://127.0.0.1:${g.address().port}`;
process.env.GOOGLE_OAUTH_BASE = G + '/auth'; process.env.GOOGLE_TOKEN_URL = G + '/token'; process.env.GOOGLE_TOKENINFO_URL = G + '/tokeninfo';
const A = await import('../src/auth.js'); A.seedAdmin();
const { route, clients } = await import('../src/server.js');
const T = await import('../src/tickets.js');
const srv = createServer(route); await new Promise(r => srv.listen(0, r));
const base = `http://127.0.0.1:${srv.address().port}`;
test.after(() => { srv.close(); g.close(); });
const call = async (method, path, { body, cookie } = {}) => {
  const r = await fetch(base + path, { method, redirect: 'manual', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) });
  const txt = await r.text(); let j = null; try { j = JSON.parse(txt); } catch {}
  return { status: r.status, j, txt, location: r.headers.get('location') || '', cookie: (r.headers.get('set-cookie') || '').split(';')[0], setCookie: r.headers.get('set-cookie') || '' };
};
const on = () => { process.env.GOOGLE_OAUTH_CLIENT_ID = 'cid.apps.googleusercontent.com'; process.env.GOOGLE_OAUTH_CLIENT_SECRET = 'sec'; };
const off = () => { delete process.env.GOOGLE_OAUTH_CLIENT_ID; delete process.env.GOOGLE_OAUTH_CLIENT_SECRET; delete process.env.GOOGLE_OAUTH_HD; };
const good = email => ({ aud: 'cid.apps.googleusercontent.com', iss: 'https://accounts.google.com', exp: String(Math.floor(Date.now() / 1000) + 600), email, email_verified: 'true' });
async function flow(email, { claimsOverride = {}, next = '', code = 'good-code' } = {}) {
  const s = await call('GET', '/auth/google' + (next ? '?next=' + encodeURIComponent(next) : ''));
  const state = new URL(s.location).searchParams.get('state'), nonce = new URL(s.location).searchParams.get('nonce');
  claims = { ...good(email), nonce, ...claimsOverride };
  return { start: s, cb: await call('GET', `/auth/google/callback?code=${code}&state=${state}`) };
}

test('Google sign-in is off until the client id + secret are set (password sign-in unaffected)', async () => {
  off();
  assert.deepEqual((await call('GET', '/api/auth/config')).j, { google: false, password: true });
  assert.equal((await call('GET', '/auth/google')).location, '/login?error=google_off');
  assert.match((await call('GET', '/auth/google/callback?code=x&state=y')).location, /error=google_off/);
  assert.equal((await call('POST', '/api/login', { body: { email: 'admin@localhost', password: 'admin-test-key-34' } })).status, 200);
  assert.match((await call('GET', '/login')).txt, /Sign in with Google/); // button exists, hidden until config says google
});
test('Google flow: redirect carries client id, redirect uri, scope, state; invited admin gets a session', async () => {
  on(); process.env.PUBLIC_BASE_URL = 'https://bot.example.org';
  assert.equal((await call('GET', '/api/auth/config')).j.google, true);
  const { start, cb } = await flow('admin@localhost', { next: '/admin/kb' });
  const u = new URL(start.location);
  assert.equal(u.origin + u.pathname, G + '/auth'); assert.equal(u.searchParams.get('client_id'), 'cid.apps.googleusercontent.com');
  assert.equal(u.searchParams.get('redirect_uri'), 'https://bot.example.org/auth/google/callback'); assert.match(u.searchParams.get('scope'), /openid email/);
  assert.equal(cb.status, 200); assert.match(cb.setCookie, /HttpOnly/); assert.match(cb.setCookie, /SameSite=Strict/); assert.match(cb.setCookie, /Secure/);
  assert.match(cb.txt, /\/admin\/kb/);
  assert.equal((await call('GET', '/api/me', { cookie: cb.cookie })).j.role, 'admin');
  delete process.env.PUBLIC_BASE_URL;
});
test('Google flow refuses: uninvited email, disabled user, wrong audience/issuer, unverified, expired, bad code, replayed state, wrong domain', async () => {
  on();
  assert.match((await flow('stranger@gmail.com')).cb.location, /error=not_invited/);
  for (const o of [{ aud: 'other' }, { iss: 'evil.example' }, { email_verified: 'false' }, { exp: '1' }, { nonce: 'wrong' }])
    assert.match((await flow('admin@localhost', { claimsOverride: o })).cb.location, /error=google_failed/, JSON.stringify(o));
  assert.match((await flow('admin@localhost', { code: 'bad' })).cb.location, /error=google_failed/);
  const s = await call('GET', '/auth/google'), st = new URL(s.location).searchParams.get('state'); claims = { ...good('admin@localhost'), nonce: new URL(s.location).searchParams.get('nonce') };
  assert.equal((await call('GET', `/auth/google/callback?code=good-code&state=${st}`)).status, 200);
  assert.match((await call('GET', `/auth/google/callback?code=good-code&state=${st}`)).location, /google_failed/, 'state is single-use');
  assert.match((await call('GET', '/auth/google/callback?code=good-code&state=made-up')).location, /google_failed/);
  process.env.GOOGLE_OAUTH_HD = 'aeondigital.example';
  assert.match((await flow('admin@localhost', { claimsOverride: { hd: 'gmail.com' } })).cb.location, /not_invited/);
  delete process.env.GOOGLE_OAUTH_HD;
  assert.match(new URL((await call('GET', '/auth/google?next=https://evil.example')).location).searchParams.get('state'), /^[a-f0-9]{48}$/);
});
test('admin adds a Google-only manager (no password); they sign in with Google, land on /dcm, cannot use a password', async () => {
  on();
  const admin = (await call('POST', '/api/login', { body: { email: 'admin@localhost', password: 'admin-test-key-34' } })).cookie;
  const add = await call('POST', '/admin/api/users', { cookie: admin, body: { email: 'Manager@HopeRelief.example.org', name: 'Ayesha', role: 'manager', client: 'demo', password: '' } });
  assert.equal(add.status, 200, add.txt);
  const { cb } = await flow('manager@hoperelief.example.org'); assert.equal(cb.status, 200); assert.match(cb.txt, /\/dcm/);
  const me = (await call('GET', '/api/me', { cookie: cb.cookie })).j; assert.equal(me.role, 'manager'); assert.equal(me.client, 'demo');
  assert.equal((await call('POST', '/api/login', { body: { email: 'manager@hoperelief.example.org', password: '' } })).status, 401);
  assert.equal((await call('PUT', '/admin/api/users/manager%40hoperelief.example.org', { cookie: admin, body: { disabled: true } })).status, 200);
  assert.match((await flow('manager@hoperelief.example.org')).cb.location, /not_invited/);
  off(); // with Google off, a new user still needs a password
  assert.equal((await call('POST', '/admin/api/users', { cookie: admin, body: { email: 'x@hoperelief.example.org', role: 'manager', client: 'demo' } })).j.error, 'password_too_short');
});
test('Donor Care Manager + Backup Manager contacts: saved in the dashboard, used by tickets and SLA breach at once', async () => {
  const admin = (await call('POST', '/api/login', { body: { email: 'admin@localhost', password: 'admin-test-key-34' } })).cookie;
  const put = b => call('PUT', '/admin/api/settings/demo', { cookie: admin, body: b });
  assert.equal((await put({ contacts: { dcm_email: 'not-an-email' } })).status, 400);
  assert.equal((await put({ contacts: { dcm_email: 'same@hoperelief.example.org', backup_email: 'same@hoperelief.example.org' } })).j.error, 'same_contact');
  const ok = await put({ contacts: { dcm_name: 'Ayesha <b>', dcm_email: 'Ayesha@HopeRelief.example.org', backup_name: 'Omar', backup_email: 'omar@hoperelief.example.org' } });
  assert.equal(ok.status, 200, ok.txt);
  const c = clients.demo; assert.equal(c.dcm.email, 'ayesha@hoperelief.example.org'); assert.equal(c.dcm.name, 'Ayesha b'); assert.equal(c.backup.email, 'omar@hoperelief.example.org');
  const d = (await call('GET', '/admin/api/dashboard/demo', { cookie: admin })).j; assert.equal(d.escalation_contacts.backup.email, 'omar@hoperelief.example.org');
  const { ticket: t } = await T.createTicket({ client: c, category: 'refund', priority: 'medium', name: 'Test Donor', email: 'donor@example.org', details: 'test' });
  assert.equal(t.assignee, 'ayesha@hoperelief.example.org');
  await T.slaSweep(clients, new Date(Date.now() + 30 * 86400e3));
  const out = readFileSync(join(process.env.DATA_DIR, 'outbox.jsonl'), 'utf8');
  assert.match(out, /omar@hoperelief\.example\.org/, 'breach goes to the backup manager');
  // clearing the contacts goes back to the config values; the config file itself is never edited
  assert.equal((await put({ contacts: {} })).status, 200); assert.equal(c.dcm.email, 'donorcare@hoperelief.example.org'); assert.equal(c.backup.email, 'backup@hoperelief.example.org');
  assert.match(readFileSync(new URL('../config/clients/demo.json', import.meta.url), 'utf8'), /donorcare@hoperelief\.example\.org/);
  assert.match((await call('GET', '/admin/dashboard', { cookie: admin })).txt, /Backup Manager email/);
});
test('Knowledge source set in the dashboard: paste a Drive folder link -> Sync -> approve -> donor answer from Drive (mock Google Drive)', async () => {
  const { mockDrive } = await import('./fixtures/mock-drive.mjs'); const md = await mockDrive();
  process.env.DRIVE_API_BASE = md.base; process.env.GOOGLE_SERVICE_ACCOUNT_JSON = JSON.stringify(md.sa);
  try {
    const admin = (await call('POST', '/api/login', { body: { email: 'admin@localhost', password: 'admin-test-key-34' } })).cookie;
    const put = b => call('PUT', '/admin/api/settings/demo', { cookie: admin, body: b });
    assert.equal((await put({ knowledge: { source: 'drive', folder_id: 'nope' } })).j.error, 'invalid_folder');
    assert.equal((await put({ knowledge: { source: 'website', start_url: 'http://insecure.example.org' } })).j.error, 'invalid_url');
    assert.equal((await put({ knowledge: { source: 'drive', folder_id: 'https://drive.google.com/drive/folders/folderHOPE1?usp=sharing' } })).status, 200);
    assert.deepEqual(clients.demo.knowledge, { source: 'drive', folder_id: 'folderHOPE1' });
    assert.match((await call('GET', '/admin/api/dashboard/demo', { cookie: admin })).j.knowledge_status, /folderHOPE1.*Service account connected/);
    const s = await call('POST', '/admin/api/knowledge/demo/sync', { cookie: admin, body: { by: 'test' } }); assert.equal(s.j.ok, true, s.txt); assert.equal(s.j.pages, 2);
    const ask = async text => (await call('POST', '/api/chat', { body: { client_id: 'demo', text } })).j;
    assert.doesNotMatch((await ask('how do matching gifts from my employer work')).text, /HR team/, 'pending pages are never used');
    for (const p of (await call('GET', '/admin/api/knowledge/demo', { cookie: admin })).j.pages) await call('POST', `/admin/api/knowledge/demo/${p.id}/approve`, { cookie: admin, body: { by: 'test' } });
    const a = await ask('how do matching gifts from my employer work');
    assert.match(a.text, /HR team/); assert.equal(a.links[0].url, 'https://hoperelief.example.org/matching-gifts');
    assert.match((await ask('are donations tax deductible?')).text, /tax deductibility/i, 'approved KB answers still come first');
    // back to the config value
    assert.equal((await put({ knowledge: { source: 'config' } })).status, 200); assert.equal(clients.demo.knowledge, undefined);
  } finally { md.close(); delete process.env.DRIVE_API_BASE; delete process.env.GOOGLE_SERVICE_ACCOUNT_JSON; }
});
