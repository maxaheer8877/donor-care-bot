// Replays multi-turn chats through handleMessage, carrying state + history. Usage: node test/qa-explore/run-multiturn.mjs demo test/qa-explore/demo-day12.json
import { readFileSync } from 'node:fs';
import { loadClients, handleMessage } from '../../src/engine.js';
export async function replay(client, chats) {
  const fails = [];
  for (const chat of chats) {
    const state = {}, history = [];
    for (const [msg, exp] of chat.turns) {
      const r = await handleMessage({ text: msg, client, state, history });
      history.push({ role: 'user', text: msg }, { role: 'bot', text: r.text });
      const got = r.type === 'answer' ? (r.unmatched ? 'miss' : r.intent === 'smalltalk' ? 'answer:smalltalk' : 'answer:' + (r.kb_id || r.intent)) : r.type === 'escalate' ? 'escalate:' + r.category : r.type;
      const [et, ek] = exp.split(':');
      let ok = exp === 'any' || got === exp || (exp === 'answer' && got.startsWith('answer') && got !== 'miss');
      if (!ok && exp === 'answer:portal') ok = r.type === 'answer' && (r.links || []).some(l => /portal|account/i.test(JSON.stringify(l)));
      if (!ok && et === 'answer' && ek && ek !== 'portal' && ek !== 'smalltalk') ok = got === 'answer:' + ek;
      if (!ok) fails.push({ chat: chat.name, msg, exp, got, text: r.text.slice(0, 120) });
    }
  }
  return fails;
}
if ((process.argv[1] || '').endsWith('run-multiturn.mjs')) {
  const c = loadClients()[process.argv[2] || 'demo'];
  const chats = JSON.parse(readFileSync(process.argv[3], 'utf8'));
  const f = await replay(c, chats); console.log(JSON.stringify(f, null, 1)); console.log(`${chats.length} chats, ${f.length} fails`);
}
