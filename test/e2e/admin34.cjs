// Day 34: admin manages the bot from the browser at 1280 + 375: sign in -> dashboard loads -> Escalation contacts
// (Donor Care Manager + Backup Manager) and Knowledge source (Drive folder link) saved and shown "in use now";
// bad email rejected; Google button hidden while Google sign-in isn't configured. No overflow, no page errors.
const { chromium } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8799', KEY = process.env.ADMIN_KEY || 'e2e-admin';
(async () => {
  const b = await chromium.launch(), out = [];
  for (const width of [1280, 375]) {
    const ctx = await b.newContext({ viewport: { width, height: 900 } }), p = await ctx.newPage(), errs = [];
    p.on('pageerror', e => errs.push(e.message));
    await p.goto(BASE + '/login'); await p.waitForTimeout(400);
    if (await p.isVisible('#gb')) throw new Error(`${width}: Google button shown although Google sign-in is off`);
    await p.fill('#e', 'admin@localhost'); await p.fill('#p', KEY); await p.click('#f button'); await p.waitForURL(/\/admin\/dashboard/);
    await p.waitForSelector('#kpis >> text=/./', { timeout: 15000 });
    const f = p.locator('#st');
    await f.locator('[name=dcm_email]').fill('not-an-email'); await f.locator('button:has-text("Save settings")').click();
    if (!await f.locator('[name=dcm_email]:invalid').count()) throw new Error(`${width}: bad email not flagged`); // browser blocks the save; server also rejects (unit test)
    await f.locator('[name=dcm_name]').fill('Ayesha Khan'); await f.locator('[name=dcm_email]').fill(`ayesha${width}@hoperelief.example.org`);
    await f.locator('[name=backup_name]').fill('Omar Ali'); await f.locator('[name=backup_email]').fill('omar@hoperelief.example.org');
    await f.locator('[name=ksrc]').selectOption('drive'); await f.locator('[name=kval]').fill('https://drive.google.com/drive/folders/folderHOPE1?usp=sharing');
    await f.locator('button:has-text("Save settings")').click(); await p.waitForSelector('#smsg:not(.err):has-text("Saved")', { timeout: 10000 });
    await p.reload(); await p.waitForSelector(`#eff:has-text("ayesha${width}@hoperelief.example.org")`, { timeout: 15000 });
    if (!/omar@hoperelief/.test(await p.textContent('#eff'))) throw new Error(`${width}: backup not in use`);
    if (!/folderHOPE1/.test(await p.textContent('#kst'))) throw new Error(`${width}: knowledge status missing: ${await p.textContent('#kst')}`);
    if (await f.locator('[name=ksrc]').inputValue() !== 'drive') throw new Error(`${width}: knowledge source not kept`);
    if (await p.evaluate(() => document.documentElement.scrollWidth > innerWidth)) throw new Error(`${width}: horizontal overflow`);
    if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/admin34-${width}.png`, fullPage: true });
    // reset to config so other specs see the default demo client
    await f.locator('[name=dcm_name]').fill(''); await f.locator('[name=dcm_email]').fill(''); await f.locator('[name=backup_name]').fill(''); await f.locator('[name=backup_email]').fill('');
    await f.locator('[name=ksrc]').selectOption('config'); await f.locator('button:has-text("Save settings")').click(); await p.waitForSelector('#smsg:not(.err):has-text("Saved")');
    if (errs.length) throw new Error(`${width}: page errors ${errs.join('; ')}`);
    out.push(`${width}: contacts + knowledge source saved and in use`); await ctx.close();
  }
  await b.close(); console.log('admin34 PASS', out.join(' | '));
})().catch(e => { console.error('admin34 FAIL', e.message); process.exit(1); });
