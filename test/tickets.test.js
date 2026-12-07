import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os'; import { join } from 'node:path';
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'dc-'));
const { loadClients } = await import('../src/engine.js');
const T = await import('../src/tickets.js');
const c = loadClients().demo;

test('SLA: Friday 3pm ET high -> Monday', () => {
  const due = T.slaDue('high', c, new Date('2026-11-06T20:00:00Z'));
  assert.equal(new Intl.DateTimeFormat('en-US', { timeZone: c.timezone, weekday: 'short' }).format(due), 'Mon');
});
test('SLA: medium = 2 business days', () => {
  const due = T.slaDue('medium', c, new Date('2026-11-04T15:00:00Z')); // Wed
  assert.equal(new Intl.DateTimeFormat('en-US', { timeZone: c.timezone, weekday: 'short' }).format(due), 'Fri');
});
test('ticket requires email, notifies DCM and donor, dedupes', async () => {
  await assert.rejects(T.createTicket({ client: c, category: 'human', priority: 'medium', name: 'A', email: 'bad' }));
  const a = await T.createTicket({ client: c, category: 'refund_dispute', priority: 'high', name: 'Sara K', email: 's@x.com', transcript: [{ role: 'donor', text: 'refund card 4111111111111111' }] });
  assert.match(a.ticket.id, /^DC-\d+$/); assert.equal(a.ticket.identity, 'unverified');
  assert.doesNotMatch(JSON.stringify(a.ticket), /4111111111111111/);
  const out = readFileSync(join(process.env.DATA_DIR, 'outbox.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.ok(out.some(m => m.to === c.dcm.email)); assert.ok(out.some(m => m.to === 's@x.com'));
  const b = await T.createTicket({ client: c, category: 'refund_dispute', priority: 'high', name: 'Sara K', email: 'S@x.com' });
  assert.equal(b.duplicate, true);
});
test('sweep reminds then reassigns on breach', async () => {
  const { ticket } = await T.createTicket({ client: c, category: 'human', priority: 'medium', name: 'B', email: 'b@x.com', now: new Date('2026-11-02T14:00:00Z') });
  const acts = await T.slaSweep({ demo: c }, new Date('2026-11-30T00:00:00Z'));
  assert.ok(acts.some(a => a[0] === 'breach' && a[1] === ticket.id));
});
