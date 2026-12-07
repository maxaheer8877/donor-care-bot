// Day 18 (backlog B, part 1): website / Drive-folder knowledge -> chunks (SQLite) -> pending review -> answers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, copyFileSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'd18b-')); process.env.ADMIN_KEY = 'admin-test-18b'; delete process.env.ANTHROPIC_API_KEY;
const { mockSite } = await import('./fixtures/mock-site.mjs');
const site = await mockSite();
const CFG = mkdtempSync(join(tmpdir(), 'd18bcfg-')); copyFileSync(join(ROOT, 'config/clients/demo.json'), join(CFG, 'demo.json'));
const demo = JSON.parse((await import('node:fs')).readFileSync(join(ROOT, 'config/clients/demo.json'), 'utf8'));
const web = { ...structuredClone(demo), client_id: 'webtest', allowed_domains: [...demo.allowed_domains, '127.0.0.1'],
  knowledge: { source: 'website', start_url: site.base + '/', allowed_paths: ['/about', '/programs'], max_pages: 10 } };
writeFileSync(join(CFG, 'webtest.json'), JSON.stringify(web)); process.env.CLIENTS_DIR = CFG;
const K = await import('../src/knowledge.js');
const E = await import('../src/engine.js');
const { route } = await import('../src/server.js');
test.after(() => site.close());
const ask = (text, c = web, state = {}) => E.handleMessage({ text, client: c, state });

test('html to text drops script/style/nav/footer; chunks are sentence-sized', () => {
  const { title, text } = K.htmlToText('<title>T &amp; Co</title><nav>menu</nav><p>Hello &amp; welcome.</p><script>x=1</script><footer>f</footer>');
  assert.equal(title, 'T & Co'); assert.equal(text, 'Hello & welcome.');
  const ch = K.chunk('One sentence here that is long enough to keep. '.repeat(40)); assert.ok(ch.length > 1 && ch.every(c => c.length <= 650));
});

test('crawl stays on whitelisted host + allowed paths; sync stores pages as pending; pending is never used', async () => {
  const r = await K.syncKnowledge(web);
  assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.pages, 3); assert.equal(r.added, 3);
  assert.ok(!site.hits.includes('/admin/secret')); assert.ok(r.skipped.some(u => u.includes('/admin/secret')) && r.skipped.some(u => u.includes('evil.example')));
  const pages = K.listPages('webtest'); assert.ok(pages.every(p => p.status === 'pending')); assert.ok(!JSON.stringify(pages).includes('do not index'));
  assert.equal(K.knowledgeStoreKind(), 'sqlite');
  const miss = await ask('when is the gala dinner?'); assert.equal(miss.unmatched, true); // pending -> not used
});

test('approved page answers a KB miss with a verbatim excerpt + the page link; KB answers still win', async () => {
  const about = K.listPages('webtest').find(p => p.url.endsWith('/about'));
  assert.equal(K.reviewPage('webtest', about.id, { approve: false }).error, 'reason_required');
  assert.equal(K.reviewPage('webtest', about.id, { approve: true, by: 'ahmed' }).ok, true);
  const r = await ask('when is the gala dinner?');
  assert.equal(r.type, 'answer'); assert.equal(r.intent, 'knowledge'); assert.match(r.text, /gala dinner takes place every spring/);
  assert.deepEqual(r.links, [{ title: 'About us | Hope Relief', url: site.base + '/about' }]); assert.equal(E.validateReply(r, web).ok, true);
  assert.equal((await ask('How can I volunteer?')).kb_id, 'volunteer'); // approved KB first
  assert.equal((await ask('do you give out heaters and fuel vouchers')).unmatched, true); // that page is still pending
  assert.equal((await ask('do you sell car insurance')).unmatched, true); // low confidence -> normal fallback
  assert.equal((await ask('when is the gala dinner?', demo)).unmatched, true); // source kb: never consults synced pages
});

test('changed page goes back to pending; rejected page needs a reason and stays unused', async () => {
  const winter = K.listPages('webtest').find(p => p.url.endsWith('/winter'));
  K.reviewPage('webtest', winter.id, { approve: false, reason: 'Old campaign', by: 'ahmed' });
  assert.equal((await ask('do you give out heaters and fuel vouchers')).unmatched, true);
  const changed = await K.syncKnowledge(web, { fetchImpl: async (u, o) => u.endsWith('/about') ? new Response('<title>About us | Hope Relief</title><main><p>The gala dinner has moved to the autumn this year, with tickets on the events page from August.</p></main>', { headers: { 'content-type': 'text/html' } }) : fetch(u, o) });
  assert.equal(changed.changed, 1); assert.equal(changed.unchanged, 2);
  const about = K.listPages('webtest').find(p => p.url.endsWith('/about')); assert.equal(about.status, 'pending');
  assert.equal(K.listPages('webtest').find(p => p.url.endsWith('/winter')).status, 'rejected'); // unchanged keeps its review
  assert.equal((await ask('when is the gala dinner?')).unmatched, true);
});

test('Claude reasoning step: grounded reply used, invented facts fall back to the excerpt, NONE falls through', async () => {
  const about = K.listPages('webtest').find(p => p.url.endsWith('/about')); K.reviewPage('webtest', about.id, { approve: true });
  process.env.ANTHROPIC_API_KEY = 'test-key';
  const reply = t => async () => ({ ok: true, json: async () => ({ content: [{ text: t }] }) });
  try {
    const ok = await E.knowledgeAnswer('when is the gala dinner?', web, [], { fetchImpl: reply('The gala dinner has moved to the autumn this year.') });
    assert.equal(ok.text, 'The gala dinner has moved to the autumn this year.');
    const bad = await E.knowledgeAnswer('when is the gala dinner?', web, [], { fetchImpl: reply('The gala dinner is on 12 October at 7pm, see https://evil.example') });
    assert.match(bad.text, /moved to the autumn/); assert.doesNotMatch(bad.text, /evil|12 October/);
    assert.equal(await E.knowledgeAnswer('when is the gala dinner?', web, [], { fetchImpl: reply('NONE') }), null);
  } finally { delete process.env.ANTHROPIC_API_KEY; }
});

test('drive source: local folder fallback (whitelisted source link required); unconfigured Drive reports why', async () => {
  const drive = { ...structuredClone(demo), client_id: 'drivetest', knowledge: { source: 'drive', local_folder: join(ROOT, 'test/fixtures/drive') } };
  const r = await K.syncKnowledge(drive); assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.pages, 1);
  const p = K.listPages('drivetest')[0]; assert.equal(p.url, 'https://hoperelief.example.org/contact'); assert.equal(p.title, 'Office hours');
  K.reviewPage('drivetest', p.id, { approve: true });
  const a = await ask('what are your office hours on friday', drive); assert.match(a.text, /Monday to Friday/); assert.equal(a.links[0].url, 'https://hoperelief.example.org/contact');
  assert.equal((await K.syncKnowledge({ ...drive, knowledge: { source: 'drive' } })).error, 'drive_not_configured');
  assert.equal((await K.syncKnowledge(demo)).error, 'source_is_kb');
});

test('JSON store fallback works the same (KNOWLEDGE_STORE=json)', () => {
  const code = `process.env.DATA_DIR = ${JSON.stringify(mkdtempSync(join(tmpdir(), 'd18bj-')))};
    const K = await import(${JSON.stringify(join(ROOT, 'src/knowledge.js'))});
    const c = { client_id: 'j', allowed_domains: ['hoperelief.example.org'], knowledge: { source: 'drive', local_folder: ${JSON.stringify(join(ROOT, 'test/fixtures/drive'))} } };
    const r = await K.syncKnowledge(c); const p = K.listPages('j')[0]; K.reviewPage('j', p.id, { approve: true });
    console.log(JSON.stringify({ kind: K.knowledgeStoreKind(), pages: r.pages, hit: K.searchKnowledge('j', 'office hours friday')[0]?.url }));`;
  const out = spawnSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', code], { env: { ...process.env, KNOWLEDGE_STORE: 'json' }, encoding: 'utf8' });
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout.trim()), { kind: 'json', pages: 1, hit: 'https://hoperelief.example.org/contact' });
});

test('HTTP: knowledge API behind admin auth, sync + approve/reject audited, live without restart', async () => {
  const srv = createServer(route); await new Promise(r => srv.listen(0, r));
  const base = `http://127.0.0.1:${srv.address().port}`, A = { 'x-admin-key': 'admin-test-18b', 'content-type': 'application/json' };
  try {
    assert.equal((await fetch(base + '/admin/api/knowledge/webtest')).status, 404);
    const sy = await (await fetch(base + '/admin/api/knowledge/webtest/sync', { method: 'POST', headers: A, body: '{"by":"ahmed"}' })).json();
    assert.equal(sy.ok, true, JSON.stringify(sy));
    const list = await (await fetch(base + '/admin/api/knowledge/webtest', { headers: A })).json();
    assert.equal(list.source, 'website'); assert.equal(list.pages.length, 3);
    const w = list.pages.find(p => p.url.endsWith('/winter'));
    assert.equal((await fetch(base + `/admin/api/knowledge/webtest/${w.id}/approve`, { method: 'POST', headers: A, body: '{"by":"ahmed"}' })).status, 200);
    const chat = await (await fetch(base + '/api/chat', { method: 'POST', body: JSON.stringify({ client_id: 'webtest', text: 'what does the winter appeal pay for' }) })).json();
    assert.match(chat.text, /blankets/); assert.equal(chat.links[0].url, site.base + '/programs/winter');
    assert.equal((await fetch(base + '/admin/api/knowledge/webtest/0000000000000000/reject', { method: 'POST', headers: A, body: '{"reason":"x"}' })).status, 404);
    const demoK = await (await fetch(base + '/admin/api/knowledge/demo', { headers: A })).json(); assert.equal(demoK.source, 'kb');
    const au = await (await fetch(base + '/admin/api/audit?client=webtest', { headers: A })).json();
    for (const a of ['knowledge_sync', 'knowledge_approve']) assert.ok(au.entries.some(e => e.action === a), a);
    const page = await (await fetch(base + '/admin/kb')).text(); assert.match(page, /Synced knowledge/); assert.match(page, /Sync now/);
  } finally { srv.close(); srv.closeAllConnections?.(); }
});
