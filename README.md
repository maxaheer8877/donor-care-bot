# Aeon AI Lab — Donor Care Bot (MVP)

Guide-only donor care chatbot. Answers from approved content, sends whitelisted self-service links, and escalates everything else to the Donor Care Manager (DCM) with a ticket. It never performs account actions and never handles credentials or card data (card numbers are redacted everywhere).

## Run
```
node src/server.js        # http://localhost:8787/demo  (second sample client: /demo?client=riverbend)
npm test                  # unit + API + QA sets (demo 108 questions, riverbend 15)
PORT=8799 DCM_PASSWORD=e2e-pass ADMIN_KEY=e2e-admin CLIENTS_DIR=<temp copy> QA_DIR=<temp copy> node src/server.js &
node test/e2e/browser.cjs # browser E2E at 1280 + 375 (needs Playwright)
```
Node 20+, zero dependencies. Docker and hosting: see `DEPLOY.md`.

## Embed on a client site
```html
<script src="https://YOUR-HOST/widget.js" data-client-id="demo" async></script>
```

## Environment variables
| Var | Purpose |
|---|---|
| `ANTHROPIC_API_KEY` | Optional. Claude rephrases approved English answers (never adds facts). Without it, approved text is sent as is. |
| `CLAUDE_MODEL` | Default `claude-haiku-4-5` |
| `DEMO_SLACK_WEBHOOK` / `SLACK_WEBHOOK_URL` | DCM alerts |
| `ADMIN_KEY` | Protects `/admin/*` APIs (sweep, close, report, links, KB review, QA editor, audit log) |
| `DCM_PASSWORD` | Enables the DCM ticket view at `/dcm` (username = your name). Unset = page off. |
| `ADMIN_EMAIL` | Day 17. Email of the first admin seeded on first boot (default `admin@localhost`, password = `ADMIN_KEY`). Sign in at `/login`, manage users at `/admin/users`. |
| `LEGACY_AUTH` | `0` switches off pasted tokens and `DCM_PASSWORD`; default keeps them working. |
| `EMAIL_WEBHOOK_URL` | Outbox emails are POSTed here every minute (n8n/Make/Gmail relay). Unset = queued. |
| `GUARD_IP_PER_MIN` / `GUARD_ALERT_EMAIL` / `GUARD_SLACK_WEBHOOK_URL` | Day 18 guardrails: per-IP limit (default 60/min), where attack-burst alerts go (default client backup email; Slack falls back to `SLACK_WEBHOOK_URL`). |
| `KNOWLEDGE_STORE` / `GOOGLE_SERVICE_ACCOUNT_JSON` | Day 18 synced knowledge: `json` forces the JSON store (default SQLite); Drive API key (not wired yet, use `knowledge.local_folder`). |
| `DATA_DIR` | Tickets, outbox, logs, audit log (default `./data`) |
| `CLIENTS_DIR` / `QA_DIR` | Client configs / QA sets (default `config/clients`, `config/qa`) |

## Onboard a client
Copy `config/clients/demo.json` (or the smaller `riverbend.json`), change ids, colours, persona, links, KB (`keywords`, `answer`), hours, time zone, DCM. Add `config/qa/<id>.json` so KB approvals/edits get the full QA gate. No code changes. Check it at `/demo?client=<id>` and `/dcm?client=<id>`.

## Structure
- `src/engine.js` guard, typo correction, hard triggers (EN + AR), channel question, retrieval (multi-intent), validation
- `src/tickets.js` tickets, SLA (business days, client time zone), Slack + email outbox, SLA sweep, notes, assign
- `src/store.js` JSON or SQLite ticket store, per-ticket transactional writes
- `src/dcm.js` password-protected DCM ticket view (filters, CSV, notes, unanswered questions, KB drafts, CSAT)
- `src/kbdraft.js` / `src/kbreview.js` KB drafts and Aeon review page `/admin/kb` (approve, reject, edit, restore)
- `src/qa.js` / `src/qaedit.js` QA runner, per-client QA sets, QA question editor
- `src/audit.js` append-only admin audit log (`data/audit.jsonl`)
- `src/csat.js` "was this resolved?" reply capture
- `src/mailer.js`, `src/slack.js`, `src/links.js`, `src/report.js`, `src/retention.js` delivery, link health, weekly report, chat-log retention
- `src/auth.js` /login, users (scrypt), sessions (HttpOnly cookie, 12h), lockout, roles admin/manager, /admin/users
- `src/guard.js` input/output guardrails, per-IP limits, attack-burst alerts; red-team set `config/qa/redteam.json`
- `src/knowledge.js` website / Drive-folder sync -> chunks (SQLite) -> pending review in /admin/kb -> BM25 answers after a KB miss
- `src/server.js` HTTP API; `public/widget.js` embeddable widget (shadow DOM, auto contrast, mobile full-screen, a11y)
