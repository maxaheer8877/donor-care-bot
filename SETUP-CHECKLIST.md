# Donor Care Bot: nonprofit intake checklist

Collect these before running the setup wizard at `/admin/setup`. Items marked optional can be added later.

## Organisation

- [ ] Legal / public name of the nonprofit
- [ ] Main website address (https://…)
- [ ] Other sites donors use: donation platform or donor portal domains
- [ ] Time zone of the donor care team
- [ ] Office hours (days and times) when a person answers
- [ ] Logo (optional) and two brand colours (hex)

## Bot persona

- [ ] Bot name (e.g. "Noor")
- [ ] Greeting line
- [ ] Up to 4 quick-reply buttons
- [ ] Arabic replies needed? (yes/no)

## Links the bot may share (whitelist)

- [ ] Donate page (required)
- [ ] Contact page (required)
- [ ] Donor account / portal login (receipts, history, card, monthly gift)
- [ ] Donor FAQ (tax, receipts, registration)
- [ ] About us
- [ ] Impact / where the money goes
- [ ] Volunteer sign-up
- [ ] Email preferences / unsubscribe
- [ ] Zakat page (if offered)

## People and escalation

- [ ] Donor Care Manager: name + email (gets every ticket)
- [ ] Backup contact: name + email (gets SLA breaches and crisis copies)
- [ ] Other team emails that should get ticket alerts (optional)
- [ ] Major-gift amount that goes straight to a person (e.g. 5000)
- [ ] Reply time promise (SLA) for tickets
- [ ] Daily report: who receives it and at what hour

## Knowledge

- [ ] Top 10–20 donor questions and approved answers
- [ ] Knowledge source: our KB only, the website (start page + allowed paths) or a Google Drive folder
- [ ] Anything the bot must never say or promise

## Connections (optional, can be added later)

- [ ] AI: Anthropic API key (Aeon's or the nonprofit's) and whether AI fallback is allowed
- [ ] Gmail: the sending address + an App Password (2-Step Verification on), or Google Cloud OAuth client + refresh token
- [ ] Slack webhook for ticket alerts (optional)

## Sign-off

- [ ] Who approves the starter answers before go-live
- [ ] Where the widget will be placed (pages) and who adds the snippet
- [ ] Agreement that the bot is guide-only: no account actions, no card or password handling

## How to set it up (Aeon)

1. Sign in at `/login` as an admin and open `/admin/setup`.
2. Fill the 7 steps from the answers above. Required: name, website, donate + contact links, Donor Care Manager and backup emails.
3. Step 6, connections (once per server, optional):
   - **AI**: paste an Anthropic API key (console.anthropic.com → API keys), Save, Test. Tick "Use AI for this nonprofit" to turn on AI matching for it.
   - **Gmail, App Password (easiest)**: on the sending Google account turn on 2-Step Verification, then Security → App passwords → create one. Enter the Gmail address + the 16-letter password, Save, Send test.
   - **Gmail, OAuth (Workspace)**: Google Cloud project → enable Gmail API → OAuth client → refresh token with scope `gmail.send`. Enter client id, secret, refresh token, Save, Send test.
   - Keys are encrypted on the server (set `SETUP_SECRET` on Railway) and never shown again. Env vars (`ANTHROPIC_API_KEY`, `GMAIL_USER` + `GMAIL_APP_PASSWORD`) override saved values.
4. Create. The page shows the self-check score and the widget code. Review the starter answers in `/admin/kb`, add the manager's login in `/admin/users`, test on `/demo?client=<id>`, then send the widget code to whoever edits their site.
