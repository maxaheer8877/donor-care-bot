// Local stand-in for Google's token endpoint + Drive v3 (files.list, export, alt=media). Checks the RS256 JWT signature.
import { createServer } from 'node:http';
import { createVerify, generateKeyPairSync } from 'node:crypto';
export async function mockDrive(files = defaultFiles()) {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const calls = { token: 0, list: 0, get: 0 }; let failAuth = false;
  const srv = createServer((req, res) => {
    const u = new URL(req.url, 'http://x'), send = (c, b, t = 'application/json') => { res.writeHead(c, { 'content-type': t }); res.end(typeof b === 'string' ? b : JSON.stringify(b)); };
    if (u.pathname === '/token' && req.method === 'POST') {
      let body = ''; req.on('data', d => body += d); req.on('end', () => {
        calls.token++; const a = new URLSearchParams(body).get('assertion') || '', [h, c, s] = a.split('.');
        const ok = !failAuth && s && createVerify('RSA-SHA256').update(h + '.' + c).verify(publicKey, Buffer.from(s, 'base64url'));
        const claim = ok ? JSON.parse(Buffer.from(c, 'base64url')) : {};
        if (!ok || !/drive\.readonly/.test(claim.scope)) return send(401, { error: 'invalid_grant' });
        send(200, { access_token: 'tok-ok', expires_in: 3600 });
      }); return;
    }
    if (req.headers.authorization !== 'Bearer tok-ok') return send(401, { error: 'unauthorized' });
    if (u.pathname === '/drive/v3/files') {
      calls.list++; const m = (u.searchParams.get('q') || '').match(/'([^']+)' in parents/); const folder = m?.[1];
      if (folder !== 'folderHOPE1') return send(404, { error: 'notFound' });
      const all = files.map(({ id, name, mimeType }) => ({ id, name, mimeType })), pt = Number(u.searchParams.get('pageToken') || 0);
      return send(200, { files: all.slice(pt, pt + 2), ...(pt + 2 < all.length ? { nextPageToken: String(pt + 2) } : {}) });
    }
    const fm = u.pathname.match(/^\/drive\/v3\/files\/([^/]+)(\/export)?$/);
    if (fm) { calls.get++; const f = files.find(x => x.id === decodeURIComponent(fm[1])); if (!f) return send(404, {});
      return send(200, f.body, 'text/plain'); }
    send(404, {});
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const sa = { client_email: 'bot@hope-test.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }), token_uri: base + '/token' };
  return { base, sa, calls, setFailAuth: v => { failAuth = v; }, close: () => srv.close() };
}
export const defaultFiles = () => [
  { id: 'd1', name: 'Matching gifts', mimeType: 'application/vnd.google-apps.document', body: 'url: https://hoperelief.example.org/matching-gifts\n# Matching gifts\nMany employers match employee gifts to Hope Relief Foundation. Ask your HR team for the matching gift form and send it to us with your receipt number.' },
  { id: 'd2', name: 'Volunteer days.md', mimeType: 'text/markdown', body: '# Volunteer days\nThis file has no source link, so it must be skipped even though the text is long enough to keep around.' },
  { id: 'd3', name: 'Budget.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', body: 'binary' },
  { id: 'd4', name: 'Tribute gifts.txt', mimeType: 'text/plain', body: 'url: https://evil.example.com/tribute\n# Tribute\nA tribute gift honours someone special. This page lives on a domain that is not whitelisted so it is dropped.' },
  { id: 'd5', name: 'Event tickets', mimeType: 'application/vnd.google-apps.document', body: '﻿url: https://hoperelief.example.org/events\n# Gala tickets\nGala tickets are not tax deductible in full. The receipt shows the deductible part, which is the ticket price minus the dinner value.' },
];
