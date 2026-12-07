// Mock client website for the knowledge crawler (tests + local dev): `node test/fixtures/mock-site.mjs 8790`.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const DIR = new URL('./site/', import.meta.url);
export const ROUTES = { '/': 'index.html', '/about': 'about.html', '/programs/winter': 'winter.html', '/admin/secret': 'secret.html', '/office': 'office.html' }; // Day 31: /office is not linked from index (kbsite crawl unchanged)
export function mockSite(overrides = {}) {
  const hits = [];
  const srv = createServer((req, res) => {
    const p = new URL(req.url, 'http://x').pathname; hits.push(p);
    if (overrides[p]) { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(overrides[p]); }
    const f = ROUTES[p]; if (!f) { res.writeHead(404); return res.end('nope'); }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(readFileSync(new URL(f, DIR)));
  });
  return new Promise(r => srv.listen(Number(process.env.MOCK_SITE_PORT) || 0, '127.0.0.1', () => r({ srv, hits, base: `http://127.0.0.1:${srv.address().port}`, close: () => { srv.close(); srv.closeAllConnections?.(); } })));
}
if (process.argv[1] === fileURLToPath(import.meta.url)) { process.env.MOCK_SITE_PORT = process.argv[2] || '8790'; const s = await mockSite(); console.log('mock site on ' + s.base); }
