import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, existsSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'd4-'));
process.env.DCM_PASSWORD = 'test-pass';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const { loadClients, handleMessage } = await import('../src/engine.js');
const { route, publicLinks, publicConfig } = await import('../src/server.js');
const { csvCell, toCsv } = await import('../src/dcm.js');
const c = loadClients().demo;
const ca = { ...c, arabic_enabled: true };

// ---- 1. SQLite store (run in a child process so STORE is set before import) ----
const SQLITE_SCRIPT = `
  import { mkdtempSync, writeFileSync, existsSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
  const dir = mkdtempSync(join(tmpdir(), 'sq-')); process.env.DATA_DIR = dir;
  writeFileSync(join(dir, 'tickets.json'), JSON.stringify([{ id: 'DC-1001', client_id: 'demo', category: 'human', priority: 'medium', status: 'open', email: 'old@x.com', name: 'Old', transcript: [], created_at: '2026-11-01T10:00:00.000Z', due_at: '2026-11-03T22:00:00.000Z' }]));
  const S = await import(${JSON.stringify(join(ROOT, 'src/store.js'))});
  const { loadClients } = await import(${JSON.stringify(join(ROOT, 'src/engine.js'))});
  const T = await import(${JSON.stringify(join(ROOT, 'src/tickets.js'))});
  const c = loadClients().demo;
  const migrated = T.loadTickets();
  const { ticket } = await T.createTicket({ client: c, category: 'refund_dispute', priority: 'high', name: 'New', email: 'new@x.com', transcript: [{ role: 'donor', text: 'refund 4111111111111111' }] });
  const dup = await T.createTicket({ client: c, category: 'refund_dispute', priority: 'high', name: 'New', email: 'NEW@x.com' });
  T.closeTicket('DC-1001');
  const after = T.loadTickets();
  console.log(JSON.stringify({ kind: S.storeKind(), migrated: migrated.length, jsonGone: !existsSync(join(dir, 'tickets.json')), backup: existsSync(join(dir, 'tickets.json.migrated')),
    db: existsSync(join(dir, 'tickets.db')), newId: ticket.id, dup: dup.duplicate, total: after.length, closed: after.find(t => t.id === 'DC-1001').status, leaked: JSON.stringify(after).includes('4111111111111111') }));
`;
function runStore(store) {
  const r = spawnSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', SQLITE_SCRIPT], { env: { ...process.env, STORE: store }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout.trim().split('\n').pop());
}
test('store: STORE=sqlite migrates tickets.json, creates, dedupes, closes', () => {
  const r = runStore('sqlite');
  assert.equal(r.kind, 'sqlite'); assert.equal(r.migrated, 1); assert.ok(r.jsonGone && r.backup && r.db);
  assert.match(r.newId, /^DC-[1-9]\d{6}$/); assert.notEqual(r.newId, 'DC-1001'); assert.equal(r.dup, true); assert.equal(r.total, 2); assert.equal(r.closed, 'closed'); assert.equal(r.leaked, false);
});
test('store: default stays on JSON file (fallback)', () => {
  const r = runStore('');
  assert.equal(r.kind, 'json'); assert.equal(r.migrated, 1); assert.equal(r.jsonGone, false); assert.equal(r.db, false); assert.equal(r.total, 2);
});

// ---- 2. Arabic link titles, greeting, quick replies ----
test('Arabic off by default: English-only config, English replies, Arabic risk words still escalate', async () => {
  assert.equal(c.arabic_enabled, false);
  const p0 = publicConfig(c); assert.deepEqual(p0.languages, ['en']); assert.equal(p0.greeting_ar, undefined); assert.equal(p0.quick_replies_ar, undefined);
  const z = await handleMessage({ text: 'كيف أدفع الزكاة؟', client: c, state: {} });
  assert.equal(z.lang, 'en'); assert.equal(z.text, c.kb.find(k => k.id === 'zakat').answer); assert.equal(publicLinks(z.links, z.lang)[0].title, 'Give Zakat');
  const cr = await handleMessage({ text: 'أنا في خطر', client: c, state: {} }); assert.equal(cr.type, 'crisis'); assert.match(cr.text, /emergency number/);
  const rf = await handleMessage({ text: 'أريد استرداد المبلغ', client: c, state: {} }); assert.equal(rf.category, 'refund_dispute'); assert.equal(rf.lang, 'en');
});
test('Arabic (when enabled later): config exposes greeting_ar, quick_replies_ar and languages; private fields stay hidden', () => {
  const p = publicConfig(ca);
  assert.deepEqual(p.languages, ['en', 'ar']); assert.ok(p.greeting_ar); assert.equal(p.quick_replies_ar.length, 4);
  assert.equal(p.dcm, undefined); assert.equal(p.kb, undefined);
});
test('Arabic: link titles switch, URLs never change', () => {
  const en = publicLinks([c.links.zakat], 'en'), ar = publicLinks([c.links.zakat], 'ar');
  assert.equal(en[0].title, 'Give Zakat'); assert.equal(ar[0].title, c.links.zakat.title_ar); assert.equal(ar[0].url, c.links.zakat.url);
  assert.equal(publicLinks([{ title: 'X', url: 'https://hoperelief.example.org/x' }], 'ar')[0].title, 'X'); // no title_ar -> English
  for (const l of Object.values(c.links)) assert.ok(l.title_ar, 'missing title_ar for ' + l.url);
});
test('Arabic quick replies route correctly', async () => {
  const [receipt, monthly, status, human] = c.quick_replies_ar;
  for (const q of [receipt, monthly, status]) { const r = await handleMessage({ text: q, client: ca, state: {} }); assert.equal(r.type, 'question', q); assert.equal(r.lang, 'ar'); }
  assert.equal((await handleMessage({ text: human, client: ca, state: {} })).category, 'human');
});

// ---- 3. DCM filters, search, CSV ----
test('CSV: escapes quotes/commas and neutralises formulas', () => {
  assert.equal(csvCell('a,b'), '"a,b"'); assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(csvCell('=HYPERLINK("x")'), '"\'=HYPERLINK(""x"")"'); assert.equal(csvCell('+1'), "'+1"); assert.equal(csvCell(null), '');
  assert.match(toCsv([]), /^﻿id,client_id,priority/);
});
test('DCM: filter by category, search by email/name, CSV export, Arabic ticket reply', async () => {
  const srv = createServer(route); await new Promise(r => srv.listen(0, r));
  const base = `http://localhost:${srv.address().port}`;
  const H = { authorization: 'Basic ' + Buffer.from('dcm:test-pass').toString('base64') };
  const P = (p, b) => fetch(base + p, { method: 'POST', body: JSON.stringify(b) }).then(r => r.json());
  try {
    for (const [text, name, email] of [['I want a refund', 'Amina R', 'amina@example.com'], ['Please delete my data', 'Omar T', 'omar@example.com'], ['=cmd talk to a person', '=Evil', 'evil@example.com']]) {
      const r = await P('/api/chat', { client_id: 'demo', text }); await P('/api/escalate', { client_id: 'demo', session_id: r.session_id, name, email });
    }
    const ar = await P('/api/chat', { client_id: 'demo', text: 'أريد استرداد المبلغ' });
    const art = await P('/api/escalate', { client_id: 'demo', session_id: ar.session_id, name: 'سارة', email: 'sara@example.com' });
    assert.equal(art.lang, 'en'); assert.match(art.text, /DC-\d+/); assert.match(art.text, /Donor Care team/); // Arabic off: English confirmation
    const zk = await P('/api/chat', { client_id: 'demo', text: 'كيف أدفع الزكاة؟' });
    assert.equal(zk.lang, 'en'); assert.equal(zk.links[0].title, 'Give Zakat');

    const get = q => fetch(base + '/dcm/api/tickets' + q, { headers: H }).then(r => r.json());
    const all = await get('');
    assert.equal(all.tickets.length, 4); assert.deepEqual(all.categories, ['human', 'privacy', 'refund_dispute']);
    assert.equal((await get('?category=privacy')).tickets.length, 1);
    assert.equal((await get('?category=refund_dispute')).tickets.length, 2);
    assert.deepEqual((await get('?q=AMINA@')).tickets.map(t => t.email), ['amina@example.com']);
    assert.equal((await get('?q=omar')).tickets[0].name, 'Omar T');
    assert.equal((await get('?q=nobody')).tickets.length, 0);
    assert.equal((await fetch(base + '/dcm/api/tickets.csv')).status, 401);
    const csv = await fetch(base + '/dcm/api/tickets.csv?category=refund_dispute', { headers: H });
    assert.match(csv.headers.get('content-type'), /text\/csv/); assert.match(csv.headers.get('content-disposition'), /attachment/);
    const lines = (await csv.text()).trim().split('\r\n'); assert.equal(lines.length, 3);
    const full = await fetch(base + '/dcm/api/tickets.csv', { headers: H }).then(r => r.text());
    assert.match(full, /,'=Evil,/); assert.doesNotMatch(full, /,=Evil,/);
    const page = await fetch(base + '/dcm', { headers: H }).then(r => r.text());
    assert.match(page, /Export CSV/); assert.match(page, /Search email or name/);
  } finally { srv.close(); srv.closeAllConnections?.(); }
});
