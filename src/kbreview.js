// Aeon review of KB drafts (behind ADMIN_KEY). Approve = the draft becomes a live KB entry:
//   1. re-validate the answer (same validator as live replies) and the link key,
//   2. build the new config in memory and run QA on it (must stay >= 95% and not drop below today's score),
//   3. check the new entry actually answers the donor question it came from,
//   4. back up the current config to config/clients/backups/<id>-<timestamp>.json, then write the new config.
// If any check fails nothing is written and the draft stays pending. Reject needs a reason.
import { lintKb, loadAllow, isAllowed } from './kblint.js';
import { readFileSync, writeFileSync, readdirSync, mkdirSync, renameSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { clientsDir, validateReply, retrieve, fixTypos, redact } from './engine.js';
import { listDrafts, saveDrafts } from './kbdraft.js';
import { runQa, qaSetFor } from './qa.js';

export const QA_MIN = 95;

function configFile(dir, client_id) {
  for (const f of readdirSync(dir).filter(f => f.endsWith('.json'))) {
    try { if (JSON.parse(readFileSync(join(dir, f), 'utf8')).client_id === client_id) return join(dir, f); } catch {}
  }
  return null;
}

function setDraft(draft_id, patch) {
  const all = listDrafts(); const d = all.find(x => x.draft_id === draft_id); if (!d) return null;
  Object.assign(d, patch); saveDrafts(all); return d;
}

export async function approveDraft(draft_id, { by = 'aeon', dir = clientsDir(), qaSet, now = new Date() } = {}) {
  const d = listDrafts().find(x => x.draft_id === draft_id);
  if (!d) return { error: 'not_found' };
  if (d.status !== 'pending_review') return { error: 'not_pending', status: d.status };
  const file = configFile(dir, d.client_id); if (!file) return { error: 'unknown_client' };
  const raw = readFileSync(file, 'utf8'); const current = JSON.parse(raw);
  if (!current.links[d.entry.link]) return { error: 'unknown_link' };
  const v = validateReply({ text: d.entry.answer, links: [current.links[d.entry.link]] }, current);
  if (!v.ok) return { error: 'answer_not_allowed', reasons: v.errs };

  // Unique KB id; drafts are general-intent entries.
  let id = d.entry.id, n = 2; const ids = new Set(current.kb.map(k => k.id));
  while (ids.has(id)) id = `${d.entry.id}_${n++}`;
  const entry = { id, intent: d.entry.intent || 'general', keywords: d.entry.keywords, answer: d.entry.answer, link: d.entry.link, _source: `${d.draft_id} approved by ${by}` };
  const next = structuredClone(current); next.kb.push(entry);

  const set = qaSet || await qaSetFor(d.client_id);
  const before = await runQa(current, set), after = await runQa(next, set);
  const hit = retrieve(fixTypos(redact(d.source_question)), next);
  const answersSource = hit?.item.id === id;
  const qa = { before: before.pct, after: after.pct, total: after.total, fails: after.fails.slice(0, 10), answers_source_question: answersSource };
  const problems = [];
  if (after.pct < QA_MIN) problems.push(`QA ${after.pct}% is below ${QA_MIN}%`);
  if (after.pct < before.pct) problems.push(`QA dropped from ${before.pct}% to ${after.pct}%`);
  if (!answersSource) problems.push(`the new entry does not answer its own question (matched ${hit?.item.id || 'nothing'}); try more specific keywords`);
  if (problems.length) { setDraft(draft_id, { last_check: { at: now.toISOString(), by, qa, problems } }); return { error: 'qa_failed', problems, qa }; }

  const backup = backupAndWrite(dir, file, raw, d.client_id, next, now);
  const draft = setDraft(draft_id, { status: 'approved', approved_by: by, approved_at: now.toISOString(), kb_id: id, backup, qa });
  return { ok: true, draft, client: next, qa, backup };
}

export function rejectDraft(draft_id, { reason = '', by = 'aeon', now = new Date() } = {}) {
  const r = String(reason).trim().slice(0, 300);
  if (!r) return { error: 'reason_required' };
  const d = listDrafts().find(x => x.draft_id === draft_id);
  if (!d) return { error: 'not_found' };
  if (d.status !== 'pending_review') return { error: 'not_pending', status: d.status };
  return { ok: true, draft: setDraft(draft_id, { status: 'rejected', rejected_by: by, rejected_at: now.toISOString(), reject_reason: redact(r) }) };
}

// ---- Day 8: live KB edit + rollback to a backup ----
const stamp = now => now.toISOString().replace(/[:.]/g, '-');
function backupAndWrite(dir, file, raw, client_id, next, now) {
  const bdir = join(dir, 'backups'); mkdirSync(bdir, { recursive: true });
  let backup = join(bdir, `${client_id}-${stamp(now)}.json`), n = 2;
  while (existsSync(backup)) backup = join(bdir, `${client_id}-${stamp(now)}-${n++}.json`); // never overwrite an older backup
  writeFileSync(backup, raw);
  const tmp = file + '.tmp'; writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n'); renameSync(tmp, file);
  return backup;
}
function loadCurrent(dir, client_id) {
  const file = configFile(dir, client_id); if (!file) return null;
  const raw = readFileSync(file, 'utf8'); return { file, raw, current: JSON.parse(raw) };
}

// Live KB for the admin page (English fields only; Arabic drafts are untouched by edits).
export function listKb(client_id, { dir = clientsDir() } = {}) {
  const l = loadCurrent(dir, client_id); if (!l) return null;
  // Day 24: unreviewed keyword-lint findings per entry, shown inline where reviewers edit keywords.
  const allow = loadAllow(), lint = lintKb(l.current).filter(x => !isAllowed(x, allow));
  const lintFor = id => lint.filter(x => x.entry === id || (x.entries || []).includes(id)).map(x => ({ type: x.type, keyword: x.keyword, warn: !!x.warn, other: x.inside || (x.entries || []).find(e => e !== id) || null }));
  return { kb: l.current.kb.map(k => ({ id: k.id, intent: k.intent, keywords: k.keywords, answer: k.answer, link: k.link, source: k._source || null, edited: k._edited || null, lint: lintFor(k.id) })), lint_total: lint.length,
    links: Object.entries(l.current.links).map(([key, v]) => ({ key, title: v.title })) };
}

// Edit one live entry. Same gate as approve: validator, QA >= 95% and no drop. Nothing written on failure.
export async function editEntry(client_id, kb_id, patch = {}, { by = 'aeon', dir = clientsDir(), qaSet, now = new Date() } = {}) {
  const l = loadCurrent(dir, client_id); if (!l) return { error: 'unknown_client' };
  const { file, raw, current } = l;
  const i = current.kb.findIndex(k => k.id === kb_id); if (i < 0) return { error: 'not_found' };
  const old = current.kb[i], e = { ...old };
  if (patch.answer !== undefined) e.answer = redact(String(patch.answer).trim()).slice(0, 600);
  if (patch.link !== undefined) e.link = String(patch.link);
  if (patch.keywords !== undefined) {
    const kw = (Array.isArray(patch.keywords) ? patch.keywords : String(patch.keywords).split(',')).map(k => String(k).toLowerCase().trim()).filter(Boolean).slice(0, 12);
    e.keywords = [...new Set(kw)];
  }
  if (!e.answer) return { error: 'answer_required' };
  if (!e.keywords.length) return { error: 'keywords_required' };
  // 'portal' is the channel-aware account link; any other key must exist in the whitelisted link library.
  const linkObj = e.link === 'portal' ? current.links.portal_fru : current.links[e.link];
  if (!linkObj) return { error: 'unknown_link', allowed: ['portal', ...Object.keys(current.links)] };
  const v = validateReply({ text: e.answer, links: [linkObj] }, current);
  if (!v.ok) return { error: 'answer_not_allowed', reasons: v.errs };
  if (old.answer === e.answer && old.link === e.link && JSON.stringify(old.keywords) === JSON.stringify(e.keywords)) return { error: 'no_change' };
  e._edited = `${now.toISOString()} by ${String(by).slice(0, 80)}`;
  const next = structuredClone(current); next.kb[i] = e;
  const set = qaSet || await qaSetFor(client_id);
  const before = await runQa(current, set), after = await runQa(next, set);
  const qa = { before: before.pct, after: after.pct, total: after.total, fails: after.fails.slice(0, 10) };
  const problems = [];
  if (after.pct < QA_MIN) problems.push(`QA ${after.pct}% is below ${QA_MIN}%`);
  if (after.pct < before.pct) problems.push(`QA dropped from ${before.pct}% to ${after.pct}%`);
  if (problems.length) return { error: 'qa_failed', problems, qa };
  const backup = backupAndWrite(dir, file, raw, client_id, next, now);
  return { ok: true, entry: e, client: next, qa, backup };
}

// Config backups for one client, newest first. Names only (never full paths) so the API can't be pointed elsewhere.
export function listBackups(client_id, { dir = clientsDir() } = {}) {
  const bdir = join(dir, 'backups');
  let files = []; try { files = readdirSync(bdir); } catch { return []; }
  // Newest first by file time (not by name: a hand-copied backup with a non-timestamp name must not jump the queue).
  return files.filter(f => f.startsWith(client_id + '-') && f.endsWith('.json'))
    .map(name => ({ name, t: statSync(join(bdir, name)).mtimeMs })).sort((a, b) => b.t - a.t || b.name.localeCompare(a.name)).map(({ name, t }) => {
      let kb = null; try { kb = JSON.parse(readFileSync(join(bdir, name), 'utf8')).kb.length; } catch {}
      return { name, saved_at: new Date(t).toISOString(), kb_entries: kb };
    });
}

// One-click rollback: QA must pass on the backup (>= 95%). The current config is backed up first, so a restore can itself be undone.
export async function restoreBackup(client_id, name, { by = 'aeon', dir = clientsDir(), qaSet, now = new Date() } = {}) {
  if (!/^[\w-]+\.json$/.test(String(name)) || !String(name).startsWith(client_id + '-')) return { error: 'bad_name' };
  const l = loadCurrent(dir, client_id); if (!l) return { error: 'unknown_client' };
  let next; try { next = JSON.parse(readFileSync(join(dir, 'backups', name), 'utf8')); } catch { return { error: 'not_found' }; }
  if (next.client_id !== client_id || !Array.isArray(next.kb) || !next.links) return { error: 'bad_backup' };
  const set = qaSet || await qaSetFor(client_id);
  const qa = await runQa(next, set);
  if (qa.pct < QA_MIN) return { error: 'qa_failed', problems: [`QA ${qa.pct}% on that backup is below ${QA_MIN}%`], qa: { after: qa.pct, total: qa.total, fails: qa.fails.slice(0, 10) } };
  const backup = backupAndWrite(dir, l.file, l.raw, client_id, next, now);
  return { ok: true, restored: name, by: String(by).slice(0, 80), client: next, qa: { after: qa.pct, total: qa.total }, backup };
}

export const ADMIN_KB_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>KB draft review</title>
<style>:root{--p:#2A6199;--a:#4FC2A3;--bg:#FAF8F6;--ln:#E6E2DD;--mu:#5C5853}*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,Segoe UI,sans-serif;background:var(--bg);color:#111}
header{background:var(--p);color:#fff;padding:16px}h1{font-size:20px;margin:0}main{max-width:960px;margin:auto;padding:16px}.d{background:#fff;border:1px solid var(--ln);border-radius:12px;padding:14px;margin-bottom:12px;overflow-wrap:anywhere}
.row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}.pill{font-size:12px;border-radius:999px;padding:2px 10px;border:1px solid var(--ln)}.approved{background:#DCF5EC}.rejected{background:#FEE4E2}
.mu{color:var(--mu);font-size:13px}button{background:var(--p);color:#fff;border:0;border-radius:10px;min-height:44px;padding:0 16px;font-weight:600;cursor:pointer}.ghost{background:#fff;color:var(--p);border:1.25px solid var(--p)}
input{min-height:44px;border-radius:10px;border:1px solid var(--ln);padding:0 10px;font:inherit;flex:1;min-width:0}.msg{margin-top:6px;font-size:14px}.empty{text-align:center;color:var(--mu);padding:40px}</style></head>
<body><header><h1>KB drafts: Aeon review</h1><div class="mu" style="color:#fff;opacity:.9">Approving runs QA, backs up the client config, then makes the answer live.</div></header><main>
<form id="k" class="row" style="margin-bottom:12px"><label class="mu" style="flex:1;display:flex;flex-direction:column;gap:4px">Admin token<input id="key" type="password" autocomplete="off"></label><label class="mu" style="display:flex;flex-direction:column;gap:4px;width:140px">Client<select id="cl" style="min-height:44px;border-radius:10px;border:1px solid var(--ln)"><option value="demo">demo</option></select></label><button>Load</button></form><div class="row" style="margin:0 0 12px"><p id="who" class="mu" role="status" style="margin:0"></p><button type="button" id="so" class="ghost" hidden>Sign out</button></div>
<h2>Drafts</h2><div id="list"><p class="empty">Enter the admin key to load drafts.</p></div>
<h2>Live knowledge base</h2><p class="mu">Edits run the same QA gate as approvals and back up the config first.</p><div id="kb"><p class="empty">Enter the admin key to load the knowledge base.</p></div>
<h2>Synced knowledge</h2><p class="mu">Pages from the client's website or Drive folder. Only approved pages are used, and only when the knowledge base has no answer.</p><div class="row" style="margin-bottom:8px"><button type="button" class="ghost" id="ksync">Sync now</button><button type="button" class="ghost" id="kre" hidden>Re-embed</button><span class="mu" id="kmeta" role="status"></span><span class="mu" id="kvec" role="status"></span></div><div id="kn"><p class="empty">Enter the admin key to load synced knowledge.</p></div>
<h2>Config backups</h2><p class="mu">Restore runs QA on the backup first. The current config is backed up before it is replaced, so a restore can be undone.</p><div id="bk"><p class="empty">Enter the admin key to load backups.</p></div>
<h2>QA questions</h2><p class="mu">Add a donor question the bot must keep getting right. It is only added if the bot already passes it; the QA file is backed up first.</p>
<form id="qf" class="d" style="display:flex;flex-direction:column;gap:8px"><label class="mu">Donor message<input name="message" id="qm" maxlength="300" style="width:100%"></label><label class="mu">Or ticket ID (uses the donor's first message)<input name="ticket_id" placeholder="DC-1234567" style="width:100%"></label>
<div class="row"><label class="mu" style="display:flex;flex-direction:column;gap:4px">Expected<select name="type" style="min-height:44px;border-radius:10px;border:1px solid var(--ln)"><option value="answer">answer with link</option><option value="escalate">escalate</option><option value="crisis">crisis</option></select></label>
<label class="mu" style="flex:1;display:flex;flex-direction:column;gap:4px">Link key or category<input name="expect" list="qx" autocomplete="off"></label><datalist id="qx"></datalist></div><button type="submit">Add QA question</button><div class="msg" role="status" id="qmsg"></div></form><div id="qa" class="mu"></div>
<h2>Audit log</h2><p class="mu">Every approve, reject, edit, restore, QA addition and ticket close: who, when, what. Append-only.</p><div id="au"><p class="empty">Enter the admin key to load the audit log.</p></div></main>
<script>
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const K=document.getElementById('key');try{K.value=sessionStorage.getItem('dcb_admin')||''}catch(e){}
const H=()=>({'x-admin-key':K.value,'content-type':'application/json'});
const all=async()=>{await loadCl();load();loadKb();loadKn();loadBk();loadQa();loadAu()};
document.getElementById('k').onsubmit=e=>{e.preventDefault();try{sessionStorage.setItem('dcb_admin',K.value)}catch(e){}all()};
async function load(){const r=await fetch('/admin/api/kb-drafts',{headers:H()});const L=document.getElementById('list');if(r.status!==200){L.innerHTML='<p class="empty">Wrong admin key.</p>';return}
const {drafts}=await r.json();if(!drafts.length){L.innerHTML='<p class="empty">No drafts yet.</p>';return}
L.innerHTML=drafts.map(d=>'<div class="d" data-id="'+esc(d.draft_id)+'"><div class="row"><strong>'+esc(d.draft_id)+'</strong><span class="pill '+esc(d.status)+'">'+esc(d.status)+'</span><span class="mu">'+esc(d.client_id)+' · by '+esc(d.created_by)+'</span></div>'+
'<p><strong>Donor asked:</strong> '+esc(d.source_question)+'</p><p><strong>Answer:</strong> '+esc(d.entry.answer)+'</p><div class="mu">Link: '+esc(d.entry.link)+' · Keywords: '+esc((d.entry.keywords||[]).join(', '))+'</div>'+
'<button type="button" class="ghost uqa" style="margin-top:8px">Use as QA question</button>'+(d.status==='pending_review'?'<div class="row" style="margin-top:10px"><button type="button" class="ap">Approve and go live</button><input class="rs" placeholder="Reason for rejecting" aria-label="Reason for rejecting '+esc(d.draft_id)+'" maxlength="300"><button type="button" class="ghost rj">Reject</button></div>':'')+
(d.qa?'<div class="mu">QA '+d.qa.before+'% → '+d.qa.after+'% ('+d.qa.total+' questions)</div>':'')+(d.reject_reason?'<div class="mu">Rejected: '+esc(d.reject_reason)+'</div>':'')+'<div class="msg" role="status"></div></div>').join('');
L.querySelectorAll('.uqa').forEach(b=>b.onclick=()=>{const q=drafts.find(x=>x.draft_id===b.closest('.d').dataset.id);document.getElementById('qm').value=q.source_question;document.getElementById('qm').focus()});
L.querySelectorAll('.ap').forEach(b=>b.onclick=async()=>{const c=b.closest('.d');b.disabled=true;const j=await (await fetch('/admin/api/kb-drafts/'+c.dataset.id+'/approve',{method:'POST',headers:H()})).json();
c.querySelector('.msg').textContent=j.ok?'Live as '+j.draft.kb_id+'. QA '+j.qa.after+'%. Backup saved.':'Not approved: '+(j.problems||j.reasons||[j.error]).join('; ');if(j.ok)setTimeout(()=>{load();loadAu()},800);else b.disabled=false});
L.querySelectorAll('.rj').forEach(b=>b.onclick=async()=>{const c=b.closest('.d');const reason=c.querySelector('.rs').value.trim();if(!reason){c.querySelector('.msg').textContent='Add a reason first.';return}
const j=await (await fetch('/admin/api/kb-drafts/'+c.dataset.id+'/reject',{method:'POST',headers:H(),body:JSON.stringify({reason})})).json();c.querySelector('.msg').textContent=j.ok?'Rejected.':'Not rejected: '+j.error;if(j.ok)setTimeout(()=>{load();loadAu()},800)})}
const CL=()=>encodeURIComponent(document.getElementById('cl').value.trim()||'demo');
async function loadKb(){const r=await fetch('/admin/api/kb/'+CL(),{headers:H()});const B=document.getElementById('kb');if(r.status!==200){B.innerHTML='<p class="empty">Unknown client.</p>';return}
const {kb,links}=await r.json();const opts=sel=>['portal'].concat(links.map(l=>l.key)).map(k=>'<option'+(k===sel?' selected':'')+'>'+esc(k)+'</option>').join('');
B.innerHTML=kb.map(e=>'<div class="d" data-id="'+esc(e.id)+'"><div class="row"><strong>'+esc(e.id)+'</strong><span class="pill">'+esc(e.intent)+'</span>'+(e.edited?'<span class="mu">edited '+esc(e.edited)+'</span>':'')+'<button type="button" class="ghost ed" style="margin-left:auto">Edit</button></div><p>'+esc(e.answer)+'</p><div class="mu">Link: '+esc(e.link)+' · Keywords: '+esc(e.keywords.join(', '))+'</div>'+((e.lint||[]).length?'<div class="lint mu" style="color:#9a3412">Keyword check: '+e.lint.map(x=>esc('"'+x.keyword+'" '+(x.type==='duplicate'?'also on '+x.other:x.type==='generic_overlap'?'too generic, overlaps '+x.other:'too generic'))).join(' · ')+'</div>':'')+
'<form class="ef" hidden style="display:flex;flex-direction:column;gap:8px;margin-top:8px"><label class="mu">Answer<textarea name="answer" rows="3" maxlength="600" style="width:100%;border-radius:10px;border:1px solid var(--ln);padding:8px;font:inherit">'+esc(e.answer)+'</textarea></label><label class="mu">Link<select name="link" style="min-height:44px;width:100%;border-radius:10px;border:1px solid var(--ln)">'+opts(e.link)+'</select></label><label class="mu">Keywords (comma separated)<input name="keywords" value="'+esc(e.keywords.join(', '))+'" style="width:100%"></label><button type="submit">Save and run QA</button></form><div class="msg" role="status"></div></div>').join('');
B.querySelectorAll('.ed').forEach(b=>b.onclick=()=>{const f=b.closest('.d').querySelector('.ef');f.hidden=!f.hidden;f.style.display=f.hidden?'none':'flex'});B.querySelectorAll('.ef').forEach(f=>{f.style.display='none';f.onsubmit=async e=>{e.preventDefault();const c=f.closest('.d');f.querySelector('button').disabled=true;
const j=await (await fetch('/admin/api/kb/'+CL()+'/'+encodeURIComponent(c.dataset.id)+'/edit',{method:'POST',headers:H(),body:JSON.stringify({answer:f.answer.value,link:f.link.value,keywords:f.keywords.value})})).json();
c.querySelector('.msg').textContent=j.ok?'Saved. QA '+j.qa.before+'% → '+j.qa.after+'%. Backup saved.':'Not saved: '+(j.problems||j.reasons||[j.error]).join('; ');f.querySelector('button').disabled=false;if(j.ok)setTimeout(()=>{loadKb();loadBk();loadAu()},800)}})}
async function loadKn(){const r=await fetch('/admin/api/knowledge/'+CL(),{headers:H()});const B=document.getElementById('kn');if(r.status!==200){B.innerHTML='';return}const j=await r.json();
document.getElementById('kmeta').textContent='Source: '+j.source+(j.start_url?' · '+j.start_url:'')+' · '+j.pages.filter(p=>p.status==='pending').length+' pending · Last synced: '+(j.last_sync?new Date(j.last_sync.at).toLocaleString()+(j.last_sync.ok?'':' (failed: '+j.last_sync.error+')'):'never')+' · Auto-sync: '+(j.schedule&&j.schedule.enabled?'every '+j.schedule.hours+'h, next '+new Date(j.schedule.next_at).toLocaleString():'off');document.getElementById('ksync').hidden=j.source==='kb';const V=j.vectors||{};document.getElementById('kvec').textContent=V.enabled?'Vectors: '+V.count+' ('+V.model+')'+(V.stale?' · '+V.stale+' from an old model, re-embed needed':''):'Vectors: off (BM25 only)';document.getElementById('kre').hidden=!(V.enabled&&j.source!=='kb');
B.innerHTML=j.source==='kb'?'<p class="empty">This client answers from the knowledge base only (knowledge.source = kb).</p>':j.pages.length?j.pages.map(p=>'<div class="d" data-id="'+esc(p.id)+'"><div class="row"><strong>'+esc(p.title)+'</strong><span class="pill '+esc(p.status)+'">'+esc(p.status)+'</span><span class="mu">'+esc(p.chunks)+' chunks</span></div><div class="mu">'+esc(p.url)+'</div><p>'+esc(p.excerpt)+'…</p>'+
(p.status!=='approved'?'<div class="row"><button type="button" class="kap">Approve page</button><input class="krs" placeholder="Reason for rejecting" aria-label="Reason for rejecting '+esc(p.title)+'" maxlength="300"><button type="button" class="ghost krj">Reject</button></div>':'<div class="mu">Approved by '+esc(p.reviewed_by)+'</div>')+'<div class="msg" role="status"></div></div>').join(''):'<p class="empty">Nothing synced yet. Press Sync now.</p>';
const act=async(b,a)=>{const c=b.closest('.d'),reason=(c.querySelector('.krs')||{}).value||'';if(a==='reject'&&!reason.trim()){c.querySelector('.msg').textContent='Add a reason first.';return}b.disabled=true;const j2=await (await fetch('/admin/api/knowledge/'+CL()+'/'+c.dataset.id+'/'+a,{method:'POST',headers:H(),body:JSON.stringify({reason})})).json();c.querySelector('.msg').textContent=j2.ok?(a==='approve'?'Approved. Now used for answers.':'Rejected.'):'Not saved: '+j2.error;setTimeout(()=>{loadKn();loadAu()},700)};
B.querySelectorAll('.kap').forEach(b=>b.onclick=()=>act(b,'approve'));B.querySelectorAll('.krj').forEach(b=>b.onclick=()=>act(b,'reject'))}
document.getElementById('kre').onclick=async()=>{const b=document.getElementById('kre');b.disabled=true;document.getElementById('kvec').textContent='Re-embedding…';const j=await (await fetch('/admin/api/knowledge/'+CL()+'/reembed',{method:'POST',headers:H()})).json();b.disabled=false;document.getElementById('kvec').textContent=j.ok?'Re-embedded '+j.embedded+' chunks, removed '+j.removed+' old vectors.':'Not re-embedded: '+j.error;if(j.ok)setTimeout(()=>{loadKn();loadAu()},800)};
document.getElementById('ksync').onclick=async()=>{const b=document.getElementById('ksync');b.disabled=true;document.getElementById('kmeta').textContent='Syncing…';const j=await (await fetch('/admin/api/knowledge/'+CL()+'/sync',{method:'POST',headers:H()})).json();b.disabled=false;document.getElementById('kmeta').textContent=j.ok?'Synced '+j.pages+' pages: '+j.added+' new, '+j.changed+' changed (pending review).':'Sync failed: '+j.error;setTimeout(()=>{loadKn();loadAu()},700)};
async function loadBk(){const r=await fetch('/admin/api/backups/'+CL(),{headers:H()});const B=document.getElementById('bk');if(r.status!==200){B.innerHTML='';return}const {backups}=await r.json();
B.innerHTML=backups.length?backups.map(b=>'<div class="d row" data-name="'+esc(b.name)+'"><span style="flex:1;min-width:0">'+esc(b.name)+' <span class="mu">· '+esc(b.kb_entries)+' entries</span></span><button type="button" class="ghost rs2">Restore</button><div class="msg" role="status" style="flex-basis:100%"></div></div>').join(''):'<p class="empty">No backups yet.</p>';
B.querySelectorAll('.rs2').forEach(b=>b.onclick=async()=>{const c=b.closest('.d');if(!confirm('Restore '+c.dataset.name+'? The current config is backed up first.'))return;b.disabled=true;
const j=await (await fetch('/admin/api/backups/'+CL()+'/'+encodeURIComponent(c.dataset.name)+'/restore',{method:'POST',headers:H()})).json();c.querySelector('.msg').textContent=j.ok?'Restored. QA '+j.qa.after+'%.':'Not restored: '+(j.problems||[j.error]).join('; ');b.disabled=false;if(j.ok)setTimeout(()=>{loadKb();loadBk();loadAu()},800)})}
async function loadQa(){const r=await fetch('/admin/api/qa/'+CL(),{headers:H()});if(r.status!==200)return;const j=await r.json();
document.getElementById('qx').innerHTML=j.links.concat(j.categories).map(k=>'<option value="'+esc(k)+'">').join('');
document.getElementById('qa').innerHTML=j.questions.length+' questions in the QA set. Latest: '+j.questions.slice(-5).reverse().map(q=>'<div class="d" style="margin:6px 0;padding:8px 12px">'+esc(q[0])+' <span class="pill">'+esc(q[1])+' / '+esc(q[2])+'</span> <button type="button" class="ghost rmq" data-m="'+esc(q[0])+'" aria-label="Remove QA question">Remove</button></div>').join('');
document.querySelectorAll('.rmq').forEach(b=>b.onclick=async()=>{if(!confirm('Remove this QA question? A backup is kept.'))return;b.disabled=true;const j=await (await fetch('/admin/api/qa/'+CL(),{method:'DELETE',headers:H(),body:JSON.stringify({message:b.dataset.m})})).json();document.getElementById('qmsg').textContent=j.ok?'Removed. QA set now has '+j.total+' questions.':'Not removed: '+j.error;loadQa();loadAu()})}
async function loadCl(){const r=await fetch('/admin/api/clients',{headers:H()});if(r.status!==200)return;const {clients,you}=await r.json();const S=document.getElementById('cl'),v=S.value;S.innerHTML=clients.map(c=>'<option value="'+esc(c.client_id)+'">'+esc(c.org_name)+'</option>').join('');if(clients.some(c=>c.client_id===v))S.value=v;S.onchange=()=>{try{sessionStorage.setItem('dcb_client',S.value)}catch(e){}all()};try{const sv=sessionStorage.getItem('dcb_client');if(!clients.some(c=>c.client_id===v)&&sv&&clients.some(c=>c.client_id===sv))S.value=sv}catch(e){}
document.getElementById('who').textContent=you?'Signed in as '+you+'. Your changes are logged under this name.':'Signed in with the shared admin key (actions logged as "aeon" unless a name is given).';document.getElementById('so').hidden=false}
document.getElementById('so').onclick=()=>{try{sessionStorage.removeItem('dcb_admin');sessionStorage.removeItem('dcb_client')}catch(e){}K.value='';document.getElementById('who').textContent='Signed out.';document.getElementById('so').hidden=true;['list','kb','kn','bk','au'].forEach(i=>document.getElementById(i).innerHTML='<p class="empty">Enter your admin token to load.</p>')}
document.getElementById('qf').onsubmit=async e=>{e.preventDefault();const f=e.target,b=f.querySelector('button');b.disabled=true;
const j=await (await fetch('/admin/api/qa/'+CL(),{method:'POST',headers:H(),body:JSON.stringify({message:f.message.value,ticket_id:f.ticket_id.value.trim(),type:f.type.value,expect:f.expect.value.trim()})})).json();b.disabled=false;
document.getElementById('qmsg').textContent=j.ok?'Added. QA set now has '+j.total+' questions.':'Not added: '+[j.error].concat(j.problems||[]).join('; ')+(j.hint?' '+j.hint:'');if(j.ok){f.reset();loadQa();loadAu()}};
async function loadAu(){const r=await fetch('/admin/api/audit?client='+CL(),{headers:H()});const A=document.getElementById('au');if(r.status!==200){A.innerHTML='';return}const {entries}=await r.json();
A.innerHTML=entries.length?entries.map(a=>'<div class="d" style="padding:8px 12px;margin-bottom:6px"><strong>'+esc(a.action)+'</strong> <span class="mu">'+esc(new Date(a.at).toLocaleString())+' · '+esc(a.who)+'</span><br>'+esc(a.target||'')+(a.detail?' <span class="mu">· '+esc(a.detail)+'</span>':'')+'</div>').join(''):'<p class="empty">No changes recorded yet.</p>'}
if(K.value)all()
</script></body></html>`;
