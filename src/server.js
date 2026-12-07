import { createServer } from 'node:http';
import { readFileSync, appendFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { loadClients, handleMessage, rateLimit, redact } from './engine.js';
import { refreshContacts } from './contacts.js';
import { loadServiceAccount } from './drive.js';
const knowledgeStatus = c => { const k = c.knowledge || { source: 'kb' };
  if (k.source === 'drive') return `In use now: Google Drive folder ${k.folder_id || '(none)'}. ` + (loadServiceAccount() ? 'Service account connected.' : (k.local_folder ? 'No service account yet: using the local sample folder.' : 'No service account yet: set GOOGLE_SERVICE_ACCOUNT_JSON, then Sync now.'));
  if (k.source === 'website') return `In use now: website ${k.start_url}.`;
  return 'In use now: approved answers only.'; };
import { googleEnabled, googleStart, googleCallback } from './google-auth.js';
import { createTicket, notifyDCM, promiseText, slaSweep, closeTicket, sendEmail } from './tickets.js';
import { drainOutbox } from './mailer.js';
import { checkLinks } from './links.js';
import { weeklyReport, reportText } from './report.js';
import { dcmRoute } from './dcm.js';
import { postWeeklyReport } from './slack.js';
import { dashboard, getSettings, saveSettings, sendDailyReport, dailyReportTick, regionOf, DASHBOARD_PAGE } from './dashboard.js';
import { purgeChatLog } from './retention.js';
import { approveDraft, rejectDraft, ADMIN_KB_PAGE, listKb, editEntry, listBackups, restoreBackup } from './kbreview.js';
import { listDrafts } from './kbdraft.js';
import { recordCsat } from './csat.js';
import { audit, readAudit } from './audit.js';
import { assetPng } from './assets.js';
import { buildClient, saveClient, integrationStatus, saveIntegrations, testAi, testGmail, applyIntegrations } from './setup.js';
import { SETUP_PAGE, checklistMarkdown } from './setuppage.js';
import { registerDcmClient } from './dcm.js';
import { runQa } from './qa.js';
import { listPages, reviewPage, syncKnowledge, knowledgeSource, knowledgeStoreKind, startKnowledgeSchedule, recordSync, lastSync, scheduleStatus, embeddingsEnabled, vectorStats, reembed } from './knowledge.js';
import { lintKb, loadAllow, isAllowed } from './kblint.js';
import { clientIp, ipBanned, ipRateOk, recordBlock, guardReply, MAX_CHARS } from './guard.js';
import { login, logout, sessionUser, sessionCookie, clearCookie, seedAdmin, loadUsers, upsertUser, publicUser, legacyAuth, LOGIN_PAGE, USERS_PAGE, AUTO_SIGNIN } from './auth.js';
import { addQaQuestion, listQa, QA_CATEGORIES, removeQaQuestion, replaceQaQuestion, qaBackups } from './qaedit.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = process.env.DATA_DIR || join(ROOT, 'data');
export const clients = loadClients();
try { applyIntegrations(); } catch {}
const sessions = new Map();

function json(res, code, obj) {
  res.writeHead(code, { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type' });
  res.end(JSON.stringify(obj));
}
async function body(req) {
  let s = ''; for await (const c of req) { s += c; if (s.length > 10_000) throw new Error('too_large'); }
  return s ? JSON.parse(s) : {};
}
function log(row) { appendFileSync(join(DATA, 'chat-log.jsonl'), JSON.stringify({ at: new Date().toISOString(), ...row }) + '\n'); }

// Day 12: named admin users. ADMIN_USERS="name:token,name2:token2" (token >= 16 chars). A user token logs
// actions under that name (body.by is ignored); ADMIN_KEY stays for machine calls and may pass body.by.
export function adminUsers(spec = '') {
  const m = new Map();
  for (const part of String(spec).split(',')) {
    const i = part.indexOf(':'); if (i < 0) continue;
    const name = part.slice(0, i).trim().toLowerCase(), token = part.slice(i + 1).trim();
    if (/^[a-z0-9._-]{2,40}$/.test(name) && token.length >= 16) m.set(token, name);
  }
  return m;
}
const USERS = adminUsers(process.env.ADMIN_USERS);
function adminWho(req) {
  const su = sessionUser(req); // Day 17: email/password session (role admin)
  if (su && su.role === 'admin') return { user: su.email, session: su };
  if (!legacyAuth()) return null; // LEGACY_AUTH=0 switches off pasted tokens
  const k = req.headers['x-admin-key']; if (!k) return null;
  if (process.env.ADMIN_KEY && k === process.env.ADMIN_KEY) return { user: null };
  return USERS.has(k) ? { user: USERS.get(k) } : null;
}
const isAdmin = req => !!adminWho(req);
const byOf = (req, b = {}) => adminWho(req)?.user || String(b.by || 'aeon').slice(0, 80);

// Day 18: one alert per attack burst (5 blocked messages in 10 min from one IP -> 15 min block). Audit row + Slack
// (GUARD_SLACK_WEBHOOK_URL or SLACK_WEBHOOK_URL) + email to GUARD_ALERT_EMAIL (default: the client's backup contact),
// via the outbox. Only a hashed IP is recorded; the donor-facing reply never mentions the block reason.
async function guardAlert(c, ipHash, category) {
  const line = `Guardrail: blocked a burst of suspicious messages on ${c.org_name}'s bot (last: ${category}). Source ${ipHash} is paused for 15 minutes.`;
  try { audit({ who: 'guard', action: 'guard_block', client: c.client_id, target: ipHash, detail: category }); } catch {}
  sendEmail({ to: process.env.GUARD_ALERT_EMAIL || c.backup.email, from: 'bot@aeon', subject: line.slice(0, 120), body: line + '\n\nNo action is needed unless this repeats. Details: /admin/kb audit log (guard_block).' });
  const hook = process.env.GUARD_SLACK_WEBHOOK_URL || process.env.SLACK_WEBHOOK_URL;
  if (hook) { try { await fetch(hook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: line }) }); } catch {} }
}

export function publicConfig(c) {
  const { client_id, org_name, bot_name, greeting, primary_color, accent_color, action_color, action_color_dark, ink_color, soft_color, font_family, font_url, position, logo_url, avatar_url, show_powered_by, quick_replies, greeting_ar, quick_replies_ar } = c;
  return { client_id, org_name, bot_name, greeting, primary_color, accent_color, action_color, action_color_dark, ink_color, soft_color, font_family, font_url, position, logo_url, avatar_url, show_powered_by, quick_replies,
    ...(c.arabic_enabled === true ? { languages: ['en', 'ar'], greeting_ar, quick_replies_ar } : { languages: ['en'] }) };
}
// Link buttons for the donor: Arabic title when the reply is Arabic and the client has one. URL is never changed.
export function publicLinks(links = [], lang = 'en') {
  return links.map(l => ({ title: (lang === 'ar' && l.title_ar) || l.title, url: l.url }));
}

export async function route(req, res) {
  const url = new URL(req.url, 'http://x');
  if (req.method === 'OPTIONS') return json(res, 204, {});
  try {
    if (req.method === 'GET' && url.pathname === '/widget.js') {
      res.writeHead(200, { 'content-type': 'application/javascript', 'access-control-allow-origin': '*', 'cache-control': 'no-cache' }); // always revalidate so sites pick up widget updates
      return res.end(readFileSync(join(ROOT, 'public', 'widget.js')));
    }
    const asset = url.pathname.match(/^\/assets\/([\w-]+\.png)$/); // mascot / avatar images (names only, no paths)
    if (req.method === 'GET' && asset) {
      let img; try { img = readFileSync(join(ROOT, 'public', 'assets', asset[1])); } catch { img = assetPng(asset[1]); } // Day 14: built-in fallback
      try { if (!img) throw 0; res.writeHead(200, { 'content-type': 'image/png', 'access-control-allow-origin': '*', 'cache-control': 'public, max-age=86400' }); return res.end(img); }
      catch { return json(res, 404, { error: 'not_found' }); }
    }
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/demo')) {
      // /demo?client=<id> shows the widget for another configured client (unknown ids fall back to demo).
      const want = url.searchParams.get('client'), cid = want && clients[want] ? want : 'demo';
      let html = readFileSync(join(ROOT, 'public', 'demo.html'), 'utf8');
      if (cid !== 'demo') html = html.replace('data-client-id="demo"', `data-client-id="${cid}"`).replace(/\(Hope Relief Foundation\)/, `(${clients[cid].org_name.replace(/[<>&"]/g, '')})`);
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(html);
    }
    // Day 17: sign-in, sessions, user admin.
    if (req.method === 'GET' && url.pathname === '/login') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'DENY' }); return res.end(LOGIN_PAGE); }
    if (req.method === 'POST' && url.pathname === '/api/login') {
      const b = await body(req), r = login(b.email, b.password);
      audit({ who: String(b.email || '').toLowerCase().slice(0, 80), action: r.ok ? 'login' : 'login_failed', detail: r.ok ? r.user.role : r.error });
      if (!r.ok) return json(res, r.error === 'locked' ? 423 : 401, { error: r.error });
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store', 'set-cookie': sessionCookie(r.token, (req.headers['x-forwarded-proto'] || '') === 'https') });
      return res.end(JSON.stringify({ ok: true, user: r.user }));
    }
    // Day 34: Google sign-in (src/google-auth.js). Off until GOOGLE_OAUTH_CLIENT_ID + _SECRET are set.
    if (req.method === 'GET' && url.pathname === '/api/auth/config') return json(res, 200, { google: googleEnabled(), password: true });
    if (req.method === 'GET' && url.pathname === '/auth/google') { const r = googleStart(req, url); res.writeHead(302, { location: r.redirect, 'cache-control': 'no-store' }); return res.end(); }
    if (req.method === 'GET' && url.pathname === '/auth/google/callback') {
      const r = await googleCallback(req, url);
      audit({ who: String(r.user?.email || r.email || 'google').toLowerCase().slice(0, 80), action: r.token ? 'login' : 'login_failed', detail: r.token ? 'google ' + r.user.role : 'google ' + r.error });
      if (!r.token) { res.writeHead(302, { location: '/login?error=' + (r.error === 'domain_not_allowed' ? 'not_invited' : r.error), 'cache-control': 'no-store' }); return res.end(); }
      const to = r.next || (r.user.role === 'admin' ? '/admin/dashboard' : '/dcm');
      // An HTML hop (not a 302) so the SameSite=Strict cookie is sent on the next, same-site navigation.
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'set-cookie': sessionCookie(r.token, (req.headers['x-forwarded-proto'] || '') === 'https' || /^https:/.test(process.env.PUBLIC_BASE_URL || '')) });
      return res.end(`<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${to}"><title>Signing in…</title><p>Signing in… <a href="${to}">Continue</a></p><script>location.replace(${JSON.stringify(to)})</script>`);
    }
    if (req.method === 'POST' && url.pathname === '/api/logout') { logout(req); res.writeHead(200, { 'content-type': 'application/json', 'set-cookie': clearCookie() }); return res.end('{"ok":true}'); }
    if (req.method === 'GET' && url.pathname === '/api/me') { const u = sessionUser(req); return u ? json(res, 200, u) : json(res, 401, { error: 'signed_out' }); }
    if (req.method === 'GET' && url.pathname === '/admin/users') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'DENY' }); return res.end(USERS_PAGE); }
    const um = url.pathname.match(/^\/admin\/api\/users(?:\/([^/]+))?$/);
    if (um) {
      const su = sessionUser(req); if (!su || su.role !== 'admin') return json(res, 404, { error: 'not_found' }); // session admins only
      if (req.method === 'GET' && !um[1]) return json(res, 200, { you: su, users: loadUsers().map(publicUser), clients: Object.values(clients).map(c => ({ client_id: c.client_id, org_name: c.org_name })) });
      if ((req.method === 'POST' && !um[1]) || (req.method === 'PUT' && um[1])) {
        const b = await body(req), email = um[1] ? decodeURIComponent(um[1]) : b.email;
        const r = upsertUser({ email, name: b.name, role: b.role, client: b.client, password: b.password || undefined, disabled: b.disabled }, { clients, create: !um[1] });
        if (r.ok) audit({ who: su.email, action: um[1] ? 'user_update' : 'user_add', client: r.user.client || undefined, target: r.user.email, detail: `${r.user.role}${b.password ? '; password set' : ''}${b.disabled !== undefined ? '; disabled=' + !!b.disabled : ''}` });
        return json(res, r.ok ? 200 : r.error === 'not_found' ? 404 : 400, r);
      }
      return json(res, 404, { error: 'not_found' });
    }
    if (await dcmRoute(req, res, url)) return;
    if (req.method === 'GET' && url.pathname === '/health') return json(res, 200, { ok: true, clients: Object.keys(clients) });
    const cm = url.pathname.match(/^\/api\/config\/([\w-]+)$/);
    if (req.method === 'GET' && cm) {
      const c = clients[cm[1]]; return c ? json(res, 200, publicConfig(c)) : json(res, 404, { error: 'unknown_client' });
    }
    if (req.method === 'POST' && url.pathname === '/api/chat') {
      const b = await body(req);
      const c = clients[b.client_id]; if (!c) return json(res, 404, { error: 'unknown_client' });
      const sid = b.session_id || randomUUID(), ip = clientIp(req);
      if (ipBanned(ip)) return json(res, 429, { error: 'blocked', text: guardReply('blocked_ip') }); // Day 18: temp block after repeated abuse
      if (!rateLimit(sid) || !ipRateOk(ip)) return json(res, 429, { error: 'slow_down', text: 'You\'re sending messages quickly. Please wait a moment.' });
      const text = String(b.text || '').slice(0, MAX_CHARS + 1); if (!text.trim()) return json(res, 400, { error: 'empty' }); // > MAX_CHARS -> guard asks for a shorter message
      const s = sessions.get(sid) || { state: {}, transcript: [] };
      s.transcript.push({ role: 'donor', text: redact(text) });
      const r = await handleMessage({ text, client: c, state: s.state, history: s.transcript.slice(0, -1).slice(-8) }); // prior turns, redacted
      s.state = r.state; s.transcript.push({ role: 'bot', text: r.text });
      if (r.type === 'escalate' || r.type === 'crisis') s.pending = { category: r.category, priority: r.priority };
      if (r.type === 'crisis') {
        await notifyDCM({ id: 'CRISIS-' + sid.slice(0, 8), priority: 'urgent', category: 'crisis', name: '', email: 'unknown', summary: redact(text), due_at: new Date().toISOString(), transcript: s.transcript }, c);
      }
      sessions.set(sid, s);
      if (r.type === 'blocked') {
        const bl = recordBlock(ip);
        if (bl.burst) await guardAlert(c, bl.key, r.guard);
      }
      log({ client: c.client_id, sid, region: regionOf(req.headers, b.tz), type: r.type, intent: r.intent || r.category, kb: r.kb_id, ...(r.guard ? { guard: r.guard } : {}), unmatched: !!r.unmatched, ...(r.unmatched || r.category === 'unresolved' ? { q: redact(text).slice(0, 200) } : {}) });
      return json(res, 200, { session_id: sid, type: r.type, lang: r.lang || 'en', text: r.text, links: publicLinks(r.links, r.lang), quick_replies: r.quick_replies || [], ...(r.steps ? { steps: r.steps } : {}), ...(r.points ? { points: r.points } : {}), collect: r.type === 'escalate' || r.type === 'crisis', ...(r.confirm ? { confirm: true } : {}) });
    }
    if (req.method === 'POST' && url.pathname === '/api/escalate') {
      const b = await body(req);
      const c = clients[b.client_id]; if (!c) return json(res, 404, { error: 'unknown_client' });
      if (b.website) return json(res, 200, { ok: true }); // honeypot field: bots fill it
      const s = sessions.get(b.session_id) || { transcript: [], pending: null };
      const p = s.pending || { category: 'human', priority: 'medium' };
      try {
        const { ticket, duplicate } = await createTicket({ client: c, category: p.category, priority: p.priority, name: b.name, email: b.email, details: b.details, transcript: s.transcript });
        s.pending = null;
        log({ client: c.client_id, sid: b.session_id, type: 'ticket', id: ticket.id, category: ticket.category, duplicate });
        const ar = c.arabic_enabled === true && (s.state?.lang === 'ar' || b.lang === 'ar');
        return json(res, 200, { ok: true, ticket_id: ticket.id, duplicate, lang: ar ? 'ar' : 'en',
          text: ar ? `شكرا${ticket.name ? ' ' + ticket.name.split(' ')[0] : ''}. طلبك ${ticket.id} لدى فريق خدمة المتبرعين، وسيتواصلون معك على ${ticket.email}. رسالة تأكيد في الطريق إليك.` : `Thank you${ticket.name ? ', ' + ticket.name.split(' ')[0] : ''}! I've created your request ${ticket.id} and passed it to our Donor Care team. They'll get back to you ${promiseText(ticket.priority, c)} at ${ticket.email}, and a confirmation email is on its way.` });
      } catch (e) { return json(res, 400, { error: e.message, text: 'Please enter a valid email address so our team can reach you.' }); }
    }
    if (req.method === 'POST' && url.pathname === '/api/feedback') {
      const b = await body(req); log({ type: 'feedback', sid: b.session_id, helpful: !!b.helpful, client: b.client_id });
      return json(res, 200, { ok: true });
    }
    // Donor "was this resolved?" replies from the email relay. Secret: CSAT_WEBHOOK_SECRET (falls back to ADMIN_KEY).
    if (req.method === 'POST' && url.pathname === '/api/csat') {
      const secret = process.env.CSAT_WEBHOOK_SECRET || process.env.ADMIN_KEY;
      if (!secret) return json(res, 503, { error: 'csat_disabled' });
      if (req.headers['x-csat-secret'] !== secret) return json(res, 401, { error: 'bad_secret' });
      const r = await recordCsat(await body(req), clients);
      if (r.ok && !r.duplicate) log({ type: 'csat', client: r.client_id, id: r.id, resolved: r.resolved });
      const { code, ...out } = r; return json(res, code, out);
    }
    // Setup wizard: new nonprofit + AI/Gmail connections (admins only).
    if (req.method === 'GET' && url.pathname === '/admin/setup') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'DENY' }); return res.end(SETUP_PAGE); }
    if (req.method === 'GET' && url.pathname === '/admin/setup/checklist.md') { res.writeHead(200, { 'content-type': 'text/markdown; charset=utf-8', 'content-disposition': 'attachment; filename="donor-care-bot-intake-checklist.md"' }); return res.end(checklistMarkdown()); }
    if (url.pathname.startsWith('/admin/api/setup/') || url.pathname.startsWith('/admin/api/integrations')) {
      if (!isAdmin(req)) return json(res, 404, { error: 'not_found' });
      const who = byOf(req);
      if (req.method === 'POST' && url.pathname === '/admin/api/setup/client') {
        const b = await body(req), r = buildClient(b, { existing: clients });
        if (r.errors) return json(res, 400, { errors: r.errors });
        saveClient(r.client, r.qa); clients[r.client.client_id] = r.client; registerDcmClient(r.client);
        const qa = await runQa(r.client, r.qa);
        // Day 23: strict KB lint in the self-check (generic / duplicate keywords in the starter KB).
        const allow = loadAllow(), lint = lintKb(r.client).filter(x => !isAllowed(x, allow)).map(x => ({ type: x.type, keyword: x.keyword, entry: x.entry || (x.entries || []).join(',') }));
        audit({ who, action: 'client_setup', client: r.client.client_id, detail: `${r.client.kb.length} starter answers; self-check ${qa.passed}/${qa.total}; lint ${lint.length}` });
        const hostName = String(req.headers['x-forwarded-host'] || req.headers.host || 'YOUR-HOST').replace(/[^\w.:-]/g, ''), proto = req.headers['x-forwarded-proto'] === 'https' || !/^(localhost|127\.)/.test(hostName) ? 'https' : 'http';
        return json(res, 200, { ok: true, client: { client_id: r.client.client_id, org_name: r.client.org_name }, kb: r.client.kb.length, qa: { total: qa.total, passed: qa.passed, pct: qa.pct }, lint,
          snippet: `<script src="${proto}://${hostName}/widget.js" data-client-id="${r.client.client_id}" async></script>` });
      }
      if (req.method === 'GET' && url.pathname === '/admin/api/integrations') return json(res, 200, integrationStatus());
      if (req.method === 'PUT' && url.pathname === '/admin/api/integrations') {
        const b = await body(req), r = saveIntegrations(b);
        if (r.errors) return json(res, 400, { errors: r.errors });
        audit({ who, action: 'integration_update', detail: [b.ai && (b.ai.disconnect ? 'ai disconnected' : 'ai key saved'), b.gmail && (b.gmail.disconnect ? 'gmail disconnected' : 'gmail ' + b.gmail.mode + ' saved')].filter(Boolean).join('; ') });
        return json(res, 200, r);
      }
      if (req.method === 'POST' && url.pathname === '/admin/api/integrations/test-ai') return json(res, 200, await testAi());
      if (req.method === 'POST' && url.pathname === '/admin/api/integrations/test-gmail') {
        const b = await body(req); if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(String(b.to || ''))) return json(res, 400, { ok: false, error: 'bad_recipient' });
        return json(res, 200, await testGmail(b.to));
      }
      return json(res, 404, { error: 'not_found' });
    }
    // Aeon KB review (approve -> live, reject with reason). Page is static; its API calls need x-admin-key.
    // Usage dashboard (Day 16). Page is static; its API calls need an admin token (x-admin-key).
    if (req.method === 'GET' && url.pathname === '/admin/dashboard') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'DENY' }); return res.end(DASHBOARD_PAGE.replace('</body>', AUTO_SIGNIN + '</body>'));
    }
    const dm = url.pathname.match(/^\/admin\/api\/(dashboard|settings)\/([\w-]+)(\/send-report)?$/);
    if (dm) {
      const mgr = sessionUser(req); // Day 17: a Donor Care Manager sees the dashboard for their own client only (no settings)
      const okMgr = mgr && mgr.role === 'manager' && mgr.client === dm[2] && dm[1] === 'dashboard';
      if (!isAdmin(req) && !okMgr) return json(res, 404, { error: 'not_found' });
      const c = clients[dm[2]]; if (!c) return json(res, 404, { error: 'unknown_client' });
      if (dm[1] === 'dashboard' && req.method === 'GET' && !dm[3]) {
        const d = dashboard(c, { from: url.searchParams.get('from'), to: url.searchParams.get('to') });
        if (url.searchParams.get('format') === 'csv') {
          const cell = v => { let x = String(v ?? ''); if (/^[=+\-@\t\r]/.test(x)) x = "'" + x; return /[",\n\r]/.test(x) ? '"' + x.replace(/"/g, '""') + '"' : x; };
          res.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'cache-control': 'no-store', 'content-disposition': `attachment; filename="donor-contacts-${d.from}-to-${d.to}.csv"` });
          return res.end('﻿' + ['contacted_at_utc,email,name,category,priority,status,ticket', ...d.contacts.map(x => [x.at, x.email, x.name, x.category, x.priority, x.status, x.id].map(cell).join(','))].join('\r\n') + '\r\n');
        }
        return json(res, 200, { ...d, ...(isAdmin(req) ? { settings: getSettings(c.client_id), escalation_contacts: { dcm: { name: c.dcm.name, email: c.dcm.email }, backup: { name: c.backup.name, email: c.backup.email } }, knowledge_status: knowledgeStatus(c) } : {}) });
      }
      if (dm[1] === 'dashboard' && req.method === 'POST' && dm[3]) {
        const r = sendDailyReport(c, { day: url.searchParams.get('day') || undefined });
        return json(res, r.sent ? 200 : 400, r.sent ? { ok: true, sent: r.sent, day: r.day } : { error: r.reason });
      }
      if (dm[1] === 'settings' && req.method === 'GET') return json(res, 200, getSettings(c.client_id));
      if (dm[1] === 'settings' && (req.method === 'PUT' || req.method === 'POST')) {
        const b = await body(req); const r = saveSettings(c.client_id, b);
        if (!r.ok) return json(res, 400, r);
        refreshContacts(c);
        audit({ who: byOf(req, b), action: 'settings_update', client: c.client_id, detail: `reports: ${r.settings.report_emails.join(' ') || 'none'} at ${r.settings.report_hour}:00; reps: ${r.settings.rep_emails.join(' ') || 'config default'}; dcm: ${c.dcm.email}; backup: ${c.backup.email}` });
        return json(res, 200, r);
      }
      return json(res, 404, { error: 'not_found' });
    }
    if (req.method === 'GET' && url.pathname === '/admin/kb') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'DENY' }); return res.end(ADMIN_KB_PAGE.replace('</body>', AUTO_SIGNIN + '</body>'));
    }
    if (url.pathname.startsWith('/admin/api/kb-drafts') && isAdmin(req)) {
      if (req.method === 'GET' && url.pathname === '/admin/api/kb-drafts') return json(res, 200, { drafts: listDrafts(url.searchParams.get('client') || undefined).slice().reverse() });
      const m = url.pathname.match(/^\/admin\/api\/kb-drafts\/(KBD-[0-9a-f]+)\/(approve|reject)$/);
      if (req.method === 'POST' && m) {
        const b = await body(req), by = byOf(req, b);
        const r = m[2] === 'approve' ? await approveDraft(m[1], { by }) : rejectDraft(m[1], { reason: b.reason, by });
        if (r.ok && r.client) clients[r.client.client_id] = r.client; // live immediately, no restart
        if (r.ok) audit({ who: by, action: m[2] === 'approve' ? 'kb_approve' : 'kb_reject', client: r.draft.client_id, target: m[1],
          detail: m[2] === 'approve' ? `live as ${r.draft.kb_id}; QA ${r.qa.before}% -> ${r.qa.after}%` : `reason: ${r.draft.reject_reason}` });
        const { client, ...out } = r;
        return json(res, r.ok ? 200 : r.error === 'not_found' ? 404 : 400, out);
      }
    }
    // Day 8: live KB edit + config rollback (admin key). Successful writes are live immediately.
    // Day 9: audit log + QA set editor (admin key).
    if (url.pathname === '/admin/api/audit' || url.pathname.startsWith('/admin/api/qa/')) {
      if (!isAdmin(req)) return json(res, 404, { error: 'not_found' });
      if (req.method === 'GET' && url.pathname === '/admin/api/audit') return json(res, 200, { entries: readAudit({ client: url.searchParams.get('client') || undefined, action: url.searchParams.get('action') || undefined, limit: Number(url.searchParams.get('limit')) || 100 }) });
      const hm = url.pathname.match(/^\/admin\/api\/qa\/([\w-]+)\/history$/);
      if (hm) { const hc = clients[hm[1]]; if (!hc || req.method !== 'GET') return json(res, 404, { error: 'unknown_client' });
        const changes = readAudit({ client: hc.client_id, limit: 500 }).filter(e => String(e.action).startsWith('qa_')).slice(0, 50);
        return json(res, 200, { backups: qaBackups(hc.client_id), changes }); }
      const m = url.pathname.match(/^\/admin\/api\/qa\/([\w-]+)$/);
      const c = m && clients[m[1]]; if (!c) return json(res, 404, { error: 'unknown_client' });
      if (req.method === 'PUT' || req.method === 'DELETE') {
        const b = await body(req), by = byOf(req, b);
        const r = req.method === 'PUT' ? await replaceQaQuestion(c, { old_message: b.old_message, message: b.message, type: b.type, expect: b.expect }, { by })
          : await removeQaQuestion(c, { message: b.message }, { by });
        if (r.ok) audit({ who: by, action: req.method === 'PUT' ? 'qa_replace' : 'qa_remove', client: c.client_id, target: (r.row || r.removed)[0], detail: `set now ${r.total}` });
        return json(res, r.ok ? 200 : r.error === 'not_found' ? 404 : 400, r.ok ? { ...r, by } : r);
      }
      if (req.method === 'GET') return json(res, 200, { questions: await listQa(c.client_id), links: Object.keys(c.links), categories: QA_CATEGORIES });
      if (req.method === 'POST') {
        const b = await body(req), by = byOf(req, b);
        const r = await addQaQuestion(c, { message: b.message, type: b.type, expect: b.expect, ticket_id: b.ticket_id }, { by });
        if (r.ok) audit({ who: by, action: 'qa_add', client: c.client_id, target: r.row[0], detail: `${r.row[1]}/${r.row[2]}; set now ${r.total}` });
        return json(res, r.ok ? 200 : 400, r);
      }
    }
    // Day 18: synced knowledge (website / Drive folder). Pages are pending until an admin approves them.
    const km = url.pathname.match(/^\/admin\/api\/knowledge\/([\w-]+)(?:\/(sync|reembed)|\/([0-9a-f]{16})\/(approve|reject))?$/);
    if (km) {
      if (!isAdmin(req)) return json(res, 404, { error: 'not_found' });
      const c = clients[km[1]]; if (!c) return json(res, 404, { error: 'unknown_client' });
      if (req.method === 'GET' && !km[2] && !km[3]) return json(res, 200, { source: knowledgeSource(c), store: knowledgeStoreKind(), start_url: c.knowledge?.start_url || null, last_sync: lastSync(c.client_id), schedule: scheduleStatus(), search: embeddingsEnabled() ? 'bm25+embeddings' : 'bm25', vectors: vectorStats(c.client_id), pages: listPages(c.client_id) });
      if (req.method === 'POST' && km[2] === 'reembed') {
        const r = await reembed(c.client_id);
        if (r.ok) audit({ who: byOf(req), action: 'knowledge_reembed', client: c.client_id, detail: `${r.model}: ${r.embedded} chunks embedded, ${r.removed} old vectors removed` });
        return json(res, r.ok ? 200 : 400, r);
      }
      if (req.method === 'POST' && km[2]) {
        const b = await body(req), r = await syncKnowledge(c); try { recordSync(c.client_id, r, { by: byOf(req, b) }); } catch {}
        if (r.ok) audit({ who: byOf(req, b), action: 'knowledge_sync', client: c.client_id, detail: `${r.source}: ${r.pages} pages (${r.added} new, ${r.changed} changed -> pending review)` });
        return json(res, r.ok ? 200 : 400, r);
      }
      if (req.method === 'POST' && km[3]) {
        const b = await body(req), by = byOf(req, b), r = reviewPage(c.client_id, km[3], { approve: km[4] === 'approve', by, reason: b.reason });
        if (r.ok) audit({ who: by, action: km[4] === 'approve' ? 'knowledge_approve' : 'knowledge_reject', client: c.client_id, target: r.page.url, detail: km[4] === 'approve' ? 'page now used for answers' : 'reason: ' + String(b.reason).slice(0, 200) });
        return json(res, r.ok ? 200 : r.error === 'not_found' ? 404 : 400, r);
      }
      return json(res, 404, { error: 'not_found' });
    }
    if (url.pathname.startsWith('/admin/api/kb/') || url.pathname.startsWith('/admin/api/backups/')) {
      if (!isAdmin(req)) return json(res, 404, { error: 'not_found' });
      const live = (r, a) => { if (r.ok && r.client) clients[r.client.client_id] = r.client; if (r.ok && a) audit(a(r)); const { client, ...out } = r; return json(res, r.ok ? 200 : ['not_found', 'unknown_client'].includes(r.error) ? 404 : 400, out); };
      let m = url.pathname.match(/^\/admin\/api\/kb\/([\w-]+)$/);
      if (req.method === 'GET' && m) { const k = listKb(m[1]); return k ? json(res, 200, k) : json(res, 404, { error: 'unknown_client' }); }
      m = url.pathname.match(/^\/admin\/api\/kb\/([\w-]+)\/([\w-]+)\/edit$/);
      if (req.method === 'POST' && m) { const b = await body(req), by = byOf(req, b), [, cid, kid] = m;
        return live(await editEntry(cid, kid, { answer: b.answer, link: b.link, keywords: b.keywords }, { by }), r => ({ who: by, action: 'kb_edit', client: cid, target: kid, detail: `QA ${r.qa.before}% -> ${r.qa.after}%` })); }
      m = url.pathname.match(/^\/admin\/api\/backups\/([\w-]+)$/);
      if (req.method === 'GET' && m) return clients[m[1]] ? json(res, 200, { backups: listBackups(m[1]) }) : json(res, 404, { error: 'unknown_client' });
      m = url.pathname.match(/^\/admin\/api\/backups\/([\w-]+)\/([\w.-]+)\/restore$/);
      if (req.method === 'POST' && m) { const b = await body(req), by = byOf(req, b), [, cid, name] = m;
        return live(await restoreBackup(cid, name, { by }), r => ({ who: by, action: 'kb_restore', client: cid, target: name, detail: `QA ${r.qa.after}%` })); }
      return json(res, 404, { error: 'not_found' });
    }
    if (req.method === 'GET' && url.pathname === '/admin/api/clients' && !isAdmin(req)) {
      const mg = sessionUser(req); // manager: only their client
      if (mg && mg.role === 'manager' && clients[mg.client]) return json(res, 200, { you: mg.email, role: 'manager', clients: [{ client_id: mg.client, org_name: clients[mg.client].org_name }] });
    }
    if (req.method === 'GET' && url.pathname === '/admin/api/clients' && isAdmin(req)) {
      return json(res, 200, { you: adminWho(req).user, clients: Object.values(clients).map(c => ({ client_id: c.client_id, org_name: c.org_name })) });
    }
    if (req.method === 'GET' && url.pathname === '/admin/report-all' && isAdmin(req)) {
      return json(res, 200, { reports: Object.values(clients).map(c => { const r = weeklyReport(c.client_id); return { client_id: c.client_id, ...r, text: reportText(c.org_name, r) }; }) });
    }
    if (req.method === 'POST' && url.pathname === '/admin/sweep' && isAdmin(req)) {
      return json(res, 200, { actions: await slaSweep(clients) });
    }
    if (req.method === 'POST' && url.pathname === '/admin/purge' && isAdmin(req)) {
      return json(res, 200, purgeChatLog(clients));
    }
    const rep = url.pathname.match(/^\/admin\/report\/([\w-]+)$/);
    if (req.method === 'GET' && rep && isAdmin(req)) {
      const c = clients[rep[1]]; if (!c) return json(res, 404, { error: 'unknown_client' });
      const r = weeklyReport(c.client_id); return json(res, 200, { ...r, text: reportText(c.org_name, r) });
    }
    const rs = url.pathname.match(/^\/admin\/report\/([\w-]+)\/slack$/);
    if (req.method === 'POST' && rs && isAdmin(req)) {
      const c = clients[rs[1]]; if (!c) return json(res, 404, { error: 'unknown_client' });
      return json(res, 200, await postWeeklyReport(c));
    }
    const lk = url.pathname.match(/^\/admin\/links\/([\w-]+)$/);
    if (req.method === 'GET' && lk && isAdmin(req)) {
      const c = clients[lk[1]]; if (!c) return json(res, 404, { error: 'unknown_client' });
      return json(res, 200, { problems: await checkLinks(c) });
    }
    const close = url.pathname.match(/^\/admin\/close\/(DC-\d+)$/);
    if (req.method === 'POST' && close && isAdmin(req)) {
      const t = closeTicket(close[1]); if (t) audit({ who: 'admin', action: 'ticket_close', client: t.client_id, target: t.id, detail: 'closed via admin API' });
      return t ? json(res, 200, { ok: true }) : json(res, 404, { error: 'not_found' });
    }
    return json(res, 404, { error: 'not_found' });
  } catch (e) {
    return json(res, 500, { error: 'server_error', text: 'Something went wrong on our side. Please try again or use the Talk to a person link.' });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 8787);
  if (process.env.DEMO_SEED === '1') try { const { seedDemo } = await import('./demoseed.js'); console.log('demo seed', JSON.stringify(seedDemo())); } catch (e) { console.error('demo seed failed', e.message); }
  try { const s = seedAdmin(); if (s) console.log(`Seeded first admin ${s.email} (password = ADMIN_KEY). Change it in /admin/users.`); } catch {}
  createServer(route).listen(port, () => console.log(`Donor care bot on http://localhost:${port}/demo`));
  startKnowledgeSchedule(() => clients, { onResult: (id, r) => { try { recordSync(id, r, { by: 'schedule' }); } catch {} if (r.ok) try { audit({ who: 'schedule', action: 'knowledge_sync', client: id, detail: `${r.source}: ${r.pages} pages (${r.added} new, ${r.changed} changed -> pending review)` }); } catch {} } });
  setInterval(() => slaSweep(clients).catch(() => {}), 3600e3);
  setInterval(() => { try { dailyReportTick(clients); } catch {} }, 15 * 60e3); // daily report emails at each client's report_hour
  setInterval(() => drainOutbox().catch(() => {}), 60e3);
  try { purgeChatLog(clients); } catch {}
  setInterval(() => { try { purgeChatLog(clients); } catch {} }, 24 * 3600e3); // daily retention job
}
