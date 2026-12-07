// Day 17: email + password sign-in for admins and Donor Care Managers.
// Users live in DATA_DIR/users.json (scrypt hashes, never plain passwords). Sessions are in memory
// (HttpOnly, SameSite=Strict cookie, 12h). 5 failed logins lock the account for 15 minutes.
// "Forgot password" = an admin sets a new one in /admin/users (no email dependency).
// Legacy access (x-admin-key tokens, DCM_PASSWORD basic auth) keeps working until LEGACY_AUTH=0.
import { readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scryptSync, randomBytes, timingSafeEqual, createHash } from 'node:crypto';

const DATA = () => process.env.DATA_DIR || join(dirname(fileURLToPath(import.meta.url)), '..', 'data');
const FILE = () => join(DATA(), 'users.json');
export const SESSION_MS = 12 * 3600e3, MAX_FAILS = 5, LOCK_MS = 15 * 60e3, COOKIE = 'dcb_session';
export const ROLES = ['admin', 'manager'];
export const legacyAuth = () => process.env.LEGACY_AUTH !== '0';
// Day 35: sessions survive a redeploy: stored in DATA_DIR/sessions.json keyed by sha256(token) (the cookie value
// itself is never written to disk). Expired entries are dropped on every write.
const SFILE = () => join(DATA(), 'sessions.json');
const th = t => createHash('sha256').update(String(t)).digest('hex');
class SessionStore {
  constructor() { this.m = null; this.f = null; }
  load() { this.f = SFILE(); this.m = new Map(); // re-read each time: small file, and another process may have changed it
    try { for (const [k, v] of Object.entries(JSON.parse(readFileSync(this.f, 'utf8')))) if (v.exp > Date.now()) this.m.set(k, v); } catch {} return this.m; }
  save() { try { mkdirSync(DATA(), { recursive: true }); const now = Date.now(), o = {}; for (const [k, v] of this.m) if (v.exp > now) o[k] = v;
    const tmp = this.f + '.tmp'; writeFileSync(tmp, JSON.stringify(o)); renameSync(tmp, this.f); } catch {} }
  get(t) { return this.load().get(th(t)); }
  set(t, v) { this.load().set(th(t), v); this.save(); return this; }
  delete(t) { const r = this.load().delete(th(t)); if (r) this.save(); return r; }
  deleteRaw(k) { const r = this.load().delete(k); if (r) this.save(); return r; }
  [Symbol.iterator]() { return this.load()[Symbol.iterator](); }
}
const sessions = new SessionStore();

export function hashPassword(pw, salt = randomBytes(16).toString('hex')) {
  return { salt, hash: scryptSync(String(pw), salt, 64).toString('hex') };
}
export function checkPassword(pw, u) {
  if (!u?.hash || !u?.salt) return false;
  const a = Buffer.from(hashPassword(pw, u.salt).hash, 'hex'), b = Buffer.from(u.hash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}
export function loadUsers() { try { return JSON.parse(readFileSync(FILE(), 'utf8')); } catch { return []; } }
function saveUsers(list) {
  mkdirSync(DATA(), { recursive: true });
  const tmp = FILE() + '.tmp'; writeFileSync(tmp, JSON.stringify(list, null, 1)); renameSync(tmp, FILE());
}
const norm = e => String(e || '').trim().toLowerCase();
const validEmail = e => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) || /^[^@\s]+@localhost$/.test(e);
export const publicUser = u => u && ({ email: u.email, name: u.name, role: u.role, client: u.client || null, disabled: !!u.disabled, password: !!(u.hash && u.salt), locked: (u.locked_until || 0) > Date.now() });

// First boot: no users yet + ADMIN_KEY set -> seed one admin (ADMIN_EMAIL, default admin@localhost; password = ADMIN_KEY).
export function seedAdmin() {
  const list = loadUsers(); if (list.length || !process.env.ADMIN_KEY) return null;
  const u = { email: norm(process.env.ADMIN_EMAIL) || 'admin@localhost', name: 'Admin', role: 'admin', client: null, ...hashPassword(process.env.ADMIN_KEY), created_at: new Date().toISOString(), seeded: true };
  saveUsers([u]); return publicUser(u);
}

// Day 34: a user may be created without a password when Google sign-in is on (they sign in with Google only).
export function upsertUser({ email, name, role, client, password, disabled }, { clients = {}, create = false } = {}) {
  const googleOnly = !!(process.env.GOOGLE_OAUTH_CLIENT_ID && process.env.GOOGLE_OAUTH_CLIENT_SECRET) && (password === undefined || password === '');
  if (password === '') password = undefined;
  email = norm(email);
  if (!validEmail(email)) return { ok: false, error: 'valid_email_required' };
  const list = loadUsers(); let u = list.find(x => x.email === email);
  if (create && u) return { ok: false, error: 'exists' };
  if (!create && !u) return { ok: false, error: 'not_found' };
  if (!u) { u = { email, created_at: new Date().toISOString() }; list.push(u); }
  if (role !== undefined) { if (!ROLES.includes(role)) return { ok: false, error: 'bad_role' }; u.role = role; }
  if (!u.role) u.role = 'manager';
  if (client !== undefined) u.client = client || null;
  if (u.role === 'manager' && (!u.client || !clients[u.client])) return { ok: false, error: 'manager_needs_client' };
  if (u.role === 'admin') u.client = null;
  if (name !== undefined) u.name = String(name).trim().slice(0, 80);
  if (!u.name) u.name = email.split('@')[0];
  if (password !== undefined) {
    if (String(password).length < 10) return { ok: false, error: 'password_too_short' };
    Object.assign(u, hashPassword(password)); u.failed = 0; u.locked_until = 0;
    u._signout = true; // reset signs out old sessions
  } else if (create && !googleOnly) return { ok: false, error: 'password_too_short' };
  if (disabled !== undefined) {
    u.disabled = !!disabled;
    if (u.disabled) u._signout = true;
  }
  if (!list.some(x => x.role === 'admin' && !x.disabled)) return { ok: false, error: 'last_admin' };
  if (u._signout) for (const [k, s] of [...sessions]) if (s.email === email) sessions.deleteRaw(k); // only once the change is valid
  delete u._signout; saveUsers(list); return { ok: true, user: publicUser(u) };
}

export function login(email, password, now = Date.now()) {
  email = norm(email); const list = loadUsers(), u = list.find(x => x.email === email);
  if (!u || u.disabled) { if (!u) hashPassword(password); return { ok: false, error: 'bad_login' }; }
  if ((u.locked_until || 0) > now) return { ok: false, error: 'locked', until: new Date(u.locked_until).toISOString() };
  if (!checkPassword(password, u)) {
    u.failed = (u.failed || 0) + 1;
    if (u.failed >= MAX_FAILS) { u.locked_until = now + LOCK_MS; u.failed = 0; }
    saveUsers(list); return { ok: false, error: u.locked_until > now ? 'locked' : 'bad_login' };
  }
  u.failed = 0; u.locked_until = 0; u.last_login = new Date(now).toISOString(); saveUsers(list);
  const token = randomBytes(32).toString('hex');
  sessions.set(token, { email, exp: now + SESSION_MS });
  return { ok: true, token, user: publicUser(u) };
}
// Day 34: start a session for an existing, enabled user (used by Google sign-in). Unknown or disabled -> null.
export function startSession(email, now = Date.now()) {
  email = norm(email); const list = loadUsers(), u = list.find(x => x.email === email);
  if (!u || u.disabled) return null;
  u.last_login = new Date(now).toISOString(); saveUsers(list);
  const token = randomBytes(32).toString('hex'); sessions.set(token, { email, exp: now + SESSION_MS });
  return { token, user: publicUser(u) };
}
export function logout(req) { const t = cookieOf(req); if (t) sessions.delete(t); }
export function cookieOf(req) { const m = /(?:^|;\s*)dcb_session=([a-f0-9]{64})/.exec(req.headers?.cookie || ''); return m ? m[1] : null; }
export function sessionUser(req, now = Date.now()) {
  const t = cookieOf(req); if (!t) return null;
  const s = sessions.get(t); if (!s || s.exp < now) { sessions.delete(t); return null; }
  const u = loadUsers().find(x => x.email === s.email);
  if (!u || u.disabled) { sessions.delete(t); return null; }
  return publicUser(u);
}
export const sessionCookie = (token, secure) => `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_MS / 1000}${secure ? '; Secure' : ''}`;
export const clearCookie = () => `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`;

const css = 'body{font-family:system-ui,-apple-system,Segoe UI,sans-serif;background:#F7F8FA;color:#101828;margin:0;padding:24px 16px}main{max-width:720px;margin:auto}.card{background:#fff;border:1px solid #EAECF0;border-radius:16px;padding:20px;margin:16px 0}label{display:flex;flex-direction:column;gap:6px;font-size:14px;font-weight:500;margin:10px 0}input,select{font:inherit;padding:10px 12px;border:1px solid #D0D5DD;border-radius:10px;min-height:44px}button{font:inherit;min-height:44px;padding:0 16px;border-radius:10px;border:0;background:#2A6199;color:#fff;font-weight:600;cursor:pointer}button.q{background:#fff;color:#2A6199;border:1px solid #D0D5DD}.err{color:#B42318;min-height:20px}table{width:100%;border-collapse:collapse;font-size:14px}td,th{text-align:left;padding:8px 4px;border-bottom:1px solid #EAECF0;vertical-align:top}.wrap{overflow-x:auto}nav a{margin-right:12px;color:#2A6199}';
export const LOGIN_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sign in — Donor Care</title><style>${css}</style></head><body><main style="max-width:400px"><h1>Donor Care sign in</h1>
<form class="card" id="f"><label>Email<input id="e" type="email" autocomplete="username" required></label><label>Password<input id="p" type="password" autocomplete="current-password" required></label><div class="err" id="m" role="alert"></div><button>Sign in</button>
<p style="font-size:13px;color:#667085">Forgot your password? Ask an Aeon admin to reset it.</p></form>
<div class="card" id="g" hidden><a href="/auth/google" id="gb" style="display:flex;align-items:center;justify-content:center;gap:10px;min-height:44px;border:1px solid #D0D5DD;border-radius:10px;color:#101828;text-decoration:none;font-weight:600"><svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><circle cx="9" cy="9" r="8" fill="none" stroke="#2A6199" stroke-width="2"/><path d="M9 6v6M6 9h6" stroke="#2A6199" stroke-width="2"/></svg>Sign in with Google</a></div></main>
<script>const q=new URLSearchParams(location.search).get('next')||'';const go=u=>location.href=/^\\/(admin|dcm)/.test(q)?q:(u.role==='admin'?'/admin/dashboard':'/dcm');
fetch('/api/me').then(r=>r.ok&&r.json().then(go));fetch('/api/auth/config').then(r=>r.json()).then(c=>{if(c.google){document.getElementById('g').hidden=false;if(q)document.getElementById('gb').href='/auth/google?next='+encodeURIComponent(q)}});const ge=new URLSearchParams(location.search).get('error');if(ge)document.getElementById('m').textContent={not_invited:'That Google account has no access. Ask an admin to add your email in Users.',google_failed:'Google sign-in did not complete. Please try again.',google_off:'Google sign-in is not set up yet.'}[ge]||'Sign-in failed.';
document.getElementById('f').onsubmit=async e=>{e.preventDefault();const r=await fetch('/api/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:document.getElementById('e').value,password:document.getElementById('p').value})});const j=await r.json();if(r.ok)return go(j.user);document.getElementById('m').textContent=j.error==='locked'?'Too many attempts. Try again in 15 minutes.':'Email or password is incorrect.'}</script></body></html>`;
export const USERS_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Users — Donor Care</title><style>${css}</style></head><body><main><nav><a href="/admin/dashboard">Dashboard</a><a href="/admin/kb">KB</a><a href="/admin/setup">Setup</a><a href="/dcm">Tickets</a><a href="#" id="lo">Sign out</a></nav><h1>Users</h1><div id="me"></div>
<div class="card wrap"><table><thead><tr><th>Email</th><th>Name</th><th>Role</th><th>Client</th><th>Sign-in</th><th>Status</th><th></th></tr></thead><tbody id="t"></tbody></table></div>
<form class="card" id="add"><h2>Add user / reset password</h2><label>Email<input name="email" type="email" required></label><label>Name<input name="name"></label><label>Role<select name="role"><option value="manager">Donor Care Manager</option><option value="admin">Admin</option></select></label><label>Client (managers)<select name="client" id="cl"></select></label><label>Password (10+ characters; leave empty for Google-only sign-in)<input name="password" type="password" autocomplete="new-password"></label><div class="err" id="m" role="alert"></div><button>Save user</button></form></main>
<script>const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const api=(m,u,b)=>fetch(u,{method:m,headers:{'content-type':'application/json'},body:b&&JSON.stringify(b)});
let G=null;const signin=u=>u.password?(G?'Password or Google':'Password'):(G?'Google only':'Google only (Google sign-in is off: set a password)');
async function load(){if(G===null)G=await fetch('/api/auth/config').then(r=>r.json()).then(c=>!!c.google).catch(()=>false);const r=await fetch('/admin/api/users');if(r.status!==200){location.href='/login?next=/admin/users';return}const j=await r.json();
document.getElementById('me').textContent='Signed in as '+j.you.email;document.getElementById('cl').innerHTML='<option value="">—</option>'+j.clients.map(c=>'<option value="'+esc(c.client_id)+'">'+esc(c.org_name)+'</option>').join('');
document.getElementById('t').innerHTML=j.users.map(u=>'<tr><td>'+esc(u.email)+'</td><td>'+esc(u.name)+'</td><td>'+esc(u.role)+'</td><td>'+esc(u.client||'all')+'</td><td class="si">'+esc(signin(u))+'</td><td>'+(u.disabled?'Disabled':u.locked?'Locked':'Active')+'</td><td><button class="q" data-e="'+esc(u.email)+'" data-d="'+(u.disabled?0:1)+'">'+(u.disabled?'Enable':'Disable')+'</button></td></tr>').join('');
document.querySelectorAll('#t button').forEach(b=>b.onclick=async()=>{const r=await api('PUT','/admin/api/users/'+encodeURIComponent(b.dataset.e),{disabled:b.dataset.d==='1'});const j=await r.json();document.getElementById('m').textContent=r.ok?'':j.error;load()})}
document.getElementById('add').onsubmit=async e=>{e.preventDefault();const d=Object.fromEntries(new FormData(e.target));if(!d.password)delete d.password;const ex=[...document.querySelectorAll('#t button')].some(b=>b.dataset.e===d.email.toLowerCase());
const r=await api(ex?'PUT':'POST',ex?'/admin/api/users/'+encodeURIComponent(d.email):'/admin/api/users',d);const j=await r.json();document.getElementById('m').textContent=r.ok?'Saved.':j.error;if(r.ok){e.target.reset();load()}};
document.getElementById('lo').onclick=async e=>{e.preventDefault();await api('POST','/api/logout');location.href='/login'};load()</script></body></html>`;
// Admin pages (KB, dashboard) still have their token box; with a session cookie they load straight away.
export const AUTO_SIGNIN = `<script>fetch('/api/me').then(r=>r.ok&&r.json()).then(u=>{if(!u)return;const f=document.getElementById('k');if(f&&f.requestSubmit)f.requestSubmit()})</script>`;
