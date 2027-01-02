# RSendix.pro — Bug Fix Report

Running log of fixes applied during the Phase 2 audit-fix pass (from `FEATURE_AUDIT_REPORT.md`). Each entry: root cause → fix → verification. Nothing here fakes delivery or stats; features needing owner credentials stay clearly flagged.

## 2026-12-29 — Messages Export missing (P0)

- **Problem:** There was no messages-export endpoint at all. Users could not download sent/received/failed message history (the generic Reports export did not cover per-message filters by date/campaign/contact). The Messages page also had no filters — list always showed latest 50 unfiltered.
- **Fix:**
  - `GET /api/messages/export` (`backend/controllers/messageController.js#exportMessages`): real MongoDB records; filters `status` (queued/sent/delivered/failed/read/received), `type`, `campaignId`, `contactId`, `from`/`to` dates, `search` (number/content, regex-escaped); CSV (UTF-8 BOM, quote escaping, spreadsheet formula-injection guard) and XLSX (exceljs); 50,000-row safety cap; same ownership scoping and admin privacy masking as the message list.
  - `GET /api/messages` now honors the same filters, so the on-screen list and the export always match.
  - Messages page: search + status + date-range filter bar, Apply/Clear, and **Export CSV / Export Excel** buttons with blob download and readable error messages.
- **Verification:** Stubbed unit test (fake model layer) **17/17 pass** — CSV header/escaping/BOM, formula guard (`=SUM(...)` prefixed), XLSX zip signature, empty-result 404, admin masking of other users' messages, invalid-status rejection, list filter parity. Frontend production build passes. Route registered before `/:id` so `/export` is not captured as an id.

## Known credential blockers (not code bugs — owner action in Render)

- **Email sending:** Brevo API key not set; Mailjet account temporarily blocked (`mj-0001`); outbound SMTP times out on Render. Email campaigns and invoice/welcome mails will fail until a working HTTPS mail transport key is added. Chat registration does not depend on email.
- **SMS campaigns:** Twilio env vars (`TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER`) not set — campaigns correctly fail with "not configured" instead of faking sends.
- **Razorpay:** keys not set; manual UPI flow works meanwhile.
- **WhatsApp Cloud API:** Meta token/phone-number ID not set; QR (Baileys) path works without them.

## 2026-12-29 — Dashboard SMS totals + menu naming + contacts export filters (Phase 2 batch 2)

- **Dashboard SMS numbers were missing:** `GET /reports/dashboard` only counted WhatsApp Messages. Added real aggregates from `SmsCampaign` records (`stats.sent/delivered/failed` sums + campaign count, same user/tenant scoping) and an `smsGatewayConfigured` flag (Twilio envs or local gateway URL present). Dashboard now shows an "SMS Campaigns (actual gateway records)" card row, and — honestly — a warning when no gateway is configured instead of implying SMS is live.
- **SMS Campaigns page unreachable:** `/sms-campaigns` route and page existed but had no sidebar entry. Added "SMS Campaigns" to the user menu.
- **"Bulk SMS" naming confusion:** the `/bulk-sms` page is actually Bulk WhatsApp Messaging. Sidebar label changed to "Bulk WhatsApp"; help translations (`bulkSms*`) corrected to match. Old URL kept working.
- **Contacts export ignored the page search:** Export always downloaded everything. Backend export now accepts `search`, `groupId`, `from`/`to` (regex-escaped, validated ObjectId), matching the list filters; the Contacts page passes its current search term and the success message reflects filtered counts. Selected-contacts export already worked and is unchanged.
- **Verification:** stubbed tests **14/14 pass** (SMS sums, user scoping, gateway flag on/off with env, export filter construction, invalid groupId ignored, existing WhatsApp stats intact). Frontend build passes.

## 2026-12-29 — Consent / opt-out enforcement gap closed (Phase 2 batch 3)

- **Audit finding:** opt-out storage and STOP-keyword handling already existed (Contact `isBlacklisted`, compliance logs, inbound STOP/START processing in `whatsappService`, campaign + Cloud API send paths already skipped blacklisted contacts). But three send paths never checked: single WhatsApp send, Bulk WhatsApp (text + with-image), and SMS campaigns.
- **Fix:**
  - Single send: opted-out check runs **before** credit deduction; returns `400 OPTED_OUT` with a clear message.
  - Bulk WhatsApp / bulk-with-image: opted-out contacts are filtered out **before** upfront credit charge (no charge, no send), reported per-result as `opted_out`, with an `optedOut` count in the response; if all are opted out → `400 ALL_OPTED_OUT`, no credits touched.
  - SMS campaigns: processing loop checks the tenant blacklist set before each Twilio call; opted-out recipients are recorded as failed with reason "Opted out / blacklisted — message not sent" and counted in campaign stats (no fake sends).
  - Contacts page: red **Opted Out** badge (reason on hover) and an Opt-out/Opt-in toggle button per row.
  - `updateContact`: `blacklistReason`/`source` now writable; added owner scoping (non-admins can only update their own contacts — previously any logged-in user could update any contact by id).
- **Verification:** stubbed tests **10/10 pass** — single-send block before any send attempt, bulk all-opted-out rejection with skipped results, SMS recipients marked failed with opt-out reason and stats counted, update scoping for user vs admin. (One initial test failure was traced to inconsistent fake phone digits in the test itself, not the code; corrected and re-run green.) Frontend build passes.

## 2026-12-29 — Smart contact filters + contact scoping (Phase 3)

- **Smart filters:** contact list previously supported only search. Added a shared filter builder used by both the list and export: group, tag, status (active / opted-out), source (manual/import/scrape), country by phone prefix (+91 India default options etc.), and date range. All inputs type-validated (string-only, ObjectId-checked, digits-only country) and search regex-escaped — object/array query injection (`source[$ne]=…`) is ignored. Contacts page gets a filter bar (Group / Status / Country / Source / Tag + Clear); export now honors the exact same filters as the visible list.
- **Scoping fixes:** `getContact` and `deleteContact` fetched/deleted by raw id with no ownership check. Both are now owner-scoped for non-admins (admins keep full access), and deleting a missing contact correctly returns 404.
- **Verification:** stubbed tests **21/21 pass** — every filter lands in the query, active-status uses an `$exists` fallback for legacy docs, injection-shaped inputs ignored, export shares the builder, get/delete scoping verified for user vs admin. Frontend build passes.

## 2026-12-29 — Upload content verification + dead automation triggers wired (Phase 3/5)

- **Uploads trusted the declared MIME type.** The multer layer already had a MIME allowlist, extension-from-MIME, random UUID filenames, size limits, `nosniff` + sandboxed CSP on `/uploads`, and clean MulterError JSON — but a client could declare `image/png` for arbitrary bytes. Added magic-byte verification (JPEG/PNG/GIF/WebP/MP4/MOV/MPEG/PDF/DOCX/DOC/MP3/WAV/OGG signatures; text types must be NUL-free) in `uploadWithCompression`, a reusable `verifyMagicBytes` middleware now wired into the AI knowledge-base upload and bulk-with-image routes, and a buffer content check (ZIP/OLE/text) on the contacts CSV/XLSX import. Mismatches are deleted and rejected with 400.
- **Automation triggers "message_received" and "contact_added" were never fired.** The UI offers both, flows could be created and activated, but nothing in the codebase emitted them — only `campaign_completed` was wired. Inbound WhatsApp messages now fire `message_received` (tenant/user/session/phone/contact/message context, next to the existing consent-keyword + AutoReply handling), and single contact creation fires `contact_added`. `triggerAutomation` now scopes flows by `payload.tenantId` when present — previously it matched active flows across **all tenants**, a cross-tenant execution risk.
- **Verification:** stubbed tests **16/16 pass** — signature checks per type, spoofed HTML-as-PNG and EXE-as-JPG rejected, middleware deletes bad files with 400 while genuine files pass, trigger tenant scoping verified (legacy payloads without tenantId still work). Live `message_received` firing needs the owner's connected WhatsApp number to confirm end-to-end.

## 2026-12-29 — Team-manager authorization + DB backup script + Phase 7 docs

- **Team mutations had no permission check.** `POST/PUT/DELETE /team` (add/update/remove members, assign roles/permissions) were open to any authenticated tenant user — a viewer could grant themselves team-admin. Added `requireTeamManager` guard (super_admin, admin role, tenant owner via `createdBy`/earliest-user, or team members with `manage_team`); read/chat/inbox routes stay open for agents. Tenant owners keep access despite their base `user` role. (`PUT /roles/:id` was already super_admin-only; verified.)
- **No backup mechanism existed.** Added `backend/scripts/backup-db.js` — exports all collections to timestamped JSON with counts/summary, `--dry-run` mode, clean exit-1 failure when `MONGODB_URI` is missing. Restore procedure documented.
- **Phase 7 deliverables written:** `API_SETUP_GUIDE.md` (per-integration keys, free tiers, Render steps, env tables), `DEPLOYMENT_GUIDE.md` (architecture, render.yaml settings, deploy/verify/rollback, backup/restore, troubleshooting), `TEST_REPORT.md` (all stub suites + production health verifications + owner manual checks), `NEW_FEATURES_REPORT.md` (Phase 2/3 additions mapped to the master prompt).
- **Verification:** guard stub tests **9/9 pass**; backup script error path verified (exit 1, nothing written); docs cross-checked against `render.yaml` and a full `process.env` scan of the backend.

## 2026-12-29 — Full frontend↔backend API cross-check + Support Tickets UI

- **Cross-check:** scripted comparison of all 290 frontend API calls against 350 backend route patterns. Apparent mismatches (8) were all verified as artifacts — dynamic segments (`/campaigns/${id}/${action}` → start/pause/resume/cancel routes exist), concatenated paths (`/chat/read/' + userId` → `PUT /chat/read/:userId`), inline server routes (`/api/debug/session/:id`), and nested template literals. **Conclusion: no dead frontend→backend endpoints.** The only "Coming Soon" labels in the UI are Zapier/Make integration cards, honestly marked unavailable.
- **Support Tickets were backend-only.** The ticket API (list/create/status/assign/notes/agent-performance/analytics) was complete, but the Support page is chat-based and no UI called the ticket endpoints — the feature was unreachable. Added a full **Support Tickets** page (`/tickets`, sidebar entry): create ticket (subject/description/priority), All/Assigned-to-Me tabs, status filter, detail view with status changer, assignee picker (team members), and internal notes — all against the existing API.
- **Assign authorization:** the assign endpoint used `adminOnly` (platform admin/super_admin), which would lock out tenant owners (base role `user`). Switched to the owner-aware `requireTeamManager` guard from PR #27.
- **Verification:** assignTicket stub tests **6/6 pass** (in-tenant assignee, outsider rejected with no update, missing ticket 404, tenant scoping). Frontend build passes (new page lazy-loaded).

## 2026-12-29 — Contacts Export: saved numbers silently dropped + stale-feeling downloads

- **Report:** user found Export Contacts kept downloading the same sheet; numbers saved in Contacts were not all appearing in the file.
- **Root causes found:**
  1. The export normalizer (`normalizePhone`/`isLikelyInvalidPhone`) hardcoded 10-digit numbers — any saved contact with a 7–9 digit number was silently dropped from every export.
  2. Filenames were date-only (`WhatsApp_Contacts_2026-12-29.xlsx`), so repeat downloads looked like the same old file, and the UI success message quoted the list total rather than the actual exported count.
- **Fix:**
  - Normalizer now keeps 7–15 digit numbers (dedupe still by last-10 for 10+ digits, so +91/plain variants of the same person collapse correctly); country code is derived properly (+91 for plain 10-digit, blank for short numbers, real prefix otherwise). Junk (all-same-digit, <7 digits) still excluded.
  - Every export response now carries `Cache-Control: no-store` plus `X-Export-Count` / `X-Export-Total-Input` headers; the Contacts page adds a cache-busting `_t` param, uses a timestamped unique filename, and shows the **actual exported count** from the header.
  - Backend `Content-Disposition` filenames for contacts + group-members exports are timestamped too.
- **Verification:** stub tests **21/21 pass** — short saved numbers now export, dedupe still collapses +91 variants, second export after adding a contact reflects the new count (4 vs 3), headers verified. Frontend build passes.

## 2026-12-29 — Discovery appeared to "do nothing": config-status badges + surfaced Google errors + sticky result message

- **Report:** user ran a discovery search ("manufacturers in Jaipur") and nothing appeared to happen; repeated asks to "check if it's done properly" couldn't be answered from outside because env values are (correctly) invisible externally.
- **Fix:**
  - New guarded `GET /api/business-growth/discover-status` returning booleans only (`placesConfigured`, `aiConfigured`) — never key values. The page now shows live badges ("Google Places: Connected ✅ / Key not set ❌", same for AI), so configuration state is self-evident in the UI after every redeploy.
  - Discovery errors now surface Google's own error status/message (e.g. `PERMISSION_DENIED`, billing messages) in the 502 response instead of a generic failure, making restriction/enablement problems fixable from the screenshot alone.
  - Frontend discovery result is now a **persistent** message inside the discovery card (previously a toast that auto-hid after 8s), with distinct wording for: no results, all-duplicates, and partial success — so an empty outcome explains itself instead of looking like nothing happened.
- **Verification:** stub suite extended to **25/25 pass** — new cases: status booleans flip with env presence and never leak the key value; Google 403 body (`PERMISSION_DENIED`/billing) is surfaced in the API message. Frontend build passes.

## 2026-12-29 — Phase 6: Private AI Business Growth Engine built (Super Admin / authorized Admin only)

- **Request:** implement the master prompt's Phase 6 — a private lead-discovery + scoring + AI-sales-assistant module for the platform owner's own web/design/marketing services, strictly owner-only.
- **Built (all server-side enforced — UI hiding is not the boundary):**
  - `BusinessLead` model (public-source fields only, placeId unique-when-present, scoring fields with reasons, status/verification enums, follow-up + assignment) and `User.growthEngineAccess` flag.
  - `/api/business-growth/*` behind `auth + tenantMiddleware + requireGrowthAccess`: super_admin always; admin only with `growthEngineAccess=true`; everyone else 403. Non-super admins are scoped to leads they created; super_admin sees all. Every create/update/delete/export/discover/pitch writes a best-effort AuditLog entry.
  - **Transparent scoring** (0–100 + band): no-website +35 with reason, phone +15, email +10, service-fit category +15, Google rating +5/+10 — stored with `scoreReasons` and `opportunityFlags`; deterministic `servicesSuggested` per evidence. Nothing is fabricated: unknown fields stay empty, verification defaults to `unverified`.
  - **Manual lead entry** with duplicate detection (placeId → phone last-10 → normalized name+city → 409 with existing id).
  - **Live discovery** via Google Places API (New) `places:searchText` (authorized API only; field mask limited to public fields). Without `GOOGLE_PLACES_API_KEY` it honestly returns 503 naming the missing env. Results dedupe against existing leads; failures are 502s that never leak response bodies.
  - **AI sales assistant**: drafts a WhatsApp intro pitch from the lead's verified facts via the existing `aiService` (Gemini/OpenAI); 503s honestly when no provider key is set. Drafts only — the response states nothing was sent; no auto-contact anywhere.
  - **Export** CSV (BOM + formula guard) / XLSX (exceljs + Summary sheet) of scoped leads with real counts.
  - **Frontend**: `/business-growth` page (super-admin sidebar section "Business Growth (Private)"): stats cards, discovery box, search/status/band/verification filters, table, add-lead modal, detail view (score reasons, flags/services, status/verification/follow-up/assignment/notes, delete), AI pitch panel with copy, 403 access-denied state. Documented `GOOGLE_PLACES_API_KEY` in `API_SETUP_GUIDE.md` + `render.yaml`.
- **Verification:** stub suite driving the **real controller** with an in-memory model layer — **22/22 pass**: guard matrix (user 403, unflagged admin 403, flagged admin pass, super pass), scoring math (65 medium / 35 low / 75 high), duplicate 409, admin scoping, update + verified timestamp + audit, stats, discover 503-no-key, discover dedupe with stubbed Places payload, pitch 503-no-key and draft-with-note, CSV export contents + count header, cross-admin 404, delete + audit. `node --check` OK on all backend files; frontend production build passes (lazy `BusinessGrowth` chunk emitted).
- **Pending (owner action):** set `GOOGLE_PLACES_API_KEY` in Render (Places API enabled) for live discovery, and an AI provider key (`GEMINI_API_KEY`/`OPENAI_API_KEY`) for pitch drafts. Everything else works without keys.

## 2026-12-29 — Export gave only 21 numbers without names (Baileys @lid contacts dropped everywhere)

- **Report:** after the session-scoping fix, the current session's export contained only **21 numbers and no names**. User wants the numbers **as saved in that phone, with their saved names**.
- **Root cause:** Baileys 7 keys most contacts by `@lid` JIDs. Everywhere contacts were collected — `whatsappService.getAllContacts` (event map / sock.contacts / contacts.json), `collectSessionContacts` Sources 1/4/7/8/9, export Phase 3, and the disk reader — entries were filtered to PN JIDs of 10–13 digits, silently dropping all `@lid` contacts. The ~21 survivors were PN-keyed live entries whose saved names Baileys doesn't carry, and auto-sync never updated names on existing DB docs (`$set` had no `name`), so nothing filled them in.
- **Fix:**
  - **LID→PN resolution** added wherever contacts are read: `resolveEntryPhone` in `getAllContacts` (all three sources, cached per call) and `resolveJidToPhone` in `sessionController` (collect Sources 1/4/7/8/9, export Phase 3), using `sock.signalRepository.lidMapping.getPNForLID` — the same API already used by the event-driven contact sync. Unresolvable LIDs are skipped. Disk `contacts.json` entries now keep `@lid` rows flagged `lid:true` so they can be resolved instead of dropped (auto-sync's disk loop skips unresolved LIDs since `getAllContacts` covers resolution).
  - **Saved-name enrichment (Phase N+3):** rows still missing a name borrow it from the user's saved DB contacts (any session) matched by last-10 digits — DB stores both last-10 (auto-sync) and full-digit (event-sync) formats — preferring the current session's own doc. Inclusion remains strictly session-scoped; only names are borrowed.
  - **Auto-sync now updates names:** `$set` includes `name` when the synced entry has one (never overwrites with empty), so DB saved names keep improving over time.
- **Verification:** stub test driving the **real** `sessionController.exportContacts` with a fake socket whose contacts are mostly `@lid` — **8/8 pass**: LID contacts resolved and included, store LID resolved with its name, unresolvable LID excluded, PN contact's saved name enriched from a full-format DB doc, old-session-only number still excluded, current-session DB contact included with date. Regression suites: session scoping **6/6**, Contacts default **8/8**. `node --check` OK on both edited files. (Service-side `getAllContacts` uses the identical resolution pattern; syntax-checked.)

## 2026-12-29 — Sessions-page "Export Contacts" button exported ALL sessions' contacts (the actual bug)

- **Report:** user (Super Admin, connected session visible in screenshot) kept getting the old/mixed 654 numbers no matter how many Contacts-page fixes shipped. His CSV showed every row as Source = "Saved Contacts" with blank Date Added.
- **Root cause (found via his screenshot):** he exports from the **WhatsApp Sessions page card button** (`GET /sessions/:id/export` → `sessionController.exportContacts` → `collectSessionContacts`), not the Contacts page. Its Source 5 queried `Contact.find({ userId })` — **by user only, no sessionId** — dumping every contact ever saved under that user (all previous sessions) into every session's export. Source 6 (scrape imports) had the same flaw. Contacts-page fixes never touched this path.
- **Fix:**
  - Source 5 now queries `{ userId, sessionId }` and Source 6 `{ userId, sessionId, source: 'scrape' }` — DB rows in a session export are strictly that session's. (Live socket/store/disk/group sources were already session-scoped by construction, and the button only renders for connected sessions.)
  - Both DB sources now carry `dateAdded` (createdAt → updatedAt), also enriching live-sourced rows instead of leaving the column blank.
  - Server-side Contacts default (previous fix) no longer exempts admins/super_admins: the resolver only ever returns the requester's OWN sessions, so an operator-admin is scoped to their own connected session by default too; "All Sessions" (`__all__`) remains the explicit bypass.
- **Verification:** stub test driving the **real** `sessionController.exportContacts` against a fake DB — **6/6 pass**: only requested session's contacts exported, old-session/untagged/other-user contacts excluded, every DB query carries `sessionId`, dateAdded carried. Updated Contacts-default suite still **8/8** (admin case now expects own-session scoping). `node --check` OK on both controllers.

## 2026-12-29 — Export gave previous session's numbers; session scoping now enforced server-side by default

- **Report:** user exported 654 contacts and all of them were the OLD session's numbers, despite the frontend auto-select from the previous fix. They want ONLY the currently connected session's numbers exported — nothing from previous sessions.
- **Root cause:** the frontend auto-select ran once on page load and only fired when a session already showed `connected` at that instant. Right after a server restart the socket is `connecting`, so nothing was selected, the filter stayed on All Sessions, and the export contained the previous session's contacts. A one-shot frontend default is inherently fragile.
- **Fix (server-enforced, no user action needed):**
  - `buildContactListFilter` is now async. When no `sessionId` is passed, the server resolves the user's current session itself (`resolveCurrentSessionId`): the most recently active own session with a live linked Baileys socket, falling back to the most recently updated own session (socket still restoring). List and export are both scoped to it — previous sessions' numbers can no longer appear by default, even from a stale browser tab.
  - Explicit choices still work: a specific session id, `__none__` (untagged pool), and new `__all__` (deliberate All Sessions). Admins/super_admins are exempt from the default (they see all tenants' contacts plus can pick any session explicitly).
  - Frontend dropdown now reads "Current Connected Session" (default, sends nothing → server default), "All Sessions" (sends `__all__`), plus per-session and No Session options. Clear Filters returns to the current-session default.
  - **Date Added fix:** export rows now fall back `createdAt → updatedAt → _id timestamp`, so the column is no longer blank for legacy contacts.
- **Verification:** stub test loading the **real** `contactController` with stubbed model layer — **8/8 pass**: live-connected session wins over list order, most-recent fallback, `__all__` unscoped, specific id passthrough, `__none__` pool, no-sessions unscoped, admin exempt, date fallback from `_id`. `node --check` OK; frontend build passes.

## 2026-12-29 — Export still mixed sessions by default; now auto-selects current connected session

- **Report:** user still got mixed numbers in list/export — contacts from previous sessions included alongside the current WhatsApp number's. They want ONLY the currently connected session's contacts, with no manual selection needed.
- **Root cause:** the WhatsApp Session filter defaulted to `''` (All Sessions). Session scoping (PR #30) only applied when the user manually picked a session from the dropdown, so by default everything was mixed.
- **Fix:** when the sessions list loads, Contacts now auto-selects the user's **currently connected** session (`status === 'connected'`, synced live from the Baileys socket map in `getSessions`) as the default filter. Because list and export share the same filter, both immediately show only that number's contacts — zero mixing. Safeguards: only the current user's own sessions are considered (admins never get another tenant's session auto-picked), a one-time ref guard means manual dropdown choices (including "All Sessions" and Clear Filters) are never overridden, and if no session is connected the filter stays on All. The connected session is also labelled "— Connected" in the dropdown.
- **Note:** contacts synced before session-tagging existed remain untagged and live under "No Session (Manual/Import)" until their session re-syncs (auto-sync re-tags on every sync).
- **Verification:** predicate stub tests **6/6 pass** (own connected picked, first connected wins, admin skips others' sessions, none connected → All, no-user-id fallback, empty list). Frontend build passes.

## 2026-12-29 — Exported file opened as garbled text; CSV export added

- **Report:** user opened the downloaded export and saw raw binary text (`PK...` bytes) instead of a readable sheet.
- **Diagnosis (proven, not guessed):** the backend XLSX generation is **valid** — a locally generated export file passed structural checks (real ZIP/XLSX container, `Contacts` + `Summary` sheets, correct filenames and count headers). The garbled view happens when the `.xlsx` file is opened in a text editor/notepad on the device, which cannot render Excel files. This is a device/viewer issue, not corrupt data.
- **Fix (so it works for everyone):**
  - Contacts page now has **Export Excel** and **Export CSV** buttons. CSV is plain readable text that opens correctly in Excel, Google Sheets, phone apps and even Notepad — no garbled view on any device.
  - The browser download now always wraps the response in a typed Blob using the server's `Content-Type`, so the saved file gets the correct type/extension handling everywhere.
- **Verification:** stub tests — XLSX output validated as a real workbook (PK signature + both sheets), CSV output validated as readable text with names/phones present, `.csv` filename and `X-Export-Count` header correct. Frontend build passes.
- **Note for users:** a `.xlsx` file opened in Notepad will always look like garbage — open it with Excel/Google Sheets/your phone's spreadsheet app, or use the new **Export CSV** button which works everywhere.

## 2026-12-29 — Contacts export mixed all sessions; now session-scoped

- **Report:** user exports Contacts but gets numbers from a previous/different WhatsApp number's session — they want only the current session's contacts in the file.
- **Root cause:** session-synced contacts (`source: 'whatsapp_sync'`) were saved with no session linkage, so contacts from every number ever connected merged into one pool. List/export filters had no way to scope by session.
- **Fix:**
  - `Contact.sessionId` field added; the session auto-sync upsert now tags every synced contact with its session (on insert and on re-sync), so re-connecting/syncing the current number tags its contacts correctly while the old number's contacts keep their old tag.
  - Shared list/export filter builder accepts `sessionId` (exact session, or `__none__` for manual/import/legacy untagged contacts); object-shaped values ignored.
  - Contacts page gains a **WhatsApp Session** filter (loaded from `GET /sessions`, labelled with name + number). List and export use the identical filter, so the exported file matches exactly what is on screen for the selected session. Default remains "All Sessions" (previous behavior).
- **Note:** contacts synced before this field existed are untagged until their session syncs again; they appear under "No Session (Manual/Import)" meanwhile.
- **Verification:** stub tests **8/8 pass** — list/export session scoping, `__none__` pool, no-param legacy behavior, injection guard, combined filters. Frontend build passes.

## Remaining (owner credentials / live verification only)

- Template Cloud approval sync + SMS/Razorpay/email live checks once keys are added in Render (see `API_SETUP_GUIDE.md`).
- Owner manual checks listed in `TEST_REPORT.md`.

## 2027-01-02 — Audit-fix pass (verified end-to-end)

- **Admin actions were not audit-logged (P0, Phase 14).** `middleware/audit.js`
  existed but no admin or wallet route used it. Wired `auditMiddleware` into
  every admin mutation (`createUser`, `updateUser`, `deleteUser`,
  `updateSetting`, `updateUserPlan`, `updateMyCredits`) and wallet
  `add`/`deduct`. Verified: audit rows written on real admin calls.
- **Contact import had no preview (Phase 4/9).** Added `?preview=true` to
  `contactController.importContacts`: parses CSV/XLSX, formats + validates
  phones, dedupes within the file and against saved contacts, returns
  `{preview, valid, invalid, duplicates, willImport, rows}` and writes
  nothing. Import now also reads `Tags` and `Group` columns into the saved
  contact. Invalid numbers are reported, never saved.
- **Messages export columns + JSON (Phase 8).** Rows now match the required
  spec: Message ID, Contact Name, Phone Number, Message Content, Channel,
  Campaign Name, Sending Date, Sending Time, Delivery Status, Provider
  Message ID, Error Details (extras retained). Contact names resolved from
  the Contact collection by phone with the same scoping/masking as the list.
  Added a real JSON export branch; `format=json` no longer falls through to CSV.
- **Tenant pollution in `tenantMiddleware` (P1).** The middleware replaced
  `req.user` with a populated copy, so any controller saving
  `req.user.tenantId` embedded the full tenant document where an ObjectId was
  expected. Now the tenant doc is resolved into `req.tenant` and `req.user`
  is left untouched.
- **SMS gateway default (Phase 7).** `createCampaign` now defaults
  `gateway` to `twilio`; previously an omitted gateway made every send fail
  with "undefined gateway sending is not configured yet".

Verification: `node tests/runIntegrationTests.js` → **42/42 pass**.
Frontend production build passes. All touched backend files `node --check` clean.
