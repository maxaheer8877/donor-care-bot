// Setup wizard back end: create a new nonprofit client from intake answers, plus AI + Gmail connections.
// - New clients are saved to DATA_DIR/clients/<id>.json (survives deploys; config/clients stays the built-in set)
//   with a starter KB (demo template, only entries whose link was given) and a starter QA set in DATA_DIR/qa/<id>.json.
// - Integrations (Anthropic key, Gmail) are saved in DATA_DIR/integrations.json, secrets AES-256-GCM encrypted with a
//   key derived from SETUP_SECRET (or ADMIN_KEY). Env vars always win over saved values. Secrets are never returned.
// - Gmail sends the bot's own emails (alerts, reports, CSAT) from the nonprofit's account: "smtp" = Gmail address +
//   App Password (smtp.gmail.com:465), or "oauth" = Gmail API with client id/secret + refresh token (gmail.send scope).
//   The file outbox stays the fallback: nothing configured = emails wait in DATA_DIR/outbox.jsonl.
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { connect as tlsConnect } from 'node:tls';
import { connect as netConnect } from 'node:net';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = () => process.env.DATA_DIR || join(ROOT, 'data');
export const dataClientsDir = () => join(DATA(), 'clients');
const EMAIL = /^[^\s@<>"]{1,64}@[a-z0-9.-]+\.[a-z]{2,}$/i;
const HEX = /^#[0-9a-f]{6}$/i;
const LINK_KEYS = { portal: 'portal_fru', donate: 'donate', contact: 'contact', faq: 'faq', about: 'about', impact: 'impact', volunteer: 'volunteer', preferences: 'preferences', zakat: 'zakat' };
const LINK_TITLES = { portal_fru: 'Open my donor account', donate: 'Donate', contact: 'Contact us', faq: 'Donor FAQ', about: 'About us', impact: 'Our impact', volunteer: 'Volunteer', preferences: 'Email preferences', zakat: 'Give Zakat' };

// ---------- Intake checklist (shown in the wizard and in SETUP-CHECKLIST.md) ----------
export const CHECKLIST = [
  { section: 'Organisation', items: ['Legal / public name of the nonprofit', 'Main website address (https://…)', 'Other sites donors use: donation platform or donor portal domains', 'Time zone of the donor care team', 'Office hours (days and times) when a person answers', 'Logo (optional) and two brand colours (hex)'] },
  { section: 'Bot persona', items: ['Bot name (e.g. "Noor")', 'Greeting line', 'Up to 4 quick-reply buttons', 'Arabic replies needed? (yes/no)'] },
  { section: 'Links the bot may share (whitelist)', items: ['Donate page (required)', 'Contact page (required)', 'Donor account / portal login (receipts, history, card, monthly gift)', 'Donor FAQ (tax, receipts, registration)', 'About us', 'Impact / where the money goes', 'Volunteer sign-up', 'Email preferences / unsubscribe', 'Zakat page (if offered)'] },
  { section: 'People and escalation', items: ['Donor Care Manager: name + email (gets every ticket)', 'Backup contact: name + email (gets SLA breaches and crisis copies)', 'Other team emails that should get ticket alerts (optional)', 'Major-gift amount that goes straight to a person (e.g. 5000)', 'Reply time promise (SLA) for tickets', 'Daily report: who receives it and at what hour'] },
  { section: 'Knowledge', items: ['Top 10–20 donor questions and approved answers', 'Knowledge source: our KB only, the website (start page + allowed paths) or a Google Drive folder', 'Anything the bot must never say or promise'] },
  { section: 'Connections (optional, can be added later)', items: ['AI: Anthropic API key (Aeon\'s or the nonprofit\'s) and whether AI fallback is allowed', 'Gmail: the sending address + an App Password (2-Step Verification on), or Google Cloud OAuth client + refresh token', 'Slack webhook for ticket alerts (optional)'] },
  { section: 'Sign-off', items: ['Who approves the starter answers before go-live', 'Where the widget will be placed (pages) and who adds the snippet', 'Agreement that the bot is guide-only: no account actions, no card or password handling'] },
];

// ---------- Client builder ----------
const slug = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-').replace(/-+/g, '-').slice(0, 32);
const host = u => { try { const x = new URL(u); return x.protocol === 'https:' ? x.hostname.replace(/^www\./, '').toLowerCase() : null; } catch { return null; } };
const validTz = tz => { try { new Intl.DateTimeFormat('en', { timeZone: tz }); return !!tz; } catch { return false; } };
const template = () => JSON.parse(readFileSync(join(ROOT, 'config', 'clients', 'demo.json'), 'utf8'));
const templateQa = () => { try { return JSON.parse(readFileSync(join(ROOT, 'config', 'qa', 'demo.json'), 'utf8')); } catch { return []; } };

export function buildClient(input = {}, { existing = {} } = {}) {
  const errors = [], f = input || {};
  const org = String(f.org_name || '').trim().slice(0, 80); if (!org) errors.push('org_name is required');
  const id = slug(f.client_id || org); if (!/^[a-z0-9][\w-]{1,31}$/.test(id)) errors.push('client_id must be 2-32 letters, numbers or dashes');
  if (existing[id] && !f.overwrite) errors.push(`client_id "${id}" already exists`);
  const site = host(f.website); if (!site) errors.push('website must be an https:// address');
  const extra = String(f.extra_domains || '').split(/[\s,]+/).map(d => d.replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, '').toLowerCase()).filter(Boolean);
  if (extra.some(d => !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(d))) errors.push('extra_domains must be plain domains like give.example.org');
  const domains = [...new Set([site, ...extra].filter(Boolean))];
  const inDomains = u => { const h = host(u); return !!h && domains.some(d => h === d || h.endsWith('.' + d)); };
  const links = {};
  for (const [k, key] of Object.entries(LINK_KEYS)) {
    const u = String(f.links?.[k] || '').trim(); if (!u) continue;
    if (!inDomains(u)) { errors.push(`link "${k}" must be https and on ${domains.join(' / ') || 'your domains'}`); continue; }
    links[key] = { title: LINK_TITLES[key], url: u, summary: LINK_TITLES[key] };
  }
  if (!links.donate) errors.push('links.donate is required'); if (!links.contact) errors.push('links.contact is required');
  const dcm = { name: String(f.dcm?.name || 'Donor Care Manager').slice(0, 60), email: String(f.dcm?.email || '').trim() };
  const backup = { name: String(f.backup?.name || 'Backup').slice(0, 60), email: String(f.backup?.email || '').trim() };
  if (!EMAIL.test(dcm.email)) errors.push('dcm.email must be a valid email'); if (!EMAIL.test(backup.email)) errors.push('backup.email must be a valid email');
  const tz = f.timezone || 'America/New_York'; if (!validTz(tz)) errors.push('timezone is not a valid IANA zone (e.g. America/Chicago)');
  const days = (Array.isArray(f.days) ? f.days : [1, 2, 3, 4, 5]).map(Number).filter(d => d >= 0 && d <= 6);
  const start = Number(f.start ?? 9), end = Number(f.end ?? 17);
  if (!days.length || !(start >= 0 && end <= 24 && start < end)) errors.push('office hours: pick at least one day and a start before the end');
  const colors = [f.primary_color || '#2A6199', f.accent_color || '#4FC2A3']; if (!colors.every(c => HEX.test(c))) errors.push('colours must be hex like #2A6199');
  const thr = Number(f.major_gift_threshold ?? 5000); if (!(thr >= 100)) errors.push('major_gift_threshold must be at least 100');
  if (errors.length) return { errors };

  const T = template(), bot = String(f.bot_name || 'Noor').trim().slice(0, 30) || 'Noor';
  const kb = T.kb.filter(e => (e.link === 'portal' ? links.portal_fru : links[e.link]) && !(e.id === 'zakat' && !links.zakat))
    .map(e => { const x = { ...e }; for (const k of Object.keys(x)) if (k.endsWith('_ar')) delete x[k]; x.answer = x.answer.replace(/Hope Relief Foundation|Hope Relief/g, org); return x; });
  const qr = (Array.isArray(f.quick_replies) ? f.quick_replies : String(f.quick_replies || '').split('\n')).map(s => String(s).trim()).filter(Boolean).slice(0, 4);
  const client = {
    client_id: id, org_name: org, bot_name: bot,
    greeting: String(f.greeting || `Hi, I'm ${bot} from ${org}. How can I help with your donation today?`).slice(0, 200),
    primary_color: colors[0], accent_color: colors[1], position: f.position === 'bottom-left' ? 'bottom-left' : 'bottom-right',
    logo_url: inDomains(f.logo_url) ? f.logo_url : '', show_powered_by: true, timezone: tz,
    business_hours: { days: [...new Set(days)].sort(), start, end }, major_gift_threshold: thr, retention_days: 90,
    dcm, backup, allowed_domains: domains,
    quick_replies: qr.length ? qr : ['My receipt', 'Change my monthly gift', 'Did my donation go through?', 'Talk to a person'],
    arabic_enabled: false, ai_fallback: f.ai_fallback === true,
    _note: `Created with the setup wizard on ${new Date().toISOString().slice(0, 10)}. Starter KB from the template: review every answer in /admin/kb before go-live.`,
    links, kb,
  };
  if (f.knowledge_source === 'website' && host(f.knowledge_start_url) && inDomains(f.knowledge_start_url)) client.knowledge = { source: 'website', start_url: f.knowledge_start_url, allowed_paths: ['/'], max_pages: 25 };
  else if (f.knowledge_source === 'drive' && /^[\w-]{10,}$/.test(String(f.drive_folder_id || ''))) client.knowledge = { source: 'drive', folder_id: f.drive_folder_id };
  // Starter QA: template questions whose expected link/category still exists for this client (no LaunchGood/zakat if absent).
  const cats = new Set(['refund_dispute', 'major_gift', 'human', 'offline_gift', 'complaint', 'portal_access', 'privacy', 'receipt_error', 'designation', 'crisis']);
  const qa = templateQa().filter(([m, type, key]) => (type === 'answer' ? !!links[key] : cats.has(key)) && !/launchgood|zakat|sadaqah/i.test(m) && !/[؀-ۿ]/.test(m));
  return { client, qa };
}

export function saveClient(client, qa) {
  mkdirSync(dataClientsDir(), { recursive: true }); mkdirSync(join(DATA(), 'qa'), { recursive: true });
  const w = (f, o) => { const t = f + '.tmp'; writeFileSync(t, JSON.stringify(o, null, 2) + '\n'); renameSync(t, f); };
  w(join(dataClientsDir(), client.client_id + '.json'), client); w(join(DATA(), 'qa', client.client_id + '.json'), qa);
}
export function loadDataClients() {
  const d = dataClientsDir(), out = {}; if (!existsSync(d)) return out;
  for (const f of readdirSync(d).filter(f => f.endsWith('.json'))) { try { const c = JSON.parse(readFileSync(join(d, f), 'utf8')); if (c.client_id) out[c.client_id] = c; } catch {} }
  return out;
}

// ---------- Encrypted integrations store ----------
const IFILE = () => join(DATA(), 'integrations.json');
const keyOf = () => scryptSync(process.env.SETUP_SECRET || process.env.ADMIN_KEY || 'dcb-local-dev-only', 'dcb-integrations', 32);
export function seal(s) { if (!s) return null; const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', keyOf(), iv); const e = Buffer.concat([c.update(String(s), 'utf8'), c.final()]); return [iv, c.getAuthTag(), e].map(b => b.toString('base64')).join('.'); }
export function unseal(s) { try { const [iv, tag, e] = String(s).split('.').map(x => Buffer.from(x, 'base64')); const d = createDecipheriv('aes-256-gcm', keyOf(), iv); d.setAuthTag(tag); return Buffer.concat([d.update(e), d.final()]).toString('utf8'); } catch { return null; } }
function loadInt() { try { return JSON.parse(readFileSync(IFILE(), 'utf8')); } catch { return {}; } }
function saveInt(o) { mkdirSync(DATA(), { recursive: true }); const t = IFILE() + '.tmp'; writeFileSync(t, JSON.stringify(o, null, 2), { mode: 0o600 }); renameSync(t, IFILE()); }
const ENV0 = { ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY }; // env set at boot always wins

export function gmailConfig() {
  if (process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD) return { mode: 'smtp', user: process.env.GMAIL_USER, pass: process.env.GMAIL_APP_PASSWORD, from_name: process.env.GMAIL_FROM_NAME || '' , source: 'env' };
  if (process.env.GMAIL_USER && process.env.GMAIL_REFRESH_TOKEN) return { mode: 'oauth', user: process.env.GMAIL_USER, client_id: process.env.GMAIL_CLIENT_ID, client_secret: process.env.GMAIL_CLIENT_SECRET, refresh_token: process.env.GMAIL_REFRESH_TOKEN, from_name: process.env.GMAIL_FROM_NAME || '', source: 'env' };
  const g = loadInt().gmail; if (!g?.mode) return null;
  return g.mode === 'smtp' ? { mode: 'smtp', user: g.user, pass: unseal(g.pass), from_name: g.from_name || '', source: 'saved' }
    : { mode: 'oauth', user: g.user, client_id: g.client_id, client_secret: unseal(g.client_secret), refresh_token: unseal(g.refresh_token), from_name: g.from_name || '', source: 'saved' };
}
export function aiKey() { return ENV0.ANTHROPIC_API_KEY || unseal(loadInt().ai?.key) || null; }
// Make saved values visible to the rest of the app (engine/aiassist read process.env; guard checks these for leaks).
export function applyIntegrations() {
  const k = aiKey(); if (k) process.env.ANTHROPIC_API_KEY = k; else if (!ENV0.ANTHROPIC_API_KEY) delete process.env.ANTHROPIC_API_KEY;
  const g = gmailConfig(); if (g?.source === 'saved') { if (g.pass) process.env.GMAIL_SAVED_SECRET = g.pass; else if (g.refresh_token) process.env.GMAIL_SAVED_SECRET = g.refresh_token; }
}
const mask = s => (s ? '••••' + String(s).slice(-4) : null);
export function integrationStatus() {
  const i = loadInt(), g = gmailConfig(), k = aiKey();
  return { ai: { connected: !!k, source: ENV0.ANTHROPIC_API_KEY ? 'env' : k ? 'saved' : null, key: mask(k), model: process.env.CLAUDE_MODEL || 'claude-haiku-4-5', tested_at: i.ai?.tested_at || null },
    gmail: g ? { connected: true, mode: g.mode, user: g.user, from_name: g.from_name, source: g.source, tested_at: i.gmail?.tested_at || null } : { connected: false },
    email_webhook: !!process.env.EMAIL_WEBHOOK_URL, delivery: process.env.EMAIL_WEBHOOK_URL ? 'webhook' : g ? 'gmail' : 'outbox_only' };
}
export function saveIntegrations(b = {}) {
  const i = loadInt(), errors = [];
  if (b.ai) {
    if (b.ai.disconnect) delete i.ai;
    else if (b.ai.key !== undefined) { const k = String(b.ai.key).trim(); if (!/^sk-ant-[\w-]{20,}$/.test(k)) errors.push('AI key should look like sk-ant-…'); else i.ai = { key: seal(k), saved_at: new Date().toISOString() }; }
  }
  if (b.gmail) {
    const g = b.gmail;
    if (g.disconnect) delete i.gmail;
    else if (!EMAIL.test(String(g.user || ''))) errors.push('Gmail address is not valid');
    else if (g.mode === 'smtp') { const p = String(g.app_password || '').replace(/\s+/g, ''); if (!/^[a-z]{16}$/i.test(p)) errors.push('App Password is 16 letters (spaces are fine)'); else i.gmail = { mode: 'smtp', user: g.user, pass: seal(p), from_name: String(g.from_name || '').slice(0, 60) }; }
    else if (g.mode === 'oauth') { if (!g.client_id || !g.client_secret || !g.refresh_token) errors.push('OAuth needs client id, client secret and refresh token'); else i.gmail = { mode: 'oauth', user: g.user, client_id: String(g.client_id).trim(), client_secret: seal(String(g.client_secret).trim()), refresh_token: seal(String(g.refresh_token).trim()), from_name: String(g.from_name || '').slice(0, 60) }; }
    else errors.push('Gmail mode must be smtp or oauth');
  }
  if (errors.length) return { errors };
  saveInt(i); applyIntegrations(); return { ok: true, status: integrationStatus() };
}
export function markTested(which) { const i = loadInt(); if (i[which]) { i[which].tested_at = new Date().toISOString(); saveInt(i); } }

// ---------- AI test ----------
export async function testAi({ fetchImpl = fetch, base = process.env.ANTHROPIC_API_BASE || 'https://api.anthropic.com' } = {}) {
  const key = aiKey(); if (!key) return { ok: false, error: 'not_connected' };
  try {
    const r = await fetchImpl(base + '/v1/messages', { method: 'POST', headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: process.env.CLAUDE_MODEL || 'claude-haiku-4-5', max_tokens: 5, messages: [{ role: 'user', content: 'Reply OK' }] }) });
    if (r.status === 401 || r.status === 403) return { ok: false, error: 'key_rejected' };
    if (!r.ok) return { ok: false, error: 'ai_error_' + r.status };
    markTested('ai'); return { ok: true };
  } catch (e) { return { ok: false, error: 'ai_unreachable' }; }
}

// ---------- Gmail sending ----------
const b64u = s => Buffer.from(s).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const hdr = s => String(s).replace(/[\r\n]+/g, ' ');
export function mimeMessage({ from, to, subject, body }) {
  const enc = /[^\x20-\x7e]/.test(subject) ? `=?UTF-8?B?${Buffer.from(hdr(subject)).toString('base64')}?=` : hdr(subject);
  return [`From: ${hdr(from)}`, `To: ${hdr(to)}`, `Subject: ${enc}`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', Buffer.from(String(body || '')).toString('base64').replace(/.{76}/g, '$&\r\n')].join('\r\n');
}
async function sendOauth(g, msg, fetchImpl) {
  const tokUrl = process.env.GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token', api = process.env.GMAIL_API_BASE || 'https://gmail.googleapis.com';
  const t = await fetchImpl(tokUrl, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: g.client_id, client_secret: g.client_secret, refresh_token: g.refresh_token, grant_type: 'refresh_token' }).toString() });
  if (!t.ok) throw new Error('gmail_auth_failed');
  const { access_token } = await t.json();
  const r = await fetchImpl(api + '/gmail/v1/users/me/messages/send', { method: 'POST', headers: { authorization: 'Bearer ' + access_token, 'content-type': 'application/json' }, body: JSON.stringify({ raw: b64u(msg) }) });
  if (!r.ok) throw new Error('gmail_send_failed_' + r.status);
}
// Minimal SMTP client (implicit TLS 465). SMTP_HOST/SMTP_PORT/SMTP_INSECURE=1 (plain TCP) exist for local tests only.
function sendSmtp(g, from, to, msg) {
  const hostName = process.env.SMTP_HOST || 'smtp.gmail.com', port = Number(process.env.SMTP_PORT) || 465;
  return new Promise((resolve, reject) => {
    const sock = process.env.SMTP_INSECURE === '1' ? netConnect(port, hostName) : tlsConnect({ host: hostName, port, servername: hostName });
    const steps = [null, `EHLO donor-care-bot`, `AUTH LOGIN`, Buffer.from(g.user).toString('base64'), Buffer.from(g.pass).toString('base64'), `MAIL FROM:<${from}>`, `RCPT TO:<${to}>`, 'DATA', msg.replace(/\r?\n\./g, '\r\n..') + '\r\n.', 'QUIT'];
    const want = [220, 250, 334, 334, 235, 250, 250, 354, 250, 221]; let i = 0, buf = '';
    const fail = e => { sock.destroy(); reject(e); };
    sock.setTimeout(15000, () => fail(new Error('smtp_timeout')));
    sock.on('error', () => fail(new Error('smtp_unreachable')));
    sock.on('data', d => {
      buf += d; const lines = buf.split('\r\n'); const last = lines.filter(Boolean).pop(); if (!last || !/^\d{3} /.test(last) || !buf.endsWith('\r\n')) return;
      const code = Number(last.slice(0, 3)); buf = '';
      if (code !== want[i]) return fail(new Error(code === 535 ? 'gmail_login_rejected' : 'smtp_error_' + code));
      i++; if (i >= steps.length) { sock.end(); return resolve(); }
      sock.write(steps[i] + '\r\n');
    });
  });
}
export async function sendViaGmail(m, { fetchImpl = fetch } = {}) {
  const g = gmailConfig(); if (!g) throw new Error('gmail_not_connected');
  const from = g.from_name ? `${g.from_name} <${g.user}>` : g.user, to = String(m.to || '').trim();
  if (!EMAIL.test(to)) throw new Error('bad_recipient');
  const msg = mimeMessage({ from, to, subject: m.subject || '(no subject)', body: m.body || m.text || '' });
  if (g.mode === 'oauth') return sendOauth(g, msg, fetchImpl);
  return sendSmtp(g, g.user, to, msg);
}
export async function testGmail(to, opts) {
  try { await sendViaGmail({ to, subject: 'Donor Care Bot: Gmail connected', body: 'This is a test from the Donor Care Bot setup page. If you can read it, bot emails (ticket alerts, reports) will be sent from this Gmail account.' }, opts); markTested('gmail'); return { ok: true }; }
  catch (e) { return { ok: false, error: String(e.message || e) }; }
}
