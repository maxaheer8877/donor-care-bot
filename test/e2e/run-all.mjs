// `npm run e2e`: starts the server on a free port with throwaway CLIENTS_DIR / QA_DIR / DATA_DIR copies
// (so browser tests never write into config/ or data/), runs every test/e2e/*.cjs in turn, then cleans up.
// Env: E2E_ONLY=browser,ux (subset), E2E_KEEP=1 (keep temp dirs), SHOTS=<dir> (screenshots, passed through).
import { spawn } from 'node:child_process';
import { mkdtempSync, cpSync, readdirSync, rmSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mockSite } from '../fixtures/mock-site.mjs';
import { mockEmbeddings } from '../fixtures/mock-embeddings.mjs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:net';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const E2E = join(ROOT, 'test', 'e2e');

// Day 20: with siteBase (the mock site from test/fixtures/mock-site.mjs) the sandbox also gets a fictional client
// "kbsite" (a copy of demo) whose knowledge.source = website, used by knowledge.cjs.
export function makeSandbox(siteBase, opts = {}) {
  const tmp = mkdtempSync(join(tmpdir(), 'dcb-e2e-'));
  cpSync(join(ROOT, 'config', 'clients'), join(tmp, 'clients'), { recursive: true });
  if (siteBase) {
    const demo = JSON.parse(readFileSync(join(ROOT, 'config', 'clients', 'demo.json'), 'utf8'));
    writeFileSync(join(tmp, 'clients', 'kbsite.json'), JSON.stringify({ ...demo, client_id: 'kbsite', allowed_domains: [...demo.allowed_domains, '127.0.0.1'],
      knowledge: { source: 'website', start_url: siteBase + '/', allowed_paths: ['/about', '/programs'], max_pages: 10 } }, null, 2));
  }
  if (siteBase) { // Day 31: fictional demo copy whose only knowledge page is the office-hours page (day + clock-time questions)
    const demo = JSON.parse(readFileSync(join(ROOT, 'config', 'clients', 'demo.json'), 'utf8'));
    writeFileSync(join(tmp, 'clients', 'kboffice.json'), JSON.stringify({ ...demo, client_id: 'kboffice', allowed_domains: [...demo.allowed_domains, '127.0.0.1'],
      knowledge: { source: 'website', start_url: siteBase + '/office', allowed_paths: ['/office'], max_pages: 3 } }, null, 2));
  }
  if (siteBase && opts.lint) { // Day 25: fictional demo copy with a seeded duplicate keyword, for the inline keyword check
    const demo = JSON.parse(readFileSync(join(ROOT, 'config', 'clients', 'demo.json'), 'utf8'));
    const kb = structuredClone(demo.kb); kb[1].keywords = [...kb[1].keywords, kb[0].keywords[0]];
    writeFileSync(join(tmp, 'clients', 'kblint.json'), JSON.stringify({ ...demo, client_id: 'kblint', kb }, null, 2));
  }
  cpSync(join(ROOT, 'config', 'qa'), join(tmp, 'qa'), { recursive: true });
  mkdirSync(join(tmp, 'data'));
  return { tmp, clients: join(tmp, 'clients'), qa: join(tmp, 'qa'), data: join(tmp, 'data') };
}

export function listSpecs(only = process.env.E2E_ONLY) {
  const all = readdirSync(E2E).filter(f => f.endsWith('.cjs')).sort();
  if (!only) return all;
  const want = only.split(',').map(s => s.trim().replace(/\.cjs$/, ''));
  return all.filter(f => want.includes(f.replace(/\.cjs$/, '')));
}

const freePort = () => new Promise(res => { const s = createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => res(p)); }); });

export async function startServer(sb, port, extra = {}) {
  const env = { ...process.env, PORT: String(port), CLIENTS_DIR: sb.clients, QA_DIR: sb.qa, DATA_DIR: sb.data,
    DCM_PASSWORD: 'e2e-pass', ADMIN_KEY: 'e2e-admin', CSAT_WEBHOOK_SECRET: process.env.CSAT_WEBHOOK_SECRET || 'e2e-csat',
    ANTHROPIC_API_KEY: '', GUARD_IP_PER_MIN: '1000', SLACK_WEBHOOK_URL: '', SLACK_REPORT_WEBHOOK_URL: '', EMAIL_WEBHOOK_URL: '', EMBEDDINGS_URL: '', ...extra };
  const proc = spawn(process.execPath, ['--no-warnings', join(ROOT, 'src', 'server.js')], { env, stdio: ['ignore', 'ignore', 'inherit'] });
  const base = `http://localhost:${port}`;
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(base + '/health')).ok) return { proc, base }; } catch {}
    await new Promise(r => setTimeout(r, 100));
  }
  proc.kill(); throw new Error('server did not start');
}

// Day 25: start with EMBEDDINGS_MODEL=e2e-old, sync + approve kbsite and embed, then restart on the same data with
// e2e-new so /admin/kb shows "N from an old model, re-embed needed".
export async function seedStaleVectors(sb, embUrl) {
  const H = { 'x-admin-key': 'e2e-admin', 'content-type': 'application/json' };
  let s = await startServer(sb, await freePort(), { EMBEDDINGS_URL: embUrl, EMBEDDINGS_MODEL: 'e2e-old' });
  try {
    const api = (p, m = 'GET') => fetch(s.base + '/admin/api/knowledge/kbsite' + p, { method: m, headers: H }).then(r => r.json());
    await api('/sync', 'POST'); const j = await api('');
    for (const pg of j.pages) await api(`/${pg.id}/approve`, 'POST');
    const r = await api('/reembed', 'POST'); if (!r.ok || !r.embedded) throw new Error('seed reembed failed: ' + JSON.stringify(r));
  } finally { s.proc.kill(); await new Promise(r => s.proc.once('exit', r)); }
  return startServer(sb, await freePort(), { EMBEDDINGS_URL: embUrl, EMBEDDINGS_MODEL: 'e2e-new' });
}

const run = (spec, base, embBase = '') => new Promise(res => {
  const p = spawn(process.execPath, [join(E2E, spec)], { env: { ...process.env, BASE_URL: base, EMB_BASE_URL: embBase, DCM_PASSWORD: 'e2e-pass', ADMIN_KEY: 'e2e-admin', CSAT_WEBHOOK_SECRET: process.env.CSAT_WEBHOOK_SECRET || 'e2e-csat' }, stdio: 'inherit' });
  p.on('exit', code => res(code));
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const specs = listSpecs();
  const site = await mockSite();
  const sb = makeSandbox(site.base); const { proc, base } = await startServer(sb, await freePort());
  // Day 25: a second server with embeddings on (mock), whose vectors were made by an older model -> stale banner.
  const emb = await mockEmbeddings(), esb = makeSandbox(site.base, { lint: true });
  const e = await seedStaleVectors(esb, emb.url);
  const out = [];
  try { for (const s of specs) { console.log(`\n▶ ${s}`); out.push([s, await run(s, base, e.base)]); } }
  finally { proc.kill(); e.proc.kill(); emb.close(); site.close(); if (!process.env.E2E_KEEP) for (const t of [sb, esb]) rmSync(t.tmp, { recursive: true, force: true }); }
  console.log('\nE2E summary:'); for (const [s, c] of out) console.log(`  ${c === 0 ? 'PASS' : 'FAIL'}  ${s}`);
  process.exit(out.every(([, c]) => c === 0) ? 0 : 1);
}
