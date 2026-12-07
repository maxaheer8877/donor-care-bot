// Browser E2E for the SAPA widget (Fundraise Up portal, LaunchGood hand-off, history, main menu) at 1280 and 375.
// Run: PORT=8799 node src/server.js & node test/e2e/sapa.cjs  (BASE_URL to override, SHOTS=<dir> for screenshots)
const { chromium } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8799';
(async () => { const b = await chromium.launch(); const out = [];
  for (const [w, h] of [[1280, 800], [375, 740]]) {
    const p = await (await b.newContext({ viewport: { width: w, height: h } })).newPage(); const errs = [];
    p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && !/ERR_TUNNEL_CONNECTION_FAILED/.test(m.text()) && errs.push(m.text()));
    await p.goto(BASE + '/demo?client=sapa'); const H = p.locator('#aeon-donor-care');
    const send = async t => { await H.locator('#q').fill(t); await H.locator('.sd').click(); };
    await H.locator('.l').click();
    await H.locator('.c', { hasText: 'My receipt' }).click();
    await H.locator('.c', { hasText: 'SAPA website' }).click();
    await H.locator('a.lk', { hasText: 'SAPA Donor Portal' }).waitFor({ timeout: 15000 });
    const portal = await H.locator('a.lk').last().getAttribute('href');
    const guide = await H.locator('.st li').count();
    if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/sapa-guide-${w}.png` });
    const navShown = await H.locator('.nav .c', { hasText: 'Main menu' }).last().isVisible();
    await H.locator('.nav .c', { hasText: 'Ask another question' }).last().click();
    await send('I gave on LaunchGood, how do I get my receipt');
    await H.locator('.b.bot', { hasText: 'LaunchGood account' }).waitFor({ timeout: 15000 });
    const lgNoLink = (await H.locator('.b.bot', { hasText: 'LaunchGood account' }).locator('a.lk').count()) === 0;
    await send("I can't log in to my donor account");
    await H.locator('.b.bot .st', { hasText: 'newest login email' }).waitFor({ timeout: 15000 });
    // Login help asks before handing off: Yes -> quick questions form
    await H.locator('.qr .c', { hasText: 'Yes, please' }).last().click();
    await H.locator('form.e').waitFor({ timeout: 8000 });
    const loginForm = await H.locator('form.e').count() === 1;
    // Main menu: fresh chat with greeting + quick replies
    await H.locator('.hm').click();
    const fresh = (await H.locator('.m .b').count()) === 1 && (await H.locator('.m .c', { hasText: 'About SAPA' }).count()) === 1;
    // History: previous conversation listed, opens read-only, back + new chat work
    await H.locator('.hh').click();
    const items = await H.locator('.hv .hi').count();
    await H.locator('.hv .hi').first().click();
    const past = await H.locator('.hv .b.me', { hasText: 'LaunchGood' }).count() === 1;
    if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/sapa-history-${w}.png` });
    await H.locator('.hv .hback').click(); await H.locator('.hv .hnew').click();
    const back = await H.locator('#q').isVisible() && !(await H.locator('.hv').isVisible());
    const overflow = await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    const hdr = await H.locator('.h').boundingBox(); const x = await H.locator('.x').boundingBox();
    out.push({ w, steps: guide, portal, navShown, lgNoLink, loginForm, fresh, items, past, back, overflow, closeVisible: x.x + x.width <= hdr.x + hdr.width + 1, errs });
  }
  console.log(JSON.stringify(out, null, 1)); await b.close();
  if (out.some(r => r.errs.length || r.overflow || !r.navShown || !r.lgNoLink || !r.loginForm || !r.fresh || r.items < 1 || r.steps < 3 || !r.past || !r.back || !r.closeVisible || r.portal !== 'https://portal.sapa-usa.org/login')) process.exit(1);
})().catch(e => { console.error(e); process.exit(1); });
