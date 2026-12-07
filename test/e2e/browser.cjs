// Browser E2E for /demo, /dcm and /admin/kb at desktop (1280) and mobile (375). Not part of `npm test` (needs Playwright).
// Run: start the server on PORT=8799 with DCM_PASSWORD=e2e-pass ADMIN_KEY=e2e-admin and CLIENTS_DIR = a temp copy of
// config/clients (approve/edit/restore write the config) and QA_DIR = a temp copy of config/qa, then `node test/e2e/browser.cjs` (BASE_URL to override).
const { chromium } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8799';
const PASS = process.env.DCM_PASSWORD || 'e2e-pass';
const AKEY = process.env.ADMIN_KEY || 'e2e-admin';
const chat = async text => (await (await fetch(BASE + '/api/chat', { method: 'POST', body: JSON.stringify({ client_id: 'demo', text }) })).json()).text;
(async () => {
  const b = await chromium.launch(); const results = [];
  for (const [w, h] of [[1280, 800], [375, 740]]) {
    const ctx = await b.newContext({ viewport: { width: w, height: h } });
    const p = await ctx.newPage(); const errs = [];
    p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && !/ERR_TUNNEL_CONNECTION_FAILED/.test(m.text()) && errs.push(m.text()));
    await p.goto(BASE + '/demo');
    const host = p.locator('#aeon-donor-care');
    await host.locator('.l').click();
    await host.locator('.c', { hasText: 'My receipt' }).click();
    await host.locator('.c', { hasText: 'Our website' }).click();
    await host.locator('a.lk').first().waitFor();
    const portal = await host.locator('a.lk').first().getAttribute('href');
    // Arabic is off for launch: Arabic input still gets an English reply with the English link title
    await host.locator('#q').fill('كيف أدفع الزكاة؟'); await host.locator('.sd').click();
    await host.locator('a.lk', { hasText: 'Give Zakat' }).waitFor({ timeout: 5000 });
    const enOnly = (await host.locator('.lg').count()) === 0 && (await host.locator('.b.bot[dir=rtl]').count()) === 0;
    // Unmatched question (feeds the DCM "couldn't answer" list)
    const unq = `do you have a gala dinner ${w}`;
    await host.locator('#q').fill(unq); await host.locator('.sd').click();
    await host.locator('.b.bot', { hasText: 'quite catch' }).last().waitFor({ timeout: 5000 });
    // Escalation form -> ticket
    await host.locator('#q').fill('I want a refund'); await host.locator('.sd').click();
    await host.locator('form.e input[name=name]').fill('Test Donor ' + w);
    await host.locator('form.e input[name=email]').fill(`test${w}@example.com`);
    await host.locator('.sbm').click();
    const conf = await host.locator('.b.bot', { hasText: /DC-\d+/ }).textContent({ timeout: 5000 });
    const ticketId = conf.match(/DC-\d+/)[0];
    const box = await host.locator('.p').boundingBox();
    const overflow = await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/demo-${w}.png` });
    await p.close(); await ctx.close();

    // Ticket closed, donor replies NO through the CSAT relay endpoint (what n8n workflow 3 posts) -> reopened
    await fetch(`${BASE}/admin/close/${ticketId}`, { method: 'POST', headers: { 'x-admin-key': AKEY } });
    const cs = await (await fetch(BASE + '/api/csat', { method: 'POST', headers: { 'x-csat-secret': process.env.CSAT_WEBHOOK_SECRET || AKEY },
      body: JSON.stringify({ from: `Test Donor <test${w}@example.com>`, subject: `Re: Was your request ${ticketId} resolved?`, text: 'No, still waiting' }) })).json();

    // DCM view: CSAT badge, assign to me, add an internal note, see unanswered question, draft a KB entry from it
    const dctx = await b.newContext({ viewport: { width: w, height: h }, httpCredentials: { username: 'ayesha', password: PASS } });
    const d = await dctx.newPage(); const derrs = [];
    d.on('pageerror', e => derrs.push(e.message)); d.on('console', m => m.type() === 'error' && !/ERR_TUNNEL_CONNECTION_FAILED/.test(m.text()) && derrs.push(m.text()));
    await d.goto(BASE + '/dcm');
    const card = d.locator(`.t[data-id="${ticketId}"]`); await card.waitFor({ timeout: 5000 });
    const csatBadge = (await card.locator('.csat', { hasText: 'donor says not resolved' }).count()) === 1 && cs.reopened === true;
    const csatLine = await d.locator('#cs').textContent();
    await card.locator('.assign').click();
    await d.locator(`.t[data-id="${ticketId}"] .asg`, { hasText: 'ayesha' }).waitFor({ timeout: 5000 });
    const assigned = (await d.locator(`.t[data-id="${ticketId}"] .assign`).count()) === 0;
    await d.locator(`.t[data-id="${ticketId}"] .nf input`).fill('Called bank, waiting on statement');
    await d.locator(`.t[data-id="${ticketId}"] .nf button`).click();
    await d.locator(`.t[data-id="${ticketId}"] .note`, { hasText: 'Called bank' }).waitFor({ timeout: 5000 });
    const uq = d.locator('.uq', { hasText: unq }); await uq.waitFor({ timeout: 5000 });
    await uq.locator('.kbd').click();
    await uq.locator('textarea[name=answer]').fill('Our events are listed on our impact page.');
    await uq.locator('select[name=link]').selectOption('impact');
    await uq.locator('.kf button[type=submit]').click();
    const kmsg = await uq.locator('.kmsg', { hasText: /KBD-/ }).textContent({ timeout: 5000 });
    const draftId = kmsg.match(/KBD-[0-9a-f]+/)[0];
    await d.locator('#kd .uq', { hasText: draftId }).waitFor({ timeout: 5000 });
    const doverflow = await d.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    if (process.env.SHOTS) await d.screenshot({ path: `${process.env.SHOTS}/dcm-${w}.png`, fullPage: true });
    await dctx.close();

    // Aeon review (/admin/kb). 1280: reject the draft with a reason, then edit a live entry.
    // 375: approve the draft (goes live), then restore the newest backup (undoes the approval).
    const actx = await b.newContext({ viewport: { width: w, height: h } });
    const ad = await actx.newPage(); const aerrs = [];
    ad.on('pageerror', e => aerrs.push(e.message)); ad.on('console', m => m.type() === 'error' && !/40[014]|ERR_TUNNEL_CONNECTION_FAILED/.test(m.text()) && aerrs.push(m.text()));
    ad.on('dialog', dl => dl.accept());
    await ad.goto(BASE + '/admin/kb');
    await ad.locator('#key').fill(AKEY); await ad.locator('#k button').click();
    const dc = ad.locator(`#list .d[data-id="${draftId}"]`); await dc.waitFor({ timeout: 5000 });
    let qaAdd = null, review, edit = null, liveAnswer = null, restored = null, afterRestore = null;
    if (w === 1280) {
      await dc.locator('.rj').click(); await dc.locator('.msg', { hasText: 'Add a reason' }).waitFor({ timeout: 3000 });
      await dc.locator('.rs').fill('Duplicate of the events page'); await dc.locator('.rj').click();
      await dc.locator('.msg', { hasText: 'Rejected' }).waitFor({ timeout: 5000 }); review = 'rejected';
      const e = ad.locator('#kb .d[data-id="about"]'); await e.waitFor({ timeout: 5000 });
      await e.locator('.ed').click();
      await e.locator('textarea[name=answer]').fill('Read about who we are and what we do.');
      await e.locator('.ef button[type=submit]').click();
      edit = await e.locator('.msg', { hasText: /Saved|Not saved/ }).textContent({ timeout: 10000 });
      edit = edit.startsWith('Saved') && (await chat('What is your mission?')) === 'Read about who we are and what we do.' ? 'ok' : edit;
      // Day 9: add a QA question through the page (refused first: bot can't answer galas), then one it passes
      await ad.locator('#qm').fill('do you have a gala dinner?'); await ad.locator('#qf input[name=expect]').fill('impact'); await ad.locator('#qf button').click();
      const qno = await ad.locator('#qmsg', { hasText: 'Not added' }).textContent({ timeout: 5000 });
      await ad.locator('#qm').fill('how do I sign up as a volunteer?'); await ad.locator('#qf input[name=expect]').fill('volunteer'); await ad.locator('#qf button').click();
      const qyes = await ad.locator('#qmsg', { hasText: /^Added/ }).textContent({ timeout: 5000 });
      qaAdd = /bot_fails_it/.test(qno) && /^Added/.test(qyes);
    } else {
      await dc.locator('.ap').click();
      review = (await dc.locator('.msg', { hasText: /Live as|Not approved/ }).textContent({ timeout: 10000 }));
      liveAnswer = await chat('do you have a gala dinner?');
      await ad.waitForTimeout(900);
      const bk = ad.locator('#bk .d').first(); await bk.waitFor({ timeout: 5000 });
      await bk.locator('.rs2').click();
      restored = await bk.locator('.msg', { hasText: /Restored|Not restored/ }).textContent({ timeout: 10000 });
      afterRestore = await chat('do you have a gala dinner?');
    }
    await ad.waitForTimeout(900); await ad.locator('#k button').click();
    const auditRows = await (async () => { await ad.locator('#au .d').first().waitFor({ timeout: 5000 }); return ad.locator('#au .d').allTextContents(); })();
    const audited = w === 1280 ? ['kb_reject', 'kb_edit', 'qa_add'].every(a => auditRows.some(t => t.startsWith(a))) : ['kb_approve', 'kb_restore'].every(a => auditRows.some(t => t.startsWith(a)));
    const aoverflow = await ad.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    if (process.env.SHOTS) { await ad.waitForTimeout(900); await ad.screenshot({ path: `${process.env.SHOTS}/admin-kb-${w}.png`, fullPage: true }); }
    await actx.close();

    // Day 9: second fictional client's widget on /demo?client=riverbend (own colours, side, links)
    const rctx = await b.newContext({ viewport: { width: w, height: h } }); const rp = await rctx.newPage(); const rerrs = [];
    rp.on('pageerror', e => rerrs.push(e.message)); rp.on('console', m => m.type() === 'error' && !/ERR_TUNNEL_CONNECTION_FAILED/.test(m.text()) && rerrs.push(m.text()));
    await rp.goto(BASE + '/demo?client=riverbend'); const rh = rp.locator('#aeon-donor-care');
    await rh.locator('.l').click(); await rh.locator('.c', { hasText: 'Donate food' }).click();
    const rlink = await rh.locator('a.lk').first().getAttribute('href', { timeout: 5000 });
    const rname = await rh.locator('.sb').textContent(); const lbox = await rh.locator('.l').boundingBox();
    const roverflow = await rp.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    if (process.env.SHOTS) await rp.screenshot({ path: `${process.env.SHOTS}/riverbend-${w}.png` });
    await rctx.close();
    const riverbend = rlink === 'https://riverbend.example.net/drop-off' && /Riverbend Community Pantry/.test(rname) && (w < 481 || lbox.x < 100) && !roverflow && !rerrs.length;

    results.push({ width: w, qaAdd, audited, riverbend, review, edit, liveAnswer, restored, afterRestore, csatBadge, csatLine, adminOverflow: aoverflow, portal, enOnly, ticketId, assigned, draftId, panel: [Math.round(box.width), Math.round(box.height)], overflow, dcmOverflow: doverflow, errors: [...errs, ...derrs, ...aerrs] });
  }
  console.log(JSON.stringify(results, null, 1));
  await b.close();
  const bad = r => r.errors.length || !r.audited || !r.riverbend || (r.width === 1280 && !r.qaAdd) || r.overflow || r.dcmOverflow || r.adminOverflow || !r.enOnly || !r.assigned || !r.draftId || !r.csatBadge || !/said resolved/.test(r.csatLine)
    || !/^(rejected|Live as)/.test(r.review)
    || (r.width === 1280 && r.edit !== 'ok')
    || (r.width !== 1280 && (r.liveAnswer !== 'Our events are listed on our impact page.' || !/^Restored/.test(r.restored) || !/quite catch/.test(r.afterRestore)));
  if (results.some(bad)) process.exit(1);
})().catch(e => { console.error(e); process.exit(1); });
