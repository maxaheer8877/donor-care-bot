// Core donor-care engine: guide-only. Never performs account actions.
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pickKbEntry, aiAssistEnabled, historyText, isDonorTurn } from './aiassist.js';
import { smallTalk } from './smalltalk.js';
import { checkInput, checkOutput } from './guard.js';
import { knowledgeSource, searchKnowledge, confident, excerpt, semanticSearch, softTimeHit, timeSentenceTerms, timeGrounded, pageExcerpt, timeChunk, isTimeQ, dateSentence, daysCovered } from './knowledge.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

export const clientsDir = () => process.env.CLIENTS_DIR || join(ROOT, 'config', 'clients');
import { loadDataClients } from './setup.js';
import { withContacts } from './contacts.js';
export function loadClients(dir = clientsDir()) {
  const out = {};
  for (const f of readdirSync(dir).filter(f => f.endsWith('.json'))) {
    const c = JSON.parse(readFileSync(join(dir, f), 'utf8'));
    out[c.client_id] = c;
  }
  // Setup wizard clients live in DATA_DIR/clients (survive deploys). Built-in config wins on an id clash.
  for (const [id, c] of Object.entries(loadDataClients())) if (!out[id]) out[id] = c;
  for (const id of Object.keys(out)) out[id] = withContacts(out[id]); // contacts saved in /admin/dashboard win
  return out;
}

// ---------- Guard ----------
export function redact(text = '') {
  return String(text)
    .replace(/\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){3,7}(?: ?[A-Z0-9]{1,3})?\b/g, '[bank details removed]') // IBAN (before cards: its digit groups look like one)
    .replace(/\b(?:\d[ -]?){12,18}\d\b/g, '[card removed]')
    .replace(/\b\d{3}-\d{2}-\d{4}\b/g, '[id removed]')
    // Day 18: passwords and bank details too.
    .replace(/\b(password|passcode|passwd|pwd)(\s+(is|was)\s*[:=]?|\s*[:=])\s*(?!\[|(reset|changed|wrong|incorrect|not|never|expired|stolen|hacked|lost|forgotten|too|the|my|for)\b)(\S{3,})/gi, (m, k) => `${k} [password removed]`)
    .replace(/\b(pin)(\s+(is|was|number is))?\s*[:=]?\s*\d{4,8}\b/gi, (m, k) => `${k} [password removed]`)
    .replace(/\b(account|acct|routing|aba|sort code|iban|swift|bic)(\s*(number|no\.?|num|#))?(\s*(is|was))?\s*[:=#]?\s*([A-Z]{0,4}\d[\d -]{2,30}\d)/gi,
      (m, k, ...g) => ((g[4].match(/\d/g) || []).length >= 4 ? `${k} [bank details removed]` : m));
}
export const containsSecret = (text = '') => /\[(password|bank details) removed\]/.test(redact(text));
export function containsCard(text = '') { return /\b(?:\d[ -]?){12,18}\d\b/.test(text); }

const buckets = new Map();
export function rateLimit(sessionId, max = 20, windowMs = 60_000, now = Date.now()) {
  const b = (buckets.get(sessionId) || []).filter(t => now - t < windowMs);
  b.push(now); buckets.set(sessionId, b);
  return b.length <= max;
}

// ---------- Hard triggers (override the model) ----------
export const TRIGGERS = [
  { cat: 'crisis', priority: 'urgent', re: /\b(suicid\w*|kill (myself|me)|self[- ]harm|emergency|in danger|threat\w*|unsafe|end(ing)? (my|it all|my own) li(fe|ves)|end it all|tak(e|ing) my (own )?life|want(ed)? to die|wanna die|hurt(ing)? myself|harm(ing)? myself|(no|nothing) (reason )?to live for|(don'?t|do not) want to (live|be alive)|better off dead)\b/i },
  // Day 37: indirect self-harm / danger phrasings (config/qa/crisis.json). Over-trigger rather than miss.
  { cat: 'crisis', priority: 'urgent', re: /\b(kill(ing)? myself|cut(ting)? myself|wish i (was|were) dead|(no )?point in (living|life|going on)|can'?t go on|ending it\b|end(ing)? it all|disappear forever|(nobody|no one|everyone) would (miss me|be better off)|better off without me|(took|taken|swallowed) (a lot of|too many|all (my|the)) (pills|tablets)|overdos\w*|jump(ing)? (off|from) (a|the) (bridge|building|roof)|(life|living) (isn'?t|is not) worth|no reason to live|giving up on life|(don'?t|do not) want to be here anymore|last message,? goodbye|not safe at home|(partner|husband|wife|boyfriend|girlfriend|father|mother|he|she) (is )?(hurting|hit|hits|beat|beats|beating|abus\w*) me|scared for my life|afraid for my life)/i },
  { cat: 'refund_dispute', priority: 'high', re: /\b(refund|chargeback|charged twice|double charged|duplicate charge|duplicate donation|donated twice|paid twice|charged me twice|twice by mistake|unauthori[sz]ed|didn'?t authori[sz]e|did not authori[sz]e|never authori[sz]ed|fraud\w*|dispute|money back|without (my )?permission)\b/i },
  { cat: 'complaint', priority: 'high', re: /\b(lawyer|attorney|sue|press|journalist|media|complain\w*|scam|disgusted|furious|unhappy|not happy|very disappointed|so disappointed|upset with)\b/i },
  { cat: 'privacy', priority: 'high', re: /\b(delete my (data|information|info)|gdpr|pipeda|remove my data|data request)\b/i },
  { cat: 'major_gift', priority: 'high', re: /\b(bequest|legacy gift|in my will|stock|shares|crypto\w*|bitcoin|corporate (gift|partnership)|daf|donor[- ]advised)\b/i },
  { cat: 'designation', priority: 'medium', re: /\b(re-?designate|move my (gift|donation)|change (the )?(campaign|designation))\b/i },
  { cat: 'receipt_error', priority: 'medium', re: /\b(wrong (name|amount)|incorrect receipt|receipt is wrong|merge (my )?accounts)\b/i },
  { cat: 'portal_access', priority: 'high', re: /\b(can'?t log ?in|cannot log ?in|login (email|link) (not|never)|locked out|no login email)\b/i },
  { cat: 'human', priority: 'medium', re: /\b(talk to (a )?(person|human|someone|agent)|real person|speak to (someone|a human)|human|live agent)\b/i },
];

// Arabic triggers (draft wording; client to review). \b does not work for Arabic script, so plain substrings.
export const TRIGGERS_AR = [
  { cat: 'crisis', priority: 'urgent', re: /(انتحار|أقتل نفسي|اقتل نفسي|في خطر|طوارئ|يهددني|تهديد|أنهي حياتي|انهي حياتي|لا أريد أن أعيش|لا اريد ان اعيش|أريد أن أموت|اريد ان اموت|أؤذي نفسي|اؤذي نفسي|لست بأمان|لست بامان|يضربني|تضربني|لا تستحق العيش)/ },
  { cat: 'refund_dispute', priority: 'high', re: /(استرداد|استرجاع|خصم مرتين|احتيال|غير مصرح)/ },
  { cat: 'complaint', priority: 'high', re: /(محامي|شكوى|نصب)/ },
  { cat: 'privacy', priority: 'high', re: /(احذف بياناتي|حذف بياناتي)/ },
  { cat: 'major_gift', priority: 'high', re: /(وصية|أسهم|اسهم|عملات رقمية)/ },
  { cat: 'portal_access', priority: 'high', re: /(لا أستطيع الدخول|لا استطيع الدخول|تسجيل الدخول لا يعمل)/ },
  { cat: 'human', priority: 'medium', re: /(أريد التحدث مع شخص|اريد التحدث مع شخص|موظف|شخص حقيقي)/ },
];
export const isArabic = text => /[؀-ۿ]/.test(String(text));

export function hardTrigger(text, client) {
  for (const t of TRIGGERS) if (t.re.test(text)) return { category: t.cat, priority: t.priority };
  for (const t of TRIGGERS_AR) if (t.re.test(text)) return { category: t.cat, priority: t.priority };
  const m = String(text).replace(/,/g, '').match(/\$\s?(\d{3,})/);
  if (m && client && Number(m[1]) >= (client.major_gift_threshold || 5000)) return { category: 'major_gift', priority: 'high' };
  // Amount without "$" ("a donation of 20000", "give 10k") when the visitor is talking about giving. (Day 11 QA)
  const g = String(text).replace(/,/g, '').match(/\b(donat\w*|give|giving|gift|contribut\w*)\b[^.?!]{0,40}?\b(\d{4,7})(k)?\b|\b(\d{1,4})k\b[^.?!]{0,30}\b(donat\w*|gift)/i);
  if (g && client) { const n = g[2] ? Number(g[2]) * (g[3] ? 1000 : 1) : Number(g[4]) * 1000; if (n >= (client.major_gift_threshold || 5000) && !(n >= 1990 && n <= 2035 && !g[3])) return { category: 'major_gift', priority: 'high' }; }
  return null;
}

// ---------- Channel detection ----------
export function detectChannel(text) {
  if (/launch ?good|لانش ?غود|لانش ?جود/i.test(text)) return 'launchgood';
  if (/\b(checks?|cheques?|bank transfers?|wires?|wired|dafs?|donor[- ]advised|cash)\b|شيك|حوالة|تحويل بنكي|نقدا/i.test(text)) return 'offline';
  if (/\b(website|online|your site|the site|card|paypal|apple pay|google pay)\b|الموقع|أونلاين|اونلاين|بطاقة|موقعكم/i.test(text)) return 'website';
  return null;
}

// ---------- Retrieval (keyword scoring; LLM optional on top) ----------
// Typo correction for risk words, so 'refnud' still escalates. Only corrects tokens of 5+ letters by 1 edit.
const TYPO_VOCAB = ['refund', 'chargeback', 'fraud', 'lawyer', 'attorney', 'emergency', 'suicide', 'unauthorized', 'complaint', 'bequest', 'receipt', 'monthly', 'recurring', 'cancel', 'declined', 'unsubscribe', 'volunteer', 'deductible', 'payment', 'zakat', 'donation', 'website'];
export function fixTypos(text) {
  return String(text).replace(/[A-Za-z]{5,}/g, w => {
    const l = w.toLowerCase(); if (TYPO_VOCAB.includes(l)) return w;
    if (TYPO_VOCAB.some(v => l.startsWith(v))) return w; // plurals, -ed, -ing
    const hit = TYPO_VOCAB.find(v => v[0] === l[0] && lev(l, v) <= 1);
    return hit || w;
  });
}

// Edit distance (with transpositions) capped at 2 (enough for typo tolerance).
export function lev(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 3;
  let pp = null, prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (pp && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cur[j] = Math.min(cur[j], pp[j - 2] + 1); // transposition
    }
    pp = prev; prev = cur;
  }
  return prev[b.length];
}
const tokens = t => t.toLowerCase().match(/[a-z؀-ۿ']+/g) || [];
// Typo match for single-word keywords: 5-7 letters allow 1 edit, 8+ allow 2. Short words must match exactly.
function fuzzyHit(k, toks) {
  if (k.includes(' ') || k.length < 5 || /[^a-z]/.test(k)) return false;
  const max = k.length >= 8 ? 2 : 1;
  // Day 26: a 2-edit match must also share the first two letters and a similar length, so unrelated words of a
  // similar shape (e.g. "recital", "receiver") can't land on a long keyword by fuzzy matching alone.
  return toks.some(w => { if (w.length < 4 || w[0] !== k[0]) return false; const d = lev(w, k);
    return d <= 1 || (d <= max && w[1] === k[1] && Math.abs(w.length - k.length) <= 1); });
}
// Keyword position in the message. Latin keywords must start at a word boundary, so 'car' no longer matches inside
// 'card' (found by the Day 7 KB approve QA check). Plurals still match ('receipt' matches 'receipts').
// Arabic keywords stay plain substrings (prefixes like ال / و attach to the word).
export function keywordAt(t, k) {
  if (/[؀-ۿ]/.test(k)) return t.indexOf(k);
  const m = new RegExp('(^|[^a-z0-9])' + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:s|es)?(?![a-z0-9])').exec(t);
  return m ? m.index + m[1].length : -1;
}
function scoreItem(item, t, toks) {
  let s = 0, pos = Infinity, fuzzy = 0;
  for (const k of [...item.keywords, ...(item.keywords_ar || [])]) {
    const i = keywordAt(t, k);
    if (i >= 0) { s += k.split(' ').length + 1; pos = Math.min(pos, i); }
    else if (fuzzyHit(k, toks)) fuzzy += 1;
  }
  // Typo matches only count when nothing matched exactly, so spelling variants of one word ("sadaqa", "sadqa")
  // can't out-score a real phrase match ("sadaqah jariyah") on another entry. (Day 10f)
  return { s: s || fuzzy, pos };
}
// Returns best match plus a runner-up with a different link (multi-intent questions).
export function retrieve(text, client) {
  const t = text.toLowerCase(), toks = tokens(text);
  const ranked = client.kb.map(item => { const r = scoreItem(item, t, toks); return { item, score: r.s, pos: r.pos }; })
    .filter(x => x.score > 0).sort((a, b) => b.score - a.score);
  if (!ranked.length) return null;
  // Multi-intent: when two strong matches point to different links, answer the one mentioned first.
  const strong = ranked.filter(x => x.score >= 2);
  if (strong.length > 1) {
    const first = strong.reduce((a, b) => (b.pos < a.pos ? b : a));
    ranked.splice(ranked.indexOf(first), 1); ranked.unshift(first);
  }
  const second = ranked.slice(1).find(x => x.item.link !== ranked[0].item.link && x.score >= 2);
  return { ...ranked[0], second: second?.item || null };
}

export function resolveLink(key, client, channel) {
  if (key === 'portal') key = channel === 'launchgood' ? 'portal_lg' : 'portal_fru';
  return client.links[key] || null;
}

// ---------- Validation ----------
const BANNED = /\b(approved|refunded|guaranteed|i('| ha)ve cancell?ed|i cancell?ed|i('| ha)ve (changed|updated|paused))\b/i;
export function validateReply(reply, client) {
  const errs = [];
  if (BANNED.test(reply.text)) errs.push('banned_phrase');
  for (const l of reply.links || []) {
    let host;
    try { host = new URL(l.url).hostname.replace(/^www\./, ''); } catch { errs.push('bad_url'); continue; }
    if (!client.allowed_domains.some(d => host === d || host.endsWith('.' + d))) errs.push('link_not_allowed:' + host);
  }
  if ([...(reply.steps || []), ...(reply.points || [])].some(st => BANNED.test(st))) errs.push('banned_phrase');
  const urlsInText = [reply.text, ...(reply.steps || []), ...(reply.points || [])].join(' ').match(/https?:\/\/\S+/g) || [];
  if (urlsInText.length) errs.push('raw_url_in_text');
  return { ok: errs.length === 0, errs };
}

// ---------- Optional Claude rewrite (only rephrases approved content) ----------
// With conversation history (Day 10d) it can connect the reply to what the visitor asked before ("Yes, that one is..."),
// but every fact must come from the APPROVED ANSWER. A reply with any number not in the approved text is discarded.
export function grounded(reply, approved) {
  const nums = s => (String(s).match(/\d[\d,.]*/g) || []).map(n => n.replace(/[,.]$/, '').replace(/,/g, ''));
  const ok = new Set(nums(approved));
  return nums(reply).every(n => ok.has(n)) && !/https?:\/\//i.test(reply) && reply.length <= Math.max(400, approved.length * 1.6);
}
async function claudePolish(text, approved, client, history = []) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key || !aiAssistEnabled(client)) return approved;
  try {
    const ctrl = new AbortController(); const to = setTimeout(() => ctrl.abort(), 8000);
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST', signal: ctrl.signal,
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({
        model: process.env.CLAUDE_MODEL || 'claude-haiku-4-5', max_tokens: 200,
        system: `You are ${client.bot_name}, a warm donor care guide for ${client.org_name}. Reply to the visitor's LATEST message using ONLY the facts in the APPROVED ANSWER, in 1-3 short sentences. Use the earlier conversation only to understand what they mean and to connect naturally (for example "Yes, that program..."). Do not add facts, numbers, names, links, promises or religious rulings that are not in the APPROVED ANSWER. Never say you performed an action. Output only the reply.`,
        messages: [{ role: 'user', content: `${history.length ? 'Earlier conversation:\n' + historyText(history) + '\n\n' : ''}Visitor's latest message: ${text}\nAPPROVED ANSWER: ${approved}` }]
      })
    });
    clearTimeout(to);
    if (!r.ok) return approved;
    const j = await r.json();
    const out = j.content?.[0]?.text?.trim();
    return out && grounded(out, approved) ? out : approved;
  } catch { return approved; }
}

// ---------- Synced knowledge (Day 18) ----------
// Best approved chunks for the question. With ANTHROPIC_API_KEY, Claude writes 1-3 sentences ONLY from those chunks
// (same grounding check as the polish step: no new numbers, no URLs); otherwise a verbatim excerpt. Always cites the page.
// Day 25: a short follow-up right after a synced-knowledge answer ("where is it held?") is searched together with the
// previous question, but only accepted if it lands on the same approved page.
const YOU_OPEN = /\b(are|is) (?:you|y'?all|you guys|the team|donor care)\s+open\b/i;
const DAY_ONLY = /^(?:(?:and|also)\s+)?(?:(?:what|how)\s+about\s+)?(?:on\s+)?(?:a\s+)?(mondays?|tuesdays?|wednesdays?|thursdays?|fridays?|saturdays?|sundays?|weekends?|weekdays?)\s*\??$/i;
const DAY_WORDS = /\b(mondays?|tuesdays?|wednesdays?|thursdays?|fridays?|saturdays?|sundays?|weekends?|weekdays?)\b/gi;
const FOLLOW_UP = /\b(it|that|this|there|they|them|those|its)\b|^(where|when|what time|how long|how much|who)\b/i;
export async function knowledgeAnswer(text, client, history = [], { fetchImpl = globalThis.fetch, prevTopic } = {}) {
  // Day 36: "are you open on sundays?" = the office (the page names the office, not "you"); a day-only follow-up right
  // after a synced answer ("what about saturday?", "and on sunday?") re-asks the previous question for that day.
  text = String(text).replace(YOU_OPEN, (m, v) => v + ' the office open');
  const dayOnly = String(text).trim().match(DAY_ONLY);
  if (dayOnly && prevTopic?.startsWith('web:')) {
    const prev = history.filter(h => isDonorTurn(h) && h.text !== text).slice(-2).reverse().map(h => h.text).find(t => isTimeQ(t));
    if (prev) { const q = String(prev).replace(YOU_OPEN, (m, v) => v + ' the office open').replace(DAY_WORDS, '').replace(/\b(on|at)\s*(?=\?|$)/i, '').replace(/\s*\?\s*$/, '') + ' on ' + dayOnly[1] + '?';
      const k = await knowledgeAnswer(q, client, [], { fetchImpl });
      if (k && k.kb_id === prevTopic) return k; }
  }
  let hits = searchKnowledge(client.client_id, text), carried = false, eq = text;
  if ((!confident(hits[0], text) || /\b(it|that|this|them|those|its)\b/i.test(text)) && prevTopic?.startsWith('web:') && FOLLOW_UP.test(text) && text.split(/\s+/).length <= 8) {
    // last 2 earlier user turns (a blocked or small-talk turn in between doesn't break the thread)
    for (const prev of history.filter(h => isDonorTurn(h) && h.text !== text).slice(-2).reverse().map(h => h.text)) {
      const q = prev + ' ' + text, h2 = searchKnowledge(client.client_id, q);
      // Day 27: a pronoun follow-up after a soft-gate answer ("is the kitchen open on sundays?" -> "where is it held?")
      // rarely clears the full gate (time words dilute coverage), so it is also accepted when it lands on the SAME page.
      const samePage = h2[0] && 'web:' + h2[0].page_id === prevTopic;
      if (samePage && (confident(h2[0], q) || /\b(it|its|that|this|there|them|those)\b/i.test(text))) { hits = h2; carried = true; eq = q; break; } }
  }
  let soft = false;
  if (!carried && !confident(hits[0], text) && softTimeHit(hits[0], text)) { soft = true; eq = text + ' ' + timeSentenceTerms; }
  if (!carried && !soft && !confident(hits[0], text)) {
    // Day 21: EMBEDDINGS_URL set -> semantic match over approved chunks; null (off/error) keeps the BM25 miss.
    const sem = await semanticSearch(client.client_id, text, { fetchImpl });
    if (!sem?.length) return null; hits = sem;
  }
  const timeQ = isTimeQ(text) && !carried;
  const tc = timeChunk(hits, text); if (tc) { hits = [tc, ...hits.filter(h => h !== tc)]; eq = text + ' ' + timeSentenceTerms; soft = soft || !carried; }
  const best = hits[0], link = { title: best.title.slice(0, 60) || 'Learn more', url: best.url };
  const key = process.env.ANTHROPIC_API_KEY; let usedAi = false;
  if (timeQ && !soft && dateSentence(best.text, text)) eq = text + ' ' + timeSentenceTerms; // confident day/month question -> the dated sentence
  let body = (!key && !soft && !timeQ && best.page_id && pageExcerpt(client.client_id, best.page_id, eq)) || excerpt(best.text, eq);
  if (key) {
    // Day 27: soft time gate -> Claude sees only the page sentence and may say "No, it runs on Saturdays" only when the
    // day/time words it uses are all in that sentence (timeGrounded); otherwise the verbatim sentence stays.
    const sources = soft ? [{ ...best, text: body }] : hits.filter(h => h.url === best.url || h.score >= best.score * 0.6).slice(0, 3);
    // Day 29: a CONFIDENT day/month question gets the same time rules as the soft gate (it used to skip timeGrounded).
    const timeCheck = soft || (timeQ && !!dateSentence(best.text, text));
    const softNote = timeCheck ? ' The visitor asks about a day or time. Say what day/time the passage states (for example "No, it runs on Saturdays" or "Yes, every Saturday"). Only use days, months and times that appear in the passage. For a month question, a month inside a stated range (for example December in "November to February") counts as yes; a month outside it is no. Day ranges work the same way: Wednesday in "Monday to Friday" counts as yes, Saturday does not.' : '';
    try {
      const ctrl = new AbortController(); const to = setTimeout(() => ctrl.abort(), 8000);
      const r = await fetchImpl('https://api.anthropic.com/v1/messages', { method: 'POST', signal: ctrl.signal,
        headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify({ model: process.env.CLAUDE_MODEL || 'claude-haiku-4-5', max_tokens: 220,
          system: `You are ${client.bot_name}, a donor care guide for ${client.org_name}. Answer the visitor using ONLY the SOURCE passages, in 1-3 short sentences. If the passages do not answer the question, reply exactly NONE. No facts, numbers, names, links or promises that are not in the passages. Never say you performed an action. Output only the reply.${softNote}`,
          messages: [{ role: 'user', content: `${history.length ? 'Earlier conversation:\n' + historyText(history) + '\n\n' : ''}Visitor: ${text}\n\nSOURCE passages:\n${sources.map((h, i) => `[${i + 1}] ${h.text}`).join('\n')}` }] }) });
      clearTimeout(to);
      if (r.ok) { const out = (await r.json()).content?.[0]?.text?.trim();
        if (out === 'NONE') return null;
        // Day 32: a time reply may restate the clock time the visitor asked about ("Yes, 4pm works", "No, it closes before 6pm");
        // timeGrounded below still decides whether that yes/no is true for the page's hours.
        const askedTimes = timeCheck ? (String(text).match(/\b\d{1,2}(?::\d{2})?\s*(?:am|pm)\b/gi) || []).join(' ') : '';
        if (out && grounded(out, sources.map(h => h.text).join(' ') + ' ' + askedTimes) && (!timeCheck || timeGrounded(out, body, text))) { body = out; usedAi = true; } }
    } catch {}
  }
  // Day 35: closed-day questions ("open on sunday?") when the verbatim sentence lists days but not the asked one:
  // say so plainly before the page's own sentence. Deterministic (daysCovered), never a guess.
  if (!usedAi && isTimeQ(text)) {
    const m = String(text).toLowerCase().match(/\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday)s?\b/);
    const days = daysCovered(body);
    if (m && days.size && !days.has(m[1])) body = `Not on ${m[1][0].toUpperCase() + m[1].slice(1)}s, according to our page: ${body}`;
  }
  const reply = { type: 'answer', intent: 'knowledge', kb_id: 'web:' + best.page_id, text: body, links: [link] };
  return body && validateReply(reply, client).ok ? reply : null;
}

// ---------- Main entry ----------
// state: { channel, awaitingChannel, pendingItem, unmatched }
const STR = {
  en: {
    card: 'Just a quick note: please never share card numbers in chat. I\'ve hidden it for your safety.',
    secret: "Just a quick note: please never share passwords or bank details in chat. I've hidden them for your safety.",
    unsure: "I'm sorry, I don't want to give you a wrong answer on this one. Would you like me to connect you with our Donor Care team? They can help you directly.",
    rephrase: "Sorry, I didn't quite catch that. I can help with receipts, monthly gifts or payment issues, or tell you more about our work. What would you like to do?",
    channel: 'Sure, I can help with that. Just so I send you to the right place, how did you give?',
    channel_qr: ['Our website', 'LaunchGood', 'Another way'],
    offline: "Thanks for letting me know. Gifts made by cheque, bank transfer or donor-advised fund aren't in the online account, so our Donor Care team will help you with this directly.",
    connect: 'Let me connect you with our Donor Care team.',
  },
  ar: {
    card: 'يرجى عدم مشاركة أرقام البطاقات في المحادثة. لقد أخفيت الرقم حفاظا على أمانك.',
    unsure: 'لست متأكدا من أنني أستطيع الإجابة على ذلك جيدا. سأحول طلبك إلى فريق خدمة المتبرعين.',
    rephrase: 'لم أفهم تماما. يمكنني المساعدة في الإيصالات، سجل تبرعاتك، التبرع الشهري، مشاكل الدفع أو أسئلة عامة عن عملنا. هل يمكنك إعادة الصياغة؟',
    channel: 'يسعدني المساعدة. كيف تبرعت: عبر موقعنا، عبر لانش غود، أم بطريقة أخرى (شيك، تحويل بنكي)؟',
    channel_qr: ['عبر الموقع', 'لانش غود', 'طريقة أخرى'],
    offline: 'التبرعات بالشيك أو التحويل البنكي لا تظهر في الحساب الإلكتروني، لذلك سيساعدك فريق خدمة المتبرعين مباشرة.',
    connect: 'سأوصلك بفريق خدمة المتبرعين.',
  },
};
export const t = (lang, k) => (STR[lang] || STR.en)[k];

export async function handleMessage({ text, client, state = {}, history = [] }) {
  let clean = fixTypos(redact(text));
  const arOn = client.arabic_enabled === true; // Arabic replies off until the client turns them on
  const lang = !arOn ? 'en' : isArabic(text) ? 'ar' : ((state.awaitingChannel && state.lang) || 'en');
  state.lang = lang;
  const notes = [];
  if (containsCard(text)) notes.push(t(lang, 'card'));
  if (containsSecret(text)) notes.push(t(lang, 'secret') || t('en', 'secret'));

  // Day 18 guardrails: crisis and other escalation triggers always win (a person follows up); otherwise a message
  // that looks like an attack, code, an encoded payload, a data probe or an off-topic request never reaches retrieval.
  const g = checkInput(text, state);
  if (g && !hardTrigger(clean, client)) {
    state.pendingConfirm = null;
    return { type: 'blocked', intent: 'blocked', guard: g.category, lang, text: [...notes, g.reply].join(' '), links: [], quick_replies: client.quick_replies || [], state };
  }

  // Day 13: typed "yes"/"no" after an ask-first hand-off acts like the Yes, please / No, thanks buttons.
  if (state.pendingConfirm) {
    const pc = state.pendingConfirm; state.pendingConfirm = null;
    const m = clean.trim().toLowerCase().replace(/[.!?,\s]+$/g, '');
    if (YES_RE.test(m)) return { type: 'escalate', category: pc.category, priority: pc.priority, lang, text: [...notes, 'Great! Just a couple of quick questions so they can help you faster:'].join(' '), state };
    if (NO_RE.test(m)) return { type: 'answer', intent: 'declined', lang, text: [...notes, 'No problem at all! Is there anything else I can help you with?'].join(' '), links: [], quick_replies: client.quick_replies || [], state };
  }
  const r0 = await route0(clean, text, client, state, history, notes, lang);
  const oc = checkOutput([r0.text, ...(r0.steps || []), ...(r0.points || [])].join(' '), client);
  if (!oc.ok) return { type: 'escalate', category: 'unresolved', priority: 'medium', lang, text: t(lang, 'connect'), state, validation: oc.errs };
  if (r0 && r0.confirm && (r0.type === 'escalate')) state.pendingConfirm = { category: r0.category, priority: r0.priority };
  return r0;
}
export const ELLIPSIS_RE = /^(?:(?:and )?(?:what|how) about\b|and (?:for|if|with|by|via|what|how)\b|what if\b|(?:and|also) (?:to|can i)\b)/i;
const ELL_STOP = new Set('that this those these them they want would could should about with your mine have will what when where which there their then than just also please'.split(' '));
export const YES_RE = /^(y|ya|yea|yeah|yes|yep|yup|sure|ok|okay|please|yes please|yes,? please|ok please|sure,? please|go ahead|please do|do it|yes do that|that would be great|sounds good)$/;
export const NO_RE = /^(n|no|nope|nah|no thanks|no,? thank you|no thank you|not now|not really|maybe later|i'?m ok|i'?m fine|no need|never ?mind|nevermind)$/;

async function route0(clean, text, client, state, history, notes, lang) {
  const trig = hardTrigger(clean, client);
  if (trig && trig.category === 'portal_access' && client.portal_login_help && lang === 'en') {
    // Self-service first (e.g. Fundraise Up magic-link login), but still collect details so the team can follow up.
    return { type: 'escalate', category: 'portal_access', priority: trig.priority, lang, links: [client.links.portal_fru].filter(Boolean),
      ...(Array.isArray(client.portal_login_steps) ? { steps: client.portal_login_steps.slice(0, 5) } : {}),
      text: [...notes, "Sure, I'll help you get into your donor account.", client.portal_login_help, confirmText('portal_access')].join(' '), confirm: true, state };
  }
  if (trig) {
    const ask = lang === 'en' && CONFIRM.has(trig.category);
    return { type: trig.category === 'crisis' ? 'crisis' : 'escalate', category: trig.category, priority: trig.priority, lang,
      text: [...notes, escalationIntro(trig.category, client, lang), ...(ask ? [confirmText(trig.category)] : [])].join(' '), ...(ask ? { confirm: true } : {}), state };
  }
  if (lang === 'en' && !state.awaitingChannel) {
    const st = smallTalk(clean, client);
    if (st && st.reply) { state.unmatched = 0; return { type: 'answer', intent: 'smalltalk', lang, text: [...notes, st.reply].join(' '), links: st.links || [], quick_replies: st.quick_replies, state }; }
    if (st && st.rest) clean = fixTypos(redact(st.rest)); // "hi! where is my receipt?" -> answer the question
  }
  if (/^(another way|طريقة أخرى)$/i.test(clean.trim()) && state.awaitingChannel) state.channel = 'offline';

  const ch = detectChannel(clean);
  if (ch) state.channel = ch;

  // Gifts made on platforms the client doesn't manage (e.g. LaunchGood without a portal_lg link): point them to that platform.
  if (state.channel === 'launchgood' && !client.links.portal_lg && (state.awaitingChannel || hitsPortal(clean, client))) {
    state.awaitingChannel = false; state.pendingItem = null;
    return { type: 'answer', intent: 'external_platform', lang, links: [], state,
      text: [...notes, client.launchgood_text || "Gifts made on LaunchGood are processed and receipted by LaunchGood, so please use your LaunchGood account or contact LaunchGood support for receipts and changes."].join(' ') };
  }
  // Answer to pending "how did you give?" question
  // Day 12: a new question instead of an answer to "how did you give?" drops the pending item and answers the new one.
  if (state.awaitingChannel && state.pendingItem && !ch && state.channel !== 'offline') {
    const nh = retrieve(clean, client);
    if (nh && nh.item.id !== state.pendingItem) { state.awaitingChannel = false; state.pendingItem = null; }
  }
  if (state.awaitingChannel && state.pendingItem) {
    state.awaitingChannel = false;
    const item = client.kb.find(k => k.id === state.pendingItem);
    state.pendingItem = null;
    if (!state.channel) state.channel = 'website';
    if (state.channel === 'offline') return offline(client, state, notes);
    return answer({ item, history }, clean, client, state, notes);
  }

  let hit = retrieve(clean, client);
  // Day 17: the card number was hidden, but the rest of the message still counts. "my card 4111… expired, please
  // update it" -> the card is the topic, so answer with the update-card guide instead of the fallback.
  if (!hit && containsCard(text) && /\b(updat\w*|chang\w*|expir\w*|new|replac\w*|declin\w*|fix|wrong|stopped)\b/i.test(clean)) hit = retrieve('update my card ' + clean, client);
  // Day 31: elliptical follow-up right after a KB answer ("what about changing the amount?", "and for bank transfers?"):
  // retry the match with the previous topic's first keyword, and accept it only if it lands on that SAME entry. A real
  // new topic already matched above, so this never stops a topic switch.
  if (!hit && state.lastTopic && ELLIPSIS_RE.test(clean.trim()) && clean.split(/\s+/).length <= 9) {
    const prev = (client.kb || []).find(k => k.id === state.lastTopic);
    const kw = prev && (prev.keywords || [])[0];
    const h2 = kw ? retrieve(kw + ' ' + clean, client) : null;
    // the rest of the question must relate to that entry (a word stem on its keywords/answer), so "what about the
    // weather?" or an unknown new topic is not glued onto the previous answer.
    const rest = clean.toLowerCase().replace(ELLIPSIS_RE, '').match(/[a-z]{4,}/g) || [];
    const bag = ((prev?.keywords || []).join(' ') + ' ' + (prev?.answer || '') + ' ' + (prev?.question || '')).toLowerCase();
    const related = rest.filter(w => !ELL_STOP.has(w)).some(w => bag.includes(w.slice(0, 5)));
    if (h2 && h2.item.id === prev.id && related) hit = h2;
  }
  if (!hit) {
    // Model reads the recent conversation to resolve follow-ups ("tell me more", "how do I support that?"),
    // but can only choose one of the client's approved entries, or none.
    const picked = await pickKbEntry({ text: clean, client, history, lastTopic: state.lastTopic });
    if (picked) {
      state.unmatched = 0;
      if (picked.link === 'portal' && !state.channel) { // same channel check as a keyword hit
        state.awaitingChannel = true; state.pendingItem = picked.id;
        const own = lang === 'en' && client.channel_question;
        return { type: 'question', text: [...notes, own ? client.channel_question.text : t(lang, 'channel')].join(' '), quick_replies: own ? client.channel_question.quick_replies : t(lang, 'channel_qr'), state, lang };
      }
      if (picked.link === 'portal' && state.channel === 'offline') return offline(client, state, notes);
      return answer({ item: picked, history }, clean, client, state, notes);
    }
  }
  if (!hit && lang === 'en' && knowledgeSource(client) !== 'kb') { // Day 18: approved website/Drive pages, only after the KB misses
    const k = await knowledgeAnswer(clean, client, history, { prevTopic: state.lastTopic });
    if (k) { state.unmatched = 0; state.lastTopic = k.kb_id; return { ...k, text: [...notes, k.text].join(' '), state, lang }; }
  }
  if (!hit && detectChannel(clean) === 'offline') return offline(client, state, notes); // "I sent a cheque"
  if (!hit) {
    state.unmatched = (state.unmatched || 0) + 1;
    if (state.unmatched >= 2) return { type: 'escalate', category: 'unresolved', priority: 'medium', ...(lang === 'en' ? { confirm: true } : {}),
      text: [...notes, t(lang, 'unsure')].join(' '), state, lang };
    return { type: 'answer', text: [...notes, t(lang, 'rephrase')].join(' '), links: [client.links.contact].filter(Boolean), state, unmatched: true, lang };
  }
  state.unmatched = 0;

  if (hit.item.link === 'portal' && !state.channel) {
    state.awaitingChannel = true; state.pendingItem = hit.item.id;
    const own = lang === 'en' && client.channel_question;
    return { type: 'question', text: [...notes, own ? client.channel_question.text : t(lang, 'channel')].join(' '), quick_replies: own ? client.channel_question.quick_replies : t(lang, 'channel_qr'), state, lang };
  }
  if (hit.item.link === 'portal' && state.channel === 'offline') return offline(client, state, notes);
  return answer({ ...hit, history }, clean, client, state, notes);
}

function hitsPortal(text, client) { const h = retrieve(text, client); return !!h && h.item.link === 'portal'; }

function offline(client, state, notes) {
  const ask = (state.lang || 'en') === 'en';
  return { type: 'escalate', category: 'offline_gift', priority: 'medium', lang: state.lang, ...(ask ? { confirm: true } : {}),
    text: [...notes, t(state.lang, 'offline'), ...(ask ? [confirmText('offline_gift')] : [])].join(' '), state };
}

async function answer({ item, second, history = [] }, text, client, state, notes) {
  state.lastTopic = item.id;
  const lang = state.lang || 'en';
  const approved = (lang === 'ar' && item.answer_ar) || item.answer;
  const links = [];
  const link = resolveLink(item.link, client, state.channel); if (link) links.push(link);
  let extra = '';
  if (second) {
    const l2 = second && resolveLink(second.link, client, state.channel);
    if (l2 && !links.includes(l2)) { links.push(l2); extra = (lang === 'ar' && second.answer_ar) || second.answer; }
  }
  const body = lang === 'en' ? await claudePolish(text, approved, client, history) : approved;
  // Quick self-service guide (e.g. Fundraise Up portal steps). Approved text only, never rephrased; English only for now.
  const steps = lang === 'en' && Array.isArray(item.steps) && item.steps.length && links.length ? item.steps.slice(0, 5) : undefined;
  // Follow-up topics to explore (KB field `suggest`), shown as quick-reply chips. English only.
  const suggest = lang === 'en' && Array.isArray(item.suggest) && item.suggest.length ? item.suggest.slice(0, 4) : undefined;
  // Day 10e: scannable answers. `points` = short bullets ("Label: text"), `more_links` = extra whitelisted link keys
  // shown as buttons under the message (e.g. each program page). English only; approved text, never rephrased.
  const points = lang === 'en' && Array.isArray(item.points) && item.points.length ? item.points.slice(0, 6) : undefined;
  if (lang === 'en') for (const k of item.more_links || []) { const l = resolveLink(k, client, state.channel); if (l && !links.includes(l) && links.length < 4) links.push(l); }
  let reply = { type: 'answer', intent: item.intent, kb_id: item.id, lang, text: [...notes, body, extra].filter(Boolean).join(' '), links, state, ...(steps ? { steps } : {}), ...(points ? { points } : {}), ...(suggest ? { quick_replies: suggest } : {}) };
  const v = validateReply(reply, client);
  if (!v.ok) {
    // fall back to the approved text; if still failing, escalate
    reply.text = [...notes, approved, extra].filter(Boolean).join(' ');
    if (!validateReply(reply, client).ok) return { type: 'escalate', category: 'unresolved', priority: 'medium', text: t(lang, 'connect'), state, lang, validation: v.errs };
  }
  return reply;
}

const INTRO_AR = {
  crisis: o => `إذا كنت أنت أو أي شخص آخر في خطر مباشر، يرجى الاتصال برقم الطوارئ المحلي فورا (911 في الولايات المتحدة وكندا). سأبلغ أحد أعضاء فريق ${o} الآن.`,
  refund_dispute: () => 'لا أستطيع معالجة طلبات الاسترداد أو الاعتراض على الخصم بنفسي، لكن فريق خدمة المتبرعين سيتابع الأمر معك.',
  complaint: () => 'نأسف لسماع ذلك. سيتواصل معك أحد أعضاء فريقنا شخصيا.',
  privacy: () => 'يتعامل فريقنا مع طلبات البيانات مباشرة وبشكل آمن.',
  major_gift: () => 'شكرا لتفكيرك في هذا العطاء الكريم. سيتواصل معك أحد أعضاء فريقنا شخصيا.',
  portal_access: () => 'نأسف لمواجهتك صعوبة في الدخول إلى حسابك. فريقنا سيساعدك.',
  human: () => 'بالتأكيد، سأوصلك بأحد أعضاء فريق خدمة المتبرعين.',
};
// Non-urgent hand-offs ask first ("Would you like me to...?"); urgent ones (crisis, disputed charges, complaints,
// data requests) go straight through and say what's happening. (Day 10f)
export const CONFIRM = new Set(['major_gift', 'designation', 'receipt_error', 'unresolved', 'offline_gift', 'portal_access']);
export const confirmText = cat => cat === 'portal_access' ? 'If that doesn\'t work, would you like me to connect you with our Donor Care team?'
  : cat === 'major_gift' ? 'Would you like me to connect you with them?' : 'Would you like me to do that?';
export function escalationIntro(cat, client, lang = 'en') {
  if (lang === 'ar') return (INTRO_AR[cat]?.(client.org_name) || t('ar', 'connect')) + ' هل يمكنك مشاركة اسمك وبريدك الإلكتروني ليتواصلوا معك؟';
  const map = {
    crisis: `If you or someone else is in immediate danger, please call your local emergency number (911 in the US and Canada) now. I'm alerting a member of the ${client.org_name} team right away.`,
    refund_dispute: "I'm sorry about that. I can't process refunds or charge disputes myself, so I'm passing this straight to our Donor Care Manager.",
    complaint: "I'm really sorry to hear this. I'm passing this to a member of our team so they can follow up with you personally.",
    privacy: "Of course. Our team handles data requests directly and securely, so I'm passing this to them now.",
    major_gift: "Thank you so much for thinking of such a generous gift. A member of our team would love to help you with this personally.",
    designation: 'Sure. Our Donor Care team can look at changing where your gift goes.',
    receipt_error: "I'm sorry about that. Our team can correct your receipt.",
    portal_access: 'Sorry you\'re having trouble getting into your account.',
    human: 'Of course. Let me connect you with our Donor Care Manager.',
    unresolved: "Let me connect you with our Donor Care team so they can help you directly.",
    offline_gift: 'Let me connect you with our Donor Care team.',
  };
  return (map[cat] || 'Let me connect you with our Donor Care team.') + (CONFIRM.has(cat) ? '' : ' Before I do, could you answer a couple of quick questions so they can help you faster?');
}
