import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'd17-'));
process.env.ADMIN_KEY = 'admin-test-key-17';
delete process.env.DCM_PASSWORD; delete process.env.LEGACY_AUTH;
const A = await import('../src/auth.js');
const E = await import('../src/engine.js');
const T = await import('../src/tickets.js');
const { route, clients } = await import('../src/server.js');

const srv = createServer(route); await new Promise(r => srv.listen(0, r));
const base = `http://127.0.0.1:${srv.address().port}`;
test.after(() => srv.close());
const call = async (method, path, { body, cookie, key } = {}) => {
  const r = await fetch(base + path, { method, redirect: 'manual', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...(key ? { 'x-admin-key': key } : {}) }, body: body && JSON.stringify(body) });
  const txt = await r.text(); let j = null; try { j = JSON.parse(txt); } catch {}
  return { status: r.status, j, txt, cookie: (r.headers.get('set-cookie') || '').split(';')[0], setCookie: r.headers.get('set-cookie') || '' };
};
const signIn = async (email, password) => (await call('POST', '/api/login', { body: { email, password } }));

test('passwords are scrypt-hashed, never stored in plain text', () => {
  const h = A.hashPassword('correct horse battery');
  assert.equal(h.hash.length, 128); assert.ok(A.checkPassword('correct horse battery', h)); assert.ok(!A.checkPassword('wrong', h));
  assert.equal(A.seedAdmin().email, 'admin@localhost'); assert.equal(A.seedAdmin(), null); // only on first boot
  const raw = readFileSync(join(process.env.DATA_DIR, 'users.json'), 'utf8');
  assert.ok(!raw.includes('admin-test-key-17'));
});

test('login sets HttpOnly SameSite=Strict 12h cookie; /api/me and logout', async () => {
  const r = await signIn('ADMIN@localhost', 'admin-test-key-17');
  assert.equal(r.status, 200); assert.equal(r.j.user.role, 'admin');
  assert.match(r.setCookie, /HttpOnly/); assert.match(r.setCookie, /SameSite=Strict/); assert.match(r.setCookie, /Max-Age=43200/);
  assert.equal((await call('GET', '/api/me', { cookie: r.cookie })).j.email, 'admin@localhost');
  assert.equal((await call('GET', '/admin/api/clients', { cookie: r.cookie })).status, 200); // admin APIs accept the session
  await call('POST', '/api/logout', { cookie: r.cookie });
  assert.equal((await call('GET', '/api/me', { cookie: r.cookie })).status, 401);
  assert.equal((await call('GET', '/api/me', { cookie: 'dcb_session=' + 'f'.repeat(64) })).status, 401);
});

test('5 failed logins lock the account for 15 minutes; admin reset unlocks', async () => {
  const a = await signIn('admin@localhost', 'admin-test-key-17');
  assert.equal((await call('POST', '/admin/api/users', { cookie: a.cookie, body: { email: 'pat@example.org', role: 'manager', client: 'demo', password: 'manager-pass-1' } })).status, 200);
  for (let i = 0; i < 5; i++) await signIn('pat@example.org', 'nope');
  const l = await signIn('pat@example.org', 'manager-pass-1'); assert.equal(l.status, 423); assert.equal(l.j.error, 'locked');
  const u = A.loadUsers().find(x => x.email === 'pat@example.org'); assert.ok(u.locked_until - Date.now() > 14 * 60e3);
  assert.equal((await call('PUT', '/admin/api/users/pat%40example.org', { cookie: a.cookie, body: { password: 'manager-pass-2' } })).status, 200); // "forgot password"
  assert.equal((await signIn('pat@example.org', 'manager-pass-2')).status, 200);
  assert.equal(A.login('ghost@example.org', 'x').error, 'bad_login');
});

test('user admin: validation, roles, disable signs out, last admin protected, managers cannot manage users', async () => {
  const a = await signIn('admin@localhost', 'admin-test-key-17');
  const bad = async b => (await call('POST', '/admin/api/users', { cookie: a.cookie, body: b })).j.error;
  assert.equal(await bad({ email: 'x', password: 'long-enough-1' }), 'valid_email_required');
  assert.equal(await bad({ email: 'm2@example.org', role: 'manager', client: 'nope', password: 'long-enough-1' }), 'manager_needs_client');
  assert.equal(await bad({ email: 'm3@example.org', role: 'manager', client: 'demo', password: 'short' }), 'password_too_short');
  assert.equal(await bad({ email: 'm4@example.org', role: 'root', password: 'long-enough-1' }), 'bad_role');
  assert.equal((await call('PUT', '/admin/api/users/admin%40localhost', { cookie: a.cookie, body: { disabled: true } })).j.error, 'last_admin');
  const m = await signIn('pat@example.org', 'manager-pass-2');
  assert.equal((await call('GET', '/admin/api/users', { cookie: m.cookie })).status, 404);
  const list = (await call('GET', '/admin/api/users', { cookie: a.cookie })).j.users;
  assert.ok(list.every(u => !('hash' in u) && !('salt' in u)));
  assert.equal((await call('PUT', '/admin/api/users/pat%40example.org', { cookie: a.cookie, body: { disabled: true } })).status, 200);
  assert.equal((await call('GET', '/api/me', { cookie: m.cookie })).status, 401);
  assert.equal((await signIn('pat@example.org', 'manager-pass-2')).status, 401);
  await call('PUT', '/admin/api/users/pat%40example.org', { cookie: a.cookie, body: { disabled: false } });
  assert.ok(A.loadUsers().length >= 2);
});

test('manager: /dcm + dashboard for own client only; no KB/settings; other client tickets hidden', async () => {
  const demo = clients.demo, other = Object.values(clients).find(c => c.client_id !== 'demo');
  const t1 = (await T.createTicket({ client: demo, category: 'human', priority: 'medium', name: 'Ann', email: 'ann@example.com' })).ticket;
  const t2 = (await T.createTicket({ client: other, category: 'human', priority: 'medium', name: 'Bo', email: 'bo@example.com' })).ticket;
  const m = await signIn('pat@example.org', 'manager-pass-2');
  const tk = await call('GET', '/dcm/api/tickets?client=' + other.client_id, { cookie: m.cookie });
  assert.equal(tk.status, 200); assert.ok(tk.j.tickets.some(t => t.id === t1.id)); assert.ok(!tk.j.tickets.some(t => t.id === t2.id));
  assert.equal((await call('POST', `/dcm/api/close/${t2.id}`, { cookie: m.cookie, body: {} })).status, 404);
  assert.equal((await call('POST', `/dcm/api/note/${t1.id}`, { cookie: m.cookie, body: { text: 'called back' } })).status, 200);
  const d = await call('GET', '/admin/api/dashboard/demo', { cookie: m.cookie });
  assert.equal(d.status, 200); assert.equal(d.j.settings, undefined);
  assert.equal((await call('GET', '/admin/api/dashboard/' + other.client_id, { cookie: m.cookie })).status, 404);
  assert.equal((await call('GET', '/admin/api/settings/demo', { cookie: m.cookie })).status, 404);
  assert.equal((await call('GET', '/admin/api/kb/demo', { cookie: m.cookie })).status, 404);
  assert.equal((await call('GET', '/admin/api/clients', { cookie: m.cookie })).j.clients.length, 1);
  // signed out: /dcm page redirects to /login when users exist and no DCM_PASSWORD
  const r = await call('GET', '/dcm'); assert.equal(r.status, 302);
  assert.equal((await call('GET', '/dcm/api/tickets')).status, 401);
});

test('legacy tokens keep working until LEGACY_AUTH=0; pages served', async () => {
  assert.equal((await call('GET', '/admin/api/clients', { key: 'admin-test-key-17' })).status, 200);
  process.env.LEGACY_AUTH = '0';
  try { assert.equal((await call('GET', '/admin/api/clients', { key: 'admin-test-key-17' })).status, 404); }
  finally { delete process.env.LEGACY_AUTH; }
  for (const p of ['/login', '/admin/users']) { const r = await call('GET', p); assert.equal(r.status, 200); assert.match(r.txt, /<form/); }
  assert.match((await call('GET', '/admin/kb')).txt, /api\/me/);
});

test('card number redacted, rest of the message still answered', async () => {
  const c = E.loadClients().demo;
  const r = await E.handleMessage({ text: 'my card 4111 1111 1111 1111 expired please update it', client: c, state: {} });
  assert.match(r.text, /never share card numbers/); assert.equal(r.kb_id, 'update_details'); assert.ok(!/4111/.test(r.text));
  const r2 = await E.handleMessage({ text: '4111 1111 1111 1111', client: c, state: {} });
  assert.ok(r2.unmatched); // bare number: no guessing
});
