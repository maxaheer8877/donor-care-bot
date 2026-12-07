// AI assist (optional). When keyword retrieval misses, ask a model to pick the SINGLE best-fitting APPROVED KB entry
// for the donor's message — or decide none fits. The bot then replies with that entry's approved answer + whitelisted
// link, exactly as if the keywords had matched. The model NEVER writes the donor-facing answer and never invents
// facts, links or promises: it only returns a KB id (or "none"). "none" falls through to the normal rephrase/escalate.
//
// Off unless BOTH: env ANTHROPIC_API_KEY is set AND the client config has `ai_fallback: true`. No key or flag = the
// bot behaves exactly as before (pure keyword matching), so this can be turned on per client once Aeon approves.
//
// To widen what it can answer, add KB entries (via /admin/kb) or a client "kb_context" note — the model only ever
// chooses among the client's own approved entries, so answers stay on approved content and on whitelisted links.

const MODEL = () => process.env.AI_ASSIST_MODEL || 'claude-haiku-4-5';

export function aiAssistEnabled(client) {
  return !!process.env.ANTHROPIC_API_KEY && client.ai_fallback === true;
}

// Returns a KB entry object to use, or null. `fetchImpl`/`now` injectable for tests.
// Recent conversation as plain lines (already redacted by the server), newest last, capped.
// Day 29: one rule for "is this a visitor turn" — the server transcript uses role 'donor', older callers/tests use 'user'.
export const isDonorTurn = m => ['donor', 'user', 'visitor'].includes(String(m?.role || '').toLowerCase());
export function historyText(history = [], max = 8) {
  return history.slice(-max).map(m => `${isDonorTurn(m) ? 'Visitor' : 'Assistant'}: ${String(m.text).slice(0, 300)}`).join('\n');
}

export async function pickKbEntry({ text, client, history = [], lastTopic, fetchImpl = globalThis.fetch, timeoutMs = 7000 }) {
  if (!aiAssistEnabled(client)) return null;
  const key = process.env.ANTHROPIC_API_KEY;
  const catalog = client.kb.map(k => ({ id: k.id, about: (k.keywords || []).slice(0, 6).join(', '), answer: k.answer }));
  const sys = `You route visitor questions for ${client.org_name}'s donor-care assistant. You get the recent conversation, the visitor's LATEST message and a list of APPROVED knowledge-base entries (id, topic, answer). Reason about what the latest message means IN CONTEXT: follow-ups like "tell me more", "how do I support that?", "is it tax-deductible?" or "what about the second one?" refer to earlier messages. Choose the ONE entry whose answer best addresses what the visitor wants now. If none genuinely fits, choose "none" — never force a weak match and never invent an answer. Reply with ONLY a JSON object: {"id":"<entry id or 'none'>"}. Output nothing else.`;
  const user = `${history.length ? 'Recent conversation:\n' + historyText(history) + '\n\n' : ''}${lastTopic ? 'Last topic answered: ' + lastTopic + '\n' : ''}Visitor's latest message: ${String(text).slice(0, 500)}\n\nApproved entries:\n${JSON.stringify(catalog)}`;
  try {
    const ctrl = new AbortController(); const to = setTimeout(() => ctrl.abort(), timeoutMs);
    const r = await fetchImpl('https://api.anthropic.com/v1/messages', {
      method: 'POST', signal: ctrl.signal,
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: MODEL(), max_tokens: 30, system: sys, messages: [{ role: 'user', content: user }] }),
    });
    clearTimeout(to);
    if (!r.ok) return null;
    const j = await r.json();
    const raw = j.content?.[0]?.text || '';
    const id = (raw.match(/"id"\s*:\s*"([^"]+)"/) || [])[1];
    if (!id || id === 'none') return null;
    return client.kb.find(k => k.id === id) || null; // must be a real approved entry
  } catch { return null; }
}
