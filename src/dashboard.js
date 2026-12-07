// Usage dashboard (Day 16): summary, donor contacts, peak hours, regions, pending DCM items, date filters,
// plus per-client settings: daily-report recipients and the Donor Care reps the bot alerts.
// Settings live in DATA_DIR/settings/<client>.json (the data volume), so they survive deploys and need no config edit.
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadTickets, sendEmail } from './tickets.js';

const DATA = () => process.env.DATA_DIR || join(dirname(fileURLToPath(import.meta.url)), '..', 'data');
const EMAIL = /^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$/;

// ---------- Settings ----------
const sfile = id => join(DATA(), 'settings', `${id}.json`);
export function getSettings(client_id) {
  const def = { report_emails: [], rep_emails: [], report_hour: 8, last_report_date: null };
  if (!/^[\w-]+$/.test(client_id) || !existsSync(sfile(client_id))) return def;
  try { return { ...def, ...JSON.parse(readFileSync(sfile(client_id), 'utf8')) }; } catch { return def; }
}
function cleanList(v) {
  const list = (Array.isArray(v) ? v : String(v || '').split(/[\s,;]+/)).map(e => String(e).trim().toLowerCase()).filter(Boolean);
  const bad = list.filter(e => !EMAIL.test(e));
  return { list: [...new Set(list)].slice(0, 20), bad };
}
export function saveSettings(client_id, input = {}) {
  const cur = getSettings(client_id), next = { ...cur };
  for (const k of ['report_emails', 'rep_emails']) if (k in input) {
    const { list, bad } = cleanList(input[k]); if (bad.length) return { error: 'invalid_email', field: k, bad };
    next[k] = list;
  }
  if (input.contacts && typeof input.contacts === 'object') {
    const c = {}, bad = [];
    for (const k of ['dcm_email', 'backup_email']) { const v = String(input.contacts[k] || '').trim().toLowerCase(); if (v && !EMAIL.test(v)) bad.push(v); else if (v) c[k] = v; }
    for (const k of ['dcm_name', 'backup_name']) { const v = String(input.contacts[k] || '').replace(/[<>]/g, '').trim().slice(0, 60); if (v) c[k] = v; }
    if (bad.length) return { error: 'invalid_email', field: 'contacts', bad };
    if (c.dcm_email && c.dcm_email === c.backup_email) return { error: 'same_contact', field: 'contacts', bad: [c.dcm_email] };
    next.contacts = c;
  }
  if (input.knowledge && typeof input.knowledge === 'object') {
    const k = input.knowledge, src = String(k.source || '');
    if (src === 'config' || src === '') delete next.knowledge;
    else if (src === 'kb') next.knowledge = { source: 'kb' };
    else if (src === 'drive') {
      const id = String(k.folder_id || '').trim().replace(/^.*\/folders\/([\w-]+).*$/, '$1'); // accept a pasted folder link
      if (!/^[\w-]{10,}$/.test(id)) return { error: 'invalid_folder', field: 'knowledge', bad: [String(k.folder_id || '')] };
      next.knowledge = { source: 'drive', folder_id: id, ...(k.local_folder ? { local_folder: String(k.local_folder) } : {}) };
    } else if (src === 'website') {
      let u; try { u = new URL(String(k.start_url || '')); } catch {}
      if (!u || u.protocol !== 'https:' && !/^(127\.0\.0\.1|localhost)$/.test(u?.hostname || '')) return { error: 'invalid_url', field: 'knowledge', bad: [String(k.start_url || '')] };
      next.knowledge = { source: 'website', start_url: u.href, allowed_paths: ['/'], max_pages: 25 };
    } else return { error: 'invalid_source', field: 'knowledge', bad: [src] };
  }
  if ('report_hour' in input) {
    const h = Number(input.report_hour); if (!Number.isInteger(h) || h < 0 || h > 23) return { error: 'invalid_hour' };
    next.report_hour = h;
  }
  mkdirSync(join(DATA(), 'settings'), { recursive: true });
  const f = sfile(client_id), tmp = f + '.tmp'; writeFileSync(tmp, JSON.stringify(next, null, 2)); renameSync(tmp, f);
  return { ok: true, settings: next };
}
// Who the bot alerts for a new ticket / crisis: reps from the dashboard if set, else the config DCM email.
export function repEmails(client) {
  const reps = getSettings(client.client_id).rep_emails;
  return reps.length ? reps : [client.dcm.email];
}

// ---------- Region ----------
// Railway has no geo-IP header, so the widget sends the browser time zone (e.g. "America/New_York").
// A CDN country header (cf-ipcountry etc.) is used when present. No IP addresses are stored.
export function regionOf(headers = {}, tz = '') {
  const cc = headers['cf-ipcountry'] || headers['x-vercel-ip-country'] || headers['x-country-code'];
  if (cc && /^[A-Z]{2}$/.test(cc) && cc !== 'XX') return cc;
  const z = String(tz || '');
  if (!/^[A-Za-z_]+\/[A-Za-z_\/-]+$/.test(z)) return null;
  const [area, ...rest] = z.split('/');
  return `${area} · ${rest.join('/').replace(/_/g, ' ')}`.slice(0, 60);
}

// ---------- Data ----------
function chatRows() {
  const f = join(DATA(), 'chat-log.jsonl'); if (!existsSync(f)) return [];
  const out = []; for (const l of readFileSync(f, 'utf8').split('\n')) { if (!l) continue; try { out.push(JSON.parse(l)); } catch {} }
  return out;
}
function localParts(iso, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(iso)).map(x => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) % 24 };
}
export const localDay = (d, tz) => localParts(d.toISOString(), tz).day;

// from/to are YYYY-MM-DD in the client's time zone (inclusive). Default: last 7 days.
export function dashboard(client, { from, to, now = new Date(), rows = chatRows(), tickets = loadTickets() } = {}) {
  const tz = client.timezone || 'UTC';
  const today = localDay(now, tz);
  to = /^\d{4}-\d{2}-\d{2}$/.test(to || '') ? to : today;
  from = /^\d{4}-\d{2}-\d{2}$/.test(from || '') ? from : localDay(new Date(now - 6 * 864e5), tz);
  if (from > to) [from, to] = [to, from];
  const inRange = iso => { const d = localParts(iso, tz).day; return d >= from && d <= to; };
  const r = rows.filter(x => x.client === client.client_id && x.at && inRange(x.at));
  const chats = r.filter(x => ['answer', 'question', 'escalate', 'crisis'].includes(x.type));
  const sessions = new Map(); // sid -> first row
  for (const x of chats) if (!sessions.has(x.sid)) sessions.set(x.sid, x);
  const escalated = new Set(r.filter(x => ['ticket', 'escalate', 'crisis'].includes(x.type)).map(x => x.sid));

  const hours = Array(24).fill(0), days = {}, regions = {};
  for (let d = new Date(from + 'T12:00:00Z'); d.toISOString().slice(0, 10) <= to; d = new Date(d.getTime() + 864e5)) days[d.toISOString().slice(0, 10)] = 0;
  for (const x of sessions.values()) {
    const p = localParts(x.at, tz); hours[p.hour]++; if (p.day in days) days[p.day]++;
    const reg = x.region || 'Unknown'; regions[reg] = (regions[reg] || 0) + 1;
  }
  const ct = tickets.filter(t => t.client_id === client.client_id);
  const contacts = ct.filter(t => inRange(t.created_at)).sort((a, b) => b.created_at.localeCompare(a.created_at))
    .map(t => ({ id: t.id, email: t.email, name: t.name, at: t.created_at, category: t.category, priority: t.priority, status: t.status }));
  const pending = ct.filter(t => t.status !== 'closed').sort((a, b) => a.due_at.localeCompare(b.due_at))
    .map(t => ({ id: t.id, email: t.email, category: t.category, priority: t.priority, due_at: t.due_at, overdue: Date.parse(t.due_at) < now.getTime(), assignee: t.assignee, created_at: t.created_at }));
  const csat = r.filter(x => x.type === 'csat');
  const peak = hours.indexOf(Math.max(...hours));
  return {
    client_id: client.client_id, org_name: client.org_name, timezone: tz, from, to,
    summary: {
      conversations: sessions.size,
      messages: chats.length,
      resolved_by_bot_pct: sessions.size ? Math.round(100 * [...sessions.keys()].filter(s => !escalated.has(s)).length / sessions.size) : null,
      tickets: contacts.length,
      unique_donors: new Set(contacts.map(c => String(c.email).toLowerCase())).size,
      pending: pending.length, overdue: pending.filter(p => p.overdue).length,
      peak_hour: sessions.size ? peak : null,
      csat_resolved_pct: csat.length ? Math.round(100 * csat.filter(x => x.resolved).length / csat.length) : null,
    },
    hours, days: Object.entries(days).map(([day, n]) => ({ day, n })),
    regions: Object.entries(regions).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([region, n]) => ({ region, n })),
    contacts, pending,
  };
}

// ---------- Daily report email ----------
const hh = h => `${(h % 12) || 12}${h < 12 ? 'am' : 'pm'}`;
export function dailyReportText(d) {
  const s = d.summary;
  return [`${d.org_name} donor care bot: ${d.from === d.to ? d.from : d.from + ' to ' + d.to}`, '',
    `Conversations: ${s.conversations} (resolved by the bot: ${s.resolved_by_bot_pct ?? 'n/a'}${s.resolved_by_bot_pct != null ? '%' : ''})`,
    `New tickets: ${s.tickets} from ${s.unique_donors} donor${s.unique_donors === 1 ? '' : 's'}`,
    `Pending with Donor Care: ${s.pending} (${s.overdue} overdue)`,
    `Busiest hour: ${s.peak_hour == null ? 'n/a' : hh(s.peak_hour) + ' ' + d.timezone}`,
    `Top regions: ${d.regions.slice(0, 3).map(r => `${r.region} ${r.n}`).join(', ') || 'n/a'}`, '',
    'Donors who contacted the team:', ...(d.contacts.length ? d.contacts.map(c => `- ${c.at.slice(0, 16).replace('T', ' ')} UTC  ${c.email}  ${c.category}  ${c.id} (${c.status})`) : ['- none']),
    '', 'Open the dashboard for details: /admin/dashboard'].join('\n');
}
export function sendDailyReport(client, { now = new Date(), day } = {}) {
  const st = getSettings(client.client_id);
  if (!st.report_emails.length) return { sent: 0, reason: 'no_recipients' };
  const tz = client.timezone || 'UTC';
  const d = day || localDay(new Date(now - 864e5), tz); // yesterday
  const rep = dashboard(client, { from: d, to: d, now });
  const text = dailyReportText(rep);
  for (const to of st.report_emails) sendEmail({ to, from: client.dcm.email, subject: `Daily donor care report: ${client.org_name}, ${d}`, body: text });
  return { sent: st.report_emails.length, day: d, text };
}
// Called hourly: sends yesterday's report once a day, at report_hour in the client's time zone.
export function dailyReportTick(clients, now = new Date()) {
  const out = [];
  for (const c of Object.values(clients)) {
    const st = getSettings(c.client_id); if (!st.report_emails.length) continue;
    const p = localParts(now.toISOString(), c.timezone || 'UTC');
    if (p.hour < st.report_hour || st.last_report_date === p.day) continue;
    const r = sendDailyReport(c, { now });
    writeFileSync(sfile(c.client_id), JSON.stringify({ ...st, last_report_date: p.day }, null, 2)); // once per local day
    out.push([c.client_id, r.sent]);
  }
  return out;
}

// ---------- Page ----------
export const DASHBOARD_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Donor Care Dashboard</title>
<style>:root{--p:#2A6199;--a:#4FC2A3;--bg:#FAF8F6;--card:#fff;--ln:#E6E2DD;--mu:#5C5853;--ink:#111;--bad:#B42318;--badbg:#FEE4E2}
*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,Segoe UI,sans-serif;background:var(--bg);color:var(--ink)}
header{background:var(--p);color:#fff;padding:16px}header h1{font-size:20px;margin:0}header p{margin:4px 0 0;font-size:13px;opacity:.9}
main{max-width:1100px;margin:auto;padding:16px}h2{font-size:16px;margin:0 0 10px}.mu{color:var(--mu);font-size:13px}
.bar{display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;margin-bottom:12px}.bar label{display:flex;flex-direction:column;gap:4px;font-size:13px;color:var(--mu)}
input,select,textarea{min-height:44px;border-radius:10px;border:1px solid var(--ln);padding:0 10px;font:inherit;background:#fff;color:var(--ink);min-width:0}textarea{padding:10px;min-height:70px;width:100%}
button,.btn{background:var(--p);color:#fff;border:0;border-radius:10px;min-height:44px;padding:0 16px;font-weight:600;cursor:pointer;font:inherit;font-weight:600;text-decoration:none;display:inline-flex;align-items:center}
.ghost{background:#fff;color:var(--p);border:1.25px solid var(--p)}.chip{min-height:36px;padding:0 12px;border-radius:999px}.chip[aria-pressed=true]{background:var(--p);color:#fff}
.card{background:var(--card);border:1px solid var(--ln);border-radius:12px;padding:14px;margin-bottom:12px;min-width:0}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:12px;margin-bottom:12px}.kpi .v{font-size:28px;font-weight:700;color:var(--p)}.kpi .l{font-size:13px;color:var(--mu)}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:12px}@media (max-width:760px){.grid2{grid-template-columns:1fr}}
svg{display:block;width:100%;height:auto}.hb{display:grid;grid-template-columns:minmax(90px,40%) 1fr 36px;gap:8px;align-items:center;font-size:13px;margin:6px 0}.hb .t{height:14px;background:var(--a);border-radius:4px}
.tw{overflow-x:auto}table{width:100%;border-collapse:collapse;font-size:14px}th,td{text-align:left;padding:8px;border-bottom:1px solid var(--ln);white-space:nowrap}th{font-size:12px;color:var(--mu);font-weight:600}
.pill{font-size:12px;border-radius:999px;padding:2px 10px;border:1px solid var(--ln)}.od{background:var(--badbg);color:var(--bad);border:0}.urgent{background:var(--bad);color:#fff;border:0}
.empty{text-align:center;color:var(--mu);padding:24px}.msg{font-size:14px;margin-top:8px}.err{color:var(--bad)}[hidden]{display:none!important}</style></head>
<body><header><h1>Donor Care Dashboard</h1><p>Bot usage, donor contacts and pending Donor Care items. Times shown in the client's time zone.</p></header><main>
<form id="k" class="bar"><label style="flex:1;min-width:200px">Admin token<input id="key" type="password" autocomplete="off"></label><button>Sign in</button><label>Client<select id="cl"></select></label></form>
<div id="app" hidden>
<div class="bar"><label>From<input id="from" type="date"></label><label>To<input id="to" type="date"></label><button type="button" id="go">Apply</button>
<button type="button" class="ghost chip" data-r="0">Today</button><button type="button" class="ghost chip" data-r="6">7 days</button><button type="button" class="ghost chip" data-r="29">30 days</button><button type="button" class="ghost chip" data-r="89">90 days</button></div>
<div class="kpis" id="kpis"></div>
<div class="grid2"><div class="card"><h2>Conversations per day</h2><div id="days"></div></div><div class="card"><h2>Peak contact time</h2><p class="mu" id="tzl"></p><div id="hours"></div></div></div>
<div class="grid2"><div class="card"><h2>Regions</h2><p class="mu">From the donor's browser time zone (or the CDN country when available). No IP addresses are stored.</p><div id="reg"></div></div>
<div class="card"><h2>Pending with Donor Care</h2><div class="tw" id="pend"></div></div></div>
<div class="card"><div class="bar" style="justify-content:space-between;margin:0 0 6px"><h2 style="margin:0">Donors who contacted the team</h2><a class="btn ghost" id="csv" href="#">Download CSV</a></div><p class="mu">Donors who left their email to reach a person, in the selected dates.</p><div class="tw" id="con"></div></div>
<div class="card"><h2>Settings</h2><form id="st">
<label class="mu">Daily report goes to (emails, comma separated)<textarea name="report_emails" placeholder="you@yourorg.org, director@yourorg.org"></textarea></label>
<div class="bar" style="margin-top:10px"><label>Send at (client time)<select name="report_hour"></select></label><button type="button" class="ghost" id="send">Send yesterday's report now</button></div>
<label class="mu">Donor Care reps the bot alerts when a donor asks for a person (emails, comma separated). Empty = the default Donor Care email in the client config.<textarea name="rep_emails" placeholder="ayesha@yourorg.org, omar@yourorg.org"></textarea></label>
<h3>Escalation contacts</h3><p class="mu">Every ticket goes to the Donor Care Manager. If it isn't handled within the SLA it moves to the Backup Manager. Crisis messages alert the Donor Care reps at once. Empty = the value in the client config.</p>
<div class="grid2"><label class="mu">Donor Care Manager name<input name="dcm_name"></label><label class="mu">Donor Care Manager email<input name="dcm_email" type="email"></label>
<label class="mu">Backup Manager name<input name="backup_name"></label><label class="mu">Backup Manager email<input name="backup_email" type="email"></label></div>
<p class="mu" id="eff"></p>
<h3>Knowledge source</h3><p class="mu">Where the bot can look beyond its approved answers. Every synced page waits for approval in KB before donors see it. For Google Drive, share the folder (Viewer) with the service account email, then press Sync now in KB.</p>
<div class="grid2"><label class="mu">Source<select name="ksrc"><option value="config">As in the client config</option><option value="kb">Approved answers only</option><option value="drive">Google Drive folder</option><option value="website">Organisation website</option></select></label>
<label class="mu">Drive folder link or id / website start page<input name="kval" placeholder="https://drive.google.com/drive/folders/…"></label></div><p class="mu" id="kst"></p>
<div class="bar" style="margin-top:10px"><button>Save settings</button></div><div class="msg" id="smsg" role="status"></div></form></div>
</div><p class="empty" id="hint">Enter your admin token to load the dashboard.</p></main>
<script>
const $=id=>document.getElementById(id),esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const K=$('key');try{K.value=sessionStorage.getItem('dcb_admin')||''}catch(e){}
const H=()=>({'x-admin-key':K.value,'content-type':'application/json'});let TZ='UTC';
const iso=d=>d.toISOString().slice(0,10);
function range(n){const t=new Date();$('to').value=iso(t);$('from').value=iso(new Date(t-n*864e5));document.querySelectorAll('.chip').forEach(b=>b.setAttribute('aria-pressed',b.dataset.r==String(n)));load()}
document.querySelectorAll('.chip').forEach(b=>b.onclick=()=>range(Number(b.dataset.r)));$('go').onclick=()=>{document.querySelectorAll('.chip').forEach(b=>b.setAttribute('aria-pressed','false'));load()};
$('st').report_hour.innerHTML=[...Array(24)].map((_,h)=>'<option value="'+h+'">'+((h%12)||12)+':00 '+(h<12?'am':'pm')+'</option>').join('');
$('k').onsubmit=async e=>{e.preventDefault();try{sessionStorage.setItem('dcb_admin',K.value)}catch(e){}await clientsLoad()};
async function clientsLoad(){const r=await fetch('/admin/api/clients',{headers:H()});if(r.status!==200){$('hint').textContent='That admin token was not accepted.';$('hint').hidden=false;$('app').hidden=true;return}
const {clients}=await r.json();const S=$('cl');S.innerHTML=clients.map(c=>'<option value="'+esc(c.client_id)+'">'+esc(c.org_name)+'</option>').join('');try{const v=sessionStorage.getItem('dcb_client');if(clients.some(c=>c.client_id===v))S.value=v}catch(e){}
S.onchange=()=>{try{sessionStorage.setItem('dcb_client',S.value)}catch(e){}load()};$('hint').hidden=true;$('app').hidden=false;if(!$('from').value)range(6);else load()}
function qs(){return '?from='+encodeURIComponent($('from').value)+'&to='+encodeURIComponent($('to').value)}
function bars(vals,labels,every){const W=600,Hh=180,pad=24,max=Math.max(1,...vals),bw=(W-pad)/vals.length;
return '<svg viewBox="0 0 '+W+' '+(Hh+28)+'" role="img" aria-label="Bar chart">'+'<line x1="'+pad+'" y1="'+Hh+'" x2="'+W+'" y2="'+Hh+'" stroke="#E6E2DD"/>'+'<text x="0" y="12" font-size="11" fill="#5C5853">'+max+'</text>'+
vals.map((v,i)=>{const h=Math.round((Hh-16)*v/max),x=pad+i*bw+bw*.15;return '<rect x="'+x.toFixed(1)+'" y="'+(Hh-h)+'" width="'+(bw*.7).toFixed(1)+'" height="'+h+'" rx="3" fill="'+(v===max&&v>0?'#2A6199':'#4FC2A3')+'"><title>'+esc(labels[i])+': '+v+'</title></rect>'+((i%every===0)?'<text x="'+(x+bw*.35).toFixed(1)+'" y="'+(Hh+16)+'" font-size="11" text-anchor="middle" fill="#5C5853">'+esc(labels[i])+'</text>':'')}).join('')+'</svg>'}
const hl=h=>((h%12)||12)+(h<12?'a':'p');
async function load(){const cid=$('cl').value;if(!cid)return;const r=await fetch('/admin/api/dashboard/'+cid+qs(),{headers:H()});if(r.status!==200){$('kpis').innerHTML='<p class="empty err">Could not load the dashboard.</p>';return}
const d=await r.json();TZ=d.timezone;const s=d.summary;$('csv').href='#';$('csv').onclick=async e=>{e.preventDefault();const t=await (await fetch('/admin/api/dashboard/'+cid+qs()+'&format=csv',{headers:H()})).blob();const a=document.createElement('a');a.href=URL.createObjectURL(t);a.download='donor-contacts-'+d.from+'-to-'+d.to+'.csv';a.click()};
const k=[['Conversations',s.conversations],['Resolved by the bot',s.resolved_by_bot_pct==null?'–':s.resolved_by_bot_pct+'%'],['Donors who contacted the team',s.unique_donors],['New tickets',s.tickets],['Pending with Donor Care',s.pending+(s.overdue?' ('+s.overdue+' overdue)':'')],['Busiest hour',s.peak_hour==null?'–':hl(s.peak_hour)+'m'],['Said resolved (CSAT)',s.csat_resolved_pct==null?'–':s.csat_resolved_pct+'%']];
$('kpis').innerHTML=k.map(([l,v])=>'<div class="card kpi"><div class="v">'+esc(v)+'</div><div class="l">'+esc(l)+'</div></div>').join('');
$('days').innerHTML=d.days.length?bars(d.days.map(x=>x.n),d.days.map(x=>x.day.slice(5)),Math.max(1,Math.ceil(d.days.length/8))):'';
$('tzl').textContent='Conversations started per hour, '+d.timezone;$('hours').innerHTML=bars(d.hours,d.hours.map((_,h)=>hl(h)),3);
const rm=Math.max(1,...d.regions.map(x=>x.n));$('reg').innerHTML=d.regions.length?d.regions.map(x=>'<div class="hb"><span>'+esc(x.region)+'</span><span class="t" style="width:'+Math.max(4,Math.round(100*x.n/rm))+'%"></span><span>'+x.n+'</span></div>').join(''):'<p class="empty">No conversations in these dates.</p>';
const dt=v=>new Date(v).toLocaleString([], {timeZone:TZ,month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
$('pend').innerHTML=d.pending.length?'<table><thead><tr><th>Ticket</th><th>Donor</th><th>Type</th><th>Due</th><th>With</th></tr></thead><tbody>'+d.pending.map(p=>'<tr><td>'+esc(p.id)+' <span class="pill '+esc(p.priority)+'">'+esc(p.priority)+'</span></td><td>'+esc(p.email)+'</td><td>'+esc(String(p.category).replace(/_/g,' '))+'</td><td>'+(p.overdue?'<span class="pill od">overdue</span> ':'')+esc(dt(p.due_at))+'</td><td>'+esc(p.assignee)+'</td></tr>').join('')+'</tbody></table>':'<p class="empty">Nothing pending. All caught up.</p>';
$('con').innerHTML=d.contacts.length?'<table><thead><tr><th>Contacted</th><th>Email</th><th>Name</th><th>Type</th><th>Ticket</th><th>Status</th></tr></thead><tbody>'+d.contacts.map(c=>'<tr><td>'+esc(dt(c.at))+'</td><td>'+esc(c.email)+'</td><td>'+esc(c.name)+'</td><td>'+esc(String(c.category).replace(/_/g,' '))+'</td><td>'+esc(c.id)+'</td><td>'+esc(c.status)+'</td></tr>').join('')+'</tbody></table>':'<p class="empty">No donors contacted the team in these dates.</p>';
const f=$('st');f.report_emails.value=(d.settings.report_emails||[]).join(', ');f.rep_emails.value=(d.settings.rep_emails||[]).join(', ');f.report_hour.value=d.settings.report_hour;const C=d.settings.contacts||{};const K=d.settings.knowledge;f.ksrc.value=K?K.source:'config';f.kval.value=K?(K.folder_id||K.start_url||''):'';if(d.knowledge_status)$('kst').textContent=d.knowledge_status;for(const k of ['dcm_name','dcm_email','backup_name','backup_email'])f[k].value=C[k]||'';if(d.escalation_contacts){const X=d.escalation_contacts;$('eff').textContent='In use now: tickets to '+X.dcm.name+' <'+X.dcm.email+'>, backup '+X.backup.name+' <'+X.backup.email+'>.'}}
$('st').onsubmit=async e=>{e.preventDefault();const f=e.target,m=$('smsg');const r=await fetch('/admin/api/settings/'+$('cl').value,{method:'PUT',headers:H(),body:JSON.stringify({report_emails:f.report_emails.value,rep_emails:f.rep_emails.value,report_hour:Number(f.report_hour.value),contacts:{dcm_name:f.dcm_name.value,dcm_email:f.dcm_email.value,backup_name:f.backup_name.value,backup_email:f.backup_email.value},knowledge:{source:f.ksrc.value,folder_id:f.kval.value,start_url:f.kval.value}})});const j=await r.json();
m.className='msg'+(j.ok?'':' err');m.textContent=j.ok?'Saved. Daily report: '+(j.settings.report_emails.length?j.settings.report_emails.length+' recipient(s)':'off')+'. Alerts go to '+(j.settings.rep_emails.length?j.settings.rep_emails.join(', '):'the default Donor Care email')+'.':'Not saved: check '+(j.bad||[]).join(', ')}
$('send').onclick=async()=>{const m=$('smsg');const r=await fetch('/admin/api/dashboard/'+$('cl').value+'/send-report',{method:'POST',headers:H()});const j=await r.json();m.className='msg'+(j.ok?'':' err');m.textContent=j.ok?'Report for '+j.day+' queued to '+j.sent+' recipient(s).':'Add and save report emails first.'}
if(K.value)clientsLoad();
</script></body></html>`;
