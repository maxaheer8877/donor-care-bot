// Day 18 (backlog B, part 1): extra knowledge from the client's own website (or a local folder standing in for Drive).
// Client config `knowledge`: { source: "kb" (default: today's behaviour) | "website" | "drive",
//   start_url, allowed_paths: ["/"], max_pages: 25,            // website: crawl stays on allowed_domains + paths
//   folder_id, local_folder }                                  // drive: GOOGLE_SERVICE_ACCOUNT_JSON + folder_id (src/drive.js) or local_folder
// Sync -> pages split into chunks -> stored in DATA_DIR/knowledge.db (node:sqlite; JSON file fallback on old Node).
// Every page lands as "pending" and is used ONLY after an admin approves it in /admin/kb (keeps "answers only from
// approved content"). A changed page goes back to pending. Search = BM25 over approved chunks; the engine only asks
// here after the approved KB misses. Reply = Claude writes 1-3 sentences from the chunks (ANTHROPIC_API_KEY) and must
// pass the same grounding check, else a verbatim excerpt. Always with the page link, which must be whitelisted.
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, renameSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { loadServiceAccount, readDriveFolder } from './drive.js';

const DATA = () => process.env.DATA_DIR || join(dirname(fileURLToPath(import.meta.url)), '..', 'data');
const require = createRequire(import.meta.url);
let sqlite = null; try { if (process.env.KNOWLEDGE_STORE !== 'json') sqlite = require('node:sqlite'); } catch {}
export const knowledgeStoreKind = () => (sqlite ? 'sqlite' : 'json');
export const knowledgeSource = c => c?.knowledge?.source || 'kb';
const sha = s => createHash('sha256').update(s).digest('hex').slice(0, 16);

// ---------- Store ----------
const dbs = new Map();
function db() {
  const p = join(DATA(), 'knowledge.db'); if (dbs.has(p)) return dbs.get(p);
  mkdirSync(DATA(), { recursive: true });
  const d = new sqlite.DatabaseSync(p);
  d.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS kpages (id TEXT PRIMARY KEY, client_id TEXT, url TEXT, title TEXT, hash TEXT, status TEXT, fetched_at TEXT, reviewed_by TEXT, reviewed_at TEXT, reason TEXT);
    CREATE TABLE IF NOT EXISTS kchunks (page_id TEXT, client_id TEXT, n INTEGER, text TEXT);
    CREATE INDEX IF NOT EXISTS kc_client ON kchunks(client_id);
    CREATE TABLE IF NOT EXISTS kvectors (key TEXT PRIMARY KEY, client_id TEXT, model TEXT, vec TEXT, created_at TEXT);
    CREATE INDEX IF NOT EXISTS kv_client ON kvectors(client_id);`);
  dbs.set(p, d); return d;
}
const jfile = id => join(DATA(), 'knowledge', `${id}.json`);
function jload(id) { try { return JSON.parse(readFileSync(jfile(id), 'utf8')); } catch { return { pages: [], chunks: [] }; } }
function jsave(id, doc) { mkdirSync(join(DATA(), 'knowledge'), { recursive: true }); const f = jfile(id), t = f + '.tmp'; writeFileSync(t, JSON.stringify(doc)); renameSync(t, f); }

export function listPages(client_id) {
  if (!/^[\w-]+$/.test(client_id)) return [];
  if (sqlite) {
    const d = db();
    return d.prepare('SELECT p.*, (SELECT COUNT(*) FROM kchunks c WHERE c.page_id = p.id) AS chunks, (SELECT text FROM kchunks c WHERE c.page_id = p.id AND n = 0) AS excerpt FROM kpages p WHERE client_id = ? ORDER BY status, url').all(client_id)
      .map(r => ({ ...r, excerpt: String(r.excerpt || '').slice(0, 240) }));
  }
  const doc = jload(client_id);
  return doc.pages.map(p => ({ ...p, chunks: doc.chunks.filter(c => c.page_id === p.id).length, excerpt: (doc.chunks.find(c => c.page_id === p.id && c.n === 0)?.text || '').slice(0, 240) }));
}
function approvedChunks(client_id) {
  if (sqlite) return db().prepare("SELECT c.text, c.page_id, p.url, p.title FROM kchunks c JOIN kpages p ON p.id = c.page_id WHERE c.client_id = ? AND p.status = 'approved' ORDER BY c.page_id, c.n").all(client_id);
  const doc = jload(client_id), ok = new Map(doc.pages.filter(p => p.status === 'approved').map(p => [p.id, p]));
  return doc.chunks.filter(c => ok.has(c.page_id)).map(c => ({ ...c, url: ok.get(c.page_id).url, title: ok.get(c.page_id).title }));
}
// Upsert pages from a sync. Unchanged page (same hash) keeps its review status; new or changed -> pending.
function savePages(client_id, pages, now) {
  const out = { added: 0, changed: 0, unchanged: 0 };
  const prev = new Map(listPages(client_id).map(p => [p.url, p]));
  const rows = pages.map(pg => {
    const id = sha(client_id + '|' + pg.url), hash = sha(pg.text), old = prev.get(pg.url);
    const keep = old && old.hash === hash; out[old ? (keep ? 'unchanged' : 'changed') : 'added']++;
    return { page: { id, client_id, url: pg.url, title: pg.title, hash, status: keep ? old.status : 'pending', fetched_at: now.toISOString(), reviewed_by: keep ? old.reviewed_by : null, reviewed_at: keep ? old.reviewed_at : null, reason: keep ? old.reason : null }, chunks: chunk(pg.text) };
  });
  if (sqlite) {
    const d = db(); d.exec('BEGIN');
    try {
      const up = d.prepare(`INSERT INTO kpages (id, client_id, url, title, hash, status, fetched_at, reviewed_by, reviewed_at, reason) VALUES (?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET title=excluded.title, hash=excluded.hash, status=excluded.status, fetched_at=excluded.fetched_at, reviewed_by=excluded.reviewed_by, reviewed_at=excluded.reviewed_at, reason=excluded.reason`);
      const del = d.prepare('DELETE FROM kchunks WHERE page_id = ?'), ins = d.prepare('INSERT INTO kchunks (page_id, client_id, n, text) VALUES (?,?,?,?)');
      for (const { page: p, chunks } of rows) { up.run(p.id, p.client_id, p.url, p.title, p.hash, p.status, p.fetched_at, p.reviewed_by, p.reviewed_at, p.reason); del.run(p.id); chunks.forEach((t, n) => ins.run(p.id, client_id, n, t)); }
      d.exec('COMMIT');
    } catch (e) { d.exec('ROLLBACK'); throw e; }
  } else {
    const doc = jload(client_id);
    for (const { page: p, chunks } of rows) {
      doc.pages = doc.pages.filter(x => x.id !== p.id).concat(p);
      doc.chunks = doc.chunks.filter(c => c.page_id !== p.id).concat(chunks.map((text, n) => ({ page_id: p.id, client_id, n, text })));
    }
    jsave(client_id, doc);
  }
  return out;
}
export function reviewPage(client_id, page_id, { approve, by = 'aeon', reason = '' }, now = new Date()) {
  const p = listPages(client_id).find(x => x.id === page_id); if (!p) return { error: 'not_found' };
  if (!approve && !String(reason).trim()) return { error: 'reason_required' };
  const status = approve ? 'approved' : 'rejected', r = approve ? null : String(reason).trim().slice(0, 300), who = String(by).slice(0, 80);
  if (sqlite) db().prepare('UPDATE kpages SET status = ?, reviewed_by = ?, reviewed_at = ?, reason = ? WHERE id = ?').run(status, who, now.toISOString(), r, page_id);
  else { const doc = jload(client_id); Object.assign(doc.pages.find(x => x.id === page_id), { status, reviewed_by: who, reviewed_at: now.toISOString(), reason: r }); jsave(client_id, doc); }
  return { ok: true, page: { id: page_id, url: p.url, title: p.title, status } };
}

// ---------- Text ----------
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'", rsquo: "'", lsquo: "'", ldquo: '"', rdquo: '"', ndash: '-', mdash: '-' };
export function htmlToText(html) {
  const title = (String(html).match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '').replace(/\s+/g, ' ').trim();
  const body = String(html).replace(/<(head|title|script|style|noscript|nav|footer|header|form|svg|iframe)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article|br)>|<br\s*\/?>/gi, '. ').replace(/<[^>]+>/g, ' ')
    .replace(/&(#?\w+);/g, (m, e) => ENT[e] ?? (e[0] === '#' ? String.fromCharCode(Number(e.slice(1)) || 32) : ' '))
    .replace(/\s+/g, ' ').replace(/(\.\s*){2,}/g, '. ').replace(/^\.\s*/, '').trim();
  return { title: title.replace(/&(#?\w+);/g, (m, e) => ENT[e] ?? ' '), text: body };
}
export function chunk(text, size = 600) {
  // Day 25: drop stray link/nav labels (no end punctuation, under 4 words), e.g. "... events page. Winter appeal".
  const sents = String(text).split(/(?<=[.!?])\s+/).filter(s => s.trim().length > 1 && (/[.!?]$/.test(s.trim()) || s.trim().split(/\s+/).length >= 4)), out = []; let cur = '';
  for (const s of sents) { if (cur && cur.length + s.length > size) { out.push(cur.trim()); cur = ''; } cur += s + ' '; }
  if (cur.trim()) out.push(cur.trim());
  return out.filter(c => c.length >= 40).slice(0, 40);
}

// ---------- Sync ----------
const hostOk = (u, client) => { try { const h = new URL(u).hostname.replace(/^www\./, ''); return client.allowed_domains.some(d => h === d || h.endsWith('.' + d)); } catch { return false; } };
export async function crawlSite(client, { fetchImpl = fetch } = {}) {
  const k = client.knowledge || {}, start = k.start_url;
  if (!start || !hostOk(start, client)) return { error: 'start_url_not_allowed' };
  const paths = (k.allowed_paths?.length ? k.allowed_paths : ['/']), max = Math.min(Number(k.max_pages) || 25, 200);
  const okPath = u => { const p = new URL(u).pathname; return paths.some(x => p.startsWith(x)); };
  const queue = [start], seen = new Set(), pages = [], skipped = [];
  while (queue.length && pages.length < max) {
    const url = queue.shift().split('#')[0]; if (seen.has(url)) continue; seen.add(url);
    if (!hostOk(url, client) || (url !== start && !okPath(url))) { skipped.push(url); continue; }
    let html;
    try { const r = await fetchImpl(url, { redirect: 'follow' }); if (!r.ok || !/html/i.test(r.headers?.get?.('content-type') || 'text/html')) continue; html = await r.text(); } catch { continue; }
    const { title, text } = htmlToText(html);
    if (text.length >= 80) pages.push({ url, title: title || url, text });
    for (const m of html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"'#]+)/gi)) { try { const n = new URL(m[1], url).href; if (!seen.has(n) && /^https?:/.test(n)) queue.push(n); } catch {} }
  }
  return { pages, skipped: [...new Set(skipped)].slice(0, 50) };
}
export function docToPage(name, raw, isHtml, client) {
  // Each doc needs a whitelisted source link on its first line: "url: https://...". Drive/file links are never shown.
  const m = raw.match(/^\s*url:\s*(\S+)\s*\n/i); const url = m?.[1]; if (m) raw = raw.slice(m[0].length);
  if (!url || !hostOk(url, client)) return null;
  const { title, text } = isHtml ? htmlToText(raw) : { title: (raw.match(/^#\s+(.+)$/m)?.[1] || name).trim(), text: raw.replace(/^#+\s*/gm, '').replace(/\s+/g, ' ').trim() };
  return text.length >= 80 ? { url, title, text } : null;
}
export function readFolder(dir, client) {
  // Drive fallback: .md/.txt/.html files in a local folder.
  if (!dir || !existsSync(dir)) return { error: 'folder_not_found' };
  const pages = [], skipped = [];
  for (const f of readdirSync(dir).filter(f => ['.md', '.txt', '.html'].includes(extname(f))).sort()) {
    const p = docToPage(f, readFileSync(join(dir, f), 'utf8'), extname(f) === '.html', client); p ? pages.push(p) : skipped.push(f);
  }
  return { pages, skipped };
}
export async function syncKnowledge(client, { fetchImpl = fetch, now = new Date() } = {}) {
  const src = knowledgeSource(client);
  let got;
  if (src === 'website') got = await crawlSite(client, { fetchImpl });
  else if (src === 'drive') {
    // Real Drive when a service account + folder_id are set; else the local folder stand-in.
    if (loadServiceAccount() && client.knowledge?.folder_id) {
      const d = await readDriveFolder(client, { fetchImpl });
      got = d.error ? d : { pages: [], skipped: [...d.skipped] };
      for (const doc of d.docs || []) { const p = docToPage(doc.name, doc.raw, doc.html, client); p ? got.pages.push(p) : got.skipped.push(doc.name); }
    } else got = client.knowledge?.local_folder ? readFolder(client.knowledge.local_folder, client) : { error: 'drive_not_configured' };
  }
  else return { error: 'source_is_kb' };
  if (got.error) return got;
  const saved = savePages(client.client_id, got.pages, now);
  let vectors_pruned = 0; try { vectors_pruned = pruneVectors(client.client_id); } catch {}
  return { ok: true, source: src, pages: got.pages.length, ...saved, vectors_pruned, skipped: got.skipped || [] };
}

// ---------- Search (BM25) ----------
const STOP = new Set('a an and are as at be but by can could did do does for from get give gave had has have how i if in is it its me my of on or our please so that the their there this to was we what when where which who why will with would you your u im hi hello thanks tell about'.split(' '));
const terms = s => (String(s).toLowerCase().match(/[a-z0-9]+/g) || []).filter(w => w.length > 2 && !STOP.has(w)).map(w => w.replace(/(ies)$/, 'y').replace(/(?<=\w{3})s$/, ''));
export function searchKnowledge(client_id, query, { k1 = 1.4, b = 0.75, limit = 3 } = {}) {
  const docs = approvedChunks(client_id), q = [...new Set(terms(query))];
  if (!docs.length || !q.length) return [];
  const toks = docs.map(d => terms(d.title + ' ' + d.text)), avg = toks.reduce((a, t) => a + t.length, 0) / toks.length;
  const df = Object.fromEntries(q.map(w => [w, toks.filter(t => t.includes(w)).length]));
  return docs.map((d, i) => {
    const tf = w => toks[i].filter(x => x === w).length; let s = 0, matched = 0;
    for (const w of q) { const f = tf(w); if (!f) continue; matched++; const idf = Math.log(1 + (docs.length - df[w] + 0.5) / (df[w] + 0.5)); s += idf * (f * (k1 + 1)) / (f + k1 * (1 - b + b * toks[i].length / avg)); }
    return { ...d, score: s, matched, coverage: matched / q.length };
  }).filter(x => x.matched).sort((a, b2) => b2.score - a.score).slice(0, limit);
}
// Confidence gate: at least 2 query terms (or all of a 1-term query) and half the terms present.
export const confident = (hit, q) => !!hit && hit.coverage >= 0.5 && (hit.matched >= 2 || new Set(terms(q)).size === 1) && hit.score >= 0.3;

// Day 26: softer gate for near-miss date/time questions ("is the kitchen open on sundays?"). Accepted only when the
// question is short and asks about a day/time, the chunk states a day/month/clock time, and at least one NON-time
// content word of the question is on the chunk. The reply is still a verbatim sentence of the approved page, so the
// donor sees what the page actually says (e.g. "every Saturday") rather than a yes/no the page doesn't make.
const TIME_W = new Set('monday tuesday wednesday thursday friday saturday sunday weekend weekday today tomorrow tonight morning afternoon evening open opening close closing hour time date day week month year schedule january february march april may june july august september october november december spring summer autumn fall winter season running run held'.split(' ').map(w => w.replace(/(?<=\w{3})s$/, '')));
const TIME_Q = /\b(mondays?|tuesdays?|wednesdays?|thursdays?|fridays?|saturdays?|sundays?|weekends?|weekdays?|today|tomorrow|tonight|open|opening|hours|what time|when|which day|what day|january|february|march|april|june|july|august|september|october|november|december|this (?:spring|summer|autumn|fall|winter)|which months?|what months?|what season|\d{1,2}(?::\d\d)?\s?(?:am|pm))\b/i;
const TIME_A = /\b(mondays?|tuesdays?|wednesdays?|thursdays?|fridays?|saturdays?|sundays?|weekends?|january|february|march|april|may|june|july|august|september|october|november|december|spring|summer|autumn|winter|\d{1,2}(:\d\d)?\s?(am|pm))\b/i;
// Day 28: month/season questions ("is the winter appeal running in july?") use the same gate, but the chunk must state a
// MONTH (or "from X to Y"-style range); a season word that is only the programme's name ("winter appeal") is not a date.
const MONTH_Q = /\b(january|february|march|april|june|july|august|september|october|november|december|which months?|what months?|what season|this (?:spring|summer|autumn|fall|winter))\b/i;
const MONTH_A = /\b(january|february|march|april|may|june|july|august|september|october|november|december)\b/i;
// Day 28: the date and a non-time content word of the question must sit in the SAME sentence ("shelter" in one
// sentence and "November" in another is not an answer to "is the shelter open in july?").
export const isTimeQ = q => TIME_Q.test(q);
export function dateSentence(text, q) {
  const want = MONTH_Q.test(q) ? MONTH_A : TIME_A, content = [...new Set(terms(q))].filter(w => !TIME_W.has(w));
  return String(text).split(/(?<=[.!?])\s+/).some(s => want.test(s) && (!content.length || terms(s).some(w => content.includes(w))));
}
export function softTimeHit(hit, q) {
  if (!hit || hit.score < 0.3 || String(q).split(/\s+/).length > 10 || !TIME_Q.test(q) || !TIME_A.test(hit.text)) return false;
  if (!dateSentence(hit.text, q)) return false;
  if (MONTH_Q.test(q) && !/\b(mondays?|tuesdays?|wednesdays?|thursdays?|fridays?|saturdays?|sundays?|weekends?|today|tomorrow|open|hours|what time)\b/i.test(q) && !MONTH_A.test(hit.text)) return false;
  const content = [...new Set(terms(q))].filter(w => !TIME_W.has(w)), have = new Set(terms(hit.title + ' ' + hit.text));
  return content.length > 0 && content.some(w => have.has(w)) && content.filter(w => have.has(w)).length / content.length >= 0.5;
}
// Day 28: a day/month question whose best hit is a chunk of the page WITHOUT a date prefers the chunk of the same page that
// states one (the season sentence sits in a later chunk of a long page). Returns the hit to use, or null.
export function timeChunk(hits, q) {
  const best = hits?.[0]; if (!best || !TIME_Q.test(q)) return null;
  if (dateSentence(best.text, q)) return null;
  return hits.find(h => h.page_id === best.page_id && dateSentence(h.text, q)) || null;
}
// Day 27: day/time words a reply mentions must all be on the page sentence, and it must name at least one of them.
const TIME_TOK = /\b(mondays?|tuesdays?|wednesdays?|thursdays?|fridays?|saturdays?|sundays?|weekends?|weekdays?|january|february|march|april|may|june|july|august|september|october|november|december|spring|summer|autumn|winter|\d{1,2}(:\d\d)?\s?(am|pm))\b/gi;
const timeToks = s => new Set((String(s).match(TIME_TOK) || []).map(w => w.toLowerCase().replace(/\s/g, '').replace(/s$/, '')));
// Day 29: months a source sentence covers: every month it names, plus the months inside "November to February" style
// ranges (wrapping the year end). Used so Claude may say "Yes, December is part of it" but never "No" to a covered month.
const MONTHS = 'january february march april may june july august september october november december'.split(' ');
export function monthsCovered(source) {
  const s = String(source).toLowerCase(), out = new Set(MONTHS.filter(m => new RegExp('\\b' + m + '\\b').test(s)));
  const re = new RegExp('\\b(' + MONTHS.join('|') + ')\\s*(?:to|through|until|till|thru|-|–|and)\\s*(?:the\\s+end\\s+of\\s+)?(' + MONTHS.join('|') + ')\\b', 'g');
  for (const m of s.matchAll(re)) { if (m[0].includes(' and ')) continue; let i = MONTHS.indexOf(m[1]); const j = MONTHS.indexOf(m[2]);
    for (let n = 0; n < 12; n++) { out.add(MONTHS[i]); if (i === j) break; i = (i + 1) % 12; } }
  return out;
}
// Day 30: days a source sentence covers: every day it names, "Monday to Friday" style ranges (wrapping the week end),
// "weekdays" = Monday-Friday, "weekend" = Saturday+Sunday; a full Mon-Fri / Sat+Sun span also counts as weekday / weekend.
const DAYS = 'monday tuesday wednesday thursday friday saturday sunday'.split(' ');
export function daysCovered(source) {
  const s = String(source).toLowerCase(), out = new Set(DAYS.filter(d => new RegExp('\\b' + d + 's?\\b').test(s)));
  const re = new RegExp('\\b(' + DAYS.join('|') + ')s?\\s*(?:to|through|until|till|thru|-|–)\\s*(' + DAYS.join('|') + ')s?\\b', 'g');
  for (const m of s.matchAll(re)) { let i = DAYS.indexOf(m[1]); const j = DAYS.indexOf(m[2]);
    for (let n = 0; n < 7; n++) { out.add(DAYS[i]); if (i === j) break; i = (i + 1) % 7; } }
  if (/\bweekdays?\b/.test(s)) DAYS.slice(0, 5).forEach(d => out.add(d));
  if (/\bweekends?\b/.test(s)) ['saturday', 'sunday'].forEach(d => out.add(d));
  if (DAYS.slice(0, 5).every(d => out.has(d))) out.add('weekday');
  if (out.has('saturday') && out.has('sunday')) out.add('weekend');
  return out;
}
const NEG = /^\s*(no\b|nope\b|not\b|unfortunately\b)|\b(not|n't|doesn't|does not|isn't|is not|won't|only)\b/i;
// Day 31: clock times. "9am to 5pm" style ranges in the source; an asked time inside a range counts as covered
// (Claude may say "Yes, 4pm is fine" but never "No"), outside it may only get a "no".
const CLOCK = /(\d{1,2})(?::(\d\d))?\s?(am|pm)/;
const mins = (h, m, ap) => (Number(h) % 12 + (ap === 'pm' ? 12 : 0)) * 60 + Number(m || 0);
// Day 33: each range remembers the days of its own clause ("Monday to Friday from 9am to 5pm and Saturday 10am to 2pm"):
// days named between the previous range and this one (or, if none, right after it until the next range); no days = every day.
// With `day`, only ranges for that day are returned.
export function hoursRanges(source, day = null) {
  const s = String(source).toLowerCase(), re = /(\d{1,2})(?::(\d\d))?\s?(am|pm)\s*(?:to|until|till|through|-|–)\s*(\d{1,2})(?::(\d\d))?\s?(am|pm)/gi;
  const ms = [...s.matchAll(re)], out = [];
  ms.forEach((m, i) => {
    const prevEnd = i ? ms[i - 1].index + ms[i - 1][0].length : 0, nextStart = i + 1 < ms.length ? ms[i + 1].index : s.length;
    let days = daysCovered(s.slice(prevEnd, m.index)); if (!days.size) days = daysCovered(s.slice(m.index + m[0].length, nextStart));
    const r = [mins(m[1], m[2], m[3]), mins(m[4], m[5], m[6])]; Object.defineProperty(r, 'days', { value: days.size ? days : null });
    if (!day || !r.days || r.days.has(day)) out.push(r);
  });
  return out;
}
const askedDay = q => { const m = String(q).toLowerCase().match(/\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday)s?\b/); return m ? m[1] : null; };
export function hoursCovered(source, toks, question = '') {
  const rs = hoursRanges(source, askedDay(question)), out = new Set();
  for (const w of toks) { const m = CLOCK.exec(w); if (!m) continue; const t = mins(m[1], m[2], m[3]);
    if (rs.some(([a, b]) => t >= a && t < b)) out.add(w); }
  return out;
}
export function timeGrounded(reply, source, question = '') {
  const r = timeToks(reply), src = timeToks(source); if (!r.size) return false;
  const covered = new Set([...monthsCovered(source), ...daysCovered(source), ...hoursCovered(source, [...r, ...timeToks(question)], question)]), yes = /^\s*(yes|yeah|yep|sure|absolutely|of course)\b/i.test(reply), no = /^\s*(no|nope)\b/i.test(reply);
  const asked = [...timeToks(question)];
  for (const w of r) {
    if (src.has(w) || covered.has(w)) continue;
    // the asked day/month may be named in a negative reply ("No, it doesn't run in July; it runs November to February")
    if (asked.includes(w) && NEG.test(reply) && !yes) continue;
    return false;
  }
  // must restate at least one day/month that IS on the page
  if (![...r].some(w => src.has(w))) return false;
  const notStated = asked.filter(w => !src.has(w) && !covered.has(w)), inRange = asked.filter(w => !src.has(w) && covered.has(w));
  if (notStated.length && yes) return false; // asked about a day/month the page doesn't state -> never "yes"
  if (inRange.length && !notStated.length && no) return false; // month inside the stated range -> never "no"
  return true;
}
export const timeSentenceTerms = 'runs from until each year monday tuesday wednesday thursday friday saturday sunday weekend january february march april may june july august september october november december spring summer autumn winter';

// Verbatim excerpt: the 1-2 sentences of the chunk that share the most terms with the question.
export function excerpt(chunkText, query, max = 320) {
  const q = new Set(terms(query)), sents = String(chunkText).split(/(?<=[.!?])\s+/);
  const scored = sents.map((s, i) => ({ s, i, n: terms(s).filter(w => q.has(w)).length })).sort((a, b) => b.n - a.n || a.i - b.i);
  const best = scored[0]; if (!best) return '';
  // Day 27: only append the next sentence when it shares a non-time word with the question (no gala line after the
  // kitchen answer). Time words alone ("spring", "saturday") do not count; a heading-only or no-overlap best sentence still gets its next one.
  const anchor = [...q].filter(w => !TIME_W.has(w));
  let out = best.s; const next = sents[best.i + 1];
  if (next && out.length + next.length < max && (best.n === 0 || terms(best.s).length < 3 || terms(next).some(w => anchor.includes(w)))) out += ' ' + next;
  return out.length > max ? out.slice(0, max).replace(/\s+\S*$/, '') + '…' : out;
}

// Day 28: Claude-off answers on a page split into several chunks: pick the 2 best sentences across ALL approved chunks
// of that page (the second must share a non-time word with the question), shown in page order. Verbatim only.
export function pageExcerpt(client_id, page_id, query, max = 320) {
  const chunks = approvedChunks(client_id).filter(c => c.page_id === page_id);
  if (chunks.length < 2) return null;
  const q = new Set(terms(query)), anchor = [...q].filter(w => !TIME_W.has(w));
  const sents = chunks.flatMap(c => String(c.text).split(/(?<=[.!?])\s+/)).map((s, i) => ({ s, i, n: terms(s).filter(w => q.has(w)).length, a: terms(s).filter(w => anchor.includes(w)).length }));
  const ranked = sents.filter(x => x.n > 0).sort((a, b) => b.a - a.a || b.n - a.n || a.i - b.i);
  if (!ranked.length) return null;
  const pick = [ranked[0]], second = ranked.slice(1).find(x => x.a > 0 && x.s !== ranked[0].s);
  if (second && ranked[0].s.length + second.s.length < max) pick.push(second);
  const out = pick.sort((a, b) => a.i - b.i).map(x => x.s).join(' ');
  return out.length > max ? out.slice(0, max).replace(/\s+\S*$/, '') + '…' : out;
}

// ---------- Scheduled re-sync (KNOWLEDGE_SYNC_HOURS, 0/unset = off) ----------
// Re-sync only refreshes pending items: changed pages go back to pending, so nothing new reaches donors unreviewed.
export function startKnowledgeSchedule(getClients, { hours = Number(process.env.KNOWLEDGE_SYNC_HOURS) || 0, sync = syncKnowledge, onResult = () => {} } = {}) {
  if (!(hours > 0)) return null;
  sched = { hours, started_at: new Date().toISOString(), last_run_at: null };
  const run = async () => { sched.last_run_at = new Date().toISOString(); for (const c of Object.values(getClients())) if (knowledgeSource(c) !== 'kb') { try { onResult(c.client_id, await sync(c)); } catch (e) { onResult(c.client_id, { error: String(e.message || e) }); } } };
  const t = setInterval(run, hours * 3600_000); t.unref?.(); t.runNow = run; return t;
}

// ---------- Day 21: last-synced record + schedule status ----------
const metaFile = id => join(DATA(), 'knowledge', `sync-${id}.json`);
export function recordSync(client_id, result, { by = 'aeon', now = new Date() } = {}) {
  if (!/^[\w-]+$/.test(client_id)) return;
  mkdirSync(join(DATA(), 'knowledge'), { recursive: true });
  const rec = { at: now.toISOString(), by: String(by).slice(0, 80), ok: !!result?.ok, error: result?.ok ? null : String(result?.error || 'unknown').slice(0, 120),
    pages: result?.pages ?? 0, added: result?.added ?? 0, changed: result?.changed ?? 0 };
  const f = metaFile(client_id), t = f + '.tmp'; writeFileSync(t, JSON.stringify(rec)); renameSync(t, f); return rec;
}
export function lastSync(client_id) { try { return JSON.parse(readFileSync(metaFile(client_id), 'utf8')); } catch { return null; } }
let sched = { hours: 0, started_at: null, last_run_at: null };
export function scheduleStatus(now = new Date()) {
  if (!(sched.hours > 0)) return { enabled: false, hours: 0, next_at: null, last_run_at: null };
  const ms = sched.hours * 3600_000, base = Date.parse(sched.last_run_at || sched.started_at);
  let next = base + ms; while (next <= now.getTime()) next += ms;
  return { enabled: true, hours: sched.hours, next_at: new Date(next).toISOString(), last_run_at: sched.last_run_at };
}
export function _setSchedule(s) { sched = { hours: 0, started_at: null, last_run_at: null, ...s }; }

// ---------- Day 21: optional embeddings (EMBEDDINGS_URL), BM25 stays the fallback ----------
// OpenAI-compatible: POST {model, input:[...]} -> {data:[{embedding:[...]}, ...]}. Optional EMBEDDINGS_KEY (Bearer),
// EMBEDDINGS_MODEL, EMBEDDINGS_MIN (cosine gate, default 0.75). Chunk vectors cached in memory by text hash.
// Any error/timeout -> null, so the caller keeps the BM25 result. Still only approved chunks.
const vcache = new Map();
async function embed(texts, fetchImpl) {
  const ctrl = new AbortController(), to = setTimeout(() => ctrl.abort(), 5000);
  try {
    const headers = { 'content-type': 'application/json' }; if (process.env.EMBEDDINGS_KEY) headers.authorization = 'Bearer ' + process.env.EMBEDDINGS_KEY;
    const r = await fetchImpl(process.env.EMBEDDINGS_URL, { method: 'POST', signal: ctrl.signal, headers, body: JSON.stringify({ model: process.env.EMBEDDINGS_MODEL || 'text-embedding-3-small', input: texts }) });
    if (!r.ok) return null; const j = await r.json(); const v = (j.data || []).map(d => d.embedding);
    return v.length === texts.length && v.every(e => Array.isArray(e) && e.length) ? v : null;
  } catch { return null; } finally { clearTimeout(to); }
}
const cos = (a, b) => { let d = 0, x = 0, y = 0; for (let i = 0; i < Math.min(a.length, b.length); i++) { d += a[i] * b[i]; x += a[i] * a[i]; y += b[i] * b[i]; } return x && y ? d / Math.sqrt(x * y) : 0; };
export const embeddingsEnabled = () => !!process.env.EMBEDDINGS_URL;
// Day 22: vectors also persisted (kvectors table / JSON doc.vectors), keyed by model + chunk-text hash, so a redeploy
// does not re-embed and only new or changed chunks are sent to the embeddings API. Stale vectors pruned on sync.
const embModel = () => process.env.EMBEDDINGS_MODEL || 'text-embedding-3-small';
const vkey = d => sha(embModel() + '|' + d.title + '|' + d.text);
export const embedStats = { requested: 0 };
function loadVectors(client_id, keys) {
  const out = new Map(); if (!keys.length) return out;
  if (sqlite) { const q = db().prepare('SELECT key, vec FROM kvectors WHERE key = ?'); for (const k of keys) { const r = q.get(k); if (r) try { out.set(k, JSON.parse(r.vec)); } catch {} } }
  else { const v = jload(client_id).vectors || {}; for (const k of keys) if (v[k]) out.set(k, v[k]); }
  return out;
}
function storeVectors(client_id, entries, now = new Date()) {
  if (!entries.length) return;
  if (sqlite) { const d = db(), up = d.prepare('INSERT OR REPLACE INTO kvectors (key, client_id, model, vec, created_at) VALUES (?,?,?,?,?)'); d.exec('BEGIN'); try { for (const [k, v] of entries) up.run(k, client_id, embModel(), JSON.stringify(v), now.toISOString()); d.exec('COMMIT'); } catch (e) { d.exec('ROLLBACK'); throw e; } }
  else { const doc = jload(client_id); doc.vectors = doc.vectors || {}; for (const [k, v] of entries) doc.vectors[k] = v; jsave(client_id, doc); }
}
// Drop vectors whose chunk text no longer exists for this client (any model). Returns number removed.
export function pruneVectors(client_id) {
  const all = sqlite ? db().prepare('SELECT c.text, p.title FROM kchunks c JOIN kpages p ON p.id = c.page_id WHERE c.client_id = ?').all(client_id)
    : (() => { const doc = jload(client_id), t = new Map(doc.pages.map(p => [p.id, p.title])); return doc.chunks.map(c => ({ text: c.text, title: t.get(c.page_id) })); })();
  const live = new Set(all.map(vkey));
  if (sqlite) { const d = db(), rows = d.prepare('SELECT key, model FROM kvectors WHERE client_id = ?').all(client_id); let n = 0; const del = d.prepare('DELETE FROM kvectors WHERE key = ?'); for (const r of rows) if (r.model === embModel() && !live.has(r.key)) { del.run(r.key); n++; } return n; }
  const doc = jload(client_id); if (!doc.vectors) return 0; let n = 0; for (const k of Object.keys(doc.vectors)) if (!live.has(k)) { delete doc.vectors[k]; n++; } if (n) jsave(client_id, doc); return n;
}
export function vectorCount(client_id) { return sqlite ? db().prepare('SELECT COUNT(*) AS n FROM kvectors WHERE client_id = ?').get(client_id).n : Object.keys(jload(client_id).vectors || {}).length; }
export async function semanticSearch(client_id, query, { fetchImpl = fetch, limit = 3 } = {}) {
  if (!embeddingsEnabled()) return null;
  const docs = approvedChunks(client_id); if (!docs.length) return [];
  const notMem = docs.filter(d => !vcache.has(vkey(d)));
  for (const [k, v] of loadVectors(client_id, [...new Set(notMem.map(vkey))])) vcache.set(k, v);
  const missing = docs.filter(d => !vcache.has(vkey(d))).slice(0, 200);
  const texts = [query, ...missing.map(d => d.title + '. ' + d.text)];
  embedStats.requested += missing.length;
  const v = await embed(texts, fetchImpl); if (!v) return null;
  const fresh = missing.map((d, i) => [vkey(d), v[i + 1]]); fresh.forEach(([k, e]) => vcache.set(k, e));
  try { storeVectors(client_id, fresh); } catch {}
  const min = Number(process.env.EMBEDDINGS_MIN) || 0.75;
  return docs.filter(d => vcache.has(vkey(d))).map(d => ({ ...d, score: cos(v[0], vcache.get(vkey(d))), semantic: true }))
    .filter(d => d.score >= min).sort((a, b) => b.score - a.score).slice(0, limit);
}
// Day 23: vector stats for /admin/kb and a re-embed action for when EMBEDDINGS_MODEL changes.
export function vectorStats(client_id) {
  const model = embModel(); let rows;
  if (sqlite) rows = db().prepare('SELECT model, COUNT(*) AS n FROM kvectors WHERE client_id = ? GROUP BY model').all(client_id);
  else { const v = jload(client_id).vectors || {}; rows = Object.keys(v).length ? [{ model: jload(client_id).vectors_model || model, n: Object.keys(v).length }] : []; }
  const current = rows.filter(r => r.model === model).reduce((a, r) => a + r.n, 0), stale = rows.filter(r => r.model !== model).reduce((a, r) => a + r.n, 0);
  return { enabled: embeddingsEnabled(), model, count: current, stale, needs_reembed: embeddingsEnabled() && stale > 0 };
}
export async function reembed(client_id, { fetchImpl = fetch } = {}) {
  if (!embeddingsEnabled()) return { ok: false, error: 'embeddings_not_configured' };
  let removed = 0;
  if (sqlite) removed = db().prepare('DELETE FROM kvectors WHERE client_id = ? AND model != ?').run(client_id, embModel()).changes;
  else { const doc = jload(client_id); if (doc.vectors && doc.vectors_model && doc.vectors_model !== embModel()) { removed = Object.keys(doc.vectors).length; doc.vectors = {}; } doc.vectors_model = embModel(); jsave(client_id, doc); }
  const docs = approvedChunks(client_id); vcache.clear();
  const have = loadVectors(client_id, [...new Set(docs.map(vkey))]);
  const missing = docs.filter(d => !have.has(vkey(d))).slice(0, 500);
  if (missing.length) {
    const v = await embed(missing.map(d => d.title + '. ' + d.text), fetchImpl); if (!v) return { ok: false, error: 'embeddings_unreachable', removed };
    storeVectors(client_id, missing.map((d, i) => [vkey(d), v[i]]));
  }
  return { ok: true, model: embModel(), embedded: missing.length, removed, count: vectorStats(client_id).count };
}
export const _clearEmbeddingCache = () => vcache.clear();
