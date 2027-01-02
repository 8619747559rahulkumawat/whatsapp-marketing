# RSendix.pro — Test Report

Consolidated verification evidence from the Phase 1–3 audit/fix pass
(2026-12-29). Live WhatsApp/SMS sending cannot be executed from the sandbox
(needs the owner's connected session + gateway credentials + consenting test
numbers), so those paths are verified with stubbed model/service layers and
listed under "Owner manual checks" for final confirmation.

## Automated stub tests (all executed this pass)

| Batch | Suite | Result |
|---|---|---|
| PR #22 Messages Export | CSV escaping/BOM, formula-injection guard, XLSX signature, empty-result 404, admin privacy masking, invalid-status rejection, list↔export filter parity | **17/17 pass** |
| PR #23 Dashboard/menu/export | SMS sums from SmsCampaign, user scoping, gateway-configured flag on/off, contacts export filter construction, invalid groupId ignored, WhatsApp stats intact | **14/14 pass** |
| PR #24 Opt-out enforcement | Single-send block before any send attempt, bulk all-opted-out rejection, SMS recipients failed-with-reason + stats counted, updateContact owner scoping (user vs admin) | **10/10 pass** |
| PR #25 Smart filters | Every filter (group/tag/status/source/country/date/search) lands in query, active-status `$exists` fallback, injection-shaped inputs ignored, export shares builder, get/delete scoping, delete 404 | **21/21 pass** |
| PR #26 Upload/automation | Magic-byte signatures per type, spoofed HTML-as-PNG + EXE-as-JPG rejected, middleware deletes bad files (400) / passes genuine, triggerAutomation tenant scoping + legacy payload compatibility | **16/16 pass** |
| PR #27 Team guard + backup | requireTeamManager: super_admin/admin/owner/earliest-user/team-admin allowed; plain user, viewer, agent blocked 403; missing tenant 401. Backup script: missing-URI clean error exit 1 | **9/9 pass** |

| PR #28 API cross-check + Tickets | Scripted match of 290 frontend calls vs 350 backend patterns (8 apparent mismatches all verified as dynamic-segment artifacts); assignTicket stub tests (in-tenant assignee, outsider 400 no-update, missing 404) | **6/6 pass** |

Every batch also ran: `node --check` on all touched backend files and a
successful production frontend build (except backend-only batches #26/#27).

Notable debugging: one initial bulk-send test failure was traced to
inconsistent fake phone digits in the test data itself (last-10 mismatch),
not the production code — corrected and re-run green. One sandbox-only
crash (`sharp` native module absent under `--ignore-scripts` installs) was
handled by stubbing the image compressor in tests; production install is
unaffected.

## Production verification (executed this pass)

- After every merge: waited for Render deploy, confirmed
  `GET /api/health` → `database.status = "connected"` with fresh uptime
  (PRs #21–#26 verified live).
- Earlier owner-confirmed live flows (pre-audit, still relied upon):
  WhatsApp QR connect, single + bulk WhatsApp send with credit
  charge/refund, group scrape + member export, contacts CSV/Excel export,
  manual UPI billing flow.
- Registration: normal form (Name+Email+Password → Go to Login) live since
  PR #20 and health-verified; disposable-email rejection server-side.

## Owner manual checks still required (need your credentials/numbers)

| Check | Needs |
|---|---|
| Send 1 WhatsApp message + 1 small bulk (own number) | Connected QR session |
| Confirm `message_received` automation fires on an incoming WhatsApp message | Connected session + active flow |
| SMS campaign end-to-end (1 recipient = your number) | Twilio keys in Render |
| Razorpay test payment | Razorpay keys in Render |
| Email campaign / invoice mail delivery | Working Brevo (or unblocked Mailjet) key |
| WhatsApp Cloud template batch | Meta Cloud token + phone-number ID |
| Backup script full run | `MONGODB_URI` in a shell with repo access; store output off-server |
| Messages Export download in UI | Login → Messages → Export CSV/Excel (any account with history) |

## Rules followed during testing

- No messages sent to real customers; no unsolicited sends.
- No production data mutated by tests (stubbed layers only).
- No destructive DB changes; no migrations performed.

## 2027-01-02 — Real-HTTP integration suite (Phase 17)

New: `backend/tests/runIntegrationTests.js` (+ `fakeMongoose.js`, an
in-memory mongoose engine). The suite boots the **actual route modules** on a
real express app over a real TCP socket and drives them with HTTP requests.
Models are served in-memory; external providers (Baileys, Twilio, Meta Cloud
API, SMTP) are stubbed at the module boundary — controllers, middleware,
validation, consent enforcement, credits, and RBAC all run for real. Nothing
is sent to any real provider.

**Result: 42/42 pass.** Coverage:

- Auth: register policy/disposable/duplicate, login wrong/right, httpOnly
  cookie, me, logout, unauthenticated 401.
- RBAC: user blocked from admin routes (403), admin allowed, admin credit
  add admin-only + tenant-scoped (cross-tenant 404).
- Contacts: create/format, duplicate rejection, search filter, owner-scoped
  update, delete, CSV import save + dedupe, **import preview writes nothing**,
  CSV export honors search, XLSX magic bytes.
- Templates: CRUD. Campaigns: create/list/duplicate/cancel.
- Dashboard: stats from real records. Wallet: charge/refund/transactions.
- WhatsApp: single send records + charges; failure refunds; opted-out single
  send blocked pre-charge; bulk filters opted-out before charging (1 charged);
  Cloud template batch success + per-recipient results + provider failure
  recorded + `confirmOptIn` gate.
- SMS: missing-gateway fails cleanly; Twilio send with consent (1 sent, 1
  opted-out failed with reason, exactly 1 provider call); invalid recipients
  rejected.
- Messages: status filter, export CSV (formula-injection guard + all 11 spec
  columns), XLSX, JSON, status update.
- Audit: admin actions write audit rows.

Run: `cd backend && npm test`.
