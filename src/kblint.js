// Day 21: KB keyword-overlap lint. Flags keywords made only of generic words (e.g. "my donations") that also sit
// inside another entry's keyword or trigger phrase: these steal matches and caused the Day 19 tax -> history bug.
// Also flags the exact same keyword on two entries. Run: node src/kblint.js  (exit 1 on findings).
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const GENERIC = new Set('a an the my your our me i it this that of for to on in with is are am do does can how what my donation donations gift gifts give giving given money account payment payments pay paid help please want need'.split(' '));
const norm = s => String(s).toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
const has = (hay, k) => (' ' + hay + ' ').includes(' ' + k + ' ');
export const isGeneric = k => { const w = norm(k).split(' ').filter(Boolean); return w.length > 0 && w.every(x => GENERIC.has(x)); };

export function lintKb(client) {
  const out = [], kb = client.kb || [];
  const kws = kb.map(e => ({ id: e.id, k: (e.keywords || []).map(norm).filter(Boolean) }));
  for (const a of kws) for (const k of a.k) for (const b of kws) {
    if (a.id === b.id) continue;
    if (b.k.includes(k) && a.id < b.id) out.push({ client: client.client_id, type: 'duplicate', keyword: k, entries: [a.id, b.id] });
    else if (isGeneric(k) && b.k.some(x => x !== k && has(x, k))) out.push({ client: client.client_id, type: 'generic_overlap', keyword: k, entry: a.id, inside: b.id, example: b.k.find(x => x !== k && has(x, k)) });
  }
  // A generic keyword alone (even without an overlap today) is a future collision: report as a warning.
  for (const a of kws) for (const k of a.k) if (isGeneric(k) && !out.some(f => f.keyword === k && f.entry === a.id)) out.push({ client: client.client_id, type: 'generic_keyword', keyword: k, entry: a.id, warn: true });
  return out;
}
// Day 22: reviewed generic keywords that are the donor's whole question (e.g. "how can i help") live in
// config/qa/kblint-allow.json as {client, entry, keyword, why}. Allowed warnings are dropped; --strict fails on the rest.
export function loadAllow(f = join(dirname(fileURLToPath(import.meta.url)), '..', 'config', 'qa', 'kblint-allow.json')) {
  try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return []; }
}
export const isAllowed = (x, allow) => x.warn && allow.some(a => a.client === x.client && a.entry === x.entry && a.keyword === x.keyword);
export function lintAll(dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'config', 'clients')) {
  const allow = loadAllow();
  return readdirSync(dir).filter(f => f.endsWith('.json')).flatMap(f => lintKb(JSON.parse(readFileSync(join(dir, f), 'utf8')))).filter(x => !isAllowed(x, allow));
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const strict = process.argv.includes('--strict'), f = lintAll(process.argv.slice(2).find(a => !a.startsWith('--'))); for (const x of f) console.log((x.warn ? 'WARN ' : 'FAIL ') + JSON.stringify(x));
  process.exit(f.some(x => !x.warn || strict) ? 1 : 0);
}
