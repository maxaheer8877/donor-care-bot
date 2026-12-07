// Day 34: "Sign in with Google" for /admin and /dcm (OpenID Connect, authorization-code flow, zero deps).
// Plug in (Google Cloud Console > APIs & Services > Credentials > OAuth client ID, type "Web application"):
//   GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET
//   PUBLIC_BASE_URL            e.g. https://donor-care-bot-production.up.railway.app (redirect URI = <base>/auth/google/callback)
//   GOOGLE_OAUTH_HD (optional) only allow one Google Workspace domain, e.g. aeondigital.co
// Access stays invite-only: the Google email must already be a user in /admin/users (role + client come from there).
// GOOGLE_OAUTH_BASE / GOOGLE_TOKEN_URL / GOOGLE_TOKENINFO_URL override Google's hosts (tests use a mock server).
import { randomBytes } from 'node:crypto';
import { startSession } from './auth.js';
export const googleEnabled = () => !!(process.env.GOOGLE_OAUTH_CLIENT_ID && process.env.GOOGLE_OAUTH_CLIENT_SECRET);
const AUTH = () => process.env.GOOGLE_OAUTH_BASE || 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN = () => process.env.GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token';
const INFO = () => process.env.GOOGLE_TOKENINFO_URL || 'https://oauth2.googleapis.com/tokeninfo';
const states = new Map(); // state -> { next, exp }
const redirectUri = req => (process.env.PUBLIC_BASE_URL || `${(req.headers['x-forwarded-proto'] || 'http').split(',')[0]}://${req.headers.host}`).replace(/\/$/, '') + '/auth/google/callback';
const safeNext = n => (/^\/(admin|dcm)(\/[\w\-/]*)?$/.test(n || '') ? n : '');
export function googleStart(req, url) {
  if (!googleEnabled()) return { redirect: '/login?error=google_off' };
  const now = Date.now(); for (const [k, v] of states) if (v.exp < now) states.delete(k);
  const state = randomBytes(24).toString('hex'), nonce = randomBytes(16).toString('hex');
  states.set(state, { next: safeNext(url.searchParams.get('next')), nonce, exp: now + 10 * 60e3 });
  const q = new URLSearchParams({ client_id: process.env.GOOGLE_OAUTH_CLIENT_ID, redirect_uri: redirectUri(req), response_type: 'code', scope: 'openid email profile', state, nonce, prompt: 'select_account' });
  if (process.env.GOOGLE_OAUTH_HD) q.set('hd', process.env.GOOGLE_OAUTH_HD);
  return { redirect: AUTH() + '?' + q };
}
// Returns { token, user, next } on success or { error } (google_off | google_failed | not_invited | domain_not_allowed).
export async function googleCallback(req, url, { fetchImpl = fetch } = {}) {
  if (!googleEnabled()) return { error: 'google_off' };
  const st = states.get(url.searchParams.get('state') || ''); states.delete(url.searchParams.get('state') || '');
  if (!st || st.exp < Date.now() || !url.searchParams.get('code')) return { error: 'google_failed' };
  try {
    const tr = await fetchImpl(TOKEN(), { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ code: url.searchParams.get('code'), client_id: process.env.GOOGLE_OAUTH_CLIENT_ID, client_secret: process.env.GOOGLE_OAUTH_CLIENT_SECRET, redirect_uri: redirectUri(req), grant_type: 'authorization_code' }) });
    if (!tr.ok) return { error: 'google_failed' };
    const { id_token } = await tr.json(); if (!id_token) return { error: 'google_failed' };
    // Verify the ID token with Google's tokeninfo endpoint (signature checked by Google), then check our claims.
    const ir = await fetchImpl(INFO() + '?id_token=' + encodeURIComponent(id_token)); if (!ir.ok) return { error: 'google_failed' };
    const c = await ir.json();
    if (c.aud !== process.env.GOOGLE_OAUTH_CLIENT_ID || !['accounts.google.com', 'https://accounts.google.com'].includes(c.iss)) return { error: 'google_failed' };
    if (Number(c.exp) * 1000 < Date.now() || String(c.email_verified) !== 'true' || (c.nonce && c.nonce !== st.nonce)) return { error: 'google_failed' };
    if (process.env.GOOGLE_OAUTH_HD && c.hd !== process.env.GOOGLE_OAUTH_HD) return { error: 'domain_not_allowed', email: c.email };
    const s = startSession(c.email); if (!s) return { error: 'not_invited', email: c.email };
    return { ...s, next: st.next };
  } catch { return { error: 'google_failed' }; }
}
