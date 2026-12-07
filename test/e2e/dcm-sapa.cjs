// Day 15: /dcm operations pass for SAPA at 1280 and 375 — category filter, email search, assign, internal note,
// close (confirm dialog) -> ticket leaves the list -> donor CSAT YES -> summary line; plus unanswered question ->
// KB draft (DCM) -> Aeon approves in /admin/kb (client = sapa) -> answer live in the SAPA widget.
// Run via `npm run e2e` (temp CLIENTS_DIR/QA_DIR/DATA_DIR), or by hand like browser.cjs. Test data only (example.org).
const { chromium } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8799';
const PASS = process.env.DCM_PASSWORD || 'e2e-pass';
const AKEY = process.env.ADMIN_KEY || 'e2e-admin';
const CSEC = process.env.CSAT_WEBHOOK_SECRET || AKEY;
const post = (p, body, h = {}) => fetch(BASE + p, { method: 'POST', headers: { 'content-type': 'application/json', ...h }, body: JSON.stringify(body) }).then(r => r.json());
const chat = text => post('/api/chat', { client_id: 'sapa', text });
const noise = m => /40[0149]|ERR_TUNNEL_CONNECTION_FAILED/.test(m);
(async () => {
  const b = await chromium.launch(); const results = [];
  for (const [w, h] of [[1280, 800], [375, 740]]) {
    // Two SAPA tickets with different categories (charged twice = billing, receipt = receipts) + one unanswered question
    const c1 = await chat('I was charged twice by mistake');
    const t1 = await post('/api/escalate', { client_id: 'sapa', session_id: c1.session_id, name: `Billing Tester ${w}`, email: `billing${w}@example.org`, details: 'two charges on my statement' });
    const c2 = await chat('I need help, my receipt is wrong, please contact me');
    const t2 = await post('/api/escalate', { client_id: 'sapa', session_id: c2.session_id, name: `Receipt Tester ${w}`, email: `receipt${w}@example.org`, details: 'wrong name on receipt' });
    const unq = `is there a charity golf tournament ${w}`;
    await chat(unq);

    const dctx = await b.newContext({ viewport: { width: w, height: h }, httpCredentials: { username: 'ayesha', password: PASS } });
    const d = await dctx.newPage(); const errs = [];
    d.on('pageerror', e => errs.push(e.message)); d.on('console', m => m.type() === 'error' && !noise(m.text()) && errs.push(m.text()));
    d.on('dialog', dl => dl.accept());
    await d.goto(BASE + '/dcm?client=sapa');
    const card = id => d.locator(`.t[data-id="${id}"]`);
    await card(t1.ticket_id).waitFor({ timeout: 5000 }); await card(t2.ticket_id).waitFor({ timeout: 5000 });
    const cat1 = await card(t1.ticket_id).locator('.pill').nth(1).textContent();
    // Category filter: only t1's category
    await d.locator('#cat').selectOption(cat1); await d.waitForTimeout(600);
    const catOk = (await card(t1.ticket_id).count()) === 1 && (cat1 === (await card(t2.ticket_id).locator('.pill').nth(1).textContent().catch(() => '')) || (await card(t2.ticket_id).count()) === 0);
    await d.locator('#cat').selectOption(''); await d.waitForTimeout(400);
    // Search by email
    await d.locator('#q').fill(`receipt${w}@example`); await d.locator('#q').press('Enter'); await d.waitForTimeout(600);
    const searchOk = (await card(t2.ticket_id).count()) === 1 && (await card(t1.ticket_id).count()) === 0;
    await d.locator('#q').fill(''); await d.locator('#q').press('Enter'); await card(t1.ticket_id).waitFor({ timeout: 5000 });
    // Assign + note on t1
    await card(t1.ticket_id).locator('.assign').click();
    await d.locator(`.t[data-id="${t1.ticket_id}"] .asg`, { hasText: 'ayesha' }).waitFor({ timeout: 5000 });
    await d.locator(`.t[data-id="${t1.ticket_id}"] .nf input`).fill('Checked Fundraise Up, refund of duplicate requested');
    await d.locator(`.t[data-id="${t1.ticket_id}"] .nf button`).click();
    await d.locator(`.t[data-id="${t1.ticket_id}"] .note`, { hasText: 'refund of duplicate' }).waitFor({ timeout: 5000 });
    const redacted = !/\d{4} \d{4} \d{4} \d{4}/.test(await card(t1.ticket_id).textContent());
    // Close t1 via the button (dialog accepted) -> leaves the open list
    await card(t1.ticket_id).locator('.close').click();
    await card(t1.ticket_id).waitFor({ state: 'detached', timeout: 5000 });
    const cs = await post('/api/csat', { ticket_id: t1.ticket_id, from: `billing${w}@example.org`, text: 'YES thank you' }, { 'x-csat-secret': CSEC });
    await d.reload(); await card(t2.ticket_id).waitFor({ timeout: 5000 });
    const csLine = await d.locator('#cs').textContent();
    // Unanswered -> KB draft
    const uq = d.locator('.uq', { hasText: unq }); await uq.waitFor({ timeout: 5000 });
    await uq.locator('.kbd').click();
    await uq.locator('textarea[name=answer]').fill('Events, including golf tournaments, are listed on our volunteer page.');
    const opts = await uq.locator('select[name=link] option').evaluateAll(o => o.map(x => x.value));
    const link = opts.includes('volunteer') ? 'volunteer' : opts[0];
    await uq.locator('select[name=link]').selectOption(link);
    await uq.locator('input[name=keywords]').fill(`golf tournament ${w}, golf ${w}`);
    await uq.locator('.kf button[type=submit]').click();
    const draftId = (await uq.locator('.kmsg', { hasText: /KBD-/ }).textContent({ timeout: 5000 })).match(/KBD-[0-9a-f]+/)[0];
    const doverflow = await d.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    if (process.env.SHOTS) await d.screenshot({ path: `${process.env.SHOTS}/dcm-sapa-${w}.png`, fullPage: true });
    await dctx.close();

    // Aeon approves in /admin/kb with the client switcher on SAPA
    const actx = await b.newContext({ viewport: { width: w, height: h } }); const ad = await actx.newPage(); const aerrs = [];
    ad.on('pageerror', e => aerrs.push(e.message)); ad.on('console', m => m.type() === 'error' && !noise(m.text()) && aerrs.push(m.text()));
    ad.on('dialog', dl => dl.accept());
    await ad.goto(BASE + '/admin/kb'); await ad.locator('#key').fill(AKEY); await ad.locator('#k button').click();
    await ad.locator('#cl option[value="sapa"]').waitFor({ state: 'attached', timeout: 5000 });
    await ad.locator('#cl').selectOption('sapa');
    const dc = ad.locator(`#list .d[data-id="${draftId}"]`); await dc.waitFor({ timeout: 5000 });
    await dc.locator('.ap').click();
    const review = await dc.locator('.msg', { hasText: /Live as|Not approved/ }).textContent({ timeout: 10000 });
    const live = await chat(`golf tournament ${w}`);
    const aoverflow = await ad.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    await actx.close();
    results.push({ width: w, t1: t1.ticket_id, t2: t2.ticket_id, cat1, catOk, searchOk, redacted, csat: cs.ok === true, csLine, draftId, link, review,
      liveOk: /golf tournaments/.test(live.text || ''), dcmOverflow: doverflow, adminOverflow: aoverflow, errors: [...errs, ...aerrs] });
  }
  await b.close();
  console.log(JSON.stringify(results, null, 1));
  const bad = r => r.errors.length || !r.catOk || !r.searchOk || !r.redacted || !r.csat || !/Live as/.test(r.review) || !r.liveOk || r.dcmOverflow || r.adminOverflow;
  process.exit(results.some(bad) ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
