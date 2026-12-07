// Day 31: day-range + clock-time questions on a KB-site client (/demo?client=kboffice, office page) and an elliptical
// KB follow-up on the demo client ("what about changing the amount?"), in the browser at 1280 + 375.
const { chromium } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8799', KEY = process.env.ADMIN_KEY || 'e2e-admin';
const api = (path, method = 'GET', body) => fetch(BASE + path, { method, headers: { 'x-admin-key': KEY, 'content-type': 'application/json' }, body: body && JSON.stringify(body) }).then(r => r.json());
(async () => {
  await api('/admin/api/knowledge/kboffice/sync', 'POST', { by: 'e2e' });
  for (const pg of (await api('/admin/api/knowledge/kboffice')).pages) if (pg.status !== 'approved') await api(`/admin/api/knowledge/kboffice/${pg.id}/approve`, 'POST', { by: 'e2e' });
  const b = await chromium.launch(), out = [];
  for (const width of [1280, 375]) {
    const ctx = await b.newContext({ viewport: { width, height: 800 } }), errs = [];
    const open = async client => { const p = await ctx.newPage(); p.on('pageerror', e => errs.push(e.message));
      await p.goto(BASE + '/demo?client=' + client); const H = p.locator('#aeon-donor-care'); await H.locator('.l').click();
      await H.locator('.b.bot').first().waitFor({ timeout: 25000 });
      const ask = async text => { const n = await H.locator('.b.bot').count(); await H.locator('#q').fill(text); await H.locator('.sd').click();
        await H.locator('.b.bot').nth(n).waitFor({ timeout: 25000 });
        let prev = '', cur = ''; for (let i = 0; i < 20; i++) { await p.waitForTimeout(700); cur = (await H.locator('.b.bot').allInnerTexts()).slice(n).join(' '); if (cur === prev && cur.length > 20) break; prev = cur; } return cur; };
      return { p, H, ask }; };
    const o = await open('kboffice');
    const a1 = await o.ask('is the donor care office open on saturdays?');
    if (!/Monday to Friday/.test(a1)) throw new Error(`${width}: day-range answer missing: ${a1}`);
    if (!await o.H.locator('a[href*="/office"]').count()) throw new Error(`${width}: office page link missing`);
    const a2 = await o.ask('is the office open at 6pm on friday?');
    if (!/9am to 5pm/.test(a2)) throw new Error(`${width}: hours answer missing: ${a2}`);
    const a3 = await o.ask('is the office open on sunday?'); // Day 35: closed day on a page with two hour ranges
    if (!/Not on Sundays/.test(a3) || !/10am to 2pm/.test(a3)) throw new Error(`${width}: closed-day answer missing: ${a3}`);
    const f1 = await o.ask('what about saturday?'); // Day 37: day-only follow-up after a closed-day answer
    if (!/10am to 2pm/.test(f1) || /Not on Saturdays/.test(f1)) throw new Error(`${width}: day-only follow-up missing: ${f1}`);
    const o2 = await open('kboffice'); // fresh chat: plural "are you open on sundays?" -> closed, then "and on saturday?"
    const b1 = await o2.ask('are you open on sundays?');
    if (!/Not on Sundays/.test(b1)) throw new Error(`${width}: "are you open on sundays" missing: ${b1}`);
    const b2 = await o2.ask('and on saturday?');
    if (!/10am to 2pm/.test(b2)) throw new Error(`${width}: "and on saturday" follow-up missing: ${b2}`);
    if (await o2.p.evaluate(() => document.documentElement.scrollWidth > innerWidth)) throw new Error(`${width}: horizontal overflow (2nd chat)`);
    const a4 = await o.ask('is the office open at 11am on saturday?');
    if (!/10am to 2pm/.test(a4)) throw new Error(`${width}: Saturday hours missing: ${a4}`);
    if (await o.p.evaluate(() => document.documentElement.scrollWidth > innerWidth)) throw new Error(`${width}: horizontal overflow`);
    if (process.env.SHOTS) await o.p.screenshot({ path: `${process.env.SHOTS}/officehours-${width}.png` });
    const d = await open('demo');
    await d.ask('how do I change my monthly gift?'); const g = await d.ask('I gave online');
    if (!/pause, change or cancel/.test(g)) throw new Error(`${width}: monthly gift answer missing: ${g}`);
    const e = await d.ask('what about changing the amount?');
    if (!/pause, change or cancel/.test(e)) throw new Error(`${width}: elliptical follow-up missing: ${e}`);
    if (errs.length) throw new Error(`${width}: page errors ${errs.join('; ')}`);
    out.push(`${width}: office day/hours + elliptical follow-up ok`); await ctx.close();
  }
  await b.close(); console.log('officehours PASS', out.join(' | '));
})().catch(e => { console.error('officehours FAIL', e.message); process.exit(1); });
