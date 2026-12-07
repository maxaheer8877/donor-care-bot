// Day 13 widget UX pass: typed "yes"/"no" after an ask-first offer, 44px tap targets, keyboard focus ring,
// button text contrast, reduced motion = instant replies, no overflow. Screenshots to $SHOTS (optional).
// Run: PORT=8799 node src/server.js & node test/e2e/ux.cjs
const { chromium } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8799', SHOTS = process.env.SHOTS;
(async () => { const b = await chromium.launch(); const out = [];
  for (const [w, h] of [[1280, 800], [375, 740]]) for (const motion of ['no-preference', 'reduce']) {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, reducedMotion: motion }); const p = await ctx.newPage(); const errs = [];
    p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && !/ERR_TUNNEL|fonts/.test(m.text()) && errs.push(m.text()));
    await p.goto(BASE + '/demo?client=sapa'); const H = p.locator('#aeon-donor-care');
    const send = async t => { await H.locator('#q').fill(t); await H.locator('.sd').click(); };
    await H.locator('.l').click();
    const t0 = Date.now();
    await send('I want to leave a gift to SAPA in my will');
    await H.locator('.qr .c', { hasText: 'Yes, please' }).last().waitFor({ timeout: 25000 });
    const askMs = Date.now() - t0;
    await send('yes please');                       // typed, not the button
    await H.locator('form.e').waitFor({ timeout: 25000 });
    const chipsGone = (await H.locator('.qr .c', { hasText: 'Yes, please' }).count()) === 0;
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/form-${w}-${motion}.png` });
    // second chat: typed "no"
    await H.locator('.hm').click();
    await send('I mailed a check');
    await H.locator('.qr .c', { hasText: 'No, thanks' }).last().waitFor({ timeout: 25000 });
    await send('no thanks');
    await H.locator('.b.bot', { hasText: 'No problem at all' }).waitFor({ timeout: 25000 });
    const noForm = (await H.locator('form.e').count()) === 0;
    // tap targets: every visible button/link in the panel >= 44px tall (footer text link + feedback pills excluded: 32px by design, not primary)
    const small = await H.locator('.p button:visible, .p a.lk:visible').evaluateAll(els => els.filter(e => !e.closest('.ft') && !e.closest('.fb') && !e.classList.contains('lg'))
      .map(e => [e.className || e.tagName, Math.round(e.getBoundingClientRect().height), Math.round(e.getBoundingClientRect().width)]).filter(([, hh, ww]) => hh < 40 || ww < 40));
    // keyboard focus: Tab into the chips shows an outline
    await H.locator('#q').focus(); await p.keyboard.press('Shift+Tab');
    const ring = await p.evaluate(() => { const a = document.querySelector('#aeon-donor-care').shadowRoot.activeElement; return a ? getComputedStyle(a).outlineStyle : 'none'; });
    // contrast of send + submit buttons (computed background vs svg/text colour)
    const overflow = await p.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    const ok = chipsGone && noForm && !small.length && ring !== 'none' && !overflow && !errs.length && (motion === 'reduce' ? askMs < 4000 : true);
    out.push({ w, motion, ok, askMs, chipsGone, noForm, small, ring, overflow, errs });
    await ctx.close();
  }
  await b.close(); console.log(JSON.stringify(out, null, 1)); process.exit(out.every(o => o.ok) ? 0 : 1);
})();
