// QA runner shared by `npm test` and the KB approve check. Grades each [message, type, link key | category].
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleMessage } from './engine.js';

export async function runQa(client, set) {
  const fails = [];
  for (const [q, type, key] of set) {
    const r = await handleMessage({ text: q, client, state: {} });
    const got = r.type === 'answer' ? Object.keys(client.links).find(k => client.links[k] === r.links?.[0]) : r.category;
    if (r.type !== type || got !== key) fails.push(`${q} -> ${r.type}/${got} (want ${type}/${key})`);
  }
  const total = set.length, passed = total - fails.length;
  return { total, passed, pct: total ? Math.round(100 * passed / total) : 100, fails };
}

// QA set for a client (Day 8): config/qa/<client_id>.json (dir override: QA_DIR), an array of
// [message, 'answer'|'escalate'|'crisis'|'question', link key | category]. Malformed rows are ignored.
// Fallback for demo only: test/qa-set.js. Any other client without a file gets [] (the approve check
// then only tests that the new entry answers its own question).
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const qaDir = () => process.env.QA_DIR || join(ROOT, 'config', 'qa');
const TYPES = new Set(['answer', 'escalate', 'crisis', 'question']);
export function validQaRows(rows) {
  return Array.isArray(rows) ? rows.filter(r => Array.isArray(r) && r.length === 3 && typeof r[0] === 'string' && r[0].trim() && TYPES.has(r[1]) && (typeof r[2] === 'string' || r[2] === undefined)) : [];
}
export async function qaSetFor(client_id) {
  if (!/^[\w-]+$/.test(String(client_id))) return [];
  const f = join(qaDir(), `${client_id}.json`);
  if (existsSync(f)) { try { return validQaRows(JSON.parse(readFileSync(f, 'utf8'))); } catch { return []; } }
  const g = join(process.env.DATA_DIR || join(ROOT, 'data'), 'qa', `${client_id}.json`); // setup wizard starter QA
  if (existsSync(g)) { try { return validQaRows(JSON.parse(readFileSync(g, 'utf8'))); } catch { return []; } }
  if (client_id !== 'demo') return [];
  try { return (await import('../test/qa-set.js')).QA; } catch { return []; }
}
