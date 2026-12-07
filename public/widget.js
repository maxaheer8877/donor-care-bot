/* Aeon AI Lab — Donor Care widget. Embed:
   <script src="https://HOST/widget.js" data-client-id="demo" async></script>
   Optional: data-lang="ar" to open in Arabic (when the client config has Arabic). */
(function () {
  var me = document.currentScript || document.querySelector('script[data-client-id]');
  var CID = me.getAttribute('data-client-id');
  var API = me.getAttribute('data-api') || new URL(me.src).origin;
  var sid = null, cfg = null, open = false, lang = me.getAttribute('data-lang') || null, talked = false;
  try { sid = sessionStorage.getItem('aeon_dc_sid'); lang = lang || sessionStorage.getItem('aeon_dc_lang'); } catch (e) {}

  var I18N = {
    en: { sub: 'AI assistant', ph: 'Type your question…', send: 'Send', close: 'Close chat', human: 'Talk to a person', humanMsg: 'Talk to a person',
      helped: 'Did that help?', yes: 'Yes', no: 'No', thanks: 'Thanks for letting us know.', sorry: 'Sorry about that.', name: "What's your name?", email: "What's the best email to reach you?",
      more: 'Anything else they should know? (optional, please no card numbers)', submit: 'Send to Donor Care', yesPlease: 'Yes, please', noThanks: 'No, thanks', formIntro: 'Great! Just a couple of quick questions so they can help you faster:', declined: 'No problem at all! Is there anything else I can help you with?', creating: 'Creating your request…', check: 'Please check your details.', typing: 'Typing…',
      offline: "Sorry, I can't connect right now. Please try again shortly.", toggle: 'عربي', toggleLabel: 'التبديل إلى العربية', powered: 'Powered by Aeon AI Lab',
      history: 'Past conversations', home: 'Main menu', another: 'Ask another question', back: 'Back', newChat: 'Start a new chat', noHist: 'No past conversations on this device yet.', clearHist: 'Clear history', histNote: 'Saved only on this device for 30 days.', anything: 'Anything else I can help with?', quickGuide: 'Quick guide:', learnMore: 'Learn more' },
    ar: { sub: 'مساعد ذكي', ph: 'اكتب سؤالك…', send: 'إرسال', close: 'إغلاق المحادثة', human: 'التحدث مع شخص', humanMsg: 'أريد التحدث مع شخص',
      helped: 'هل كان ذلك مفيدا؟', yes: 'نعم', no: 'لا', thanks: 'شكرا لإخبارنا.', sorry: 'نأسف لذلك.', name: 'الاسم', email: 'البريد الإلكتروني',
      more: 'هل هناك شيء آخر؟ (اختياري، بدون أرقام بطاقات)', submit: 'إرسال إلى خدمة المتبرعين', check: 'يرجى التحقق من بياناتك.', typing: 'يكتب…',
      offline: 'عذرا، لا أستطيع الاتصال الآن. يرجى المحاولة بعد قليل.', toggle: 'English', toggleLabel: 'Switch to English', powered: 'Powered by Aeon AI Lab',
      history: 'المحادثات السابقة', home: 'القائمة الرئيسية', another: 'سؤال آخر', back: 'رجوع', newChat: 'بدء محادثة جديدة', noHist: 'لا توجد محادثات سابقة على هذا الجهاز.', clearHist: 'مسح السجل', histNote: 'محفوظة على هذا الجهاز فقط لمدة 30 يوما.', anything: 'هل هناك شيء آخر يمكنني المساعدة به؟', quickGuide: 'دليل سريع:', learnMore: 'اعرف المزيد' }
  };
  function T(k) { var d = I18N[lang] || I18N.en; return d[k] != null ? d[k] : I18N.en[k]; }

  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function lum(hex) { var n = parseInt(hex.slice(1), 16), r = [n >> 16 & 255, n >> 8 & 255, n & 255].map(function (v) { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); }); return .2126 * r[0] + .7152 * r[1] + .0722 * r[2]; }
  function onColor(hex) { var L = lum(hex); return (1.05 / (L + .05)) >= 4.5 ? '#FFFFFF' : '#111111'; }

  var HK = 'aeon_dc_hist_' + CID, convo = null;
  function scrub(t) { return String(t).replace(/\b(?:\d[ -]?){12,18}\d\b/g, '[card removed]'); }
  function loadHist() { try { var h = JSON.parse(localStorage.getItem(HK) || '[]'), cut = Date.now() - 30 * 864e5; return h.filter(function (c) { return c.at > cut; }); } catch (e) { return []; } }
  function saveHist(h) { try { localStorage.setItem(HK, JSON.stringify(h.slice(0, 10))); } catch (e) {} }
  function record(role, text, links) {
    if (!convo) convo = { id: String(Date.now()), at: Date.now(), msgs: [] };
    convo.msgs.push({ r: role, t: scrub(text).slice(0, 1000), l: (links || []).map(function (x) { return { title: x.title, url: x.url }; }) });
    var h = loadHist().filter(function (c) { return c.id !== convo.id; }); h.unshift(convo); saveHist(h);
  }
  fetch(API + '/api/config/' + CID).then(function (r) { return r.json(); }).then(function (c) {
    cfg = c; var langs = c.languages || ['en']; if (langs.indexOf(lang) < 0) lang = 'en'; build();
  });

  function build() {
    if (cfg.font_url && !document.querySelector('link[data-aeon-font]')) { var fl = document.createElement('link'); fl.rel = 'stylesheet'; fl.href = cfg.font_url; fl.setAttribute('data-aeon-font', '1'); document.head.appendChild(fl); }
    var host = document.createElement('div'); host.id = 'aeon-donor-care';
    document.body.appendChild(host);
    var root = host.attachShadow({ mode: 'open' });
    var P = cfg.primary_color || '#2A6199', A = cfg.accent_color || '#4FC2A3', OP = onColor(P);
    var side = cfg.position === 'bottom-left' ? 'left' : 'right';
    var multi = (cfg.languages || []).length > 1;
    var INK = cfg.ink_color || '#101828', MUTED = '#667085', LINE = '#EAECF0', SOFT = cfg.soft_color || '#F2F4F7';
    var ACT = cfg.action_color || P, ACT_D = cfg.action_color_dark || ACT, ON_ACT = onColor(ACT_D);
    var RING = 'rgba(16,24,40,.08)', FONT = cfg.font_family ? cfg.font_family + ',system-ui,-apple-system,Segoe UI,sans-serif' : 'Inter,system-ui,-apple-system,Segoe UI,Roboto,sans-serif';
    var AV = cfg.avatar_url ? new URL(cfg.avatar_url, API + '/').href : (cfg.logo_url || '');
    root.innerHTML = '<style>' +
      ':host{all:initial}*{box-sizing:border-box;font-family:' + FONT + '}' +
      // Launcher: mascot (or chat icon) on a soft white disc
      '.l{position:fixed;' + side + ':20px;bottom:20px;width:60px;height:60px;border-radius:50%;background:' + P + ';border:0;padding:0;cursor:pointer;box-shadow:0 8px 24px rgba(16,24,40,.16);display:flex;align-items:center;justify-content:center;z-index:2147483646;transition:transform .2s ease}.l:hover{transform:translateY(-2px)}' +
      '.l .li{width:100%;height:100%;border-radius:50%;object-fit:cover}.l:has(.li){background:#fff;width:64px;height:64px}' +
      'button:focus-visible,input:focus-visible,textarea:focus-visible,a:focus-visible,.l:focus-visible{outline:2px solid ' + ACT_D + ';outline-offset:2px}' +
      // Panel
      '.p{position:fixed;' + side + ':20px;bottom:96px;width:384px;height:620px;max-height:calc(100vh - 116px);background:#fff;border-radius:20px;display:none;flex-direction:column;overflow:hidden;box-shadow:0 24px 64px rgba(16,24,40,.18),0 0 0 1px rgba(16,24,40,.06);z-index:2147483647;color:' + INK + '}' +
      '.p.o{display:flex}@media (max-width:480px){.p{left:0;right:0;top:0;bottom:auto;width:100%;height:100%;height:100dvh;max-height:none;border-radius:0}}' +
      // Header: white, quiet, brand only in the name
      '.h{background:#fff;color:' + INK + ';padding:12px 8px 12px 16px;display:flex;align-items:center;gap:10px;border-bottom:1px solid ' + LINE + '}' +
      '.av{width:36px;height:36px;border-radius:50%;background:' + SOFT + ';color:' + P + ';display:flex;align-items:center;justify-content:center;font-weight:600;overflow:hidden;flex:none}.av img{width:100%;height:100%;object-fit:cover}' +
      '.hd{min-width:0;flex:1}.nm{font-weight:600;font-size:15px;line-height:1.25;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.sb{font-size:12px;color:' + MUTED + ';display:flex;align-items:center;gap:6px}.sb:before{content:"";width:7px;height:7px;border-radius:50%;background:#12B76A;flex:none}' +
      '.hb,.x{background:none;border:0;color:' + MUTED + ';cursor:pointer;width:44px;height:44px;display:flex;align-items:center;justify-content:center;flex:none;border-radius:12px;font-size:22px;line-height:1}.hb:hover,.x:hover{background:' + SOFT + ';color:' + INK + '}.hb svg path{stroke:currentColor}' +
      '.lg{background:none;border:1px solid ' + LINE + ';color:' + INK + ';border-radius:999px;min-height:32px;min-width:44px;padding:0 10px;font-size:13px;font-weight:600;cursor:pointer;flex:none}' +
      // Thread
      '.m{flex:1;overflow-y:auto;padding:16px 16px 8px;display:flex;flex-direction:column;gap:6px;font-size:15px;line-height:1.5;scroll-behavior:smooth}' +
      '.b{max-width:82%;padding:9px 14px;border-radius:18px;overflow-wrap:anywhere}.b[dir=rtl]{text-align:right}' +
      '.bot{background:' + SOFT + ';color:' + INK + ';align-self:flex-start;border-bottom-left-radius:6px}.me{background:' + P + ';color:' + OP + ';align-self:flex-end;border-bottom-right-radius:6px;margin-top:6px}' +
      '.bot+.bot{margin-top:-2px}' +
      // Links inside answers: one clear primary, quiet secondaries
      '.lk{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:10px;padding:10px 14px;min-height:44px;border-radius:12px;background:#fff;color:' + P + ';font-weight:600;font-size:14px;text-decoration:none;box-shadow:0 0 0 1px ' + LINE + '}.lk:hover{box-shadow:0 0 0 1.5px ' + ACT + '}.lk span{color:' + ACT_D + ';font-weight:700}' +
      '.lk2{margin-top:6px;font-weight:500}.lmh{font-size:11px;color:' + MUTED + ';margin-top:12px;text-transform:uppercase;letter-spacing:.06em}' +
      '.pt,.st{margin:8px 0 0;padding-inline-start:18px;font-size:14px;line-height:1.5}.pt li,.st li{margin:4px 0}.pt strong{font-weight:600}.sth{font-weight:600;font-size:13px;margin-top:10px}' +
      // Suggestion chips: light outline, brand text
      '.qr{display:flex;flex-wrap:wrap;gap:8px;margin:6px 0 4px}.c{border:1px solid ' + LINE + ';background:#fff;border-radius:999px;padding:0 14px;min-height:44px;font-size:14px;cursor:pointer;color:' + P + ';font-weight:500;transition:background .15s,border-color .15s}.c:hover{background:' + SOFT + ';border-color:' + ACT + '}' +
      '.nav{display:flex;flex-wrap:wrap;gap:8px;margin:2px 0 4px}.nav .c{color:' + MUTED + ';font-weight:400;font-size:13px}' +
      '.fb{display:flex;gap:6px;font-size:12px;color:' + MUTED + ';align-items:center;margin:2px 0 0 4px}.fb button{background:none;border:1px solid ' + LINE + ';border-radius:999px;padding:0 12px;min-height:32px;cursor:pointer;color:' + MUTED + ';font-size:12px}.fb button:hover{color:' + INK + '}' +
      // Escalation form
      'form.e{display:flex;flex-direction:column;gap:10px;background:#fff;border:1px solid ' + LINE + ';border-radius:16px;padding:14px;margin:4px 0;max-width:92%}form.e label{font-size:13px;color:' + INK + ';display:flex;flex-direction:column;gap:6px;font-weight:500}' +
      'form.e input,form.e textarea{border:1px solid ' + LINE + ';border-radius:10px;padding:10px 12px;font-size:15px;width:100%;font-weight:400;color:' + INK + '}form.e input:focus,form.e textarea:focus{border-color:' + ACT + ';outline:none;box-shadow:0 0 0 3px ' + RING + '}.hp{position:absolute;left:-9999px}' +
      '.sbm{background:' + ACT_D + ';color:' + ON_ACT + ';border:0;border-radius:12px;min-height:44px;font-weight:600;cursor:pointer;font-size:15px}' +
      // Composer
      '.in{display:flex;gap:8px;align-items:center;padding:10px 12px 8px 16px;border-top:1px solid ' + LINE + '}.in input{flex:1;min-width:0;border:0;padding:0 4px;height:44px;font-size:16px;background:transparent;color:' + INK + '}.in input:focus{outline:none}.in:focus-within{box-shadow:inset 0 2px 0 ' + ACT + '}' +
      '.sd{width:40px;height:40px;border-radius:50%;border:0;background:' + ACT_D + ';cursor:pointer;display:flex;align-items:center;justify-content:center;flex:none}[dir=rtl] .sd svg{transform:scaleX(-1)}' +
      '.ft{display:flex;justify-content:space-between;align-items:center;padding:0 16px 10px;font-size:11px;color:' + MUTED + '}.ft button{background:none;border:0;color:' + MUTED + ';font-size:12px;cursor:pointer;min-height:32px;padding:0;text-decoration:underline;text-underline-offset:2px}.ft button:hover{color:' + INK + '}' +
      // History view
      '.hv{flex:1;overflow-y:auto;padding:16px;display:none;flex-direction:column;gap:8px;font-size:15px}.hv.o{display:flex}.hi{text-align:left;background:#fff;border:1px solid ' + LINE + ';border-radius:14px;padding:10px 14px;cursor:pointer;font-size:14px;color:' + INK + ';min-height:44px}.hi:hover{background:' + SOFT + '}.hi small{display:block;color:' + MUTED + ';font-size:12px;margin-top:2px}.hn{font-size:12px;color:' + MUTED + '}.hbar{display:flex;gap:8px;flex-wrap:wrap;margin-top:6px}.hv .b{white-space:pre-line}' +
      // Typing dots
      '.ty{display:flex;gap:6px;align-items:center;padding:12px 14px}.ty .sp{width:16px;height:16px;border-radius:50%;border:2px solid rgba(16,24,40,.12);border-top-color:' + P + ';margin-right:4px;animation:spn .8s linear infinite}@keyframes spn{to{transform:rotate(360deg)}}.ty i{width:8px;height:8px;border-radius:50%;background:' + MUTED + ';display:block;opacity:.5}' +
      '@media (prefers-reduced-motion:no-preference){.p.o{animation:u .28s cubic-bezier(.2,.8,.2,1)}@keyframes u{from{transform:translateY(10px) scale(.98);opacity:0}}' +
      '.ent{animation:pop .38s cubic-bezier(.2,.8,.2,1) both}.bot.ent{transform-origin:0 100%}.me.ent{transform-origin:100% 100%}@keyframes pop{from{opacity:0;transform:translateY(6px) scale(.97)}to{opacity:1;transform:none}}' +
      '.ty i{animation:dt 1.4s infinite ease-in-out}.ty i:nth-child(2){animation-delay:.18s}.ty i:nth-child(3){animation-delay:.36s}@keyframes dt{0%,60%,100%{transform:translateY(0);opacity:.4}30%{transform:translateY(-3px);opacity:.9}}' +
      '.fade,.fb{animation:f .4s ease-out both}@keyframes f{from{opacity:0;transform:translateY(3px)}}}' +
      '</style>' +
      '<button class="l" aria-label="Chat with ' + esc(cfg.bot_name) + ', ' + esc(cfg.org_name) + ' Donor Care" aria-expanded="false">' + (cfg.avatar_url ? '<img class="li" alt="" src="' + esc(new URL(cfg.avatar_url, API + '/').href) + '">' : '<svg width="30" height="30" viewBox="0 0 30 30" fill="none" aria-hidden="true"><path d="M7 6h16a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3h-9l-5 5v-5H7a3 3 0 0 1-3-3V9a3 3 0 0 1 3-3z" stroke="' + OP + '" stroke-width="2"/><path d="M15 18l-3.6-3.6a2.3 2.3 0 0 1 3.6-2.8a2.3 2.3 0 0 1 3.6 2.8z" fill="' + OP + '"/></svg>') + '</button>' +
      '<div class="p" role="dialog" aria-label="' + esc(cfg.org_name) + ' Donor Care chat">' +
      '<div class="h"><div class="av">' + (AV ? '<img alt="" src="' + esc(AV) + '">' : esc(cfg.bot_name[0])) + '</div><div class="hd"><div class="nm">' + esc(cfg.bot_name) + '</div><div class="sb"></div></div>' +
      '<button class="hb hh" type="button"><svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M3 10a7 7 0 1 0 2-4.9M3 3v3.5h3.5M10 6v4l2.5 2" stroke="' + OP + '" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button>' +
      '<button class="hb hm" type="button"><svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M3 9l7-6 7 6v8H12v-5H8v5H3z" stroke="' + OP + '" stroke-width="1.8" stroke-linejoin="round"/></svg></button>' +
      (multi ? '<button class="lg" type="button"></button>' : '') + '<button class="x">×</button></div>' +
      '<div class="m" aria-live="polite"></div><div class="hv" role="region"></div>' +
      '<form class="in"><label class="hp" for="q">Message</label><input id="q" autocomplete="off" maxlength="1000" dir="auto"><button class="sd"><svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M3 9h12m-5-5l5 5l-5 5" stroke="' + ON_ACT + '" stroke-width="2" fill="none" stroke-linecap="round"/></svg></button></form>' +
      '<div class="ft"><button class="hu" type="button"></button>' + (cfg.show_powered_by ? '<span>' + esc(T('powered')) + '</span>' : '') + '</div></div>';

    var L = root.querySelector('.l'), Pn = root.querySelector('.p'), M = root.querySelector('.m'), F = root.querySelector('form.in'), Q = root.querySelector('#q'), LG = root.querySelector('.lg');
    function setLang(v) {
      lang = v; try { sessionStorage.setItem('aeon_dc_lang', v); } catch (e) {}
      Pn.setAttribute('lang', v); F.dir = v === 'ar' ? 'rtl' : 'ltr';
      root.querySelector('.sb').textContent = cfg.org_name + ' · ' + T('sub'); Q.placeholder = T('ph');
      root.querySelector('.sd').setAttribute('aria-label', T('send')); root.querySelector('.x').setAttribute('aria-label', T('close'));
      root.querySelector('.hu').textContent = T('human');
      root.querySelector('.hh').setAttribute('aria-label', T('history')); root.querySelector('.hh').title = T('history');
      root.querySelector('.hm').setAttribute('aria-label', T('home')); root.querySelector('.hm').title = T('home');
      if (LG) { LG.textContent = T('toggle'); LG.setAttribute('aria-label', T('toggleLabel')); LG.lang = v === 'ar' ? 'en' : 'ar'; }
    }
    setLang(lang);
    // Phones: opening the chat shows the menu first; the keyboard opens only when the donor taps the input.
    var TOUCH = (window.matchMedia && matchMedia('(pointer:coarse)').matches) || innerWidth <= 480;
    function fq() { if (!TOUCH) Q.focus(); }
    function fit() { var vv = window.visualViewport; if (!vv || innerWidth > 480) { Pn.style.height = ''; Pn.style.top = ''; return; }
      Pn.style.top = vv.offsetTop + 'px'; Pn.style.height = vv.height + 'px'; M.scrollTop = M.scrollHeight; }
    if (window.visualViewport) { visualViewport.addEventListener('resize', function () { if (open) fit(); }); visualViewport.addEventListener('scroll', function () { if (open) fit(); }); }
    function toggle(v) { open = v; Pn.classList.toggle('o', v); L.setAttribute('aria-expanded', v); if (v) { fq(); if (!M.children.length) greet(); fit(); } }
    L.onclick = function () { toggle(!open); };
    root.querySelector('.x').onclick = function () { toggle(false); L.focus(); };
    root.addEventListener('keydown', function (e) { if (e.key === 'Escape' && open) { toggle(false); L.focus(); } });
    root.querySelector('.hu').onclick = function () { send(T('humanMsg')); };
    var HV = root.querySelector('.hv');
    function showChat() { HV.classList.remove('o'); M.style.display = ''; F.style.display = ''; }
    function home() { showChat(); M.innerHTML = ''; sid = null; convo = null; talked = false; try { sessionStorage.removeItem('aeon_dc_sid'); } catch (e) {} greet(); fq(); }
    function showHistory() {
      var h = loadHist(); M.style.display = 'none'; F.style.display = 'none'; HV.classList.add('o'); HV.dir = lang === 'ar' ? 'rtl' : 'ltr';
      HV.innerHTML = '<strong>' + esc(T('history')) + '</strong><div class="hn">' + esc(T('histNote')) + '</div>' +
        (h.length ? h.map(function (c, i) { var first = (c.msgs.filter(function (m) { return m.r === 'me'; })[0] || c.msgs[0] || { t: '' }).t;
          return '<button type="button" class="hi" data-i="' + i + '">' + esc(first.slice(0, 80) || '…') + '<small>' + esc(new Date(c.at).toLocaleString()) + ' · ' + c.msgs.length + '</small></button>'; }).join('') : '<div class="hn">' + esc(T('noHist')) + '</div>') +
        '<div class="hbar"><button type="button" class="c hback">' + esc(T('back')) + '</button><button type="button" class="c hnew">' + esc(T('newChat')) + '</button>' + (h.length ? '<button type="button" class="c hclr">' + esc(T('clearHist')) + '</button>' : '') + '</div>';
      HV.querySelectorAll('.hi').forEach(function (b) { b.onclick = function () { showConvo(h[+b.dataset.i]); }; });
      HV.querySelector('.hback').onclick = showChat; HV.querySelector('.hnew').onclick = home;
      var cl = HV.querySelector('.hclr'); if (cl) cl.onclick = function () { saveHist([]); convo = null; showHistory(); };
      HV.querySelector('button').focus();
    }
    function showConvo(c) {
      HV.innerHTML = '<div class="hn">' + esc(new Date(c.at).toLocaleString()) + '</div>' + c.msgs.map(function (m) {
        return '<div class="b ' + (m.r === 'me' ? 'me' : 'bot') + '" dir="auto">' + esc(m.t) + (m.l || []).map(function (l) { return '<a class="lk" target="_blank" rel="noopener" href="' + esc(l.url) + '">' + esc(l.title) + ' <span aria-hidden="true">→</span></a>'; }).join('') + '</div>'; }).join('') +
        '<div class="hbar"><button type="button" class="c hback">' + esc(T('back')) + '</button><button type="button" class="c hnew">' + esc(T('newChat')) + '</button></div>';
      HV.querySelector('.hback').onclick = showHistory; HV.querySelector('.hnew').onclick = home; HV.scrollTop = 0;
    }
    root.querySelector('.hh').onclick = function () { if (!open) toggle(true); showHistory(); };
    root.querySelector('.hm').onclick = home;
    function nav() { var w = document.createElement('div'); w.className = 'nav'; w.dir = lang === 'ar' ? 'rtl' : 'ltr';
      [[T('another'), function () { w.remove(); fq(); }], [T('home'), home]].forEach(function (x) { var b = document.createElement('button'); b.type = 'button'; b.className = 'c'; b.textContent = x[0]; b.onclick = x[1]; w.appendChild(b); });
      w.classList.add('ent'); M.appendChild(w); glide(); }
    if (LG) LG.onclick = function () { setLang(lang === 'ar' ? 'en' : 'ar'); if (!talked) { M.innerHTML = ''; greet(); } fq(); };

    var RM = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    function typingDots() { var d = add('bot ty', '<span class="sp" aria-hidden="true"></span><i></i><i></i><i></i>'); d.setAttribute('aria-label', T('typing')); d.setAttribute('role', 'status'); return d; }
    function busy(v) { M.setAttribute('aria-busy', v ? 'true' : 'false'); Q.disabled = false; }
    function stick() { M.scrollTop = M.scrollHeight; }
    function glide() { if (RM || !M.scrollTo) return stick(); M.scrollTo({ top: M.scrollHeight, behavior: 'smooth' }); }
    function add(cls, html, rtl) { var d = document.createElement('div'); d.className = 'b ent ' + cls; d.dir = rtl ? 'rtl' : 'auto'; d.innerHTML = html; M.appendChild(d); glide(); return d; }
    function chips(list) { if (!list || !list.length) return; var w = document.createElement('div'); w.className = 'qr'; w.dir = lang === 'ar' ? 'rtl' : 'ltr'; list.forEach(function (t) { var b = document.createElement('button'); b.className = 'c'; b.type = 'button'; b.textContent = t; b.onclick = function () { w.remove(); send(t); }; w.appendChild(b); }); w.classList.add('ent'); M.appendChild(w); glide(); }
    function greet() {
      var ar = lang === 'ar' && cfg.greeting_ar;
      add('bot', esc(ar ? cfg.greeting_ar : cfg.greeting), !!ar);
      chips(ar ? (cfg.quick_replies_ar || cfg.quick_replies) : cfg.quick_replies);
    }
    function feedback() { var f = document.createElement('div'); f.className = 'fb'; f.dir = lang === 'ar' ? 'rtl' : 'ltr'; f.innerHTML = esc(T('helped')) + ' <button type="button">' + esc(T('yes')) + '</button><button type="button">' + esc(T('no')) + '</button>'; var bs = f.querySelectorAll('button'); bs[0].onclick = function () { fb(true, f); }; bs[1].onclick = function () { fb(false, f); }; M.appendChild(f); }
    function fb(ok, el) { el.textContent = ok ? T('thanks') : T('sorry'); post('/api/feedback', { helpful: ok }); if (!ok) chips([T('human')]); }
    function post(path, data) { data.client_id = CID; data.session_id = sid; data.lang = lang; try { data.tz = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch (e) {} return fetch(API + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) }).then(function (r) { return r.json(); }); }

    // Split a reply into chat-sized bubbles: about two sentences / ~220 chars each (never mid-sentence).
    // Split a reply into chat-sized bubbles (~2 sentences / 220 chars), never mid-sentence. A sentence only ends at
    // . ! ? followed by a space and a capital letter, and never after an abbreviation or initial ("U.S.", "e.g.",
    // "Dr.", "No. 5"), so "a U.S. nonprofit" stays in one piece. (Day 11 QA fix)
    function sentences(text) {
      var t = String(text), out = [], start = 0, ABBR = /(?:^|[\s(])(?:[A-Za-z]|[A-Z][a-z]?\.[A-Z]|e\.g|i\.e|etc|vs|Dr|Mr|Mrs|Ms|St|No|Inc|Ltd|Jr|Sr|approx|U\.S|U\.K)$/;
      for (var i = 0; i < t.length; i++) {
        var ch = t[i]; if (!/[.!?؟]/.test(ch)) continue;
        var k = i; while (k + 1 < t.length && /[.!?؟"')\]]/.test(t[k + 1])) k++;
        var rest = t.slice(k + 1);
        if (!/^\s+["'(]?[A-Z0-9؀-ۿ]/.test(rest)) continue;         // next sentence must start with a capital/digit
        if (ch === '.' && ABBR.test(t.slice(start, i))) continue;              // "U.S." "e.g." "Dr."
        out.push(t.slice(start, k + 1).trim()); start = k + 1;
      }
      var last = t.slice(start).trim(); if (last) out.push(last);
      return out.length ? out : [t];
    }
    function bubbles(text) {
      var out = [], cur = '', n = 0;
      sentences(text).forEach(function (p) { if (cur && (cur.length + p.length > 220 || n >= 2)) { out.push(cur); cur = p; n = 1; } else { cur = cur ? cur + ' ' + p : p; n++; } });
      if (cur) out.push(cur); return out.length ? out : [String(text)];
    }
    // Type text into el (fast, capped at ~1.1s per bubble). Reduced motion = instant.
    function typeInto(el, text, done) {
      if (RM) { el.textContent = text; return done(); }
      var i = 0, frames = Math.min(text.length, 90), step = Math.max(1, Math.ceil(text.length / frames)), dt = Math.max(18, Math.min(32, 2600 / frames)); // ~35 chars/s, <= ~2.6s
      (function tick() { i = Math.min(text.length, i + step); el.textContent = text.slice(0, i); stick(); if (i < text.length) setTimeout(tick, dt); else done(); })();
    }
    function render(r) {
      if (r.lang && r.lang !== lang && (cfg.languages || []).indexOf(r.lang) >= 0) setLang(r.lang);
      var rtl = r.lang === 'ar', parts = bubbles(r.text || ''), n = 0;
      record('bot', r.text + (r.steps ? '\n' + r.steps.map(function (x, i) { return (i + 1) + '. ' + x; }).join('\n') : ''), r.links);
      (function next() {
        var last = n === parts.length - 1, b = add('bot', '', rtl), span = document.createElement('span'); b.appendChild(span);
        typeInto(span, parts[n], function () {
          if (!last) { n++; var d = typingDots(); return setTimeout(function () { d.remove(); next(); }, RM ? 0 : 900); }
          // Extras appear after the last bubble finishes typing.
          var extra = '';
          // Bullets: "Label: text" renders the label in bold.
          if (r.points && r.points.length) extra += '<ul class="pt">' + r.points.map(function (x) { var m = String(x).match(/^([^:]{2,40}):\s+(.*)$/); return '<li>' + (m ? '<strong>' + esc(m[1]) + ':</strong> ' + esc(m[2]) : esc(x)) + '</li>'; }).join('') + '</ul>';
          if (r.steps && r.steps.length) extra += '<div class="sth">' + esc(T('quickGuide')) + '</div><ol class="st">' + r.steps.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ol>';
          (r.links || []).forEach(function (l, i) {
            if (i === 1) extra += '<div class="lmh">' + esc(T('learnMore')) + '</div>';
            extra += '<a class="' + (i ? 'lk lk2' : 'lk') + '" target="_blank" rel="noopener" href="' + esc(l.url) + '">' + esc(l.title) + ' <span aria-hidden="true">' + (rtl ? '←' : '→') + '</span></a>'; });
          if (extra) { var x = document.createElement('div'); x.className = 'fade'; x.innerHTML = extra; b.appendChild(x); }
          busy(false); M.scrollTop = M.scrollHeight;
          if (r.collect && r.confirm) confirmAsk(rtl);
          else if (r.collect) form(rtl);
          else { var hasSuggest = r.quick_replies && r.quick_replies.length; chips(r.quick_replies); if (r.type === 'answer' && (r.links || []).length) feedback(); if (r.type === 'answer' && !hasSuggest) nav(); }
        });
      })();
    }
    // Ask before a non-urgent hand-off. "Yes" shows the quick questions; "No" keeps chatting.
    function confirmAsk(rtl) {
      var w = document.createElement('div'); w.className = 'qr ent'; w.dir = rtl ? 'rtl' : 'ltr';
      [[T('yesPlease'), function () { w.remove(); add('me', esc(T('yesPlease'))); record('me', T('yesPlease')); say(T('formIntro'), function () { form(rtl); }); }],
       [T('noThanks'), function () { w.remove(); add('me', esc(T('noThanks'))); record('me', T('noThanks')); say(T('declined'), function () { chips(cfg.quick_replies); nav(); }); }]]
        .forEach(function (x) { var b = document.createElement('button'); b.type = 'button'; b.className = 'c'; b.textContent = x[0]; b.onclick = x[1]; w.appendChild(b); });
      M.appendChild(w); glide();
    }
    // A short local bot line with the same dots + typing feel.
    function say(text, then) {
      var d = typingDots();
      setTimeout(function () { d.remove(); var b = add('bot', ''), sp = document.createElement('span'); b.appendChild(sp); record('bot', text); typeInto(sp, text, then || function () {}); }, RM ? 0 : 900);
    }
    function form(rtl) {
      var f = document.createElement('form'); f.className = 'e'; if (rtl) f.dir = 'rtl';
      f.innerHTML = '<label>' + esc(T('name')) + '<input name="name" autocomplete="name" required></label><label>' + esc(T('email')) + '<input name="email" type="email" autocomplete="email" dir="ltr" required></label><label>' + esc(T('more')) + '<textarea name="details" rows="2" dir="auto"></textarea></label><input class="hp" name="website" tabindex="-1" autocomplete="off" aria-hidden="true"><button class="sbm">' + esc(T('submit')) + '</button>';
      f.onsubmit = function (e) { e.preventDefault(); var d = Object.fromEntries(new FormData(f)); f.querySelector('button').disabled = true; var ty = typingDots(); ty.setAttribute('aria-label', T('creating')); var t1 = Date.now();
        post('/api/escalate', d).then(function (r) { setTimeout(function () { ty.remove(); if (r.ok) { f.remove(); var b = add('bot', '', r.lang === 'ar'), sp = document.createElement('span'); b.appendChild(sp); record('bot', r.text); typeInto(sp, r.text, function () { nav(); }); } else { f.querySelector('button').disabled = false; add('bot', esc(r.text || T('check'))); } }, RM ? 0 : Math.max(0, 1200 - (Date.now() - t1))); }); };
      M.appendChild(f); M.scrollTop = M.scrollHeight; if (!TOUCH) f.querySelector('input').focus();
    }
    function send(t) {
      // Clear leftover suggestion/menu buttons so the thread stays clean, like a messaging app.
      M.querySelectorAll('.qr, .nav, .fb').forEach(function (x) { x.remove(); });
      talked = true; add('me', esc(t)); record('me', t); var ty = typingDots(); var t0 = Date.now(); busy(true);
      post('/api/chat', { text: t }).then(function (r) { if (r.session_id) { sid = r.session_id; try { sessionStorage.setItem('aeon_dc_sid', sid); } catch (e) {} }
        // WhatsApp-style: keep the dots up for a natural beat (longer for longer replies), then type the reply out.
        var wait = RM ? 0 : Math.max(0, Math.min(2200, 900 + String(r.text || '').length * 5) - (Date.now() - t0));
        setTimeout(function () { ty.remove(); render(r); }, wait); })
        .catch(function () { ty.remove(); busy(false); add('bot', esc(T('offline'))); });
    }
    F.onsubmit = function (e) { e.preventDefault(); var t = Q.value.trim(); if (!t) return; Q.value = ''; send(t); };
  }
})();
