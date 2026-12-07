// Day 19 (backlog B, part 2): Google Drive folder -> knowledge pages, via a service account (zero deps, node:crypto JWT).
// Env: GOOGLE_SERVICE_ACCOUNT_JSON = the key JSON itself, or a path to the key file. The client config sets
// knowledge.folder_id (share that folder with the service account's email, Viewer is enough).
// DRIVE_API_BASE overrides https://www.googleapis.com (tests point it at a local mock). Read-only scope only.
// Same rule as the local-folder fallback: every file must start with "url: https://<whitelisted page>" so the bot
// always answers with a public, whitelisted link (Drive links themselves are never shown to donors).
import { readFileSync, existsSync } from 'node:fs';
import { createSign } from 'node:crypto';

const SCOPE = 'https://www.googleapis.com/auth/drive.readonly';
const b64u = s => Buffer.from(s).toString('base64url');
export function loadServiceAccount(raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON) {
  if (!raw) return null;
  try { const txt = raw.trim().startsWith('{') ? raw : existsSync(raw) ? readFileSync(raw, 'utf8') : null; const j = txt && JSON.parse(txt);
    return j?.client_email && j?.private_key ? j : null; } catch { return null; }
}
export function signJwt(sa, now = Date.now()) {
  const iat = Math.floor(now / 1000);
  const head = b64u(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64u(JSON.stringify({ iss: sa.client_email, scope: SCOPE, aud: sa.token_uri || 'https://oauth2.googleapis.com/token', iat, exp: iat + 3600 }));
  const sig = createSign('RSA-SHA256').update(head + '.' + claim).sign(sa.private_key).toString('base64url');
  return `${head}.${claim}.${sig}`;
}
let cache = null; // { email, token, exp }
export async function accessToken(sa, { fetchImpl = fetch, now = Date.now() } = {}) {
  if (cache && cache.email === sa.client_email && cache.exp - 60_000 > now) return cache.token;
  const r = await fetchImpl(sa.token_uri || 'https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: signJwt(sa, now) }).toString() });
  if (!r.ok) throw new Error('drive_auth_failed');
  const j = await r.json(); cache = { email: sa.client_email, token: j.access_token, exp: now + (j.expires_in || 3600) * 1000 };
  return cache.token;
}
export const resetTokenCache = () => { cache = null; };

const TEXT_TYPES = { 'application/vnd.google-apps.document': 'export', 'text/plain': 'media', 'text/markdown': 'media', 'text/html': 'media' };
export async function readDriveFolder(client, { fetchImpl = fetch, sa = loadServiceAccount(), maxFiles = 100 } = {}) {
  const folder = client.knowledge?.folder_id;
  if (!sa) return { error: 'drive_not_configured' };
  if (!folder || !/^[\w-]{5,}$/.test(folder)) return { error: 'drive_folder_missing' };
  const base = (process.env.DRIVE_API_BASE || 'https://www.googleapis.com').replace(/\/$/, '');
  let token; try { token = await accessToken(sa, { fetchImpl }); } catch { return { error: 'drive_auth_failed' }; }
  const H = { authorization: 'Bearer ' + token };
  const files = []; let pageToken = '';
  do {
    const q = new URLSearchParams({ q: `'${folder}' in parents and trashed = false`, fields: 'nextPageToken,files(id,name,mimeType,modifiedTime)', pageSize: '100', ...(pageToken ? { pageToken } : {}) });
    const r = await fetchImpl(`${base}/drive/v3/files?${q}`, { headers: H });
    if (!r.ok) return { error: r.status === 404 ? 'drive_folder_not_found' : 'drive_list_failed' };
    const j = await r.json(); files.push(...(j.files || [])); pageToken = j.nextPageToken || '';
  } while (pageToken && files.length < maxFiles);
  const docs = [], skipped = [];
  for (const f of files.slice(0, maxFiles)) {
    const how = TEXT_TYPES[f.mimeType]; if (!how) { skipped.push(f.name); continue; }
    const url = how === 'export' ? `${base}/drive/v3/files/${encodeURIComponent(f.id)}/export?mimeType=text/plain` : `${base}/drive/v3/files/${encodeURIComponent(f.id)}?alt=media`;
    try { const r = await fetchImpl(url, { headers: H }); if (!r.ok) { skipped.push(f.name); continue; }
      docs.push({ name: f.name, html: f.mimeType === 'text/html', raw: (await r.text()).replace(/^﻿/, '') }); } catch { skipped.push(f.name); }
  }
  return { docs, skipped };
}
