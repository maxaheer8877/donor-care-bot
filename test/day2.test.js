import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os'; import { join } from 'node:path';
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'd2-'));
const { loadClients } = await import('../src/engine.js');
const { drainOutbox } = await import('../src/mailer.js');
const { checkLinks, parseSitemap, newPages } = await import('../src/links.js');
const { weeklyReport, reportText } = await import('../src/report.js');
const c = loadClients().demo;
const D = process.env.DATA_DIR;

test('mailer: no webhook keeps mail queued', async () => {
  writeFileSync(join(D, 'outbox.jsonl'), JSON.stringify({ to: 'a@x.com', subject: 's', body: 'b' }) + '\n');
  const r = await drainOutbox({ webhook: '' });
  assert.equal(r.queued, 1); assert.equal(r.sent, 0);
});
test('mailer: sends, retries failures, dead-letters after 5', async () => {
  writeFileSync(join(D, 'outbox.jsonl'), [{ to: 'ok@x.com' }, { to: 'bad@x.com' }].map(JSON.stringify).join('\n') + '\n');
  const f = async (u, o) => ({ ok: !JSON.parse(o.body).to.startsWith('bad'), status: 500 });
  let r = await drainOutbox({ webhook: 'http://hook', fetchImpl: f });
  assert.deepEqual([r.sent, r.failed, r.queued], [1, 1, 1]);
  for (let i = 0; i < 4; i++) r = await drainOutbox({ webhook: 'http://hook', fetchImpl: f });
  assert.equal(r.queued, 0); assert.ok(existsSync(join(D, 'outbox-dead.jsonl')));
});
test('links: flags broken and off-whitelist', async () => {
  const cc = structuredClone(c); cc.links.bad = { url: 'https://evil.com/x' };
  const f = async u => ({ status: u.includes('/faq') ? 404 : 200 });
  const out = await checkLinks(cc, f);
  assert.ok(out.some(o => o.key === 'faq' && o.problem === 'http_404'));
  assert.ok(out.some(o => o.key === 'bad' && o.problem === 'not_whitelisted'));
});
test('links: sitemap diff finds new pages only', async () => {
  const xml = `<urlset><url><loc>https://hoperelief.example.org/faq</loc></url><url><loc>https://hoperelief.example.org/winter-appeal</loc></url><url><loc>https://other.com/x</loc></url></urlset>`;
  assert.equal(parseSitemap(xml).length, 3);
  const np = await newPages(c, 'x', async () => ({ text: async () => xml }));
  assert.deepEqual(np, ['https://hoperelief.example.org/winter-appeal']);
});
test('report: resolution rate and categories', () => {
  const at = new Date().toISOString();
  const rows = [
    { at, client: 'demo', sid: 'a', type: 'answer', intent: 'receipt' },
    { at, client: 'demo', sid: 'b', type: 'answer', intent: 'receipt' },
    { at, client: 'demo', sid: 'c', type: 'escalate', intent: 'refund_dispute' },
    { at, client: 'demo', sid: 'c', type: 'ticket', category: 'refund_dispute' },
    { at, client: 'demo', sid: 'd', type: 'answer', unmatched: true },
    { at, client: 'demo', sid: 'a', type: 'feedback', helpful: true },
  ];
  const r = weeklyReport('demo', { rows });
  assert.equal(r.conversations, 4); assert.equal(r.resolution_rate, 75); assert.equal(r.unanswered, 1);
  assert.match(reportText('Hope Relief Foundation', r), /75%/);
});
