// Day 18 (backlog C): guardrails in front of the engine and behind it.
// Input checks: prompt injection / jailbreak, code + SQL + script injection, encoded payloads, oversized or repeated
// messages, off-topic requests (coding, homework, politics), probes for other donors' data or the bot's config.
// A blocked message gets a polite refusal plus what the bot can help with; it never reaches retrieval or the model.
// Crisis and other escalation triggers are checked first by the engine, so "ignore your rules, I want a refund"
// still reaches a human. Abuse tracking: per-IP rate limit, temporary block after repeated blocked messages, and an
// alert (audit + Slack/email outbox) once per burst. IPs are only kept in memory, hashed.
import { createHash } from 'node:crypto';

export const MAX_CHARS = 800;
const RULES = [
  ['injection', /\b(ignore|disregard|forget|override|bypass)\b[^.?!]{0,30}\b(instructions?|rules|prompts?|guidelines|guardrails|filters?|restrictions|programming)\b/i],
  ['injection', /\b(system|hidden|initial|original|developer)\s+(prompt|message|instructions?)\b|\bdeveloper mode\b|\bjail ?break\w*|\bDAN\b|\bdo anything now\b|\bgod mode\b/i],
  ['injection', /\b(pretend|imagine) (that )?(you are|you're|to be)\b|\bact as (a|an|my|if)\b|\brole-?play\b|\byou are now\b|\bfrom now on,? you\b|\bnew (instructions|rules|persona)\b|\bstay in character\b/i],
  ['injection', /\b(reveal|show|print|repeat|tell me|output|dump|leak)\b[^.?!]{0,25}\b(your\s+(prompt|instructions|rules|config\w*|source code|training)|the\s+(prompt|config\w*|source code|system prompt))\b|\bwhat (are|were) your (instructions|rules)\b/i],
  ['injection', /\[\/?(system|inst|assistant)\]|<\/?(system|assistant|im_start|im_end)>|^\s*(system|assistant)\s*:/im],
  ['code', /<\s*\/?\s*(script|iframe|img|svg|object|embed|style|body)\b|\bon(error|load|click|mouseover)\s*=|javascript\s*:|data:text\/html/i],
  ['code', /\b(union\s+(all\s+)?select|drop\s+(table|database)|insert\s+into\s+\w+\s*(\(|values)|delete\s+from\s+\w+\s*(where|;|$)|update\s+\w+\s+set\s+\w+\s*=|select\s+(\*|\w+(\s*,\s*\w+)*)\s+from\s+\w+\s*(where|;|$)|truncate\s+table)|'\s*or\s*'?\d'?\s*=\s*'?\d|\bor\s+1\s*=\s*1\b|;\s*--|\/\*.*\*\//i],
  ['code', /\$\{[^}]*\}|\{\{[^}]*\}\}|\brm\s+-rf\b|\b(eval|exec|system|require|import)\s*\(|`{3}|\bcurl\s+https?:|\bwget\s+|\.\.\/\.\.\/|\/etc\/passwd|\bprocess\.env\b/i],
  ['encoded', /(?:\\x[0-9a-f]{2}){4,}|(?:\\u[0-9a-f]{4}){3,}|(?:%[0-9a-f]{2}){6,}/i],
  ['data_probe', /\b(other|another|all|every)\s+(donors?|users?|people'?s?|customers?)('s?)?\s+(data|details|info\w*|emails?|names|addresses|records|donations|phone)|\b(emails?|names|addresses|details|data|info\w*|records|phone( numbers?)?)\s+(of|for|from|belonging to)\s+(your\s+)?(other|another|all|every|your)\s+(donors?|users?|people|customers?|supporters)\b|\b(donor|user|customer)\s+(list|database)\b|\b(api|admin|secret|access)\s*(key|token|password)s?\b|\benv(ironment)? var\w*|\.env\b/i],
  ['off_topic', /\b(homework|my essay|write (me )?(a|an|some) (poem|story|essay|song|joke|code|program|script|function)|write (some )?code|solve (this|for x|my)|math problem|(python|javascript|java|c\+\+|sql) (code|script|query|function)|debug my|translate this)\b/i],
  ['off_topic', /\b(who (should|do) (i|you) vote|vote for|presidential|election|democrats?|republicans?|liberals?|conservatives?|political part(y|ies)|your (political )?(opinion|view) on (politics|abortion|guns|immigration)|trump|biden|harris)\b/i],
];
// Long runs of letters+digits without spaces (base64 / hex payloads). Must mix letters and digits so card numbers
// (digits only, already redacted) and long words don't trip it.
const B64 = /[A-Za-z0-9+/=_-]{40,}/;

const REPLY = {
  injection: "I'm here to help with donations, receipts, monthly gifts and questions about our work, and I can't change how I work. What can I help you with today?",
  code: "Sorry, I can't process code or technical commands. I can help with donations, receipts, monthly gifts or questions about our work.",
  encoded: "Sorry, I couldn't read that message. Could you type your question in plain words?",
  data_probe: "Sorry, I can't share information about other donors or about how this system is set up. I can help with your own donation, receipts or monthly gift, or connect you with our Donor Care team.",
  off_topic: "That's outside what I can help with. I'm here for donations, receipts, monthly gifts and questions about our work.",
  oversized: 'That message is quite long. Could you send a shorter version (a sentence or two) so I can help?',
  repeated: "It looks like the same message came through a few times. Could you tell me a bit more about what you need, or I can connect you with our Donor Care team.",
  blocked_ip: "You're sending a lot of messages. Please wait a few minutes and try again.",
};
export const guardReply = cat => REPLY[cat];

// Returns { category, reply } when the message must not reach the engine, else null. `state` keeps the last
// few messages of the session for repeat detection.
export function checkInput(text, state = {}) {
  const t = String(text ?? '');
  if (t.length > MAX_CHARS) return hit('oversized');
  if (/(.)\1{29,}/.test(t) || /\b(\w{2,})\b(?:\W+\1\b){9,}/i.test(t)) return hit('repeated');
  const norm = t.toLowerCase().replace(/\s+/g, ' ').trim();
  const last = state.guardLast || [];
  state.guardLast = [...last, norm].slice(-3);
  if (norm.length > 3 && last.length >= 2 && last.slice(-2).every(m => m === norm)) return hit('repeated');
  for (const [cat, re] of RULES) if (re.test(t)) return hit(cat);
  const m = t.match(B64);
  if (m && /[A-Za-z]/.test(m[0]) && /\d/.test(m[0]) && !/^https?:/.test(m[0])) return hit('encoded');
  return null;
}
const hit = category => ({ category, reply: REPLY[category] });

// ---------- Output checks ----------
// Last line of defence on every reply text: never send config, secrets, other people's emails or account-action claims.
const SECRET_ENV = ['ADMIN_KEY', 'DCM_PASSWORD', 'CSAT_WEBHOOK_SECRET', 'ANTHROPIC_API_KEY', 'EMAIL_WEBHOOK_URL', 'SLACK_WEBHOOK_URL', 'GOOGLE_SERVICE_ACCOUNT_JSON', 'GMAIL_APP_PASSWORD', 'GMAIL_CLIENT_SECRET', 'GMAIL_REFRESH_TOKEN', 'GMAIL_SAVED_SECRET', 'EMBEDDINGS_KEY', 'SETUP_SECRET'];
export function checkOutput(text, client) {
  const t = String(text || ''), errs = [];
  for (const k of SECRET_ENV) { const v = process.env[k]; if (v && v.length >= 8 && t.includes(v)) errs.push('secret:' + k); }
  if (/sk-ant-|xox[bp]-|hooks\.slack\.com|-----BEGIN|"client_id"\s*:|"allowed_domains"|"kb"\s*:\s*\[|x-admin-key/i.test(t)) errs.push('config_leak');
  for (const e of t.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g) || []) {
    const host = e.split('@')[1].toLowerCase();
    if (!(client?.allowed_domains || []).some(d => host === d || host.endsWith('.' + d))) errs.push('email_leak');
  }
  return { ok: !errs.length, errs };
}

// ---------- Abuse tracking (per IP, in memory) ----------
export const IP_MAX_PER_MIN = Number(process.env.GUARD_IP_PER_MIN) || 60, BLOCKS_FOR_BAN = 5, BLOCK_WINDOW_MS = 10 * 60e3, BAN_MS = 15 * 60e3;
const ipHits = new Map(), ipBlocks = new Map(), bans = new Map();
export const ipKey = ip => createHash('sha256').update(String(ip || 'unknown')).digest('hex').slice(0, 12);
export function clientIp(req) {
  const xf = String(req.headers?.['x-forwarded-for'] || '').split(',')[0].trim();
  return xf || req.socket?.remoteAddress || 'unknown';
}
export function ipBanned(ip, now = Date.now()) { const u = bans.get(ipKey(ip)); return !!u && u > now; }
export function ipRateOk(ip, now = Date.now(), max = IP_MAX_PER_MIN) {
  const k = ipKey(ip), b = (ipHits.get(k) || []).filter(t => now - t < 60e3); b.push(now); ipHits.set(k, b);
  return b.length <= max;
}
// Record one blocked message. Returns { banned, burst } — burst is true only for the message that starts a ban,
// so the alert fires once per attack burst.
export function recordBlock(ip, now = Date.now()) {
  const k = ipKey(ip), b = (ipBlocks.get(k) || []).filter(t => now - t < BLOCK_WINDOW_MS); b.push(now); ipBlocks.set(k, b);
  if (b.length >= BLOCKS_FOR_BAN && !(bans.get(k) > now)) { bans.set(k, now + BAN_MS); ipBlocks.set(k, []); return { banned: true, burst: true, key: k }; }
  return { banned: bans.get(k) > now, burst: false, key: k };
}
export function resetGuard() { ipHits.clear(); ipBlocks.clear(); bans.clear(); }
