import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'ai-'));
const { loadClients, handleMessage, validateReply } = await import('../src/engine.js');
const { pickKbEntry, aiAssistEnabled } = await import('../src/aiassist.js');
const base = loadClients().sapa;

// Mock Anthropic: returns whatever id we queue, and records that only approved ids were offered.
function mock(id) { return async (_u, o) => ({ ok: true, json: async () => {
  mock.lastBody = JSON.parse(o.body); return { content: [{ text: JSON.stringify({ id }) }] }; } }); }

test('off unless ANTHROPIC_API_KEY and ai_fallback both set', () => {
  delete process.env.ANTHROPIC_API_KEY;
  assert.equal(aiAssistEnabled({ ...base, ai_fallback: true }), false);
  process.env.ANTHROPIC_API_KEY = 'test-key';
  assert.equal(aiAssistEnabled(base), false);                       // flag off
  assert.equal(aiAssistEnabled({ ...base, ai_fallback: true }), true);
});
test('picks an approved entry; a hallucinated id is rejected; "none" falls through', async () => {
  process.env.ANTHROPIC_API_KEY = 'test-key'; const c = { ...base, ai_fallback: true };
  const pick = await pickKbEntry({ text: 'what do you spend on in sudan', client: c, fetchImpl: mock('where_money') });
  assert.equal(pick.id, 'where_money');
  assert.equal(await pickKbEntry({ text: 'x', client: c, fetchImpl: mock('not_a_real_id') }), null);
  assert.equal(await pickKbEntry({ text: 'x', client: c, fetchImpl: mock('none') }), null);
  // only approved ids + answers were sent to the model (no secrets, no other clients)
  const sent = JSON.parse(mock.lastBody.messages[0].content.split('Approved entries:\n')[1]);
  assert.ok(sent.every(e => c.kb.some(k => k.id === e.id)));
});
test('engine uses the AI pick on a keyword miss, and the answer still passes the validator', async () => {
  process.env.ANTHROPIC_API_KEY = 'test-key'; const c = { ...base, ai_fallback: true };
  // "charitable deduction" isn't a keyword, keyword match misses -> AI routes to the tax entry
  const r = await handleMessage({ text: 'can I claim a charitable deduction for this', client: c, state: {}, });
  // inject the mock by monkeypatching global fetch for this call
}, { skip: true }); // covered below via global fetch
test('miss -> AI route -> approved answer, with global fetch mocked', async () => {
  process.env.ANTHROPIC_API_KEY = 'test-key';
  const c = { ...base, ai_fallback: true };
  const real = globalThis.fetch; globalThis.fetch = mock('tax');
  try {
    const r = await handleMessage({ text: 'blarg flarp wibble', client: c, state: {} });
    assert.equal(r.type, 'answer'); assert.equal(r.kb_id, 'tax');
    assert.equal(validateReply(r, c).ok, true);
  } finally { globalThis.fetch = real; }
});
test('with the flag OFF, a miss never calls the model and behaves as before', async () => {
  process.env.ANTHROPIC_API_KEY = 'test-key';
  let called = false; const real = globalThis.fetch; globalThis.fetch = async () => { called = true; return { ok: false }; };
  try {
    const r = await handleMessage({ text: 'zxcv qwer asdf', client: base, state: {} }); // ai_fallback not set
    assert.equal(called, false); assert.equal(r.unmatched, true);
  } finally { globalThis.fetch = real; }
});

// ---- Day 10d: conversation context ----
const { grounded } = await import('../src/engine.js');
const { route } = await import('../src/server.js');
const { createServer } = await import('node:http');
test('follow-up is routed with the earlier conversation in the prompt', async () => {
  process.env.ANTHROPIC_API_KEY = 'test-key';
  const c = { ...base, ai_fallback: true }; const bodies = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (_u, o) => { const b = JSON.parse(o.body); bodies.push(b);
    // router call (max_tokens 30) answers "donate"; polish call echoes the approved text back
    const isRouter = b.max_tokens === 30;
    return { ok: true, json: async () => ({ content: [{ text: isRouter ? '{"id":"donate"}' : b.messages[0].content.split('APPROVED ANSWER: ')[1] }] }) }; };
  try {
    const history = [{ role: 'donor', text: 'what does sapa do about hunger' }, { role: 'bot', text: "SAPA's Sudan Hunger Relief program provides food..." }];
    const r = await handleMessage({ text: 'and the other one?', client: c, state: { lastTopic: 'hunger' }, history });
    assert.equal(r.kb_id, 'donate');
    const routerPrompt = bodies.find(b => b.max_tokens === 30).messages[0].content;
    assert.match(routerPrompt, /Recent conversation:/); assert.match(routerPrompt, /hunger/i); assert.match(routerPrompt, /Last topic answered: hunger/);
    assert.match(routerPrompt, /Visitor's latest message: and the other one\?/);
  } finally { globalThis.fetch = real; }
});
test('grounding guard: polished text may not add numbers or links', () => {
  const ap = 'SAPA served over 700,000 patients and deployed 250 mobile clinics.';
  assert.equal(grounded('Yes! SAPA helped 700,000 patients with 250 mobile clinics.', ap), true);
  assert.equal(grounded('SAPA helped 2 million people.', ap), false);
  assert.equal(grounded('See https://evil.com for more.', ap), false);
});
test('polish with an invented number falls back to the approved text', async () => {
  process.env.ANTHROPIC_API_KEY = 'test-key';
  const c = { ...base, ai_fallback: true }; const real = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ content: [{ text: 'SAPA has served 5 million patients!' }] }) });
  try {
    const r = await handleMessage({ text: 'what is your impact', client: c, state: {} });
    assert.equal(r.text, c.kb.find(k => k.id === 'impact').answer);
  } finally { globalThis.fetch = real; }
});
test('server passes prior (redacted) turns as history', async () => {
  process.env.ANTHROPIC_API_KEY = 'test-key';
  const real = globalThis.fetch; const seen = [];
  const srv = createServer(route); await new Promise(r => srv.listen(0, r));
  const base2 = `http://localhost:${srv.address().port}`;
  try {
    const first = await real(base2 + '/api/chat', { method: 'POST', body: JSON.stringify({ client_id: 'sapa', text: 'tell me about sapa, card 4111111111111111' }) }).then(r => r.json());
    // enable AI on the live client object for this test only
    const { clients } = await import('../src/server.js'); clients.sapa.ai_fallback = true;
    globalThis.fetch = async (u, o) => { if (String(u).includes('anthropic')) { seen.push(JSON.parse(o.body)); return { ok: true, json: async () => ({ content: [{ text: '{"id":"none"}' }] }) }; } return real(u, o); };
    await real(base2 + '/api/chat', { method: 'POST', body: JSON.stringify({ client_id: 'sapa', session_id: first.session_id, text: 'zzqq what about that one' }) });
    const p = seen[0].messages[0].content;
    assert.match(p, /Visitor: tell me about sapa/); assert.match(p, /\[card removed\]/); assert.doesNotMatch(p, /4111111111111111/);
    clients.sapa.ai_fallback = false;
  } finally { globalThis.fetch = real; srv.close(); srv.closeAllConnections?.(); }
});
