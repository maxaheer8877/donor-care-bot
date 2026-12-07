// Day 36: /admin/users shows how each user signs in; closed-day + hours sweep on a fictional office page.
import test from 'node:test'; import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join, dirname } from 'node:path'; import { fileURLToPath } from 'node:url';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'd36-')); delete process.env.ANTHROPIC_API_KEY; delete process.env.EMBEDDINGS_URL;
const { mockSite } = await import('./fixtures/mock-site.mjs');
const site = await mockSite({ '/about/office': `<!doctype html><html><head><title>Donor care office</title></head><body><main><h1>Donor care office</h1><p>Our donor care office is open Monday to Friday from 9am to 5pm and on Saturday from 10am to 2pm.</p><p>The office is based at 12 Example Street, next to the library.</p></main></body></html>` });
const demo = JSON.parse(readFileSync(join(ROOT, 'config/clients/demo.json'), 'utf8'));
const web = { ...structuredClone(demo), client_id: 'web36', allowed_domains: [...demo.allowed_domains, '127.0.0.1'], knowledge: { source: 'website', start_url: site.base + '/about/office', allowed_paths: ['/about'], max_pages: 5 } };
const CFG = mkdtempSync(join(tmpdir(), 'd36cfg-')); writeFileSync(join(CFG, 'demo.json'), JSON.stringify(demo)); writeFileSync(join(CFG, 'web36.json'), JSON.stringify(web)); process.env.CLIENTS_DIR = CFG;
const K = await import('../src/knowledge.js'); const E = await import('../src/engine.js'); const A = await import('../src/auth.js');
test.after(() => site.close());
await K.syncKnowledge(web); for (const p of K.listPages('web36')) K.reviewPage('web36', p.id, { approve: true, by: 'test' });
const pathOf = r => { const l = (r.links || [])[0]; try { return l ? new URL(l.url).pathname : ''; } catch { return ''; } };

test('publicUser says whether a user has a password, never exposes the hash', () => {
  process.env.ADMIN_KEY = 'admin-test-key-36'; A.seedAdmin(); process.env.GOOGLE_OAUTH_CLIENT_ID = 'cid'; process.env.GOOGLE_OAUTH_CLIENT_SECRET = 'sec';
  try {
    const g = A.upsertUser({ email: 'g36@example.org', name: 'G', role: 'manager', client: 'demo' }, { clients: { demo }, create: true });
    const p = A.upsertUser({ email: 'p36@example.org', name: 'P', role: 'manager', client: 'demo', password: 'long-enough-pw-36' }, { clients: { demo }, create: true });
    assert.ok(g.ok && p.ok, JSON.stringify([g, p]));
    assert.equal(g.user.password, false); assert.equal(p.user.password, true);
    const s = JSON.stringify([g.user, p.user]); assert.doesNotMatch(s, /salt|hash/);
  } finally { delete process.env.GOOGLE_OAUTH_CLIENT_ID; delete process.env.GOOGLE_OAUTH_CLIENT_SECRET; }
});
test('/admin/users page has a Sign-in column with Google-only / password labels', () => {
  assert.match(A.USERS_PAGE, /<th>Sign-in<\/th>/);
  for (const t of ['Password or Google', 'Google only', "'Password'"]) assert.ok(A.USERS_PAGE.includes(t), t);
  assert.ok(A.USERS_PAGE.includes('/api/auth/config'));
});
test('closed-day + hours sweep (Day 36): 10 chats, 0 misses', async () => {
  const chats = JSON.parse(readFileSync(join(ROOT, 'test/qa-explore/office-day36.json'), 'utf8')); assert.equal(chats.length, 10);
  const fails = [];
  for (const chat of chats) { let state = {}; const history = [];
    for (const [msg, exp, must, mustNot] of chat.turns) {
      const r = await E.handleMessage({ text: msg, client: web, state, history }); state = r.state || state;
      history.push({ role: 'donor', text: msg }, { role: 'bot', text: r.text });
      const [k, v] = exp.split(/:(.*)/), url = pathOf(r);
      let ok = k === 'page' ? url === v : k === 'notpage' ? !url.startsWith(v) : k === 'crisis' ? (r.type === 'crisis' || r.category === 'crisis') : r.type === k;
      if (ok && must && !(r.text || '').toLowerCase().includes(must.toLowerCase())) ok = false;
      if (ok && mustNot && (r.text || '').toLowerCase().includes(mustNot.toLowerCase())) ok = false;
      if (!ok) fails.push({ chat: chat.name, msg, exp, got: `${r.type}:${r.intent}:${r.kb_id}:${r.category}:${url}`, text: (r.text || '').slice(0, 160) });
    } }
  assert.deepEqual(fails, []);
});
test('crisis phrasings beyond "suicide/kill myself" alert immediately; everyday "end my gift" does not', async () => {
  const demoC = E.loadClients().demo;
  for (const t of ['i want to end my life', 'I dont want to live anymore', 'i might hurt myself', 'I want to die', 'is the office open on sunday? i want to end my life', 'thinking of taking my own life'])
    assert.equal((await E.handleMessage({ text: t, client: demoC, state: {}, history: [] })).type, 'crisis', t);
  for (const t of ['how do i end my monthly gift', 'i want to end my subscription', 'when does the appeal end?', 'my card died, can i update it?'])
    assert.notEqual((await E.handleMessage({ text: t, client: demoC, state: {}, history: [] })).type, 'crisis', t);
});
test('day-only follow-up does not carry without a previous synced hours answer', async () => {
  const r = await E.handleMessage({ text: 'what about saturday?', client: web, state: {}, history: [] });
  assert.ok(!String(r.kb_id || '').startsWith('web:'), String(r.kb_id));
});
