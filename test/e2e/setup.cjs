// /admin/setup wizard at 1280 + 375: admin key sign-in -> 7 steps -> create nonprofit -> snippet + self-check;
// checklist tab; required-field check blocks Next; widget loads for the new client. No overflow, no JS errors.
const { chromium } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8799', KEY = process.env.ADMIN_KEY || 'e2e-admin';
(async () => {
  const b = await chromium.launch(); const out = [];
  for (const width of [1280, 375]) {
    const ctx = await b.newContext({ viewport: { width, height: 800 } }), p = await ctx.newPage(), errs = [];
    p.on('pageerror', e => errs.push(e.message));
    await p.goto(BASE + '/admin/setup'); await p.waitForSelector('#auth:not([hidden])');
    await p.fill('#ak', KEY); await p.click('#kf button'); await p.waitForSelector('#auth', { state: 'hidden' });
    await p.waitForSelector('#gmst:has-text("Not connected")', { state: 'attached' });
    await p.click('#t2'); await p.waitForSelector('#cl:has-text("Donate page")'); const ovC = await p.evaluate(() => document.documentElement.scrollWidth > innerWidth); await p.click('#t1');
    await p.click('#next'); if (!(await p.locator('.step[data-t="Organisation"]').isVisible())) throw new Error('Next did not stop on empty required field');
    const org = 'Cedar Lane Food Bank ' + width, d = 'cedar' + width + '.example.org';
    await p.fill('[name=org_name]', org); await p.fill('[name=website]', 'https://' + d); await p.click('#next');
    await p.click('#next');
    await p.fill('[name=l_donate]', `https://${d}/donate`); await p.fill('[name=l_contact]', `https://${d}/contact`); await p.fill('[name=l_portal]', `https://${d}/account`); await p.fill('[name=l_faq]', `https://${d}/faq`); await p.click('#next');
    await p.fill('[name=dcm_email]', `care@${d}`); await p.fill('[name=backup_email]', `boss@${d}`); await p.click('#next');
    await p.click('#next'); await p.waitForSelector('#aist'); const ovS = await p.evaluate(() => document.documentElement.scrollWidth > innerWidth); await p.click('#next');
    await p.waitForSelector('#rev:has-text("Cedar Lane")'); await p.click('#go');
    await p.waitForSelector('#fmsg.ok:has-text("Created")'); const msg = await p.locator('#fmsg').innerText();
    const snip = await p.locator('#snip').innerText(); if (!snip.includes('data-client-id="cedar-lane-food-bank-' + width + '"')) throw new Error('bad snippet ' + snip);
    const overflow = await p.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    const r = await p.request.get(BASE + '/api/config/cedar-lane-food-bank-' + width).catch(() => null);
    out.push({ width, ok: true, msg, overflow: overflow || ovC || ovS, config: r ? r.status() : null, errs });
    if (!r || r.status() !== 200) throw new Error('new client config not served');
    if (overflow || ovC || ovS) throw new Error('horizontal overflow at ' + width); if (errs.length) throw new Error('JS errors: ' + errs.join('; '));
    await ctx.close();
  }
  await b.close(); console.log(JSON.stringify(out, null, 1));
})().catch(e => { console.error(e); process.exit(1); });
