// Link library health: broken links, off-whitelist links, and new sitemap pages to review.
const host = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return null; } };
export const allowed = (url, client) => { const h = host(url); return !!h && client.allowed_domains.some(d => h === d || h.endsWith('.' + d)); };

export async function checkLinks(client, fetchImpl = fetch) {
  const out = [];
  for (const [key, l] of Object.entries(client.links)) {
    if (!allowed(l.url, client)) { out.push({ key, url: l.url, problem: 'not_whitelisted' }); continue; }
    try {
      let r = await fetchImpl(l.url, { method: 'HEAD', redirect: 'follow' });
      if (r.status === 405) r = await fetchImpl(l.url, { method: 'GET', redirect: 'follow' });
      if (r.status >= 400) out.push({ key, url: l.url, problem: 'http_' + r.status });
    } catch (e) { out.push({ key, url: l.url, problem: 'unreachable' }); }
  }
  return out;
}

export function parseSitemap(xml) { return [...String(xml).matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map(m => m[1]); }

export async function newPages(client, sitemapUrl, fetchImpl = fetch) {
  const xml = await (await fetchImpl(sitemapUrl)).text();
  const known = new Set(Object.values(client.links).map(l => l.url.replace(/\/$/, '')));
  return parseSitemap(xml).filter(u => allowed(u, client) && !known.has(u.replace(/\/$/, '')));
}
