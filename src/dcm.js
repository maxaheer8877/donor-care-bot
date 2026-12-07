// Donor Care Manager ticket view: password-protected (HTTP Basic, user "dcm", password DCM_PASSWORD).
// Disabled (503) when DCM_PASSWORD is not set, so it is never open by accident.
import { sessionUser, legacyAuth, loadUsers } from './auth.js';
import { timingSafeEqual } from 'node:crypto';
import { loadTickets, closeTicket, addNote, assignTicket } from './tickets.js';
import { unansweredQuestions } from './report.js';
import { loadClients } from './engine.js';
import { createDraft, listDrafts, suggestKeywords } from './kbdraft.js';
import { audit } from './audit.js';

const clients = loadClients();
export const registerDcmClient = c => { clients[c.client_id] = c; };

export function dcmAuth(req, password = process.env.DCM_PASSWORD) {
  const su = sessionUser(req); // Day 17: signed-in admin or manager (managers are locked to their client)
  if (su) { req.dcmUser = su.name || su.email; if (su.role === 'manager') req.dcmClient = su.client; return 'ok'; }
  if (!legacyAuth()) return loadUsers().length ? 'login' : 'disabled';
  if (!password) return loadUsers().length ? 'login' : 'disabled';
  const m = /^Basic (.+)$/.exec(req.headers.authorization || '');
  if (!m) return 'denied';
  const [user = '', pass = ''] = Buffer.from(m[1], 'base64').toString().split(/:(.*)/s);
  const a = Buffer.from(pass), b = Buffer.from(password);
  if (!(a.length === b.length && timingSafeEqual(a, b))) return 'denied';
  req.dcmUser = user.trim().slice(0, 80) || 'dcm';
  return 'ok';
}

// filters: { client, category, q (matches email or name, case-insensitive) }
export function openTickets(client_id, now = new Date(), { category, q } = {}) {
  const needle = String(q || '').trim().toLowerCase();
  return loadTickets()
    .filter(t => t.status !== 'closed' && (!client_id || t.client_id === client_id))
    .filter(t => !category || t.category === category)
    .filter(t => !needle || (t.email || '').toLowerCase().includes(needle) || (t.name || '').toLowerCase().includes(needle))
    .map(t => ({ id: t.id, client_id: t.client_id, category: t.category, priority: t.priority, name: t.name, email: t.email,
      summary: t.summary, created_at: t.created_at, due_at: t.due_at, assignee: t.assignee, breached: t.breached,
      overdue: Date.parse(t.due_at) < now.getTime(), transcript: t.transcript, notes: t.notes || [],
      csat: t.csat ? { resolved: t.csat.resolved, at: t.csat.at, reply: t.csat.reply } : null, reopened_at: t.reopened_at || null }))
    .sort((a, b) => ({ urgent: 0, high: 1, medium: 2 }[a.priority] ?? 3) - ({ urgent: 0, high: 1, medium: 2 }[b.priority] ?? 3) || a.due_at.localeCompare(b.due_at));
}

async function readBody(req) {
  let s = ''; for await (const c of req) { s += c; if (s.length > 5000) throw new Error('too_large'); }
  try { return s ? JSON.parse(s) : {}; } catch { return {}; }
}

export async function dcmRoute(req, res, url) {
  if (!url.pathname.startsWith('/dcm')) return false;
  const auth = dcmAuth(req);
  if (auth === 'disabled') { res.writeHead(503, { 'content-type': 'text/plain' }); res.end('DCM view is off. Set DCM_PASSWORD to enable it.'); return true; }
  if (auth === 'login') { if (url.pathname.startsWith('/dcm/api')) { res.writeHead(401, { 'content-type': 'application/json' }); res.end('{"error":"signed_out"}'); } else { res.writeHead(302, { location: '/login?next=' + encodeURIComponent(url.pathname) }); res.end(); } return true; }
  if (req.dcmClient) url.searchParams.set('client', req.dcmClient); // managers: own client only
  if (auth !== 'ok') { res.writeHead(401, { 'www-authenticate': 'Basic realm="Donor Care", charset="UTF-8"', 'content-type': 'text/plain' }); res.end('Password required'); return true; }
  const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); return true; };
  const sp = url.searchParams, filt = { category: sp.get('category') || '', q: sp.get('q') || '' };
  if (req.method === 'GET' && url.pathname === '/dcm/api/tickets') {
    const all = openTickets(sp.get('client'));
    return send(200, { me: req.dcmUser, tickets: openTickets(sp.get('client'), new Date(), filt), categories: [...new Set(all.map(t => t.category))].sort(), csat: csatSummary(sp.get('client')) });
  }
  if (req.method === 'GET' && url.pathname === '/dcm/api/tickets.csv') {
    res.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'cache-control': 'no-store', 'content-disposition': 'attachment; filename="open-tickets.csv"' });
    res.end(toCsv(openTickets(sp.get('client'), new Date(), filt))); return true;
  }
  if (req.method === 'GET' && url.pathname === '/dcm/api/unanswered') {
    return send(200, { questions: unansweredQuestions(sp.get('client') || undefined).map(q => ({ ...q, keywords: suggestKeywords(q.text) })) });
  }
  // "Add to KB": draft only, saved for Aeon review. Never live until approved and copied into the client config.
  if (req.method === 'GET' && url.pathname === '/dcm/api/kb-drafts') {
    const cid = sp.get('client') || Object.keys(clients)[0];
    const cl = clients[cid];
    return send(200, { drafts: listDrafts(sp.get('client') || undefined), links: cl ? Object.entries(cl.links).map(([key, l]) => ({ key, title: l.title })) : [] });
  }
  if (req.method === 'POST' && url.pathname === '/dcm/api/kb-draft') {
    const b = await readBody(req);
    const cl = clients[req.dcmClient || b.client_id || Object.keys(clients)[0]]; if (!cl) return send(404, { error: 'unknown_client' });
    const r = createDraft(cl, { ...b, by: req.dcmUser });
    return r.error ? send(400, r) : send(200, { ok: true, draft: r.draft });
  }
  const tid = url.pathname.match(/^\/dcm\/api\/(?:close|note|assign)\/(DC-\d+)$/); // Day 17: managers act on their client's tickets only
  if (tid && req.dcmClient && !loadTickets().some(t => t.id === tid[1] && t.client_id === req.dcmClient)) return send(404, { error: 'not_found' });
  const c = url.pathname.match(/^\/dcm\/api\/close\/(DC-\d+)$/);
  if (req.method === 'POST' && c) {
    const t = closeTicket(c[1]); if (!t) return send(404, { error: 'not_found' });
    audit({ who: req.dcmUser, action: 'ticket_close', client: t.client_id, target: t.id, detail: `${t.category}, closed in /dcm` });
    return send(200, { ok: true });
  }
  const n = url.pathname.match(/^\/dcm\/api\/note\/(DC-\d+)$/);
  if (req.method === 'POST' && n) {
    const b = await readBody(req);
    if (!String(b.text || '').trim()) return send(400, { error: 'empty' });
    const t = addNote(n[1], { by: req.dcmUser, text: b.text }); return t ? send(200, { ok: true, notes: t.notes }) : send(404, { error: 'not_found' });
  }
  const a = url.pathname.match(/^\/dcm\/api\/assign\/(DC-\d+)$/);
  if (req.method === 'POST' && a) {
    const t = assignTicket(a[1], req.dcmUser); return t ? send(200, { ok: true, assignee: t.assignee }) : send(404, { error: 'not_found' });
  }
  if (req.method === 'GET' && (url.pathname === '/dcm' || url.pathname === '/dcm/')) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'DENY' }); res.end(PAGE); return true;
  }
  return send(404, { error: 'not_found' });
}

// Donor "was this resolved?" replies across all tickets (open and closed) in the last `days` days.
export function csatSummary(client_id, { now = new Date(), days = 30, tickets } = {}) {
  const since = now.getTime() - days * 864e5;
  const rows = (tickets || loadTickets()).filter(t => t.csat && (!client_id || t.client_id === client_id) && Date.parse(t.csat.at) >= since);
  const yes = rows.filter(t => t.csat.resolved).length;
  return { days, replies: rows.length, resolved: yes, not_resolved: rows.length - yes, resolved_pct: rows.length ? Math.round(100 * yes / rows.length) : null };
}

// CSV for spreadsheets. Cells starting with = + - @ are prefixed with ' so Excel/Sheets never run them as formulas.
const CSV_COLS = ['id', 'client_id', 'priority', 'category', 'name', 'email', 'summary', 'created_at', 'due_at', 'overdue', 'assignee', 'csat'];
export function csvCell(v) {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
export function toCsv(tickets) {
  return '\uFEFF' + [CSV_COLS.join(','), ...tickets.map(t => CSV_COLS.map(k => csvCell(k === 'csat' ? (t.csat ? (t.csat.resolved ? 'resolved' : 'not resolved (reopened)') : '') : t[k])).join(','))].join('\r\n') + '\r\n';
}

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Donor Care tickets</title>
<style>:root{--p:#2A6199;--a:#4FC2A3;--bg:#FAF8F6;--ln:#E6E2DD;--mu:#5C5853}*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,Segoe UI,sans-serif;background:var(--bg);color:#111}
header{background:var(--p);color:#fff;padding:16px}h1{font-size:20px;margin:0}h2{font-size:16px;margin:24px 0 8px}main{max-width:960px;margin:auto;padding:16px}.t{background:#fff;border:1px solid var(--ln);border-radius:12px;padding:14px;margin-bottom:12px}
.row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}.pill{font-size:12px;border-radius:999px;padding:2px 10px;border:1px solid var(--ln)}.urgent{background:#B42318;color:#fff;border:0}.high{background:#FDEBD2}.od{background:#FEE4E2;color:#B42318}
.sum{margin:8px 0;line-height:1.5}.mu{color:var(--mu);font-size:13px}button{background:var(--p);color:#fff;border:0;border-radius:10px;min-height:44px;padding:0 16px;font-weight:600;cursor:pointer}.close{margin-left:auto}.ghost{background:#fff;color:var(--p);border:1.25px solid var(--p)}
details{margin-top:6px}pre{white-space:pre-wrap;font:13px/1.5 system-ui;background:var(--bg);padding:8px;border-radius:8px}.empty{text-align:center;color:var(--mu);padding:40px}
.notes{margin-top:8px}.note{font-size:13px;background:var(--bg);border-radius:8px;padding:6px 8px;margin:4px 0;overflow-wrap:anywhere}.nf{display:flex;gap:8px;margin-top:6px}.nf input{flex:1;min-width:0;min-height:44px;border-radius:10px;border:1px solid var(--ln);padding:0 10px}
.uq{background:#fff;border:1px solid var(--ln);border-radius:12px;padding:10px 14px;margin-bottom:8px;overflow-wrap:anywhere}
.kf{display:flex;flex-direction:column;gap:8px;margin-top:8px}.kf[hidden]{display:none}.kf label{display:flex;flex-direction:column;gap:4px}.kf textarea,.kf input,.kf select{min-height:44px;border-radius:10px;border:1px solid var(--ln);padding:8px 10px;font:inherit;width:100%}.kbd{margin-top:6px}</style></head>
<body><header><h1>Open donor care tickets</h1><div class="mu" style="color:#fff;opacity:.9">Verify identity via the email on file before acting. The bot never takes account actions.</div></header><main><form id="f" class="row" style="margin-bottom:12px" role="search"><label class="mu">Category <select id="cat" name="category" style="min-height:44px;border-radius:10px;border:1px solid var(--ln);padding:0 8px"><option value="">All</option></select></label>
<label class="mu" style="flex:1;min-width:180px">Search email or name <input id="q" name="q" type="search" style="width:100%;min-height:44px;border-radius:10px;border:1px solid var(--ln);padding:0 10px"></label>
<a id="csv" href="/dcm/api/tickets.csv" style="min-height:44px;display:inline-flex;align-items:center;padding:0 16px;border:1.25px solid var(--p);border-radius:10px;color:var(--p);font-weight:600;text-decoration:none">Export CSV</a></form>
<p id="cs" class="mu" role="status"></p><div id="list"><p class="empty">Loading…</p></div>
<h2>Questions the bot couldn't answer</h2><p class="mu">Donor messages with no KB match (card numbers removed). Add the common ones to the knowledge base.</p><div id="uq"><p class="empty">Loading…</p></div>
<h2>KB drafts waiting for Aeon review</h2><p class="mu">Drafts are never shown to donors until Aeon approves them and adds them to the knowledge base.</p><div id="kd"><p class="empty">Loading…</p></div></main>
<script>
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const C=document.getElementById('cat'),Qs=document.getElementById('q');
function qs(){const p=new URLSearchParams(location.search);if(C.value)p.set('category',C.value);else p.delete('category');if(Qs.value.trim())p.set('q',Qs.value.trim());else p.delete('q');const s=p.toString();return s?'?'+s:''}
let tm;C.onchange=()=>load();Qs.oninput=()=>{clearTimeout(tm);tm=setTimeout(load,250)};document.getElementById('f').onsubmit=e=>{e.preventDefault();load()};
const post=(u,b)=>fetch(u,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b||{})});
async function load(){const s=qs();document.getElementById('csv').href='/dcm/api/tickets.csv'+s;const r=await fetch('/dcm/api/tickets'+s);const {tickets,categories,me,csat}=await r.json();const L=document.getElementById('list');document.getElementById('cs').textContent=csat&&csat.replies?'Donor replies, last '+csat.days+' days: '+csat.resolved_pct+'% said resolved ('+csat.replies+' '+(csat.replies===1?'reply':'replies')+', '+csat.not_resolved+' reopened)':'No donor "was this resolved?" replies in the last 30 days yet.';
const cur=C.value;C.innerHTML='<option value="">All</option>'+(categories||[]).map(c=>'<option'+(c===cur?' selected':'')+'>'+esc(c)+'</option>').join('');
if(!tickets.length){L.innerHTML='<p class="empty">No open tickets'+(s?' match these filters':'')+'.</p>';return}
L.innerHTML=tickets.map(t=>'<div class="t" data-id="'+esc(t.id)+'"><div class="row"><strong>'+esc(t.id)+'</strong><span class="pill '+esc(t.priority)+'">'+esc(t.priority)+'</span><span class="pill">'+esc(t.category)+'</span>'+(t.overdue?'<span class="pill od">overdue</span>':'')+(t.csat&&!t.csat.resolved?'<span class="pill od csat" title="'+esc(t.csat.reply||'')+'">donor says not resolved</span>':'')+'<button type="button" class="close">Close</button></div>'+
'<div class="sum">'+esc(t.summary)+'</div><div class="mu">'+esc(t.name||'(no name)')+' · '+esc(t.email)+' · due '+esc(new Date(t.due_at).toLocaleString())+' · <span class="asg">'+esc(t.assignee)+'</span> '+(t.assignee===me?'':'<button type="button" class="ghost assign">Assign to me</button>')+'</div>'+
'<details><summary class="mu">Transcript</summary><pre>'+esc((t.transcript||[]).map(m=>m.role+': '+m.text).join('\\n'))+'</pre></details>'+
'<div class="notes"><div class="mu">Internal notes (never shown to the donor)</div>'+(t.notes||[]).map(n=>'<div class="note"><strong>'+esc(n.by)+'</strong> · '+esc(new Date(n.at).toLocaleString())+'<br>'+esc(n.text)+'</div>').join('')+
'<form class="nf"><input name="note" placeholder="Add a note" aria-label="Add a note to '+esc(t.id)+'" maxlength="1000"><button type="submit" class="ghost">Add note</button></form></div></div>').join('');
L.querySelectorAll('.t .close').forEach(b=>b.onclick=async()=>{const id=b.closest('.t').dataset.id;if(!confirm('Close '+id+'? The donor gets a "was this resolved?" email.'))return;b.disabled=true;await post('/dcm/api/close/'+id);load()});
L.querySelectorAll('.t .assign').forEach(b=>b.onclick=async()=>{b.disabled=true;await post('/dcm/api/assign/'+b.closest('.t').dataset.id);load()});
L.querySelectorAll('.t .nf').forEach(f=>f.onsubmit=async e=>{e.preventDefault();const v=f.note.value.trim();if(!v)return;await post('/dcm/api/note/'+f.closest('.t').dataset.id,{text:v});load()})}
let LINKS=[];const CLI=new URLSearchParams(location.search).get('client')||'';const cq=CLI?'?client='+encodeURIComponent(CLI):'';
async function loadUq(){const [r,k]=await Promise.all([fetch('/dcm/api/unanswered'+cq),fetch('/dcm/api/kb-drafts'+cq)]);const {questions}=await r.json();const kd=await k.json();LINKS=kd.links||[];const U=document.getElementById('uq');
U.innerHTML=questions.length?questions.map((q,i)=>'<div class="uq" data-i="'+i+'"><span class="qt">'+esc(q.text)+'</span> <span class="mu">· asked '+q.count+'× · last '+esc(new Date(q.last_at).toLocaleDateString())+'</span> <button type="button" class="ghost kbd">Draft KB entry</button>'+
'<form class="kf" hidden><label class="mu">Approved answer (no promises, no web addresses)<textarea name="answer" rows="2" maxlength="600" required></textarea></label><label class="mu">Link button<select name="link">'+LINKS.map(l=>'<option value="'+esc(l.key)+'">'+esc(l.title)+'</option>').join('')+'</select></label><label class="mu">Keywords (comma separated)<input name="keywords" value="'+esc((q.keywords||[]).join(', '))+'"></label><button type="submit">Save draft for Aeon review</button><div class="mu kmsg" role="status"></div></form></div>').join(''):'<p class="empty">Nothing unanswered in the last 30 days.</p>';
U.querySelectorAll('.kbd').forEach(b=>b.onclick=()=>{const f=b.parentNode.querySelector('.kf');f.hidden=!f.hidden;if(!f.hidden)f.answer.focus()});
U.querySelectorAll('.kf').forEach(f=>f.onsubmit=async e=>{e.preventDefault();const q=f.closest('.uq').querySelector('.qt').textContent;const r=await post('/dcm/api/kb-draft',{client_id:CLI||undefined,question:q,answer:f.answer.value,link:f.link.value,keywords:f.keywords.value.split(',').map(s=>s.trim()).filter(Boolean)});const j=await r.json();
f.querySelector('.kmsg').textContent=j.ok?'Saved as '+j.draft.draft_id+' for Aeon review. Not live yet.':'Not saved: '+(j.reasons||[j.error]).join(', ');if(j.ok){f.querySelector('button').disabled=true;loadDrafts()}})}
async function loadDrafts(){const {drafts}=await (await fetch('/dcm/api/kb-drafts'+cq)).json();document.getElementById('kd').innerHTML=drafts.length?drafts.map(d=>'<div class="uq"><strong>'+esc(d.draft_id)+'</strong> <span class="pill">'+esc(d.status)+'</span><br>'+esc(d.source_question)+'<div class="mu">'+esc(d.entry.answer)+' · link: '+esc(d.entry.link)+' · by '+esc(d.created_by)+'</div></div>').join(''):'<p class="empty">No drafts waiting.</p>'}
load();loadUq();loadDrafts();
</script></body></html>`;
