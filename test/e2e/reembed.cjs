// Day 25: Re-embed + inline keyword check in /admin/kb, at 1280 + 375, against the embeddings server that run-all.mjs
// starts (EMB_BASE_URL: mock embeddings, vectors seeded by an older model). Skips cleanly without EMB_BASE_URL.
// 1280: stale banner + Re-embed button -> click -> "Re-embedded N chunks, removed M old vectors" -> "Vectors: N (e2e-new)",
// no stale; widget paraphrase with no shared words answers from the approved page. Both widths: client "kblint"
// (demo copy with a seeded duplicate keyword) shows "Keyword check: ... also on ..." on the owning entries.
const { chromium } = require('playwright');
const BASE = process.env.EMB_BASE_URL, KEY = process.env.ADMIN_KEY || 'e2e-admin';
if (!BASE) { console.log('reembed: skipped (no EMB_BASE_URL; run via npm run e2e)'); process.exit(0); }
(async () => {
  const b = await chromium.launch(); const out = [];
  for (const width of [1280, 375]) {
    const ctx = await b.newContext({ viewport: { width, height: 800 } }), p = await ctx.newPage(), errs = [];
    p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && !/ERR_TUNNEL|fonts|Failed to load resource/.test(m.text()) && errs.push(m.text()));
    await p.goto(BASE + '/admin/kb'); await p.fill('#key', KEY); await p.click('#k button');
    await p.waitForSelector('#cl option[value="kbsite"]', { state: 'attached' }); await p.selectOption('#cl', 'kbsite'); await p.click('#k button');
    await p.waitForSelector('#kvec:has-text("Vectors:")');
    const v0 = await p.locator('#kvec').innerText();
    if (width === 1280) {
      if (!/from an old model, re-embed needed/.test(v0)) throw new Error('stale banner missing: ' + v0);
      if (!(await p.locator('#kre').isVisible())) throw new Error('Re-embed button hidden with embeddings on');
      await p.click('#kre'); await p.waitForSelector('#kvec:has-text("Re-embedded")');
      const msg = await p.locator('#kvec').innerText(); const m = msg.match(/Re-embedded (\d+) chunks, removed (\d+) old/);
      if (!m || +m[1] < 1 || +m[2] < 1) throw new Error('re-embed result: ' + msg);
    }
    await p.waitForSelector('#kvec:has-text("(e2e-new)")', { timeout: 10000 });
    const v1 = await p.locator('#kvec').innerText();
    if (/old model/.test(v1) || !/Vectors: [1-9]\d* \(e2e-new\)/.test(v1)) throw new Error('after re-embed: ' + v1);
    const overflowKb = await p.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    // inline keyword check on the seeded duplicate
    await p.selectOption('#cl', 'kblint'); await p.click('#k button');
    await p.waitForSelector('.lint:has-text("Keyword check")', { timeout: 15000 });
    const lints = await p.locator('.lint').allInnerTexts();
    if (lints.length < 2 || !lints.every(t => /also on/.test(t))) throw new Error('keyword check: ' + JSON.stringify(lints));
    // widget answers a no-shared-words paraphrase from the approved page via embeddings
    const d = await ctx.newPage(); d.on('pageerror', e => errs.push(e.message));
    await d.goto(BASE + '/demo?client=kbsite'); await d.locator('#aeon-donor-care .l').click();
    const H = d.locator('#aeon-donor-care'); await H.locator('.b.bot').first().waitFor({ timeout: 25000 }); const n = await H.locator('.b.bot').count();
    await H.locator('#q').fill('any weekend food volunteering?'); await H.locator('.sd').click(); await H.locator('.b.bot').nth(n).waitFor({ timeout: 25000 });
    await d.waitForTimeout(2500); const ans = await H.locator('.p').innerText();
    if (!/10am|kitchen/i.test(ans)) throw new Error('semantic answer missing: ' + ans.slice(-200));
    const overflowDemo = await d.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    if (overflowKb || overflowDemo || errs.length) throw new Error(`width ${width}: overflow=${overflowKb}/${overflowDemo} errs=${errs}`);
    out.push({ width, ok: true, lints: lints.length }); await ctx.close();
  }
  console.log(JSON.stringify(out)); await b.close();
})().catch(e => { console.error(e); process.exit(1); });
