// Day 12: multi-turn conversation replay (demo client) + topic change while the bot asks "how did you give?".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadClients, handleMessage } from '../src/engine.js';
import { replay } from './qa-explore/run-multiturn.mjs';
const demo = loadClients().demo;

test('30 multi-turn demo chats route as expected', async () => {
  const chats = JSON.parse(readFileSync(new URL('./qa-explore/demo-day12.json', import.meta.url), 'utf8'));
  assert.ok(chats.length >= 30);
  assert.deepEqual(await replay(demo, chats), []);
});

test('new question during the channel question answers the new topic and clears the pending one', async () => {
  const state = {};
  assert.equal((await handleMessage({ text: 'where is my receipt', client: demo, state })).type, 'question');
  const r = await handleMessage({ text: 'actually is my donation tax deductible?', client: demo, state });
  assert.equal(r.kb_id, 'tax'); assert.equal(state.awaitingChannel, false); assert.equal(state.pendingItem, null);
  const r2 = await handleMessage({ text: 'where is my receipt', client: demo, state });
  assert.equal(r2.type, 'question'); // asked again, not silently answered
  assert.equal((await handleMessage({ text: 'website', client: demo, state })).kb_id, 'receipt');
});

test('a channel answer still answers the pending item', async () => {
  const state = {};
  await handleMessage({ text: 'can I see my past donations', client: demo, state });
  assert.equal((await handleMessage({ text: 'I gave on your website', client: demo, state })).kb_id, 'history');
});
