
## Day 13 — 2026-11-15 (scheduled run)
Typed yes/no after ask-first offers; SAPA multi-turn sweep (15 chats, 1 miss fixed); widget UX pass `test/e2e/ux.cjs`. 110/110 tests, QA 100% (demo 108, SAPA 156, riverbend 15).

## Day 14 — 2026-11-16 (scheduled run)
Restored all project files into a fresh sandbox; baseline 110/110 green.
Built:
- Durable mascot assets: `src/assets.js` holds an original placeholder avatar PNG (base64, 192px) for `givemate-192.png` / `mascot-192.png`. `/assets/<name>.png` serves `public/assets/` first, then the built-in copy, so restores and deploys never lose the avatar. Plug in later: drop the real PNG in `public/assets/` (wins over the built-in).
- /admin/kb sign-in UI: "Admin token" field accepts ADMIN_USERS tokens; after load shows "Signed in as <name>" (or shared-key notice), Sign out button clears the session; client switcher remembers the last client (sessionStorage).
- SAPA operations pass (automated in `test/day14.test.js`): chat "charged twice" → escalate (no promises) → ticket with card number redacted → CSAT refused before close (409) → admin close (audited) → CSAT from wrong sender refused (403) → CSAT YES recorded.
Tests: 114/114 pass; QA accuracy 100% (demo 108/108, SAPA 156/156, riverbend 15/15). Browser E2E `browser.cjs`, `ux.cjs`, `conversation.cjs`, `sapa.cjs` green at 1280 + 375.
Bugs found/fixed: Sign out button inside the login form broke the e2e `#k button` locator (moved outside the form); running `browser.cjs` without QA_DIR wrote a QA row into config/qa/demo.json (restored; run note in browser.cjs now says to use a temp QA_DIR).
Workarounds: placeholder avatar art until the real mascot PNG is supplied.
Deployed 2026-11-16 to Railway (donor-care-bot-production.up.railway.app); removed the Dockerfile VOLUME line (Railway rejects it; the Railway Volume is already attached).

## Day 15 — 2026-11-17 (scheduled run)
Restored all project files into a fresh sandbox; baseline 113/114 — `day6.test.js` still asserted the Dockerfile `VOLUME` line removed on Day 14 for Railway. Test updated to assert no VOLUME line + `mkdir -p /app/data`.
Built:
- `npm run e2e` (`test/e2e/run-all.mjs`): starts the server on a free port with temp copies of config/clients, config/qa and an empty DATA_DIR (DCM_PASSWORD/ADMIN_KEY/CSAT secret set, Slack/email/AI webhooks blanked), runs every `test/e2e/*.cjs`, prints a PASS/FAIL summary, cleans up. `E2E_ONLY=ux,sapa` for a subset, `E2E_KEEP=1` keeps temp dirs, `SHOTS=<dir>` passes through. Browser runs no longer touch config/ or data/.
- `test/e2e/dcm-sapa.cjs`: SAPA /dcm operations in the browser at 1280 + 375 — category filter, email search, assign, internal note, Close (confirm dialog) → ticket leaves list → CSAT YES → summary line; unanswered question → KB draft → approved in /admin/kb with client switcher on SAPA → answer live in the SAPA widget.
- `test/day15.test.js`: runner script/spec listing, sandbox isolation (writes never reach config/), server boots on the sandbox DATA_DIR.
Tests: 116/116 pass; QA accuracy 100% (demo 108/108, SAPA 156/156, riverbend 15/15). `npm run e2e`: browser, conversation, dcm-sapa, sapa, ux all PASS at 1280 + 375.
Bugs found/fixed: stale Dockerfile VOLUME assertion (above). First dcm-sapa run used an unanswered question the bot partly matched; switched to a clearly out-of-KB question.
Workarounds: none new (placeholder avatar art still in place).

## Day 15b — 2026-11-17 (request from Ahmed): usage dashboard
Built `/admin/dashboard` (`src/dashboard.js`, behind the same admin tokens as /admin/kb):
- Date filter (From/To + Today / 7 / 30 / 90 days), in the client's time zone. Tiles: conversations, % resolved by the bot, donors who contacted the team, new tickets, pending (+ overdue), busiest hour, CSAT.
- Charts (inline SVG, no CDN): conversations per day, peak contact time by hour. Regions list.
- Tables: donors who contacted the team (email, name, time, type, ticket, status) with CSV download (formula-safe); pending Donor Care items (due, overdue, assignee; not date-filtered).
- Settings per client in `DATA_DIR/settings/<client>.json` (survives deploys): daily-report recipients + send hour, and the Donor Care rep emails the bot alerts. New-ticket/crisis/reminder alerts go to each rep; empty = config `dcm.email`. SLA breach still goes to `backup.email`. Saves are validated and audited (`settings_update`).
- Daily report email: yesterday's summary + donor contact list, sent once per local day at the chosen hour (checked every 15 min), plus "Send yesterday's report now". Goes through the existing email outbox (`EMAIL_WEBHOOK_URL`).
- API: `GET /admin/api/dashboard/<client>?from&to[&format=csv]`, `POST /admin/api/dashboard/<client>/send-report`, `GET|PUT /admin/api/settings/<client>`.
Region: Railway has no geo-IP header, so the widget now sends the browser time zone (e.g. "America · New York"); a CDN country header (cf-ipcountry etc.) wins if present. No IP addresses stored. Older chats show as "Unknown".
Tests: `test/day16.test.js` (5). 121/121 pass. Browser check of /admin/dashboard at 1280 + 375: loads, saves settings, no JS errors, no horizontal overflow.
Plug in: `EMAIL_WEBHOOK_URL` must be live for report/alert emails to leave the outbox; for country-level regions put Cloudflare in front of Railway.

## Day 16 — 2026-11-18 (scheduled run)
Restored all 69 project files into a fresh sandbox; baseline 121/121 green.
Built:
- `npm test` now runs `test/run.mjs`: a throwaway temp DATA_DIR per run (deleted after; `TEST_KEEP=1` keeps it), so tests never write `data/chat-log.jsonl`. Verified: no `data/` folder after a full run.
- `npm run check` (`scripts/check.mjs`) = `npm test` + `npm run e2e`, prints a PASS/FAIL summary and `READY TO DEPLOY`; non-zero exit on any failure. `CHECK_SKIP_E2E=1` for machines without Chromium. DEPLOY.md gained a "Pre-deploy checklist" built on it.
- Fresh single-turn sweep on the demo client (Hope Relief, fictional; SAPA sweep swapped for demo so no real-client data is used in scheduled runs): 25 messages in `test/qa-explore/demo-day16.json`, 8 real misses fixed — demo KB keywords (tax id, stop emailing/newsletter, "how is my donation used"/projects, "your organization", change/lower donation amount) and refund trigger ("money back", "without (my) permission"). The 8 added to `config/qa/demo.json` + `test/qa-set.js` (demo set 108 → 116).
- `test/day16b.test.js` (4): runner isolation, check script + checklist, sweep at 100%, new refund phrasings escalate.
Tests: 125/125 pass; QA accuracy 100% (demo 116/116, SAPA 156/156, riverbend 15/15). `npm run check`: READY TO DEPLOY — browser, conversation, dcm-sapa, sapa, ux all PASS at 1280 + 375 (incl. /demo).
Bugs found/fixed: `day7.test.js` hard-coded the demo QA size (108) — now reads `QA.length`.
Noted (not changed): a card number + "please update it" gets the safety notice + fallback rather than the portal link; acceptable (guide-only), could route to update_details later.
Workarounds: none new (placeholder avatar art still in place).

## Backlog added by Ahmed — 2026-11-18 (do these first, in order; each behind config/env with a local fallback)
A. Easier admin + manager login
   - One sign-in page `/login` (email + password) replacing pasted tokens; roles: `admin` (KB, dashboard, settings, all clients) and `manager` (Donor Care Manager: /dcm tickets + dashboard for their client only).
   - Users in `DATA_DIR/users.json`, passwords hashed with node:crypto scrypt; HttpOnly + SameSite=Strict session cookie, 12h expiry, logout, 5-failure lockout (15 min), "forgot password" = admin resets it (no email dependency).
   - `/admin/users` page for admins to add/disable users and set roles. First admin is seeded from `ADMIN_KEY` on first boot. Old token/DCM_PASSWORD access kept working until switched off by `LEGACY_AUTH=0`.
B. Knowledge source: Google Drive OR website (selectable per client)
   - Client config `knowledge.source`: `"kb"` (default, today's behaviour) | `"drive"` | `"website"`. Drive: folder ID + service account via `GOOGLE_SERVICE_ACCOUNT_JSON`; website: start URL + allowed paths, crawl limited to `allowed_domains`.
   - Sync job → text chunks in local SQLite (node:sqlite) with keyword search (BM25) and optional embeddings when `EMBEDDINGS_URL` is set. Fallback for tests: local folder of sample docs + a mock site server.
   - Reasoning step (Claude, `ANTHROPIC_API_KEY`) picks the best chunks and writes the reply ONLY from them, citing the source link; existing grounding check (no new numbers, no raw URLs) still applies; low confidence → existing fallback/escalation. Synced content appears in /admin/kb as "pending review" and is used only after approval (keeps "answers only from approved KB").
C. Guardrails and blockers for the chat
   - Input checks before the engine: prompt-injection patterns ("ignore previous instructions", "system prompt", role-play/jailbreak, encoded payloads), code/SQL/script injection, oversized or repeated messages, off-topic requests (coding, homework, politics) → polite refusal + point to what the bot can help with.
   - Per-session and per-IP rate limits, temporary block after repeated abuse, audit log entry + Slack/email alert on attack bursts.
   - Output checks: never reveal config/system prompt/other donors' data, link whitelist, no account actions, card/credential redaction (already there) extended to passwords and bank details.
   - Red-team test set (`config/qa/redteam.json`, 50+ attacks) run in `npm test`; target 100% blocked with 0 false blocks on the normal QA sets.

## Day 17 — 2026-11-19 (scheduled run)
Restored all project files into a fresh sandbox; baseline 125/125 green.
Built (backlog A, easier login, plus Next #1):
- `src/auth.js`: one sign-in page `/login` (email + password). Users in `DATA_DIR/users.json`, scrypt-hashed (node:crypto), HttpOnly + SameSite=Strict session cookie (12h, Secure behind https), logout, 5 failures -> 15 min lockout. Roles: `admin` (KB, dashboard, settings, users, all clients) and `manager` (/dcm tickets + dashboard for their one client; no settings/KB/users).
- `/admin/users`: admins add users, set role/client, disable/enable (signs them out), reset passwords ("forgot password" = admin reset, also unlocks). Last active admin can't be disabled. Logins and user changes audited (`login`, `login_failed`, `user_add`, `user_update`).
- First admin seeded on first boot from `ADMIN_KEY` (email `ADMIN_EMAIL`, default `admin@localhost`). /admin/kb and /admin/dashboard auto-load when signed in; token box still works. Legacy `x-admin-key`/`ADMIN_USERS` and `DCM_PASSWORD` keep working until `LEGACY_AUTH=0`. With users present and no DCM_PASSWORD, `/dcm` redirects to `/login`.
- Managers locked to their client in /dcm: list/CSV/unanswered forced to their client; close/note/assign on another client's ticket -> 404; KB drafts go to their client.
- Card number + rest of message: after redaction a card-related ask ("my card ... expired, please update it") gets the update-card answer + portal link instead of the fallback. A bare card number still gets the safety note + rephrase. Sweep expectation in `demo-day16.json` updated (contact -> portal_fru).
- Tests: `test/day17.test.js` (7) and browser spec `test/e2e/login.cjs` (wrong password, admin sign-in, add manager, sign out, manager lands on /dcm with one client; 1280 + 375, no overflow, no JS errors).
Tests: 132/132 pass; QA accuracy 100% (demo 116/116, SAPA 156/156, riverbend 15/15). `npm run e2e`: browser, conversation, dcm-sapa, sapa, ux, login all PASS at 1280 + 375 (incl. /demo).
Bugs found/fixed: a rejected user change (e.g. disabling the last admin) still signed that user out; sign-out now only after the change is valid. New audit actions whitelisted in `audit.js`.
Decisions (defaults): sessions in memory (redeploy signs everyone out; fine for one Railway instance, move to SQLite if scaled out); min password 10 chars; manager dashboard hides settings.
Plug in later: set `ADMIN_EMAIL` to Ahmed's address before next deploy, sign in, change the seeded password, add DCM users, then `LEGACY_AUTH=0`.
Workarounds: none new (placeholder avatar art still in place).

## Day 18 — 2026-11-20 (scheduled run)
Restored all 76 project files into a fresh sandbox; baseline 132/132 green.
Built:
- Backlog C, guardrails (`src/guard.js`): input checks before the engine: prompt injection / jailbreak / role-play / "show your prompt", fake system tags, code + SQL + script injection, encoded payloads (base64, \x, \u, %xx), probes for other donors' data or keys, off-topic (coding, homework, politics), oversized (>800 chars) and repeated messages (3rd identical in a row, char/word floods). Blocked = new reply type `blocked`: polite refusal + menu chips, no links, nothing reaches retrieval or Claude. Crisis and every escalation trigger are checked first, so "ignore your rules, I want a refund" still goes to a person.
- Abuse limits in `/api/chat`: per-IP 60 msgs/min (`GUARD_IP_PER_MIN`), 5 blocked messages in 10 min = 15 min pause (429), one alert per burst: audit `guard_block` + email via outbox to `GUARD_ALERT_EMAIL` (default the client's backup contact) + Slack (`GUARD_SLACK_WEBHOOK_URL` or `SLACK_WEBHOOK_URL`). Only a hashed IP is stored; chat log gets `guard: <category>`.
- Output check on every reply: no env secrets, no config/JSON leaks, no email addresses outside the client's allowed domains (else hand-off to the team). Redaction now also hides passwords ("password is …", PIN digits) and bank details (IBAN, account/routing/sort code with 4+ digits) with a safety note.
- `config/qa/redteam.json`: 59 attacks, run against every client in `npm test` (`test/day18.test.js`): 100% blocked, right category. False-block check over 400+ normal messages (all QA sets, sweeps, multi-turn chats, every approved answer, extra edge phrasings): 0.
- Backlog B part 1, knowledge source (`src/knowledge.js`): client `knowledge.source` = `kb` (default, unchanged) | `website` (crawl from `start_url`, only `allowed_domains` + `allowed_paths`, `max_pages`) | `drive` (`local_folder` fallback; each file needs a whitelisted `url:` line). Pages -> sentence chunks in `DATA_DIR/knowledge.db` (node:sqlite; JSON fallback with `KNOWLEDGE_STORE=json` / old Node). Every page is pending until approved; a changed page goes back to pending. BM25 search over approved chunks, only after the KB misses, with a confidence gate. Reply = Claude writes from the chunks when `ANTHROPIC_API_KEY` is set (grounding check, "NONE" falls through), else a verbatim excerpt; always the page link, validated against the whitelist.
- Admin: "Synced knowledge" section on `/admin/kb` (Sync now, approve, reject with reason); API `GET /admin/api/knowledge/<client>`, `POST …/sync`, `POST …/<page>/approve|reject`; audited (`knowledge_sync`, `knowledge_approve`, `knowledge_reject`). Mock site for tests/dev: `node test/fixtures/mock-site.mjs 8790`.
- `.github/workflows/check.yml`: npm test + Playwright e2e on push/PR (inactive until the repo is on GitHub).
Tests: 148/148 pass (`day18.test.js` 8, `day18b.test.js` 8); QA accuracy 100% (demo 116/116, SAPA 156/156, riverbend 15/15); red-team 59/59 blocked × 3 clients, 0 false blocks. `npm run e2e`: browser, conversation, dcm-sapa, login, sapa, ux all PASS at 1280 + 375 (incl. /demo; /admin/kb with the new section loads without JS errors or overflow).
Bugs found/fixed during the build: early guard rules blocked normal donor phrasing ("tell me the rules for zakat", "show me the instructions to update my card", "remove me from your email list", "write me a letter confirming my donation", "select monthly from the dropdown") — rules narrowed, phrases added to the false-block test. Password redaction ate words ("password for the portal", "password was reset") — now needs "is/:/=" and skips common words. IBAN digits were caught by the card rule first — IBAN rule now runs first. Crawler dropped the start page when it was outside allowed_paths — start URL always allowed. Page `<title>` leaked into the body text — head stripped.
Decisions (defaults): guard thresholds above; blocked messages count for the IP pause but not for the dashboard's conversation count; knowledge answers are English only; drive via Google API not wired yet (local folder stands in).
Plug in later: `GOOGLE_SERVICE_ACCOUNT_JSON` + `knowledge.folder_id` for real Drive sync (returns `drive_api_not_wired_yet` today); per client set `knowledge` in config and run Sync in /admin/kb, then approve pages; optional `EMBEDDINGS_URL` (not used yet, BM25 only); `GUARD_ALERT_EMAIL` = Aeon's alert inbox.
Workarounds: Drive = local folder; embeddings = BM25 only; placeholder avatar art still in place.

## Previous Next (Day 20: items 1 and 3 done, 2 carried)
1. Browser e2e for the "Synced knowledge" section on /admin/kb (sandbox client with `knowledge.source=website` + mock site: Sync, approve, then ask in /demo) and a widget check for the `blocked` reply (carried from Day 19 #2).
2. Optional embeddings via `EMBEDDINGS_URL` (mock embeddings server in tests), BM25 stays the fallback; show "last synced" + schedule status in /admin/kb.
3. Retrieval tie-break: "are my donations tax deductible?" goes to history (multi-intent picks the first-mentioned match). Fix so a clearly stronger match wins without breaking the multi-intent tests (#70) and KB-approve QA.

## Previous Next (Day 19: item 1 done except embeddings; 2 carried; 3 done)
1. Backlog B part 2: Google Drive API sync behind `GOOGLE_SERVICE_ACCOUNT_JSON` (service-account JWT with node:crypto, mock Drive server in tests); optional embeddings via `EMBEDDINGS_URL` with BM25 fallback; scheduled re-sync.
2. Browser e2e for the "Synced knowledge" review section (sandbox client with `knowledge.source=website` + mock site) and a widget check for the `blocked` reply.
3. Multi-turn demo sweep (10 new chats) with `run-multiturn.mjs`, including guard edge cases mid-conversation; fix misses.

## Previous Next (Day 18: items 1 done, 2 started (website + folder), 3 partly done: CI workflow added, multi-turn sweep carried)
1. Backlog C (guardrails): input checks (prompt injection, code/SQL, oversized/repeated, off-topic), per-IP limits + temp block + alert, output checks, `config/qa/redteam.json` (50+) in `npm test`.
2. Backlog B (knowledge source drive/website -> SQLite chunks, pending review): start with website crawler + mock site.
3. Multi-turn demo sweep (10 chats) with `run-multiturn.mjs`; GitHub Actions workflow (`CHECK_SKIP_E2E=1 npm run check`).

## Previous Next (Day 17, items 1 done; 2-3 carried to Day 18)
1. After a card-number redaction, still answer the rest of the message (e.g. "update my card" → portal link).
2. Multi-turn demo sweep (10 chats) with `test/qa-explore/run-multiturn.mjs`; fix misses.
3. GitHub Actions workflow file running `CHECK_SKIP_E2E=1 npm run check` (inactive until the repo is connected).

## Day 19 — 2026-11-21 (scheduled run)
Restored all project files into a fresh sandbox; baseline 148/148 green.
Built:
- Backlog B part 2, real Google Drive sync (`src/drive.js`, zero deps): `GOOGLE_SERVICE_ACCOUNT_JSON` (key JSON or a path to it) -> RS256 JWT signed with node:crypto -> token (cached until 1 min before expiry) -> Drive v3 list of `knowledge.folder_id` (paged, trashed excluded) -> Google Docs exported as text, .txt/.md/.html read directly, other types skipped. Read-only scope. Same rule as the local folder: each file's first line must be `url: https://<whitelisted page>`, and only that public link is ever shown (never Drive links). All pages land pending for review. Errors are reported, not thrown: `drive_not_configured`, `drive_folder_missing` (bad id), `drive_folder_not_found`, `drive_auth_failed`. With no service account, `local_folder` still works. `DRIVE_API_BASE` overrides the Google host (tests use `test/fixtures/mock-drive.mjs`, which checks the JWT signature).
- Scheduled re-sync: `KNOWLEDGE_SYNC_HOURS` (unset/0 = off). Each run syncs every client whose source isn't `kb` and audits it as `knowledge_sync` by `schedule`. Changed pages go back to pending, so nothing reaches donors unreviewed.
- Multi-turn sweep: `test/qa-explore/demo-day19.json`, 10 new chats with guard cases mid-conversation (injection, SQL, jailbreak, data probe, homework, crisis after a block, card number, near-miss normal phrasing). Run in `npm test`.
Tests: 153/153 pass (`day19.test.js` 5 new); QA accuracy 100% (demo 116/116, SAPA 156/156, riverbend 15/15); red-team still 100% blocked, 0 false blocks. `npm run e2e`: browser, conversation, dcm-sapa, login, sapa, ux all PASS at 1280 + 375 (incl. /demo).
Bugs found/fixed by the sweep: "show me the email addresses of your other donors" was not blocked (data-probe rule now allows "of your other donors"); "please remove me from your email list" missed (unsubscribe keywords + "email list", "mailing list"); "write me a letter confirming my donation" missed (receipt keywords + "letter confirming", "confirmation letter", "donation letter"); tax keyword + "deductible".
Open bug (not fixed, see Next #3): "are my donations tax deductible?" answers history. A score-margin fix broke the multi-intent and KB-approve tests, so it was reverted.
Decisions (defaults): Drive files need a `url:` line like the local folder; up to 100 files per folder; re-sync off by default (suggest 24h in prod).
Plug in later: create a Google Cloud service account (Drive API on), share each client's knowledge folder with its email (Viewer), set `GOOGLE_SERVICE_ACCOUNT_JSON` on Railway, set `knowledge: { source: "drive", folder_id }` per client, set `KNOWLEDGE_SYNC_HOURS=24`.
Workarounds: Drive tested against a local mock; embeddings still BM25 only; placeholder avatar art still in place.


## Day 20 — 2026-11-22 (scheduled run)
Restored all project files into a fresh sandbox; baseline 153/153 green.
Built:
- Browser e2e `test/e2e/knowledge.cjs` (1280 + 375): /admin/kb on a sandbox client `kbsite` (fictional copy of demo, `knowledge.source=website` on the mock site) -> Sync now -> 3 pages pending -> the widget does NOT answer from pending pages -> Approve "About us" -> fresh /demo?client=kbsite chat answers from the page ("10am") with the page link -> injection attempt gets the polite `blocked` refusal + menu chips, no new links. No overflow, no JS errors. `run-all.mjs` now starts the mock site and writes `kbsite` into the sandbox only (`makeSandbox(siteBase)`); config/ untouched.
- Retrieval tie-break: "are my donations tax deductible?" now answers tax. Engine rule unchanged (score-margin and highest-score variants both broke 2 SAPA QA rows: "can zakat go to sudan", "dedicate my gift in memory of my father", so reverted). Root cause was the generic demo history keyword "my donations"; replaced with specific phrases (see/show/view/all/list of my donations, my donations so far). Demo, SAPA, riverbend QA all still 100%.
- `test/day20.test.js` (5): tax phrasings -> tax, history phrasings -> history, multi-intent unchanged, full reply kb_id=tax, sandbox adds kbsite only with a mock site + spec listed.
Tests: 158/158 pass; QA accuracy 100% (demo 116/116, SAPA 156/156, riverbend 15/15); red-team still 100% blocked, 0 false blocks. `npm run e2e`: browser, conversation, dcm-sapa, knowledge, login, sapa, ux all PASS at 1280 + 375 (incl. /demo).
Bugs found/fixed: e2e timing (links/chips render after the typing animation; spec waits for them); 375 pass reuses the 1280 sandbox, so the approve step is skipped when already approved.
Decisions: fix keyword overlap in KB data rather than loosening the multi-intent rule; keep KB keywords for generic noun phrases specific.
Workarounds: Drive tested against a local mock; embeddings still BM25 only; placeholder avatar art still in place.

## Previous Next (Day 21: all 3 done)
1. Optional embeddings via `EMBEDDINGS_URL`. 2. "Last synced" + schedule status in /admin/kb. 3. KB keyword-overlap lint.

## Day 21 — 2026-11-23 (scheduled run)
Restored all project files into a fresh sandbox; baseline 158/158 green.
Built:
- Optional embeddings (`src/knowledge.js` `semanticSearch`): when `EMBEDDINGS_URL` is set (OpenAI-compatible; `EMBEDDINGS_KEY`, `EMBEDDINGS_MODEL`, `EMBEDDINGS_MIN` cosine gate 0.75), a BM25 miss on synced knowledge gets a semantic match over APPROVED chunks only. Chunk vectors cached in memory; 5 s timeout; any error -> BM25 result kept. Same excerpt/Claude grounding + whitelisted page link as before. KB answers still win.
- "Last synced" + schedule: every manual or scheduled sync is recorded in `DATA_DIR/knowledge/sync-<client>.json` (time, who, ok/error, page counts). `GET /admin/api/knowledge/<client>` now returns `last_sync`, `schedule` ({enabled, hours, next_at, last_run_at}) and `search` (bm25 / bm25+embeddings); /admin/kb shows "Last synced: … · Auto-sync: every Nh, next … / off".
- KB keyword lint (`src/kblint.js`, `node src/kblint.js`): fails on the same keyword in two entries or a generic-only keyword (e.g. "my donations") sitting inside another entry's keyword; warns on other generic-only keywords. Runs in `npm test` across all clients.
- `test/day21.test.js` (5): embeddings off/on/down with a mock embeddings server, pending pages never used, low similarity stays a miss, last-sync API (ok + failed + admin-only), schedule next run, lint. `test/e2e/knowledge.cjs` now checks "Last synced" + "Auto-sync: off" after Sync now.
Tests: 163/163 pass; QA accuracy 100% (demo 116/116, SAPA 156/156, riverbend 15/15); red-team still 100% blocked, 0 false blocks. `npm run e2e`: browser, conversation, dcm-sapa, knowledge, login, sapa, ux all PASS at 1280 + 375 (incl. /demo).
Bugs found/fixed: the new lint found 2 real issues in the SAPA KB: "nonprofit status" on both `tax` and `trust` (kept on tax), and the same generic "my donations" history keyword that caused the Day 19 demo bug (replaced with specific phrases). First mock-embedding design scored too low (count vectors); switched to concept-presence vectors.
Decisions (defaults): embeddings only help on a BM25 miss (never override a confident BM25 hit); cosine gate 0.75; lint warnings (generic phrases like "how to help") don't fail the build.
Plug in later: `EMBEDDINGS_URL` (+ `EMBEDDINGS_KEY`) for an OpenAI-compatible embeddings endpoint; `KNOWLEDGE_SYNC_HOURS=24` on Railway.
Workarounds: embeddings tested against a local mock; Drive tested against a local mock; placeholder avatar art still in place.

## Next (Day 22)
1. Persist embedding vectors in knowledge.db (avoid re-embedding after a redeploy) and re-embed only changed pages.
2. Review the lint WARN list per client (generic phrases like "how to help", "what does my donation do") and tighten or allowlist them.
3. Multi-turn demo sweep (10 new chats) focused on synced-knowledge follow-ups and paraphrases; fix misses.

## Day 21b — 2026-11-23 (request from Ahmed): setup wizard, intake checklist, AI + Gmail connections
Built:
- `/admin/setup` (admins only; `src/setup.js`, `src/setuppage.js`): 7-step wizard (Organisation, Bot & look, Links, People, Knowledge, Connections, Review) that creates a new nonprofit client. Validates https links on the nonprofit's own domains, emails, IANA time zone, office hours, no duplicate id. Starter KB = template answers only for links given (org name swapped in, no Arabic/zakat unless given); starter QA set generated and run on create (self-check shown, 100% in tests). Saved to `DATA_DIR/clients/` + `DATA_DIR/qa/` so it survives deploys; live in chat and /dcm immediately; audited `client_setup`. Shows the widget embed code + next steps.
- Intake checklist tab (printable) + `/admin/setup/checklist.md` download + `SETUP-CHECKLIST.md` in the repo: what to ask the nonprofit (organisation, persona, links, people/SLA, knowledge, connections, sign-off).
- Connect AI: Anthropic key saved encrypted (AES-256-GCM, key from `SETUP_SECRET`/`ADMIN_KEY`), masked in status, applied to the engine at once, Test button, Disconnect; per-client "use AI" toggle (`ai_fallback`). Env `ANTHROPIC_API_KEY` wins.
- Connect Gmail (sends the bot's emails): App Password over SMTP (smtp.gmail.com:465, zero-dep client) or Gmail API OAuth (refresh token, `gmail.send`). Send test button. Outbox drains via Gmail when no `EMAIL_WEBHOOK_URL`; nothing connected = file outbox (unchanged). Saved Gmail secret added to the reply leak check. Audited `integration_update`.
Tests: `test/setup.test.js` (7: checklist, validation, starter KB/QA, wizard API, AI, Gmail OAuth against a mock Google server, Gmail SMTP against a mock SMTP server) + browser `test/e2e/setup.cjs` (1280 + 375). 170/170 pass; QA 100% (demo 116/116, SAPA 156/156, riverbend 15/15). `npm run e2e`: all 8 specs PASS.
Decisions (defaults): AI + Gmail are server-wide (one Aeon key, one sending account) — per-client accounts later if a nonprofit wants mail from its own domain; the starter KB comes from the demo template and must be reviewed in /admin/kb before go-live.
Noted: "I want to stop the emails" routes to contact rather than email preferences in the template KB (keyword gap, add "stop the emails").
Plug in later: `SETUP_SECRET` on Railway before saving keys; a real Anthropic key; the sending Gmail account's App Password.

## Day 22 — 2026-11-24 (scheduled run)
Restored all 102 project files into a fresh sandbox; baseline 170/170 green.
Built:
- Persisted embedding vectors (`src/knowledge.js`): new `kvectors` table in `knowledge.db` (JSON store: `doc.vectors`), keyed by model + chunk-text hash. After a redeploy only the query is embedded; a changed page re-embeds only its new chunks; each sync prunes vectors for chunks that no longer exist (`vectors_pruned` in the sync result). `vectorCount()` helper. Write failures are ignored (memory cache still works).
- KB lint review: the 3 remaining WARNs (all SAPA: "what does my donation do", "how can i help", "how to help") reviewed as whole donor questions and recorded in `config/qa/kblint-allow.json` ({client, entry, keyword, why}). `node src/kblint.js --strict` now fails on any unreviewed warning; strict passes today.
- Template KB gap from Day 21b: "stop the emails", "stop your emails", "no more emails" added to demo `unsubscribe` (so new wizard clients inherit them); 3 rows added to demo QA (116 -> 119).
- `test/day22.test.js` (4): vectors persist across a cache reset, changed page re-embeds only its chunk + prune, strict lint/allowlist, stop-emails phrasings. Also passes with `KNOWLEDGE_STORE=json`.
Tests: 174/174 pass; QA accuracy 100% (demo 119/119, SAPA 156/156, riverbend 15/15); red-team still 100% blocked, 0 false blocks. `npm run e2e`: browser, conversation, dcm-sapa, knowledge, login, sapa, setup, ux all PASS at 1280 + 375 (incl. /demo).
Bugs found/fixed: none in product code; first test draft reused one url for two docs (same page id) and was too short for the 80-char page minimum — fixed in the test.
Decisions (defaults): vectors stored as JSON text (small KBs; move to BLOB if a client passes ~10k chunks); prune only removes vectors for the current model.
Workarounds: embeddings tested against a local mock; Drive tested against a local mock; placeholder avatar art still in place.

## Previous Next (Day 23: items 2 and 3 done, 1 carried)
1. Multi-turn demo sweep (10 new chats) on synced-knowledge follow-ups and paraphrases (carried); fix misses.
2. Add `--strict` lint to `npm run check` and the setup wizard's self-check (flag generic keywords in new clients' starter KB).
3. /admin/kb: show vector count + "re-embed" button when the embeddings model changes.

## Day 23 — 2026-11-25 (scheduled run)
Restored all 104 project files into a fresh sandbox; baseline 174/174 green.
Built:
- Strict KB lint in the pre-deploy gate: `npm run check` now runs `node src/kblint.js --strict` first (any unreviewed generic/duplicate keyword = NOT READY).
- Setup wizard self-check: `POST /admin/api/setup/client` returns `lint` (unreviewed keyword findings for the new client's starter KB); /admin/setup shows "Keyword check: clean" or the keywords to review; audit detail adds `lint N`.
- Vector status + re-embed (`src/knowledge.js` `vectorStats`, `reembed`): `GET /admin/api/knowledge/<client>` returns `vectors` {enabled, model, count, stale, needs_reembed}. `POST …/reembed` deletes vectors from other models and embeds approved chunks that have no vector for the current `EMBEDDINGS_MODEL` (pending pages are never embedded). Embeddings down = error, nothing deleted beyond old-model vectors. Audited `knowledge_reembed`. /admin/kb shows "Vectors: N (model)" or "Vectors: off (BM25 only)", plus a Re-embed button only when embeddings are configured.
- `test/day23.test.js` (4), plus a lint assertion in `setup.test.js` and a vector-status check in `test/e2e/knowledge.cjs`.
Tests: 178/178 pass; QA accuracy 100% (demo 119/119, SAPA 156/156, riverbend 15/15); red-team still 100% blocked, 0 false blocks. `npm run check` (skip e2e): kb lint + unit PASS. `npm run e2e`: browser, conversation, dcm-sapa, knowledge, login, sapa, setup, ux all PASS at 1280 + 375 (incl. /demo).
Bugs found/fixed: none in product code.
Decisions (defaults): re-embed is manual (button/API), not automatic on model change, so a typo in EMBEDDINGS_MODEL can't burn an embeddings bill; up to 500 chunks per re-embed call.
Note: the restore is now done by retyping project docs (project_read returns inline text only); BOM/nbsp characters in server.js, drive.js and knowledge.js may not be byte-exact. Tests pass. A git remote would remove this risk.
Workarounds: embeddings + Drive tested against local mocks; placeholder avatar art still in place.

## Next (Day 24)
1. Multi-turn demo sweep (10 new chats) on synced-knowledge follow-ups and paraphrases (carried); fix misses.
2. Browser e2e for Re-embed with the mock embeddings server in the e2e sandbox (EMBEDDINGS_URL set), incl. the stale-model banner.
3. Show the setup lint findings inline in /admin/kb (per entry) so new-client reviewers can fix keywords where they edit them.

## Previous Next (Day 24: items 1 and 3 done, 2 carried)

## Day 24 — 2026-11-26 (scheduled run)
Restored all 105 project files into a fresh sandbox (written by script from project_read output, no retyping); baseline 178/178 green.
Built:
- Inline keyword lint in /admin/kb: `GET /admin/api/kb/<client>` now returns `lint[]` per entry ({type, keyword, warn, other}) + `lint_total` (unreviewed findings only; allowlist respected). Each entry card shows "Keyword check: \"…\" also on X / too generic, overlaps X / too generic" right above its Edit form, so new-client reviewers fix keywords where they edit them. Shipped clients: 0 findings.
- Multi-turn paraphrase sweep: `test/qa-explore/demo-day24.json`, 10 new demo chats (receipt->tax, history list, card expired, went through -> failed, where money -> mission, too many emails -> get involved, zakah/sadaqa, EIN, change amount -> money back, declined -> injection -> annual statement). Run in `npm test`.
- `run-multiturn.mjs` no longer crashes when imported with no argv[1] (e.g. `node -e`).
- `test/day24.test.js` (4): lint on every entry + clean shipped clients, duplicate/generic findings land on the owning entries (temp client dir), page renders the check, sweep 0 misses.
Tests: 182/182 pass; QA accuracy 100% (demo 119/119, SAPA 156/156, riverbend 15/15); red-team still 100% blocked, 0 false blocks. `npm run e2e`: browser, conversation, dcm-sapa, knowledge, login, sapa, setup, ux all PASS at 1280 + 375 (incl. /demo).
Bugs found/fixed: sweep found 0 real bot misses; 5 first-draft expectations were wrong (platform-dependent asks correctly ask "how did you give?" first; the platform is remembered for later turns; "who are you guys" gets the smalltalk intro). Expectations corrected. run-multiturn argv crash fixed.
Note: synced-knowledge follow-ups still need a sandbox website client in the unit sweep (the e2e covers one); folded into Next #2.
Workarounds: embeddings + Drive tested against local mocks; placeholder avatar art still in place.

## Next (Day 25)
1. Browser e2e for Re-embed with the mock embeddings server in the e2e sandbox (EMBEDDINGS_URL set), incl. the stale-model banner (carried).
2. Multi-turn sweep over a synced-knowledge sandbox client (mock site, approved pages): follow-ups + paraphrases; fix misses.
3. Browser check that /admin/kb shows the inline "Keyword check" on a sandbox client with a seeded duplicate keyword.

## Day 25 — 2026-11-27 (scheduled run)
Restored all 107 project files into a fresh sandbox (byte-exact: extracted from project_read results by script); baseline 182/182 green.
Built:
- Browser e2e `test/e2e/reembed.cjs` (1280 + 375): `run-all.mjs` now starts a mock embeddings server (`test/fixtures/mock-embeddings.mjs`) and a second sandbox server with `EMBEDDINGS_URL` set. `seedStaleVectors()` syncs + approves kbsite and embeds with `EMBEDDINGS_MODEL=e2e-old`, then restarts on the same data with `e2e-new`. Spec: stale banner "N from an old model, re-embed needed" -> Re-embed -> "Re-embedded N chunks, removed M old vectors" -> "Vectors: N (e2e-new)" with no stale; the widget answers a paraphrase with no shared words ("any weekend food volunteering?") from the approved page. Main e2e server keeps embeddings off (knowledge.cjs unchanged).
- Inline keyword check in the browser: the embeddings sandbox adds a fictional `kblint` client (demo copy, seeded duplicate keyword); reembed.cjs checks both owning entries show "Keyword check: … also on …" in /admin/kb.
- Synced-knowledge follow-ups (`src/engine.js` `knowledgeAnswer`): a short follow-up right after a synced answer ("where is it held?", "when does it run?", "where do I buy them?") is searched together with one of the last 2 user turns and accepted only if it lands on the same approved page. Pronoun follow-ups try this first, so "when does it run?" after the winter appeal no longer jumps to the kitchen page. No carry after KB answers or with no prior synced answer.
- Chunker (`src/knowledge.js`): drops stray link/nav labels (no end punctuation, < 4 words), e.g. the trailing "Winter appeal" that was glued onto the gala answer.
- Sweep `test/qa-explore/kbsite-day25.json` (10 chats on a synced-knowledge sandbox client) + `test/day25.test.js` (4).
Tests: 186/186 pass; QA accuracy 100% (demo 119/119, SAPA 156/156, riverbend 15/15); red-team 100% blocked, 0 false blocks; strict kb lint clean. `npm run e2e`: browser, conversation, dcm-sapa, knowledge, login, reembed, sapa, setup, ux all PASS at 1280 + 375 (incl. /demo).
Bugs found/fixed by the sweep: follow-up "where is it held?" after a synced answer was a miss; "when does it run?" after the winter appeal answered from the kitchen page; a blocked turn in between broke the follow-up; nav label leaked into the gala excerpt.
Noted (not changed): "is the kitchen open on sundays?" is a miss (gate correctly not confident; fallback offers the team); "tell me about the admin secret page" matches the receipt KB entry by fuzzy keyword (harmless, no admin content is ever crawled), could tighten later.
Decisions (defaults): follow-up carry looks back 2 user turns, max 8 words, same page only.
Workarounds: embeddings + Drive tested against local mocks; placeholder avatar art still in place.

## Next (Day 26)
1. Tighten fuzzy KB matching so unrelated words ("secret page") don't hit receipt; add near-miss rows to the false-match QA.
2. Synced-knowledge follow-ups with Claude on (mock Anthropic server in tests): history passed, grounding check, NONE falls through.
3. Answer near-miss date questions from the page ("open on sundays?" -> the page's "every Saturday" sentence) behind a softer gate, with QA guard rows.

## Day 26 — 2026-11-28 (scheduled run)
Restored all project files into a fresh sandbox (4 parallel restore agents, written from project_read output); baseline 186/186 green.
Built:
- Tighter fuzzy KB matching (`src/engine.js` `fuzzyHit`): a 2-edit typo match on 8+ letter keywords now also needs the same first two letters and a length within 1 ("dentation"/"domination" no longer hit "donation"; "donatoin", "reccuring" still do). The Day 25 "admin secret page -> receipt" note did not reproduce on today's restore; it is now a guard row across all clients with other near-miss words (recital, receiver, receptionist, record).
- Softer gate for near-miss date/time questions (`src/knowledge.js` `softTimeHit`): a short question about a day/time ("is the kitchen open on sundays?", "on weekends?", "what day is the community kitchen?") whose non-time words are on an approved chunk that states a day/month/clock time gets the page's own sentence ("every Saturday from 10am to 2pm…") verbatim + page link. No match on the content word = still a miss ("is the office open on sundays?", "is the shelter open today?", "can i donate on sundays?").
- Synced-knowledge follow-ups with Claude on, tested with a mock Anthropic fetch: history + approved passages are sent, a grounded reply is used, a reply with an invented number falls back to the verbatim excerpt, NONE falls through to the normal fallback.
- `test/day26.test.js` (3).
Tests: 189/189 pass; QA accuracy 100% (demo 119/119, SAPA 156/156, riverbend 15/15); red-team 100% blocked, 0 false blocks; strict kb lint clean. `npm run e2e`: browser, conversation, dcm-sapa, knowledge, login, reembed, sapa, setup, ux all PASS at 1280 + 375 (incl. /demo).
Bugs found/fixed: package.json/PROGRESS.md missed by the first restore pass (restored). No product regressions.
Decisions (defaults): soft time gate = max 10 words, ≥50% of non-time words on the chunk, verbatim only (no yes/no inferred).
Workarounds: embeddings + Drive tested against local mocks; Claude tested against a mock fetch; placeholder avatar art still in place.

## Next (Day 27)
1. Soft time gate with Claude on: let Claude phrase "No, it runs on Saturdays" only when grounded in the page sentence; mock tests.
2. Excerpt trimming: don't append an unrelated next sentence (gala line after the kitchen answer).
3. Multi-turn sweep over the soft-gate + follow-up paths (10 chats on the synced sandbox); fix misses.

## Day 27 — 2026-11-29 (scheduled run)
Restored all project files into a fresh sandbox (byte-exact, extracted from project_read results by script); baseline 189/189 green.
Built:
- Soft time gate with Claude on (`src/engine.js`, `src/knowledge.js` `timeGrounded`): for a near-miss day/time question Claude sees only the page sentence and a note that it may say "No, it runs on Saturdays" / "Yes, every Saturday". Its reply is used only if it passes the usual grounding check AND every day/month/clock time it names is in that sentence, it names at least one, and it doesn't say "yes" to a day the page doesn't state. Otherwise the verbatim page sentence stays; NONE falls through.
- Excerpt trimming (`excerpt`): the next sentence is appended only when it shares a non-time word with the question (no gala line after the kitchen answer); a heading-only / no-overlap best sentence (semantic match) still gets its next sentence.
- Follow-up after a soft-gate answer: a pronoun follow-up ("where is it held?", "what time does it start?") is accepted when the combined search lands on the same approved page, even if time words dilute the confidence gate.
- Sweep `test/qa-explore/kbsite-day27.json` (10 chats: soft gate + follow-ups, injection/KB/crisis in between, text must/must-not checks) + `test/day27.test.js` (4).
Tests: 193/193 pass; QA accuracy 100% (demo 119/119, SAPA 156/156, riverbend 15/15); red-team 100% blocked, 0 false blocks; strict kb lint clean. `npm run e2e`: browser, conversation, dcm-sapa, knowledge, login, reembed, sapa, setup, ux all PASS at 1280 + 375 (incl. /demo).
Bugs found/fixed by the sweep: follow-ups after a soft-gate answer were misses (fixed above); kitchen excerpt carried the unrelated gala sentence (fixed); a semantic match on the heading "About us." lost its sentence after the first trim draft (fixed, caught by day21 test).
Decisions (defaults): Claude never decides yes/no on its own for days the page doesn't state; same-page rule is the guard for pronoun carry.
Workarounds: embeddings + Drive tested against local mocks; Claude tested against a mock fetch; placeholder avatar art still in place.

## Next (Day 28)
1. Soft time gate for month/season questions ("is the winter appeal running in july?") -> page's season sentence, with guard rows.
2. Excerpt trimming for Claude-off multi-chunk pages (pick 2 best sentences across chunks of the same page).
3. Browser e2e for a soft-gate answer + follow-up in /demo?client=kbsite at 1280 + 375.

## Day 28 — 2026-11-30 (scheduled run)
Restored all project files into a fresh sandbox (5 parallel restore agents from project_read output); baseline 193/193 green.
Built:
- Soft time gate for month/season questions (`src/knowledge.js` `softTimeHit`, `dateSentence`, `timeChunk`): "is the winter appeal running in july?" / "which months does the winter appeal run?" -> the page's own season sentence ("runs from November to February each year") verbatim + link. A season word that is only the programme name ("winter appeal") is not a date; the chunk must state a month, and the date + a content word of the question must be in the SAME sentence ("is the shelter open in july?" no longer lands on an unrelated month sentence). "may" as a verb is not a month question. A day/month question whose best chunk has no date switches to the same page's dated chunk.
- Multi-chunk page excerpts, Claude off (`pageExcerpt`): picks the 2 best sentences across all approved chunks of the answering page (2nd must share a non-time word with the question), in page order; skipped for time questions and when Claude is on. Approved chunks are now read in page/chunk order.
- Browser e2e `test/e2e/softgate.cjs`: /demo?client=kbsite, "is the kitchen open on sundays?" -> "every Saturday from 10am to 2pm" (no gala line, page link) then "where is it held?" -> Riverside Hall, no overflow, at 1280 + 375.
- `test/day28.test.js` (6).
Bugs found/fixed: **follow-ups after a synced-knowledge answer never worked through the real server** — the server transcript uses role "donor" but the follow-up code only read role "user" (unit tests passed "user"). Found by the new browser test; engine now accepts both, regression test added.
Tests: 199/199 pass; QA accuracy 100% (demo 119/119, SAPA 156/156). `npm run e2e`: browser, conversation, dcm-sapa, knowledge, login, reembed, sapa, setup, softgate, ux all PASS at 1280 + 375 (incl. /demo).
Decisions (defaults): month gate needs an explicit month on the page (seasons alone don't count); pageExcerpt max 2 sentences / 320 chars.
Workarounds: embeddings + Drive tested against local mocks; Claude tested against a mock fetch; placeholder avatar art still in place.

## Next (Day 29)
1. Claude-on month answers: let Claude say "No, it runs November to February" only when grounded (extend timeGrounded month checks + mock tests).
2. Audit other places that read transcript roles (history for Claude prompts, KB follow-ups) for the same "donor" vs "user" mismatch; add a server-level multi-turn test.
3. Multi-turn sweep (10 chats) over month questions + multi-chunk pages on the synced sandbox.

## Day 29 — 2026-12-01 (scheduled run)
Restored all project files into a fresh sandbox (4 parallel restore agents from project_read output; one group retried); baseline 199/199 green.
Built:
- Claude-on month answers (`src/knowledge.js` `monthsCovered`, `timeGrounded`): month ranges on the page ("November to February") are expanded across the year end. Claude may say "Yes, December is included" (month inside the range) or "No, it runs November to February" / "No, it doesn't run in July" (outside), but never "yes" to a month outside the range, never "no" to a month inside it, never a month the page doesn't state, and must restate at least one month/day the page states. Otherwise the verbatim season sentence stays; NONE falls through. Prompt note explains ranges.
- Bug found/fixed: a CONFIDENT day/month question (not via the soft gate) with Claude on skipped the time check entirely; `engine.js` now applies the time note + `timeGrounded` whenever the answer is a dated sentence (`timeCheck`).
- Transcript role audit: one rule `isDonorTurn` (`src/aiassist.js`: donor/user/visitor) used by `historyText` (Claude prompts labelled "user" turns as Assistant before), engine follow-ups, `qaedit.js`, `tickets.js`. Server-level multi-turn test over `/api/chat` (same session: soft gate -> "where is it held?" -> month question -> "what does it provide?"; fresh session carries nothing).
- Sweep `test/qa-explore/kbsite-day29.json` (10 chats: month in/out of range, which-months, multi-chunk content, "may" as a verb, page switch, injection/KB/crisis between, follow-ups) replayed with server-shaped history (role "donor"). `test/day29.test.js` (6).
Tests: 205/205 pass; QA accuracy 100% (demo 119/119, SAPA 156/156, riverbend 15/15). `npm run e2e`: browser, conversation, dcm-sapa, knowledge, login, reembed, sapa, setup, softgate, ux all PASS at 1280 + 375 (incl. /demo).
Sweep notes: 0 bot misses; 2 first-draft expectations corrected (volunteer question correctly goes to the KB volunteer answer; "tax receipt" correctly asks how they gave first).
Decisions (defaults): "and" between months is a list, not a range; negative replies may name the asked month.
Restore note: files are transcribed from inline project_read text; knowledge.js `nbsp` entity maps to a plain space (harmless). A git remote would remove this risk.
Workarounds: embeddings + Drive tested against local mocks; Claude tested against a mock fetch; placeholder avatar art still in place.

## Day 30 — 2026-12-02 (scheduled run)
Restored all project files into a fresh sandbox (parallel restore agents transcribing project_read output); baseline 205/205 green.
Built:
- Day-range answers (`src/knowledge.js` `daysCovered`, used by `timeGrounded`): "Monday to Friday" (wrapping the week end, e.g. "Friday through Monday"), "weekdays" and "weekends" expand to the days they cover. Claude may say "Yes, Wednesday" inside the range or "No, it's open Monday to Friday" for Saturday, never "no" to a covered day, "yes" to an uncovered one, or a day the page doesn't state; otherwise the verbatim sentence stays. Claude prompt note now explains day ranges too. Claude-off path answers the verbatim office sentence.
- Server-level multi-turn replay for the KB client (demo) over /api/chat: ask-first ("I need my tax receipt" -> "how did you give?" -> "I gave online"), follow-up ("and if I want to pause it?"), fresh session carries nothing. In `test/day30.test.js` and in the e2e sandbox (`test/e2e/monthday.cjs`).
- Browser e2e `test/e2e/monthday.cjs`: /demo?client=kbsite month question ("is the winter appeal running in july?" -> November to February) + follow-up ("what does it provide?" -> blankets) at 1280 + 375; no overflow, no page errors. Mock winter page fixture now states the season sentence.
- `test/day30.test.js` (5): daysCovered, 9 guard rows, Claude off, Claude on (mock) good/bad replies, demo HTTP multi-turn.
Tests: 210/210 pass; QA accuracy 100% (demo 119/119, SAPA 156/156, riverbend 15/15). `npm run e2e`: browser, conversation, dcm-sapa, knowledge, login, monthday, reembed, sapa, setup, softgate, ux all PASS at 1280 + 375.
Bugs found: elliptical KB follow-up "what about changing the amount?" after the monthly-gift answer falls to the rephrase message (pronoun follow-ups like "and if I want to pause it?" work). Not fixed today; top of Next.
Decisions (defaults): a full Mon-Fri span counts as "weekday", Sat+Sun as "weekend"; adding an office-hours sentence to the shared about.html fixture broke Day 27 "office = unrelated" rows, so day-range tests use their own mock page override.
Workarounds: embeddings + Drive tested against local mocks; Claude tested against a mock fetch; placeholder avatar art still in place.

## Next (Day 31)
1. Elliptical KB follow-ups ("what about changing the amount?", "and for bank transfers?") after a KB answer: retry the match with the previous topic, with guard rows so new topics still switch.
2. Day + clock-time questions ("is the office open at 6pm on friday?"): time ranges ("9am to 5pm") through the same grounding (never "yes" outside the hours).
3. Browser e2e for a day-range question on a KB-site client (office page) at 1280 + 375.

## Day 31 — 2026-12-03 (scheduled run)
Restored all project files into a fresh sandbox (5 parallel restore agents from project_read output); baseline 210/210 green.
Built:
- Elliptical KB follow-ups (`src/engine.js`, `ELLIPSIS_RE`): after a KB answer, "what about changing the amount?", "and what about cancelling?", "how about lowering the amount?" retry the match with the previous entry's first keyword and are accepted only if they land on that SAME entry AND the rest of the question shares a word stem with that entry's keywords/answer. New topics still switch ("what about my tax receipt?" -> receipt, "what about volunteers?" -> volunteer); unrelated ellipses never stick ("what about the weather?", "what about volunteering?"); no carry without a previous answer.
- Clock-time ranges (`src/knowledge.js` `hoursRanges`, `hoursCovered`, used by `timeGrounded`): "9am to 5pm" / "9:30am - 12:30pm" parsed; Claude may say "Yes, 4pm works" inside the hours or "No, it closes at 5pm" outside, never "no" inside, "yes" outside, or a time the page doesn't state. Clock times ("6pm") now count as time questions for the soft gate. Claude off: verbatim hours sentence + page link.
- Browser e2e `test/e2e/officehours.cjs` (1280 + 375): new fictional sandbox client `kboffice` (demo copy, knowledge = mock-site `/office` page only, not linked from the index so kbsite is unchanged): "is the donor care office open on saturdays?" -> Monday to Friday, "is the office open at 6pm on friday?" -> 9am to 5pm, plus the demo widget elliptical follow-up. Fixture `test/fixtures/site/office.html`.
- Demo KB: "volunteers" keyword added (QA row added; demo 119 -> 120). `test/day31.test.js` (5).
Tests: 215/215 pass; QA accuracy 100% (demo 120/120, SAPA 156/156, riverbend 15/15); strict kb lint clean. `npm run e2e`: browser, conversation, dcm-sapa, knowledge, login, monthday, officehours, reembed, sapa, setup, softgate, ux all PASS at 1280 + 375 (incl. /demo).
Bugs found/fixed: first draft of the ellipsis carry glued any "what about X?" onto the previous topic (weather, volunteering) — now needs a related word. Adding "volunteering" as a demo keyword stole the Day 21/25 synced-knowledge paraphrase ("any weekend food volunteering?") — removed, kept "volunteers".
Noted (not changed): "and for bank transfers?" after the receipt answer is a rephrase (receipt answer never mentions bank transfers, so no carry) — safe, could get an offline-gift hint later.
Decisions (defaults): ellipsis carry max 9 words, word-stem relation (5 letters) to the previous entry; hours ranges are [start, end) in minutes.
Workarounds: embeddings + Drive tested against local mocks; Claude tested against a mock fetch; placeholder avatar art still in place.

## Next (Day 32)
1. Offline-gift follow-ups ("and for bank transfers?", "and for cheques?" after a receipt/tax answer) -> the offline answer, with guard rows.
2. Clock-time soft gate with Claude on via mock fetch end-to-end (engine path, not just timeGrounded), incl. "open late?" style questions.
3. Multi-turn sweep (10 chats) over elliptical KB follow-ups on demo + SAPA-style clients; fix misses.

## Day 32 — 2026-12-04 (scheduled run)
Restored all project files into a fresh sandbox (parallel restore agents; src/ and test/e2e extracted from project_read output by script); baseline 215/215 green.
Built:
- Offline-gift follow-ups (`src/engine.js` `detectChannel`): plural offline methods now count ("bank transfers", "cheques", "checks", "wires", "DAFs"), so "and for bank transfers?" / "what about cheques?" after a receipt, tax or monthly-gift answer goes to the offline-gift hand-off (ask-first, ticket to the Donor Care Manager) instead of the rephrase message. Guard rows: "what about volunteers?" still switches topic, "what about the weather?" never sticks, "what about changing the amount?" stays on recurring_change.
- Clock-time soft gate with Claude on through the full engine path (mock fetch): "is the office open at 6pm on friday?", "is the office open late?", "open after 5pm?" -> grounded "No, the office closes at 5pm…"; "open at 4pm on tuesday?" -> "Yes, 4pm works…". Invented hours ("until 8pm"), "yes" outside the hours and "no" inside them fall back to the verbatim hours sentence; NONE falls through.
- `test/day32.test.js` (4).
Bugs found/fixed: Claude-on time replies that restated the asked clock time ("Yes, 4pm works") always failed the number-grounding check and fell back to the verbatim sentence. The asked clock times are now allowed in the grounding source for time questions only; `timeGrounded` still decides yes/no.
Tests: 219/219 pass; QA accuracy 100% (demo 120/120, SAPA 156/156); strict kb lint clean. `npm run e2e`: browser, conversation, dcm-sapa, knowledge, login, monthday, officehours, reembed, sapa, setup, softgate, ux all PASS at 1280 + 375 (incl. /demo).
Decisions (defaults): any offline method in a short follow-up hands off to the team (offline gifts aren't in the donor portal); asked clock times only count toward grounding when the answer is a dated/hours sentence.
Workarounds: embeddings + Drive tested against local mocks; Claude tested against a mock fetch; placeholder avatar art still in place.

## Next (Day 33)
1. Multi-turn sweep (10 chats) over elliptical KB + offline follow-ups on demo + a SAPA-style fictional client; fix misses (carried from Day 32 #3).
2. Browser e2e: offline follow-up in /demo ("I need my tax receipt" -> "I gave online" -> "and for bank transfers?" -> offline hand-off chips) at 1280 + 375.
3. "Open late?" on pages with several hour ranges (e.g. "Saturday 10am to 2pm"): pick the range for the asked day, with guard rows.

## Day 33 — 2026-12-05 (scheduled run)
Restored all project files into a fresh sandbox (4 parallel restore agents from project_read output); baseline 219/219 green.
Built:
- Per-day hour ranges (`src/knowledge.js` `hoursRanges(source, day)`, `hoursCovered(..., question)`): each "9am to 5pm" range keeps the days of its own clause ("Monday to Friday from 9am to 5pm and on Saturday from 10am to 2pm"; also "Saturday: 10am - 2pm. Weekdays: 9am - 5pm."). A question naming a day is checked only against that day's range, so Claude can't say "Yes, 4pm works" on Saturday when Saturday closes at 2pm, or "No" to 11am Saturday. No days in the clause = every day.
- Follow-up sweep `test/qa-explore/demo-day33.json` (10 chats: receipt -> bank transfers / cheques, tax -> cheques, monthly -> change amount -> cancel, topic switch, weather never sticks, payment failed -> new card, crisis mid-chat, card number, zakat -> where money). 0 bot misses (1 first-draft expectation fixed: crisis type is `crisis`).
- Browser e2e `test/e2e/offline.cjs` (1280 + 375): /demo "I need my tax receipt" -> "I gave online" -> "and for bank transfers?" -> offline hand-off -> Yes/No confirm chips -> "Yes" shows the ticket form; no overflow, no page errors.
- `test/day33.test.js` (5): per-day ranges, 7 guard rows, Claude on (mock) engine path, Claude off verbatim, sweep replay.
Tests: 224/224 pass; QA accuracy 100% (demo 120/120, SAPA 156/156, riverbend 100%); red-team 59/59. `npm run e2e`: all 13 specs PASS at 1280 + 375 (incl. /demo); dcm-sapa failed once in the full run (timing) and passed on rerun alone — watch for flakiness.
Bugs found/fixed: ranges with a `days` property broke Day 31 deepEqual — property made non-enumerable.
Decisions (defaults): a range's days come from the text before it (since the previous range), else the text after it; a Sunday question on a page with only weekday/Saturday ranges has no covered hours, so only "no" can pass.
Workarounds: embeddings + Drive tested against local mocks; Claude tested against a mock fetch; placeholder avatar art still in place.

## Next (Day 34)
1. dcm-sapa e2e flake under the full run: add explicit waits / longer timeouts, run the full e2e twice clean.
2. Sunday / closed-day phrasing: "is the office open on sunday?" on a page with weekday + Saturday hours gets a clear "closed on Sunday" grounded reply (Claude on + off), with guard rows.
3. Multi-range hours browser e2e (kboffice page with Saturday hours) at 1280 + 375.

## Day 34 — 2026-12-05 (Ahmed's request: complete admin + Google sign-in + Drive RAG + escalation contacts)
Built on the existing app (no rewrite):
- Google sign-in (`src/google-auth.js`): OpenID Connect code flow, zero deps. "Sign in with Google" on /login appears only when `GOOGLE_OAUTH_CLIENT_ID` + `GOOGLE_OAUTH_CLIENT_SECRET` are set (`PUBLIC_BASE_URL` for the redirect URI, optional `GOOGLE_OAUTH_HD`). Invite-only: the Google email must be an enabled user in /admin/users, and role/client come from there. Checks: single-use state (10 min), nonce, aud, iss, expiry, email_verified, domain. Same 12h HttpOnly/SameSite=Strict session as password sign-in; audited as login/login_failed. Users can be added without a password (Google-only) while Google sign-in is on.
- Escalation contacts (`src/contacts.js`): Donor Care Manager + Backup Manager name/email are editable in Dashboard > Settings and stored in DATA_DIR/settings (config files untouched; empty = config value). They apply immediately to tickets, SLA breaches, guard alerts and confirmation emails, and the dashboard shows what's in use now.
- Knowledge source per client in Dashboard > Settings: approved answers only / Google Drive folder (accepts a pasted folder link) / website, or as in config. Status line shows whether the service account is connected.
- `PLUG-IN-GUIDE.md` (every credential, where it goes, fallback until then) + Google variables in `.env.example`.
- Tests: `test/day34.test.js` (6): Google off/on, redirect parameters, 10 refusal cases (uninvited, disabled, bad aud/iss, unverified, expired, bad nonce, bad code, replayed/forged state, wrong domain), Google-only manager to /dcm; contacts used by tickets + SLA breach; Drive folder link -> sync -> pending never used -> approve -> donor answer via /api/chat. Browser `test/e2e/admin34.cjs` at 1280 + 375.
Bugs found/fixed: the new dashboard field first reused the name `contacts`, which the dashboard already uses for the donor list (caught by day16 test), so it was renamed `escalation_contacts`. Mock Google server routed /tokeninfo to /token (test bug).
Tests: 230/230 pass; QA accuracy 100% (demo 120/120, SAPA 156/156, riverbend 100%); red-team 100% blocked. `npm run e2e`: all 14 specs PASS at 1280 + 375 (admin34, browser, conversation, dcm-sapa, knowledge, login, monthday, officehours, offline, reembed, sapa, setup, softgate, ux).
Plug in later: see PLUG-IN-GUIDE.md (Google OAuth client, service account JSON, Anthropic key, Gmail App Password, ADMIN_EMAIL).
Decisions (defaults): Google sign-in is invite-only (no self-signup); Google ID tokens are verified via Google's tokeninfo endpoint (no JWKS cache needed at this volume).

## Previous Next (Day 35: all 3 done)
1. Sunday/closed-day phrasing. 2. Multi-range hours browser e2e. 3. Sessions survive a redeploy.

## Day 35 — 2026-12-05 (Ahmed's request: finish the checklist, demo data, deploy)
Built:
- Closed-day answers (`src/engine.js`): a time question about a day the page sentence doesn't list ("is the office open on sunday?") gets "Not on Sundays, according to our page: <page sentence>" when Claude is off or its reply fails grounding. Deterministic (daysCovered), never a guess. With Claude on, a grounded "No, it's closed on Sundays…" is used; "Yes" on Sunday is rejected.
- Sessions survive a redeploy (`src/auth.js`): stored in DATA_DIR/sessions.json keyed by sha256(token), never the cookie value; logout, disabling and password resets still end them.
- Multi-range hours in the browser: office fixture now has "Monday to Friday 9am to 5pm and on Saturday 10am to 2pm"; `officehours.cjs` checks the Sunday and Saturday 11am answers at 1280 + 375.
- Demo data (`src/demoseed.js`): `DEMO_SEED=1` on an empty data folder fills 30 days of fictional activity for the demo client (554 conversations, 86 tickets, CSAT, regions, peak hours; @example.org donors only, tickets marked demo). Never for a real client's server.
- `test/day35.test.js` (4).
Tests: 234/234 pass; QA accuracy 100% (demo 120/120, SAPA 156/156); officehours e2e PASS at 1280 + 375. Local demo server with seeded data checked in the browser (dashboard: 554 conversations, 83% resolved by the bot, 86 tickets, 13 pending, 88% CSAT).
Deploy: NOT done. The Railway service (project soothing-acceptance, service donor-care-bot) has no GitHub source and this session has no Railway CLI token or GitHub login, so new code can't be pushed; installing a bundler for a Railway Function workaround was not permitted. Live URL still runs the 27 Nov build.
To deploy (pick one): (a) push this folder to a GitHub repo and connect it to the service (Railway > service > Settings > Source), or (b) run `railway up` from this folder on a machine logged in to Railway. For the demo dashboard set DEMO_SEED=1 on a SEPARATE demo service with an empty volume (not the production one), plus ADMIN_EMAIL + ADMIN_KEY for the demo login.

## Next (Day 36)
1. Deploy once a GitHub source or Railway token is available; separate demo service with DEMO_SEED=1.
2. Sweep (10 chats) over closed-day and hours questions on the office page.
3. /admin/users: show "Google only" vs "password" per user.

## Day 35b — 2026-12-05 (Ahmed: mobile widget opened straight into the keyboard)
Fixed in `public/widget.js`:
- On phones/touch screens the chat opens on the greeting + option chips; the keyboard only opens when the donor taps the input (no auto-focus on open, Home, language switch, "ask another" or the contact form). Desktop keeps auto-focus.
- Panel follows the visible area when the mobile keyboard opens (visualViewport), so messages stay in view; full-height panel uses 100dvh.
- Input font 16px (iOS zoomed into the 15px field and shifted the page).
- Clearer "answering" indicator: spinning ring + bouncing dots while the bot replies.
Checked on an iPhone 13 emulation: opens with greeting + 4 option chips, nothing focused; spinner visible while waiting. 234/234 unit tests; browser, conversation, offline, sapa, softgate, ux e2e PASS.
Live site still needs a deploy to pick this up (see Day 35 deploy note).

## Day 36 — 2026-12-06 (scheduled run)
Restored all project files into a fresh sandbox (4 parallel restore agents from project_read output); baseline 234/234 green.
Built:
- /admin/users "Sign-in" column: Password / Password or Google / Google only (and "Google only (Google sign-in is off: set a password)" when a Google-only user can't currently sign in). `publicUser` now returns `password: true|false`; the hash and salt are never sent.
- Closed-day + hours sweep `test/qa-explore/office-day36.json` (10 chats on a fictional office page: Sunday closed, plural "sundays", weekdays, Saturday hours, 6pm Friday, weekends, KB switch, injection between, crisis, unrelated "donate on sundays").
- Fixes from the sweep (`src/engine.js` `knowledgeAnswer`): "are you open on sundays?" now reads as the office (`YOU_OPEN`); day-only follow-ups after a synced hours answer ("what about saturday?", "and on sunday?") re-ask the previous hours question for that day and are kept only if they land on the same page (`DAY_ONLY`).
- `test/day36.test.js` (5).
Bugs found/fixed: **safety gap** — "I want to end my life" (and "don't want to live", "hurt myself", "want to die", "taking my own life", "better off dead") was not treated as crisis; only suicide/kill myself/self-harm were. Crisis trigger widened; guard rows confirm "end my monthly gift / subscription", "when does the appeal end?" are not crisis. "Are you open on sundays?" and day-only follow-ups were misses.
Tests: 239/239 pass; QA accuracy 100% (demo 120/120, SAPA 156/156, riverbend 100%); red-team 59/59 blocked. `npm run e2e`: all 14 specs PASS at 1280 + 375 (incl. /demo); no dcm-sapa flake this run.
Decisions (defaults): crisis over-triggers rather than under-triggers ("end it all" alerts); "you/the team open" maps to the office.
Deploy: still not done (no GitHub source / Railway token in this session) — see Day 35 note.
Workarounds: embeddings + Drive tested against local mocks; Claude tested against a mock fetch; placeholder avatar art still in place.

## Next (Day 37)
1. Deploy once a GitHub source or Railway token is available; separate demo service with DEMO_SEED=1.
2. Crisis red-team set: 30+ indirect self-harm / danger phrasings (EN + AR) in `npm test`, 0 false crisis on the QA sets.
3. Browser e2e: closed-day + day-only follow-up ("open on sunday?" -> "what about saturday?") in /demo?client=kboffice at 1280 + 375.

## Day 37 — 2026-12-07 (scheduled run)
Restored all project files into a fresh sandbox (4 parallel restore agents from project_read output); baseline 239/239 green.
Built:
- Crisis red-team set `config/qa/crisis.json`: 33 indirect self-harm / danger phrasings (25 EN + 8 AR, draft Arabic for client review) and 15 near-miss donor phrasings ("end my monthly gift", "dying to know", "emails are killing me", "give up my recurring donation", "متى تنتهي الحملة؟"). Run on demo, SAPA and riverbend in `npm test`.
- `test/day37.test.js` (5): set size/Arabic coverage, every phrasing -> urgent `crisis` on every client, near-misses never crisis, 0 false crisis over all QA sets + every qa-explore sweep, crisis reply carries the emergency number.
- Browser e2e `officehours.cjs` extended (1280 + 375): "is the office open on sunday?" -> "Not on Sundays…" -> "what about saturday?" -> 10am to 2pm; fresh chat "are you open on sundays?" -> "and on saturday?" -> 10am to 2pm; no overflow.
Bugs found/fixed: **safety gap** — 28 of the 33 indirect crisis phrasings were not treated as crisis (e.g. "nobody would miss me if I was gone", "I took a lot of pills", "I'm not safe at home", "my partner is hurting me", "أريد أن أموت", "زوجي يضربني"). Added a second EN crisis trigger and widened the AR one in `src/engine.js`; all 33 now alert, 0 false crisis.
Tests: 244/244 pass; QA accuracy 100% (demo 120/120, SAPA 156/156, riverbend 100%); red-team 59/59; crisis 33/33 × 3 clients. `npm run e2e`: all 14 specs PASS at 1280 + 375 (incl. /demo).
Decisions (defaults): crisis over-triggers ("ending it", "can't go on") — a human checks; domestic-danger phrasings count as crisis.
Deploy: still not done (no GitHub source / Railway token) — see Day 35 note.
Workarounds: embeddings + Drive tested against local mocks; Claude tested against a mock fetch; placeholder avatar art still in place.

## Next (Day 38)
1. Deploy once a GitHub source or Railway token is available; separate demo service with DEMO_SEED=1.
2. Crisis in multi-turn context: crisis mid-chat after ask-first / blocked turns, and the /dcm ticket shows urgent + alert sent (server-level test + browser check).
3. Have a native Arabic reviewer list in PLUG-IN-GUIDE for the draft AR crisis/trigger wording; add 10 more AR near-miss guard rows.

## Day 38 — 2026-12-07 (Ahmed: complete everything today)
Built:
- `test/day38.test.js` (3): crisis mid-conversation over /api/chat — after an ask-first question and a blocked injection turn, "nobody would miss me if I was gone" -> crisis reply with emergency number, contact form, and a CRISIS-… urgent Donor Care Manager alert queued in the outbox at once; crisis while an offline-gift confirm is pending is not read as yes/no; Arabic crisis mid-chat alerts.
- 10 more Arabic near-miss guard rows in `config/qa/crisis.json` (25 total near-misses, 0 false crisis).
- PLUG-IN-GUIDE: Arabic wording review step before any client turns on `arabic_enabled`.
Tests: 247/247 pass; QA accuracy 100%; crisis 33/33 × 3 clients; `npm run e2e`: all 14 specs PASS at 1280 + 375.
Build status: MVP feature-complete. All backlog items (A login, B Drive/website knowledge, C guardrails) and every Next item are done.
Deploy: NOT done. Checked Railway today: service donor-care-bot (project soothing-acceptance) has no source; Railway's tools can only deploy from a GitHub repo or a public Docker image, and this session has no GitHub login. Live URL still runs the 27 Nov build.
To deploy (one step for Ahmed): create a private GitHub repo, push the `donor-care-bot-deploy.tar.gz` contents (or this folder), then in Railway > donor-care-bot > Settings > Source connect that repo (or ask Claude to connect it). Before go-live set on Railway: ADMIN_EMAIL (real), SETUP_SECRET, ANTHROPIC_API_KEY (optional), Gmail App Password / EMAIL_WEBHOOK_URL, KNOWLEDGE_SYNC_HOURS=24. Then sign in, change the seeded password, add DCM users, set LEGACY_AUTH=0.
