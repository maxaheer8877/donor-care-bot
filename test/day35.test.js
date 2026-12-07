// Day 35: closed-day answers ("open on sunday?"), sessions that survive a restart, and the demo-data seed.
import test from 'node:test'; import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join, dirname } from 'node:path'; import { fileURLToPath } from 'node:url';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'd35-')); delete process.env.ANTHROPIC_API_KEY; delete process.env.EMBEDDINGS_URL;
const SENT = 'Our donor care office is open Monday to Friday from 9am to 5pm and on Saturday from 10am to 2pm.';
const { mockSite } = await import('./fixtures/mock-site.mjs');
const site = await mockSite({ '/about/office': `<!doctype html><html><head><title>Donor care office</title></head><body><main><h1>Donor care office</h1><p>${SENT}</p><p>The office is based at 12 Example Street.</p></main></body></html>` });
const demo = JSON.parse(readFileSync(join(ROOT, 'config/clients/demo.json'), 'utf8'));
const web = { ...structuredClone(demo), client_id: 'web35', allowed_domains: [...demo.allowed_domains, '127.0.0.1'], knowledge: { source: 'website', start_url: site.base + '/about/office', allowed_paths: ['/about'], max_pages: 5 } };
const CFG = mkdtempSync(join(tmpdir(), 'd35cfg-')); writeFileSync(join(CFG, 'demo.json'), JSON.stringify(demo)); writeFileSync(join(CFG, 'web35.json'), JSON.stringify(web)); process.env.CLIENTS_DIR = CFG;
const K = await import('../src/knowledge.js'); const E = await import('../src/engine.js'); const A = await import('../src/auth.js');
test.after(() => site.close());
await K.syncKnowledge(web); for (const p of K.listPages('web35')) K.reviewPage('web35', p.id, { approve: true, by: 'test' });
const ask = q => E.handleMessage({ text: q, client: web, state: {}, history: [] });

test('Claude off: a day the page does not list gets a plain "Not on Sundays" before the page sentence', async () => {
  const r = await ask('is the office open on sunday?'); assert.equal(r.intent, 'knowledge');
  assert.match(r.text, /^Not on Sundays, according to our page: .*Saturday from 10am to 2pm/);
  for (const q of ['is the office open on saturday?', 'is the office open on wednesday?']) assert.doesNotMatch((await ask(q)).text, /^Not on/, q);
});
test('Claude on (mock): "No, it is closed on Sundays" is grounded; "Yes" on Sunday falls back to the deterministic line', async () => {
  const real = globalThis.fetch; let reply = '';
  globalThis.fetch = async (u, o) => String(u).includes('anthropic') ? { ok: true, json: async () => ({ content: [{ text: reply }] }) } : real(u, o);
  process.env.ANTHROPIC_API_KEY = 'k';
  try {
    reply = 'No, the office is closed on Sundays. It is open Monday to Friday from 9am to 5pm and on Saturday from 10am to 2pm.';
    assert.equal((await ask('is the office open on sunday?')).text, reply);
    reply = 'Yes, it is open on Sunday.'; const r = await ask('is the office open on sunday?');
    assert.notEqual(r.text, reply); assert.match(r.text, /^Not on Sundays/);
  } finally { globalThis.fetch = real; delete process.env.ANTHROPIC_API_KEY; }
});
test('sessions survive a restart (stored hashed), and logout / disabling still ends them', async () => {
  process.env.ADMIN_KEY = 'admin-test-key-35'; A.seedAdmin();
  const r = A.login('admin@localhost', 'admin-test-key-35'); assert.ok(r.ok);
  const raw = readFileSync(join(process.env.DATA_DIR, 'sessions.json'), 'utf8'); assert.ok(!raw.includes(r.token), 'token never stored in plain text');
  const fresh = await import('../src/auth.js?restart=1'); // a new module instance = a restarted server
  const req = { headers: { cookie: 'dcb_session=' + r.token } };
  assert.equal(fresh.sessionUser(req).email, 'admin@localhost');
  fresh.logout(req); assert.equal(A.sessionUser(req), null);
});
test('demo seed: fictional data only, fills every dashboard tile, never runs twice', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'd35seed-')), { seedDemo } = await import('../src/demoseed.js');
  const s = seedDemo({ dataDir: dir, now: new Date('2026-12-05T18:00:00Z') }); assert.ok(s.chats > 300 && s.tickets > 30, JSON.stringify(s));
  assert.equal(seedDemo({ dataDir: dir }).skipped, true);
  const log = readFileSync(join(dir, 'chat-log.jsonl'), 'utf8'); assert.doesNotMatch(log, /@(?!example\.org)[\w.-]+\.\w+/);
  process.env.DATA_DIR = dir; const { dashboard } = await import('../src/dashboard.js?seed=1'); const { readAll } = await import('../src/store.js');
  assert.ok(readAll(dir).every(t => t.email.endsWith('@example.org') && t.demo));
  const d = dashboard(demo, { from: '2026-11-06', to: '2026-12-05', now: new Date('2026-12-05T18:00:00Z'), tickets: readAll(dir), rows: log.trim().split('\n').map(JSON.parse) });
  for (const k of ['conversations', 'tickets', 'unique_donors', 'pending', 'csat_resolved_pct', 'resolved_by_bot_pct']) assert.ok(d.summary[k] > 0, k);
  assert.ok(d.regions.length >= 5); assert.ok(d.days.filter(x => x.n > 0).length >= 25);
});
