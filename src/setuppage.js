// /admin/setup: step-by-step wizard to set up a new nonprofit, connect AI + Gmail, and a printable intake checklist.
import { CHECKLIST } from './setup.js';

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const checklistHtml = CHECKLIST.map(s => `<h3>${esc(s.section)}</h3><ul class="ck">${s.items.map(i => `<li><label class="cb"><input type="checkbox"> <span>${esc(i)}</span></label></li>`).join('')}</ul>`).join('');
export const checklistMarkdown = () => '# Donor Care Bot: nonprofit intake checklist\n\nCollect these before running the setup wizard at `/admin/setup`. Items marked optional can be added later.\n\n' +
  CHECKLIST.map(s => `## ${s.section}\n\n${s.items.map(i => `- [ ] ${i}`).join('\n')}\n`).join('\n');

const css = `:root{--p:#2A6199;--a:#4FC2A3;--bg:#F7F8FA;--ln:#EAECF0;--tx:#101828;--mu:#475467;--er:#B42318;--ok:#067647}
*{box-sizing:border-box}body{font-family:system-ui,-apple-system,Segoe UI,sans-serif;background:var(--bg);color:var(--tx);margin:0;padding:24px 16px;line-height:1.45}
main{max-width:820px;margin:auto}nav.top{display:flex;gap:16px;flex-wrap:wrap;margin-bottom:8px}nav.top a{color:var(--p);font-weight:600;text-decoration:none}
h1{font-size:26px;margin:8px 0 4px}h2{font-size:20px;margin:0 0 4px}h3{font-size:16px;margin:18px 0 6px}.mu{color:var(--mu);font-size:14px}
.tabs{display:flex;gap:8px;margin:16px 0}.tabs button{background:#fff;color:var(--p);border:1px solid var(--ln)}.tabs button[aria-selected=true]{background:var(--p);color:#fff}
ol.steps{display:flex;gap:6px;list-style:none;padding:0;margin:16px 0;overflow-x:auto}ol.steps li{flex:1;min-width:112px}ol.steps button{width:100%;background:#fff;color:var(--mu);border:1px solid var(--ln);font-size:13px;padding:6px 8px;min-height:44px}
ol.steps button[aria-current=step]{background:var(--p);color:#fff;border-color:var(--p)}ol.steps button.done{border-color:var(--a);color:var(--tx)}
.card{background:#fff;border:1px solid var(--ln);border-radius:16px;padding:20px;margin:12px 0}
label{display:flex;flex-direction:column;gap:6px;font-size:14px;font-weight:500;margin:12px 0}label small{font-weight:400;color:var(--mu)}
input,select,textarea{font:inherit;padding:10px 12px;border:1px solid #D0D5DD;border-radius:10px;min-height:44px;width:100%;background:#fff;color:var(--tx)}
input:focus-visible,select:focus-visible,textarea:focus-visible,button:focus-visible{outline:3px solid #9EC5EC;outline-offset:1px}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:0 16px}@media(max-width:640px){.grid{grid-template-columns:1fr}}
button{font:inherit;min-height:44px;padding:0 18px;border-radius:10px;border:0;background:var(--p);color:#fff;font-weight:600;cursor:pointer}button.ghost{background:#fff;color:var(--p);border:1px solid var(--p)}button:disabled{opacity:.6;cursor:wait}
.row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}.nav{display:flex;justify-content:space-between;gap:10px;margin-top:16px}
.days{display:flex;gap:6px;flex-wrap:wrap}.days label,.cb{flex-direction:row;align-items:center;gap:8px;margin:4px 0;font-weight:400}.days input,.cb input{width:20px;min-height:20px}
.msg{min-height:20px;font-size:14px;margin-top:8px}.msg.er{color:var(--er)}.msg.ok{color:var(--ok)}
.pill{display:inline-block;padding:2px 10px;border-radius:99px;font-size:13px;background:#F2F4F7}.pill.on{background:#DCFAE6;color:var(--ok)}
pre{background:#101828;color:#F2F4F7;padding:12px;border-radius:10px;overflow-x:auto;font-size:13px;white-space:pre-wrap;word-break:break-all}
ul.ck{list-style:none;padding:0;margin:0}fieldset{border:1px solid var(--ln);border-radius:12px;padding:12px 14px;margin:12px 0}legend{font-weight:600;padding:0 6px}
details{margin:8px 0}summary{cursor:pointer;color:var(--p);font-weight:600}
@media print{nav.top,.tabs,#wiz,#auth,.noprint{display:none!important}body{background:#fff}.card{border:0}}`;

export const SETUP_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Set up a nonprofit — Donor Care</title><style>${css}</style></head><body><main>
<nav class="top"><a href="/admin/dashboard">Dashboard</a><a href="/admin/kb">KB</a><a href="/admin/users">Users</a><a href="/admin/setup" aria-current="page">Setup</a><a href="/dcm">Tickets</a></nav>
<h1>Set up a nonprofit</h1><p class="mu">Collect the checklist items from the nonprofit, then fill in the steps. Nothing goes live until you add the widget to their site.</p>
<div id="auth" class="card" hidden><h2>Sign in first</h2><p class="mu">Use <a href="/login">Sign in</a> with an admin account, or paste an admin key.</p><form id="kf" class="row"><input id="ak" type="password" aria-label="Admin key" placeholder="Admin key" style="flex:1"><button>Continue</button></form><div class="msg er" id="amsg" role="status"></div></div>
<div class="tabs" role="tablist"><button role="tab" id="t1" aria-selected="true" aria-controls="wiz">Setup wizard</button><button role="tab" id="t2" aria-selected="false" aria-controls="cl">Intake checklist</button></div>
<section id="cl" hidden><div class="card"><div class="row" style="justify-content:space-between"><h2>What to ask the nonprofit</h2><div class="row noprint"><button type="button" class="ghost" id="pr">Print</button><a href="/admin/setup/checklist.md" download>Download .md</a></div></div><p class="mu">Send this before the kickoff call. Items marked optional can be added later.</p>${checklistHtml}</div></section>
<section id="wiz">
<ol class="steps" id="steps"></ol>
<form id="f" novalidate>
<div class="card step" data-t="Organisation"><h2>1. Organisation</h2>
<div class="grid"><label>Nonprofit name *<input name="org_name" required maxlength="80" placeholder="Hope Relief Foundation"></label>
<label>Short id <small>Used in links and the widget code. Leave blank to make one from the name.</small><input name="client_id" maxlength="32" placeholder="hope-relief"></label></div>
<label>Website *<input name="website" type="url" required placeholder="https://hoperelief.example.org"></label>
<label>Other domains donors use <small>Donation platform or donor portal, comma separated. Links must be on these or the website.</small><input name="extra_domains" placeholder="give.hoperelief.example.org, launchgood.com"></label>
<div class="grid"><label>Time zone *<select name="timezone" id="tz"></select></label><label>Major gift amount <small>Gifts at or above this go straight to a person.</small><input name="major_gift_threshold" type="number" min="100" value="5000"></label></div>
<fieldset><legend>Office hours (a person answers)</legend><div class="days" id="days"></div><div class="grid"><label>From<input name="start" type="number" min="0" max="23" value="9"></label><label>To<input name="end" type="number" min="1" max="24" value="17"></label></div></fieldset>
</div>
<div class="card step" data-t="Bot & look"><h2>2. Bot and look</h2>
<div class="grid"><label>Bot name<input name="bot_name" maxlength="30" placeholder="Noor"></label><label>Widget position<select name="position"><option value="bottom-right">Bottom right</option><option value="bottom-left">Bottom left</option></select></label>
<label>Main colour<input name="primary_color" type="color" value="#2A6199"></label><label>Accent colour<input name="accent_color" type="color" value="#4FC2A3"></label></div>
<label>Greeting <small>Leave blank for "Hi, I'm (bot) from (nonprofit). How can I help with your donation today?"</small><input name="greeting" maxlength="200"></label>
<label>Quick-reply buttons <small>One per line, up to 4.</small><textarea name="quick_replies" rows="4">My receipt
Change my monthly gift
Did my donation go through?
Talk to a person</textarea></label>
<label>Logo URL (optional)<input name="logo_url" type="url" placeholder="https://…/logo.png"></label></div>
<div class="card step" data-t="Links"><h2>3. Links the bot may share</h2><p class="mu">Only these links are ever shown to donors. Questions whose link is missing are left out of the starter answers.</p>
<div class="grid"><label>Donate page *<input name="l_donate" type="url" required></label><label>Contact page *<input name="l_contact" type="url" required></label>
<label>Donor account / portal<small>Receipts, history, card, monthly gift</small><input name="l_portal" type="url"></label><label>Donor FAQ<input name="l_faq" type="url"></label>
<label>About us<input name="l_about" type="url"></label><label>Impact / where money goes<input name="l_impact" type="url"></label>
<label>Volunteer<input name="l_volunteer" type="url"></label><label>Email preferences<input name="l_preferences" type="url"></label>
<label>Zakat page (if offered)<input name="l_zakat" type="url"></label></div></div>
<div class="card step" data-t="People"><h2>4. People and escalation</h2><p class="mu">Tickets go to the Donor Care Manager with a reply-time target. Missed targets and crisis copies go to the backup.</p>
<div class="grid"><label>Donor Care Manager name<input name="dcm_name" value="Donor Care Manager"></label><label>Donor Care Manager email *<input name="dcm_email" type="email" required></label>
<label>Backup name<input name="backup_name" value="Director"></label><label>Backup email *<input name="backup_email" type="email" required></label></div></div>
<div class="card step" data-t="Knowledge"><h2>5. Knowledge</h2><p class="mu">The bot starts with ready-made answers for common donor questions (receipts, monthly gifts, card updates, tax, unsubscribing). Review them in KB after setup.</p>
<label>Extra knowledge source<select name="knowledge_source" id="ks"><option value="kb">Knowledge base only</option><option value="website">Their website (pages need approval)</option><option value="drive">Google Drive folder (pages need approval)</option></select></label>
<label id="kw" hidden>Website start page<input name="knowledge_start_url" type="url"></label><label id="kd" hidden>Drive folder id<small>Share the folder with the service account email (Viewer).</small><input name="drive_folder_id"></label></div>
<div class="card step" data-t="Connections"><h2>6. Connect AI and Gmail</h2><p class="mu">Both are optional and shared by all nonprofits on this server. Keys are encrypted and never shown again.</p>
<fieldset><legend>AI (Claude) <span class="pill" id="aist">checking…</span></legend><p class="mu">Used to match reworded questions to approved answers and to write answers from approved pages. It never invents facts or links.</p>
<label>Anthropic API key<small>From console.anthropic.com, API keys.</small><input id="aikey" type="password" autocomplete="off" placeholder="sk-ant-…"></label>
<label class="cb"><input type="checkbox" name="ai_fallback"> <span>Use AI for this nonprofit when keywords don't match</span></label>
<div class="row"><button type="button" id="aisave">Save key</button><button type="button" class="ghost" id="aitest">Test</button><button type="button" class="ghost" id="aidel">Disconnect</button></div><div class="msg" id="aimsg" role="status"></div></fieldset>
<fieldset><legend>Gmail (sends the bot's emails) <span class="pill" id="gmst">checking…</span></legend><p class="mu">Ticket alerts, crisis alerts, reply reminders and daily reports go out from this Gmail account. Without it they wait in the outbox.</p>
<label>Gmail address<input id="gmuser" type="email" placeholder="donorcare@gmail.com"></label><label>Sender name<input id="gmname" placeholder="Hope Relief Donor Care"></label>
<label>How to connect<select id="gmmode"><option value="smtp">App Password (easiest)</option><option value="oauth">Google Cloud OAuth (Workspace admins)</option></select></label>
<div id="gsmtp"><label>App Password<small>Google Account → Security → 2-Step Verification on → App passwords → create one for "Donor Care Bot".</small><input id="gmpass" type="password" autocomplete="off" placeholder="abcd efgh ijkl mnop"></label></div>
<div id="goauth" hidden><details><summary>How to get these</summary><p class="mu">In Google Cloud: enable the Gmail API, create an OAuth client (Web), then get a refresh token with the <code>https://www.googleapis.com/auth/gmail.send</code> scope (for example with the OAuth Playground).</p></details>
<label>Client ID<input id="gmcid"></label><label>Client secret<input id="gmcs" type="password" autocomplete="off"></label><label>Refresh token<input id="gmrt" type="password" autocomplete="off"></label></div>
<div class="row"><button type="button" id="gmsave">Save Gmail</button><input id="gmto" type="email" placeholder="Send test to…" aria-label="Send test email to" style="flex:1;min-width:180px"><button type="button" class="ghost" id="gmtest">Send test</button><button type="button" class="ghost" id="gmdel">Disconnect</button></div><div class="msg" id="gmmsg" role="status"></div></fieldset></div>
<div class="card step" data-t="Review"><h2>7. Review and create</h2><div id="rev" class="mu"></div><div class="row" style="margin-top:12px"><button type="submit" id="go">Create nonprofit</button></div><div class="msg" id="fmsg" role="status"></div>
<div id="done" hidden><h3>Next steps</h3><ol><li>Review the starter answers in <a id="kbl" href="/admin/kb">KB</a>.</li><li>Add a Donor Care Manager login in <a href="/admin/users">Users</a>.</li><li>Try it: <a id="dl" href="/demo">open the test page</a>.</li><li>Paste this before &lt;/body&gt; on their site:</li></ol><pre id="snip"></pre><button type="button" class="ghost" id="cp">Copy code</button></div></div>
<div class="nav"><button type="button" class="ghost" id="back">Back</button><button type="button" id="next">Next</button></div>
</form></section>
</main><script>
const $=s=>document.querySelector(s),S=[...document.querySelectorAll('.step')];let cur=0,KEY='';try{KEY=sessionStorage.getItem('dcb_ak')||''}catch{}
const H=()=>Object.assign({'content-type':'application/json'},KEY?{'x-admin-key':KEY}:{});
const api=async(p,o={})=>{const r=await fetch(p,{...o,headers:H()});let j={};try{j=await r.json()}catch{}return{status:r.status,j}};
const say=(el,t,ok)=>{const m=$(el);m.textContent=t;m.className='msg '+(ok?'ok':'er')};
$('#steps').innerHTML=S.map((s,i)=>'<li><button type="button" data-i="'+i+'">'+(i+1)+'. '+s.dataset.t+'</button></li>').join('');
function show(i){cur=Math.max(0,Math.min(S.length-1,i));S.forEach((s,k)=>s.hidden=k!==cur);document.querySelectorAll('#steps button').forEach((b,k)=>{b.toggleAttribute('aria-current',k===cur);if(k===cur)b.setAttribute('aria-current','step');b.classList.toggle('done',k<cur);if(k===cur&&b.scrollIntoView)b.scrollIntoView({block:'nearest',inline:'center'})});$('#back').hidden=cur===0;$('#next').hidden=cur===S.length-1;if(cur===S.length-1)review();window.scrollTo(0,0)}
document.querySelectorAll('#steps button').forEach(b=>b.onclick=()=>show(+b.dataset.i));$('#next').onclick=()=>{const bad=[...S[cur].querySelectorAll('input[required]')].find(x=>!x.value.trim()||!x.checkValidity());if(bad){bad.reportValidity();bad.focus();return}show(cur+1)};$('#back').onclick=()=>show(cur-1);
const tzs=(Intl.supportedValuesOf?Intl.supportedValuesOf('timeZone'):['America/New_York','America/Chicago','America/Denver','America/Los_Angeles','Europe/London','Asia/Karachi','Asia/Dubai']);const here=Intl.DateTimeFormat().resolvedOptions().timeZone;
$('#tz').innerHTML=tzs.map(z=>'<option'+(z===here?' selected':'')+'>'+z+'</option>').join('');
$('#days').innerHTML=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map((d,i)=>'<label><input type="checkbox" value="'+i+'"'+(i>0&&i<6?' checked':'')+'> '+d+'</label>').join('');
$('#ks').onchange=()=>{$('#kw').hidden=$('#ks').value!=='website';$('#kd').hidden=$('#ks').value!=='drive'};$('#gmmode').onchange=()=>{$('#gsmtp').hidden=$('#gmmode').value!=='smtp';$('#goauth').hidden=$('#gmmode').value!=='oauth'};
const tab=n=>{$('#t1').setAttribute('aria-selected',n===1);$('#t2').setAttribute('aria-selected',n===2);$('#wiz').hidden=n!==1;$('#cl').hidden=n!==2};$('#t1').onclick=()=>tab(1);$('#t2').onclick=()=>tab(2);$('#pr').onclick=()=>window.print();
function data(){const f=$('#f'),v=n=>f.elements[n].value.trim(),L={};['donate','contact','portal','faq','about','impact','volunteer','preferences','zakat'].forEach(k=>{if(v('l_'+k))L[k]=v('l_'+k)});
return{org_name:v('org_name'),client_id:v('client_id'),website:v('website'),extra_domains:v('extra_domains'),timezone:v('timezone'),major_gift_threshold:+v('major_gift_threshold'),days:[...document.querySelectorAll('#days input:checked')].map(x=>+x.value),start:+v('start'),end:+v('end'),
bot_name:v('bot_name'),position:v('position'),primary_color:v('primary_color'),accent_color:v('accent_color'),greeting:v('greeting'),quick_replies:v('quick_replies'),logo_url:v('logo_url'),links:L,
dcm:{name:v('dcm_name'),email:v('dcm_email')},backup:{name:v('backup_name'),email:v('backup_email')},knowledge_source:v('knowledge_source'),knowledge_start_url:v('knowledge_start_url'),drive_folder_id:v('drive_folder_id'),ai_fallback:f.elements.ai_fallback.checked}}
const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
function review(){const d=data();$('#rev').innerHTML='<p><strong>'+esc(d.org_name||'(no name)')+'</strong> · '+esc(d.website)+' · '+esc(d.timezone)+'</p><p>Links: '+(Object.keys(d.links).map(esc).join(', ')||'none')+'</p><p>Tickets to '+esc(d.dcm.email||'(missing)')+', backup '+esc(d.backup.email||'(missing)')+'</p><p>AI fallback: '+(d.ai_fallback?'on':'off')+' · Knowledge: '+esc(d.knowledge_source)+'</p>'}
$('#f').onsubmit=async e=>{e.preventDefault();const b=$('#go');b.disabled=true;say('#fmsg','Creating…',true);const {status,j}=await api('/admin/api/setup/client',{method:'POST',body:JSON.stringify(data())});b.disabled=false;
if(status!==200){say('#fmsg',status===404?'Sign in as an admin first.':'Please fix: '+(j.errors||[j.error]).join('; '),false);return}
say('#fmsg','Created '+j.client.org_name+'. '+j.kb+' starter answers, self-check '+j.qa.passed+'/'+j.qa.total+' ('+j.qa.pct+'%).'+(j.lint&&j.lint.length?' Keyword check: '+j.lint.length+' to review in /admin/kb ('+j.lint.map(x=>x.keyword).join(', ')+').':' Keyword check: clean.'),true);$('#done').hidden=false;$('#snip').textContent=j.snippet;$('#dl').href='/demo?client='+encodeURIComponent(j.client.client_id);$('#kbl').href='/admin/kb'};
$('#cp').onclick=()=>navigator.clipboard&&navigator.clipboard.writeText($('#snip').textContent);
async function st(){const {status,j}=await api('/admin/api/integrations');if(status!==200){$('#auth').hidden=false;return false}$('#auth').hidden=true;
$('#aist').textContent=j.ai.connected?'Connected '+(j.ai.key||'')+(j.ai.source==='env'?' (server env)':''):'Not connected';$('#aist').className='pill'+(j.ai.connected?' on':'');
$('#gmst').textContent=j.gmail.connected?'Connected: '+j.gmail.user+' ('+(j.gmail.mode==='smtp'?'App Password':'OAuth')+')':'Not connected';$('#gmst').className='pill'+(j.gmail.connected?' on':'');return true}
$('#kf').onsubmit=async e=>{e.preventDefault();KEY=$('#ak').value.trim();try{sessionStorage.setItem('dcb_ak',KEY)}catch{}if(!await st())say('#amsg','That key was not accepted.',false)};
$('#aisave').onclick=async()=>{const {status,j}=await api('/admin/api/integrations',{method:'PUT',body:JSON.stringify({ai:{key:$('#aikey').value}})});say('#aimsg',status===200?'Saved.':'Not saved: '+(j.errors||[j.error]).join('; '),status===200);if(status===200)$('#aikey').value='';st()};
$('#aidel').onclick=async()=>{await api('/admin/api/integrations',{method:'PUT',body:JSON.stringify({ai:{disconnect:true}})});say('#aimsg','Disconnected.',true);st()};
$('#aitest').onclick=async()=>{say('#aimsg','Testing…',true);const {j}=await api('/admin/api/integrations/test-ai',{method:'POST',body:'{}'});say('#aimsg',j.ok?'Claude answered. AI is working.':'Test failed: '+j.error,j.ok)};
$('#gmsave').onclick=async()=>{const m=$('#gmmode').value,g={mode:m,user:$('#gmuser').value.trim(),from_name:$('#gmname').value.trim()};if(m==='smtp')g.app_password=$('#gmpass').value;else Object.assign(g,{client_id:$('#gmcid').value,client_secret:$('#gmcs').value,refresh_token:$('#gmrt').value});
const {status,j}=await api('/admin/api/integrations',{method:'PUT',body:JSON.stringify({gmail:g})});say('#gmmsg',status===200?'Saved. Send a test to check it.':'Not saved: '+(j.errors||[j.error]).join('; '),status===200);if(status===200){$('#gmpass').value='';$('#gmcs').value='';$('#gmrt').value=''}st()};
$('#gmdel').onclick=async()=>{await api('/admin/api/integrations',{method:'PUT',body:JSON.stringify({gmail:{disconnect:true}})});say('#gmmsg','Disconnected. Emails will wait in the outbox.',true);st()};
$('#gmtest').onclick=async()=>{say('#gmmsg','Sending…',true);const {j}=await api('/admin/api/integrations/test-gmail',{method:'POST',body:JSON.stringify({to:$('#gmto').value.trim()})});say('#gmmsg',j.ok?'Sent. Check that inbox.':'Not sent: '+j.error,j.ok)};
show(0);st();
</script></body></html>`;
