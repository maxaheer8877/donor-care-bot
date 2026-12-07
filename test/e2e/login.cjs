// Day 17: /login -> /admin/users -> add manager -> manager signs in -> /dcm (own client) at 1280 + 375.
// Run via `npm run e2e` (server started by run-all.mjs with ADMIN_KEY; first admin seeded as admin@localhost).
const { chromium } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8799', KEY = process.env.ADMIN_KEY || 'e2e-admin';
(async () => {
  const b = await chromium.launch(); const out = [];
  for (const width of [1280, 375]) {
    const ctx = await b.newContext({ viewport: { width, height: 800 } }), p = await ctx.newPage(), errs = [];
    p.on('pageerror', e => errs.push(e.message));
    await p.goto(BASE + '/login');
    await p.fill('#e', 'admin@localhost'); await p.fill('#p', 'wrong-password'); await p.click('button');
    await p.waitForSelector('#m:has-text("incorrect")');
    await p.fill('#p', KEY); await p.click('button'); await p.waitForURL(/\/admin\/dashboard/);
    await p.goto(BASE + '/admin/users'); await p.waitForSelector('#me:has-text("admin@localhost")');
    const em = `mgr${width}@example.org`;
    await p.fill('[name=email]', em); await p.selectOption('[name=role]', 'manager'); await p.selectOption('#cl', 'demo'); await p.fill('[name=password]', 'manager-pass-' + width);
    await p.click('#add button'); await p.waitForSelector(`#t td:has-text("${em}")`);
    const overflow = await p.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    await p.click('#lo'); await p.waitForURL(/\/login/);
    await p.fill('#e', em); await p.fill('#p', 'manager-pass-' + width); await p.click('button'); await p.waitForURL(/\/dcm/);
    const api = await p.evaluate(() => fetch('/admin/api/clients').then(r => r.json()));
    if (api.clients.length !== 1 || api.clients[0].client_id !== 'demo') throw new Error('manager sees other clients');
    if (overflow || errs.length) throw new Error(`width ${width}: overflow=${overflow} errs=${errs}`);
    out.push({ width, ok: true }); await ctx.close();
  }
  console.log(JSON.stringify(out)); await b.close();
})().catch(e => { console.error(e); process.exit(1); });
