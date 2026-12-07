// "Add to KB" helper: a DCM turns an unanswered donor question into a DRAFT KB entry.
// Drafts are saved to data/kb-pending.json for Aeon review. The engine never reads this file:
// nothing goes live until Aeon copies an approved draft into config/clients/<id>.json.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { redact, validateReply } from './engine.js';

const DATA = () => process.env.DATA_DIR || join(dirname(fileURLToPath(import.meta.url)), '..', 'data');
const FILE = () => join(DATA(), 'kb-pending.json');
const STOP = new Set('a an and are as at be but by can could did do does for from get give gave had has have how i if in is it its me my of on or our please so that the their there this to was we what when where which who why will with would you your u im ive dont cant hi hello thanks thank'.split(' '));

// Suggested keywords: meaningful words from the question (no numbers, no stopwords), max 5.
export function suggestKeywords(text) {
  const words = redact(String(text)).toLowerCase().replace(/\[card removed\]|\[id removed\]/g, ' ').match(/[a-z']{3,}/g) || [];
  return [...new Set(words.map(w => w.replace(/'/g, '')).filter(w => w.length >= 3 && !STOP.has(w)))].slice(0, 5);
}

export function listDrafts(client_id) {
  const all = existsSync(FILE()) ? JSON.parse(readFileSync(FILE(), 'utf8')) : [];
  return client_id ? all.filter(d => d.client_id === client_id) : all;
}

export function saveDrafts(all) { writeFileSync(FILE(), JSON.stringify(all, null, 2)); }

// Returns { draft } or { error }. Link must be a key that already exists in the client's whitelisted link library.
export function createDraft(client, { question = '', answer = '', link = '', keywords, by = 'dcm' }, now = new Date()) {
  const q = redact(String(question).trim()).slice(0, 200);
  const a = redact(String(answer).trim()).slice(0, 600);
  if (!q) return { error: 'question_required' };
  if (!a) return { error: 'answer_required' };
  if (!client.links[link]) return { error: 'unknown_link', allowed: Object.keys(client.links) };
  const v = validateReply({ text: a, links: [client.links[link]] }, client);
  if (!v.ok) return { error: 'answer_not_allowed', reasons: v.errs }; // banned promises, raw URLs, off-whitelist link
  const kw = (Array.isArray(keywords) && keywords.length ? keywords.map(k => String(k).toLowerCase().trim()).filter(Boolean) : suggestKeywords(q)).slice(0, 8);
  if (!kw.length) return { error: 'keywords_required' };
  const draft = {
    draft_id: 'KBD-' + randomBytes(3).toString('hex'), client_id: client.client_id, status: 'pending_review',
    source_question: q, created_by: String(by).slice(0, 80), created_at: now.toISOString(),
    entry: { id: 'draft_' + kw[0].replace(/[^a-z0-9]+/g, '_'), intent: 'general', keywords: kw, answer: a, link },
  };
  const all = listDrafts(); all.push(draft); writeFileSync(FILE(), JSON.stringify(all, null, 2));
  return { draft };
}
