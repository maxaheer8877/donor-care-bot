// Day 33: offline follow-up in /demo ("I need my tax receipt" -> "I gave online" -> "and for bank transfers?") reaches the
// offline-gift hand-off with the Yes/No confirm chips; "Yes" shows the ticket form. 1280 + 375, no overflow, no page errors.
const { chromium } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8799';
(async () => {
  const b = await chromium.launch(), out = [];
  for (const width of [1280, 375]) {
    const ctx = await b.newContext({ viewport: { width, height: 800 } }), errs = [], p = await ctx.newPage();
    p.on('pageerror', e => errs.push(e.message));
    await p.goto(BASE + '/demo'); const H = p.locator('#aeon-donor-care'); await H.locator('.l').click();
    await H.locator('.b.bot').first().waitFor({ timeout: 25000 });
    const ask = async text => { const n = await H.locator('.b.bot').count(); await H.locator('#q').fill(text); await H.locator('.sd').click();
      await H.locator('.b.bot').nth(n).waitFor({ timeout: 25000 });
      let prev = '', cur = ''; for (let i = 0; i < 20; i++) { await p.waitForTimeout(700); cur = (await H.locator('.b.bot').allInnerTexts()).slice(n).join(' '); if (cur === prev && cur.length > 20) break; prev = cur; } return cur; };
    await ask('I need my tax receipt'); const r = await ask('I gave online');
    if (!/receipt/i.test(r)) throw new Error(`${width}: receipt answer missing: ${r}`);
    const o = await ask('and for bank transfers?');
    if (!/Donor Care team/i.test(o)) throw new Error(`${width}: offline hand-off missing: ${o}`);
    const chips = H.locator('.qr .c'); await chips.first().waitFor({ timeout: 10000 });
    if (await chips.count() !== 2) throw new Error(`${width}: expected Yes/No confirm chips`);
    await chips.first().click(); await H.locator('form.e').waitFor({ timeout: 10000 });
    if (await p.evaluate(() => document.documentElement.scrollWidth > innerWidth)) throw new Error(`${width}: horizontal overflow`);
    if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/offline-${width}.png` });
    if (errs.length) throw new Error(`${width}: page errors ${errs.join('; ')}`);
    out.push(`${width}: offline follow-up -> confirm -> form ok`); await ctx.close();
  }
  await b.close(); console.log('offline PASS', out.join(' | '));
})().catch(e => { console.error('offline FAIL', e.message); process.exit(1); });
