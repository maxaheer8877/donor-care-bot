# Deploy guide

## Pre-deploy checklist
1. `npm run check` — runs `npm test` (unit + QA, temp DATA_DIR) then `npm run e2e` (Playwright, 1280 + 375). Must end with `READY TO DEPLOY`. (`CHECK_SKIP_E2E=1` skips the browser step on machines without Chromium — not for release.)
2. QA accuracy line in the test output is ≥95% for every client.
3. `git status` shows no changes under `config/qa/` or `data/` you didn't intend (tests and e2e never write there).
4. Env vars set on the host: `ADMIN_KEY`/`ADMIN_USERS`, `DCM_PASSWORD`, `CSAT_SECRET`, `EMAIL_WEBHOOK_URL` (else mail stays in the outbox), optional `SLACK_WEBHOOK_URL`.
5. After deploy: open `/demo`, ask one KB question and one "talk to a person" — ticket appears in `/dcm`.

## One command (Docker)
```bash
cp .env.example .env        # fill in what you have; blanks fall back to local behaviour
docker build -t donor-care-bot . && docker run -d --name dcb --env-file .env -p 8787:8787 -v dcb-data:/app/data donor-care-bot
```
Open `http://HOST:8787/demo`. Tickets (`tickets.db`, SQLite by default), chat log, KB drafts and email outbox live in the `dcb-data` volume mounted at `/app/data`. Upgrading from an older image that used `/data` with `tickets.json`: mount the old volume at `/app/data`; the first start imports `tickets.json` into SQLite and keeps it as `tickets.json.migrated`.

## Without Docker
Node 20+, no `npm install` needed: `PORT=8787 DCM_PASSWORD=... STORE=sqlite node --no-warnings src/server.js` (Node 22.5+ for SQLite; on Node 20 it falls back to `tickets.json`).

## Embed on a client site
```html
<script src="https://BOT_HOST/widget.js" data-client-id="demo" async></script>
```
Add the bot host to the site's CSP `script-src` and `connect-src` if it has one.

## After deploy
- `GET /health` returns `{ ok: true }`.
- DCM ticket view: `https://BOT_HOST/dcm` (username = your name, password `DCM_PASSWORD`). Put it behind HTTPS only.
- Cron (if not keeping the process alive): `POST /admin/sweep` hourly and `POST /admin/purge` daily, header `x-admin-key`.
- KB drafts made in `/dcm` ("Draft KB entry") are saved to `data/kb-pending.json`. Aeon reviews them at `https://BOT_HOST/admin/kb` (admin key): **Approve** re-runs QA (must stay ≥95% and not drop), checks the entry answers its own question, backs up the config to `config/clients/backups/`, writes it and makes it live without a restart. **Reject** needs a reason. Drafts are never live before approval.
- Live KB on the same page: **Edit** an entry (answer, link, keywords) with the same QA gate, and **Restore** any config backup (QA re-run on the backup first; the current config is backed up before it is replaced).
- QA sets: `config/qa/<client>.json` (array of `[message, type, link key | category]`). The approve/edit/restore gate uses it; without one, a client gets only the "answers its own question" check. Demo has a seeded set.
- In Docker, keep approvals across rebuilds by mounting the configs: add `-v $PWD/config/clients:/app/config/clients` (or set `CLIENTS_DIR=/app/data/clients` and copy the configs there once).
- QA questions (Day 9): on `/admin/kb`, **Add QA question** (type a donor message, or a ticket ID to use the donor's first message; "Use as QA question" on any draft fills it in). Only added if the bot already gets it right; `config/qa/<client>.json` is backed up to `config/qa/backups/` first. In Docker, mount `config/qa` (or set `QA_DIR` into the data volume) so additions survive rebuilds.
- Audit log (Day 9): every approve, reject, edit, restore, QA addition and ticket close is appended to `data/audit.jsonl` (who, when, what) and shown at the bottom of `/admin/kb` (`GET /admin/api/audit?client=&action=`). Who = the `by` field for Aeon actions (page sends `aeon` until per-user admin logins exist) and the Basic-auth username for DCM closes.
- More than one client: drop another `config/clients/<id>.json` (+ `config/qa/<id>.json`) in; each client has its own links, KB, DCM, hours and time zone. Preview with `/demo?client=<id>`, filter the DCM view with `/dcm?client=<id>`.
- CSAT replies: import workflow 3 from `integrations/n8n/donor-care-workflows.json` ("CSAT replies to bot"), or point any inbound-mail step at `POST /api/csat` with header `x-csat-secret` and JSON `{ from, subject, text }`. YES is recorded; NO reopens the ticket (medium, new SLA) and alerts the DCM. Both appear in the weekly report and on the ticket in `/dcm`.

## Still to plug in
| What | Env / config | Fallback today |
|---|---|---|
| Email relay | `EMAIL_WEBHOOK_URL` | `data/outbox.jsonl` queue |
| Slack alerts | `SLACK_WEBHOOK_URL` / per-client env | email to DCM via outbox |
| Weekly Slack report | `SLACK_REPORT_WEBHOOK_URL` | `data/slack-outbox.jsonl` |
| HTTPS host + domain | reverse proxy (Caddy/nginx) or platform | localhost |
| Real client KB, links, DCM emails | `config/clients/<id>.json` | Hope Relief demo |
| Real client QA set | `config/qa/<id>.json` | only demo has one |
| Retention period sign-off | `retention_days` (config) / `CHAT_LOG_RETENTION_DAYS` | 90 days |
| Inbound CSAT replies | n8n workflow 3 (IMAP credential, `BOT_BASE_URL`, `BOT_CSAT_SECRET`) → `POST /api/csat`, `CSAT_WEBHOOK_SECRET` | none captured until wired; tested with a mock IMAP payload |
| Arabic answers sign-off | `kb[].answer_ar` | Aeon draft translations |
