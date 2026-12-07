# Donor Care Bot: what to plug in

Everything below is already built and tested against local stand-ins. Each item is off (with a safe fallback) until you add the value. Set the values as Railway variables, then redeploy.

| What | Where to set it | What happens until then |
|---|---|---|
| First admin login | `ADMIN_EMAIL` (your email), `ADMIN_KEY` (first password, 10+ characters) | Admin is `admin@localhost` with password = `ADMIN_KEY` |
| Google sign-in | `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `PUBLIC_BASE_URL`, optional `GOOGLE_OAUTH_HD` | Email + password sign-in only; the Google button stays hidden |
| Google Drive knowledge (RAG) | `GOOGLE_SERVICE_ACCOUNT_JSON` (the key JSON). Pick the folder in Dashboard > Settings > Knowledge source | Approved answers only (or a local sample folder) |
| AI writing answers from approved content | `ANTHROPIC_API_KEY`, or Admin > Setup > Connections | Verbatim excerpts from approved pages |
| Emails (tickets, alerts, reports) | Gmail App Password in Admin > Setup > Connections, or `EMAIL_WEBHOOK_URL` | Emails queue in `data/outbox.jsonl` |
| Slack alerts | `SLACK_WEBHOOK_URL` | Email alerts only |
| Semantic search | `EMBEDDINGS_URL` (+ `EMBEDDINGS_KEY`) | Keyword search (BM25) |
| Auto re-sync | `KNOWLEDGE_SYNC_HOURS=24` | Press "Sync now" in KB |

## Google sign-in (about 5 minutes)
1. In Google Cloud Console, open APIs & Services > OAuth consent screen and set it up (Internal if you use Google Workspace).
2. Go to Credentials > Create credentials > OAuth client ID > Web application. Add this authorised redirect URI: `https://<your-app>/auth/google/callback`.
3. Copy the Client ID and Client secret into the Railway variables above, and set `PUBLIC_BASE_URL` to the app's https address.
4. In /admin/users, add each person's Google email with a role. Leave the password empty if they will only use Google. Access is invite-only: a Google account that isn't listed is refused.

## Google Drive as the knowledge base
1. Create a service account (Drive API enabled) and download its key JSON. Paste it into `GOOGLE_SERVICE_ACCOUNT_JSON`.
2. Share the Drive folder with the service account's email as a Viewer.
3. The first line of each document must be `url: https://<a page on the nonprofit's site>`. That public link is what donors see; Drive links are never shown. Docs, .txt, .md and .html files are read.
4. Go to Dashboard > Settings > Knowledge source, choose Google Drive folder, paste the folder link and save.
5. In KB, press Sync now and approve the pages. Pending pages are never used in answers.

## Who gets the emails
Dashboard > Settings:
- **Escalation contacts:** the Donor Care Manager gets every ticket. If a ticket isn't handled within the SLA, it moves to the Backup Manager.
- **Donor Care reps:** get the instant new-ticket and crisis alerts. If none are set, the Donor Care Manager gets them.
- **Daily report:** list of recipients and the hour it's sent.

Changes apply immediately and are recorded in the audit log.

## Roles
- **admin:** all clients, KB, dashboard, settings, users, setup.
- **manager** (Donor Care Manager): tickets and the dashboard for their own client only.

## Arabic wording review (before Arabic goes live)
Draft Arabic in `src/engine.js` (`TRIGGERS_AR`, crisis + escalation triggers and replies) and `config/qa/crisis.json` was written without a native reviewer. Before turning on `arabic_enabled` for a client, have a native Arabic speaker on the nonprofit's team check: the crisis phrasings (must alert), the near-miss phrasings (must not), and the crisis/escalation replies. Add any missed phrasings to `config/qa/crisis.json` and re-run `npm test`.
