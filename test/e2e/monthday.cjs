// Day 30: month question + follow-up in the browser (/demo?client=kbsite, winter page) at 1280 + 375, plus a
// server-level multi-turn replay over HTTP for the KB client (demo: ask-first + follow-ups).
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
    const a1 = await ask('is the winter appeal running in july?');
    if (!/November to February/.test(a1)) throw new Error(`${width}: month answer missing: ${a1}`);
    if (!await H.locator('a[href*="/programs/winter"]').count()) throw new Error(`${width}: winter page link missing`);
    const a2 = await ask('what does it provide?');
    if (!/blankets/.test(a2)) throw new Error(`${width}: follow-up not answered from the winter page: ${a2}`);
    const overflow = await p.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    if (overflow) throw new Error(`${width}: horizontal overflow`);
    if (errs.length) throw new Error(`${width}: page errors ${errs.join('; ')}`);
    if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/monthday-${width}.png` });
    out.push(`${width}: month + follow-up ok`); await ctx.close();
  }
  // HTTP multi-turn for the KB client: one session carries the ask-first question and the follow-up
  const say = (text, session_id) => fetch(BASE + '/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_id: 'demo', text, session_id }) }).then(r => r.json());
  let r = await say('I need my tax receipt'); const sid = r.session_id;
  if (!/how did you give/i.test(r.text)) throw new Error('demo ask-first missing: ' + r.text);
  r = await say('I gave online', sid); if (!/Receipts/.test(r.text)) throw new Error('demo ask-first answer missing: ' + r.text);
  r = await say('how do I cancel my monthly gift?', sid); r = await say('and if I want to pause it?', sid);
  if (!/paus/i.test(r.text)) throw new Error('demo follow-up missing: ' + r.text);
  out.push('demo HTTP multi-turn ok');
  await b.close(); console.log('monthday PASS', out.join(' | '));
})().catch(e => { console.error('monthday FAIL', e.message); process.exit(1); });
