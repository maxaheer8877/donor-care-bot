// Browser E2E for natural conversation (Day 10f): small talk, ask-before-handoff (Yes/No), urgent hand-off goes
// straight to questions, conversational form + "I've created your request", typing dots, Islamic-giving answers.
// Run: PORT=8799 node src/server.js & node test/e2e/conversation.cjs
const { chromium } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8799';
(async () => { const b = await chromium.launch(); const out = [];
  for (const [w, h] of [[1280, 800], [375, 740]]) {
    const p = await (await b.newContext({ viewport: { width: w, height: h } })).newPage(); const errs = [];
    p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && !/ERR_TUNNEL_CONNECTION_FAILED/.test(m.text()) && errs.push(m.text()));
    await p.goto(BASE + '/demo?client=sapa'); const H = p.locator('#aeon-donor-care');
    const send = async t => { await H.locator('#q').fill(t); await H.locator('.sd').click(); };
    const last = () => H.locator('.m .b.bot:not(.ty)').last();
    await H.locator('.l').click();
    await send('hello');
    await H.locator('.ty i').first().waitFor({ timeout: 2000 }); const dots = true;
    await H.locator('.b.bot', { hasText: 'What can I help you with today' }).waitFor({ timeout: 15000 });
    const hello = (await last().textContent()).includes('What can I help you with today');
    // Zakat: "how much zakat do I owe" -> explanation + calculator link
    await send('how much zakat do I owe?');
    await H.locator('a.lk', { hasText: 'Zakat calculator' }).waitFor({ timeout: 25000 });
    const zakatPoints = await last().locator('.pt li').count();
    // Ask-first hand-off: "No, thanks" keeps chatting
    await send('I sent a check, need my receipt');
    await H.locator('.qr .c', { hasText: 'No, thanks' }).last().waitFor({ timeout: 25000 });
    await H.locator('.qr .c', { hasText: 'No, thanks' }).last().click();
    await H.locator('.b.bot', { hasText: 'No problem at all' }).waitFor({ timeout: 20000 });
    const declinedNoForm = (await H.locator('form.e').count()) === 0;
    // Urgent: refund goes straight to the quick questions, then confirms the action taken
    await send('I want a refund');
    await H.locator('form.e').waitFor({ timeout: 25000 });
    const label = await H.locator('form.e label').first().textContent();
    await H.locator('form.e input[name=name]').fill('Ahmed Test'); await H.locator('form.e input[name=email]').fill(`conv${w}@example.com`);
    await H.locator('.sbm').click();
    await H.locator('.b.bot', { hasText: "I've created your request" }).waitFor({ timeout: 25000 });
    const of = await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/conv-${w}.png` });
    out.push({ w, dots, hello, zakatPoints, declinedNoForm, label, overflow: of, errs });
  }
  console.log(JSON.stringify(out, null, 1)); await b.close();
  if (out.some(r => r.errs.length || r.overflow || !r.hello || r.zakatPoints < 3 || !r.declinedNoForm || !/What's your name/.test(r.label))) process.exit(1);
})().catch(e => { console.error(e); process.exit(1); });
