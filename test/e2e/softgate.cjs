// Day 28: soft time gate + pronoun follow-up in the browser, /demo?client=kbsite at 1280 + 375.
// Pages are synced + approved through the admin API first (idempotent; knowledge.cjs may already have done it).
const { chromium } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8799', KEY = process.env.ADMIN_KEY || 'e2e-admin';
const api = (path, method = 'GET', body) => fetch(BASE + path, { method, headers: { 'x-admin-key': KEY, 'content-type': 'application/json' }, body: body && JSON.stringify(body) }).then(r => r.json());
(async () => {
  await api('/admin/api/knowledge/kbsite/sync', 'POST', { by: 'e2e' });
  for (const pg of (await api('/admin/api/knowledge/kbsite')).pages) if (pg.status !== 'approved') await api(`/admin/api/knowledge/kbsite/${pg.id}/approve`, 'POST', { by: 'e2e' });
  const b = await chromium.launch(), out = [];
  for (const width of [1280, 375]) {
    const ctx = await b.newContext({ viewport: { width, height: 800 } }), p = await ctx.newPage(), errs = [];
    p.on('pageerror', e => errs.push(e.message));
    await p.goto(BASE + '/demo?client=kbsite'); const H = p.locator('#aeon-donor-care'); await H.locator('.l').click();
    await H.locator('.b.bot').first().waitFor({ timeout: 25000 });
    const ask = async text => { const n = await H.locator('.b.bot').count(); await H.locator('#q').fill(text); await H.locator('.sd').click();
      await H.locator('.b.bot').nth(n).waitFor({ timeout: 25000 });
      let prev = '', cur = ''; for (let i = 0; i < 20; i++) { await p.waitForTimeout(700); cur = (await H.locator('.b.bot').allInnerTexts()).slice(n).join(' '); if (cur === prev && cur.length > 20) break; prev = cur; } return cur; }; // bubbles arrive one by one
    const a1 = await ask('is the kitchen open on sundays?');
    if (!/every Saturday from 10am to 2pm/.test(a1)) throw new Error(`${width}: soft-gate answer missing: ${a1}`);
    if (/gala/i.test(a1)) throw new Error(`${width}: unrelated gala sentence appended`);
    const links = await H.locator('a[href*="/about"]').count(); if (!links) throw new Error(`${width}: page link missing`);
    const a2 = await ask('where is it held?');
    if (!/Riverside Hall/.test(a2)) throw new Error(`${width}: follow-up not answered from the same page: ${a2}`);
    const overflow = await p.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    if (overflow) throw new Error(`${width}: horizontal overflow`);
    if (errs.length) throw new Error(`${width}: page errors ${errs.join('; ')}`);
    if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/softgate-${width}.png` });
    out.push(`${width}: soft gate + follow-up ok`); await ctx.close();
  }
  await b.close(); console.log('softgate PASS', out.join(' | '));
})().catch(e => { console.error('softgate FAIL', e.message); process.exit(1); });
