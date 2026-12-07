// Day 19 (backlog B, part 2): Google Drive via service account (mock Drive), scheduled re-sync, multi-turn guard sweep.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'd19-')); delete process.env.ANTHROPIC_API_KEY;
const { mockDrive } = await import('./fixtures/mock-drive.mjs');
const md = await mockDrive();
process.env.DRIVE_API_BASE = md.base;
const D = await import('../src/drive.js');
const K = await import('../src/knowledge.js');
const E = await import('../src/engine.js');
const { replay } = await import('./qa-explore/run-multiturn.mjs');
test.after(() => { md.close(); delete process.env.GOOGLE_SERVICE_ACCOUNT_JSON; delete process.env.DRIVE_API_BASE; });
const demo = JSON.parse(readFileSync(join(ROOT, 'config/clients/demo.json'), 'utf8'));
const drive = { ...structuredClone(demo), client_id: 'gdrive', knowledge: { source: 'drive', folder_id: 'folderHOPE1' } };

test('service account: env JSON or file path; bad values are ignored; JWT is RS256 with read-only scope', () => {
  assert.equal(D.loadServiceAccount(undefined), null); assert.equal(D.loadServiceAccount('{"nope":1}'), null); assert.equal(D.loadServiceAccount('/no/such/file'), null);
  const sa = D.loadServiceAccount(JSON.stringify(md.sa)); assert.equal(sa.client_email, md.sa.client_email);
  const [h, c] = D.signJwt(sa, 1e12).split('.'); const claim = JSON.parse(Buffer.from(c, 'base64url'));
  assert.equal(JSON.parse(Buffer.from(h, 'base64url')).alg, 'RS256'); assert.equal(claim.scope, 'https://www.googleapis.com/auth/drive.readonly');
  assert.equal(claim.exp - claim.iat, 3600); assert.equal(claim.aud, md.base + '/token');
});

test('Drive sync: lists the folder (paged), exports Docs + reads text files, keeps only whitelisted source links, all pending', async () => {
  process.env.GOOGLE_SERVICE_ACCOUNT_JSON = JSON.stringify(md.sa); D.resetTokenCache();
  const r = await K.syncKnowledge(drive); assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.pages, 2); assert.equal(md.calls.list, 3, '5 files at 2 per page = 3 list calls');
  assert.deepEqual(r.skipped.sort(), ['Budget.xlsx', 'Tribute gifts.txt', 'Volunteer days.md']);
  const pages = K.listPages('gdrive'); assert.deepEqual(pages.map(p => p.url).sort(), ['https://hoperelief.example.org/events', 'https://hoperelief.example.org/matching-gifts']);
  assert.ok(pages.every(p => p.status === 'pending'));
  assert.equal((await E.handleMessage({ text: 'does my employer match gifts', client: drive, state: {} })).links?.[0]?.url === 'https://hoperelief.example.org/matching-gifts', false, 'pending never used');
  for (const p of pages) K.reviewPage('gdrive', p.id, { approve: true });
  const a = await E.handleMessage({ text: 'how do matching gifts from my employer work', client: drive, state: {} });
  assert.match(a.text, /HR team/); assert.equal(a.links[0].url, 'https://hoperelief.example.org/matching-gifts');
  assert.doesNotMatch(JSON.stringify(a), /docs\.google|drive\/v3|127\.0\.0\.1/);
  // Token is cached; a second sync with unchanged docs adds nothing new.
  const t = md.calls.token, r2 = await K.syncKnowledge(drive); assert.equal(md.calls.token, t); assert.equal(r2.added, 0); assert.equal(r2.changed, 0);
});

test('Drive errors are reported, never thrown: bad folder, missing folder_id, auth failure; no SA -> local folder fallback', async () => {
  process.env.GOOGLE_SERVICE_ACCOUNT_JSON = JSON.stringify(md.sa); D.resetTokenCache();
  assert.equal((await K.syncKnowledge({ ...drive, knowledge: { source: 'drive', folder_id: 'otherFolder9' } })).error, 'drive_folder_not_found');
  assert.equal((await D.readDriveFolder({ ...drive, knowledge: { source: 'drive', folder_id: "x' or '1" } }, { sa: md.sa })).error, 'drive_folder_missing');
  md.setFailAuth(true); D.resetTokenCache();
  assert.equal((await K.syncKnowledge(drive)).error, 'drive_auth_failed'); md.setFailAuth(false);
  delete process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  const local = { ...drive, client_id: 'gdrive2', knowledge: { source: 'drive', folder_id: 'folderHOPE1', local_folder: join(ROOT, 'test/fixtures/drive') } };
  const r = await K.syncKnowledge(local); assert.equal(r.ok, true); assert.equal(r.pages, 1);
  assert.equal((await K.syncKnowledge({ ...drive, client_id: 'gdrive3' })).error, 'drive_not_configured');
});

test('scheduled re-sync: off by default; when on, syncs only non-kb clients and reports each result', async () => {
  assert.equal(K.startKnowledgeSchedule(() => ({}), { hours: 0 }), null);
  const seen = [], t = K.startKnowledgeSchedule(() => ({ demo, gdrive: drive, bad: { ...drive, client_id: 'bad' } }), {
    hours: 6, sync: async c => { if (c.client_id === 'bad') throw new Error('boom'); return { ok: true, pages: 1 }; }, onResult: (id, r) => seen.push([id, r.ok || r.error]) });
  try { await t.runNow(); } finally { clearInterval(t); }
  assert.deepEqual(seen, [['gdrive', true], ['bad', 'boom']]);
});

test('multi-turn sweep (Day 19): 10 new demo chats incl. guard edge cases mid-conversation, 0 misses', async () => {
  const chats = JSON.parse(readFileSync(join(ROOT, 'test/qa-explore/demo-day19.json'), 'utf8'));
  assert.ok(chats.length >= 10);
  const fails = await replay(E.loadClients().demo, chats); assert.deepEqual(fails, []);
});
