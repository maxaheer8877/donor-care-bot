import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'st-'));
const { loadClients, handleMessage, CONFIRM } = await import('../src/engine.js');
const s = loadClients().sapa;
const ask = (text, state = {}) => handleMessage({ text, client: s, state });

test('small talk: warm replies, menu chips, no "rephrase", greeting + question answers the question', async () => {
  for (const [t, re] of [['hello', /What can I help you with today/], ['Assalamu alaikum', /Wa alaikum assalam/], ['how are you', /doing well/],
    ['thanks!', /very welcome/], ['bye', /Take care/], ['ok', /anything else/], ['are you a bot?', /AI assistant/]]) {
    const r = await ask(t); assert.equal(r.intent, 'smalltalk', t); assert.match(r.text, re, t); assert.doesNotMatch(r.text, /didn't quite catch/);
  }
  assert.equal((await ask('hi, where is my receipt? I gave on the website')).kb_id, 'receipt');
  assert.equal((await ask('Thank you for your work! How can I get involved?')).kb_id, 'ways_to_help');
  assert.equal((await ask('hi I want a refund')).category, 'refund_dispute'); // risk words still win
  assert.notEqual((await ask('hello', { awaitingChannel: true, pendingItem: 'receipt' })).intent, 'smalltalk'); // mid-question: not small talk
});
test('actions: urgent hand-offs go straight through and say so; routine ones ask first; human request is honoured directly', async () => {
  const rf = await ask('I want a refund'); assert.equal(rf.confirm, undefined); assert.match(rf.text, /passing this straight to our Donor Care Manager/); assert.match(rf.text, /couple of quick questions/);
  const cr = await ask('I feel unsafe'); assert.equal(cr.confirm, undefined); assert.match(cr.text, /alerting/);
  const hu = await ask('Can I speak to someone?'); assert.equal(hu.confirm, undefined); assert.match(hu.text, /Let me connect you/);
  const off = await ask('I sent a cheque'); assert.equal(off.category, 'offline_gift'); assert.equal(off.confirm, true); assert.match(off.text, /Would you like me to/);
  const mg = await ask('I want to donate stock'); assert.equal(mg.confirm, true);
  const pa = await ask("I can't log in to my donor account"); assert.equal(pa.confirm, true); assert.match(pa.text, /Sure, I'll help you get into your donor account/);
  assert.ok(!CONFIRM.has('refund_dispute') && !CONFIRM.has('crisis') && !CONFIRM.has('human'));
});
test('Islamic giving answers come from SAPA pages with the right links', async () => {
  const z = await ask('how much zakat do I owe?'); assert.equal(z.links[0].url, s.links.zakat_calc.url); assert.match(z.points.join(' '), /2\.5%/); assert.match(z.text, /scholar/);
  assert.equal((await ask('what is nisab')).links[0].url, s.links.zakat_nisab.url);
  assert.equal((await ask('I want to give khairat')).kb_id, 'sadaqah');
  assert.match((await ask('how much is fidyah')).points.join(' '), /\$15/);
  assert.match((await ask('Kaffarah')).points.join(' '), /confirm the amount/);
  for (const k of s.kb) for (const l of [k.link, ...(k.more_links || [])]) assert.ok(l === 'portal' || s.links[l], `${k.id} -> ${l}`);
});
