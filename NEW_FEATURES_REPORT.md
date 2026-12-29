# RSendix.pro — New Features & Upgrades Report

What was added/fixed during the Phase 1–3 audit-fix pass (2026-12-29),
mapped to the master prompt. Companion docs: `FEATURE_AUDIT_REPORT.md`
(full inventory + statuses), `BUG_FIX_REPORT.md` (per-fix root causes),
`API_SETUP_GUIDE.md`, `DEPLOYMENT_GUIDE.md`, `TEST_REPORT.md`.

## Phase 2 — Core fixes

### Messages Export (was missing entirely) → PR #22
- `GET /api/messages/export`: real DB records; filters status
  (sent/received/failed/delivered/read/queued), type, campaign, contact,
  date range, search; CSV (BOM, escaping, formula-injection guard) + XLSX;
  50k cap; same ownership scoping + admin privacy masking as the list.
- Message list now honors the same filters — list and export always match.
- UI: filter bar + Export CSV/Excel buttons with readable errors.

### Dashboard honesty + SMS totals → PR #23
- `/reports/dashboard` now aggregates real SmsCampaign records
  (campaigns/sent/delivered/failed) with the same tenant scoping.
- Dashboard SMS card row + explicit "gateway not configured" warning when
  Twilio keys are absent. No invented/provider-faked statistics.
- Menu repairs: "Bulk SMS" → "Bulk WhatsApp" (it always was WhatsApp);
  added the missing "SMS Campaigns" sidebar entry (page existed, unreachable).

### Consent / opt-out enforcement → PR #24
- Audit found storage + STOP-keyword handling already existed and
  campaign/Cloud paths already enforced it; three paths did not.
- Now enforced everywhere: single send (pre-charge block), bulk WhatsApp +
  bulk-with-image (pre-charge filtering, `opted_out` results, no credits
  for skipped), SMS campaigns (per-recipient skip with recorded reason).
- Contacts UI: Opted Out badge + Opt-out/Opt-in toggle.

### Smart Contact Manager filters → PR #25
- Shared filter builder for list + export: group, tag, status
  (active/opted-out), source (manual/import/scrape), country by phone
  prefix, date range — all type-validated, regex-escaped, injection-safe.
- Contacts page filter bar; export matches the visible list exactly.

## Phase 3/5 — Automation, upload security, team guard, backups

### Automation triggers repaired → PR #26
- `message_received` and `contact_added` flows existed in the UI but were
  never fired. Inbound WhatsApp messages and single contact creation now
  trigger them with full context.
- `triggerAutomation` tenant-scoped (was matching flows across tenants).

### Upload hardening → PR #26
- Magic-byte content verification on all upload paths (disk uploads via
  `uploadWithCompression`/`verifyMagicBytes`, contacts import buffer check).
- Spoofed content rejected (400) and deleted; genuine files unaffected.

### Team management authorization → PR #27
- Team mutations (add/update/remove member) previously had **no**
  permission check — any tenant user could escalate. New
  `requireTeamManager` guard: super_admin/admin/tenant-owner/team-admins
  only. Owners keep access despite their base `user` role.

### Database backup script → PR #27
- `backend/scripts/backup-db.js`: exports all collections to timestamped
  JSON (with `--dry-run`), env-safe failure modes, documented restore path
  in `DEPLOYMENT_GUIDE.md`.

## Explicitly NOT faked (still need owner credentials)

| Capability | Status |
|---|---|
| SMS sending | Code complete; needs Twilio env vars in Render |
| Razorpay checkout | Code complete; needs Razorpay keys (manual UPI works) |
| Email sending | Brevo/Mailjet/SMTP transports coded; Mailjet account blocked, no Brevo key yet, SMTP blocked on Render |
| WhatsApp Cloud API/templates approval | Code present; needs Meta token + phone-number ID |
| AI Assist | Env-driven; needs Gemini/OpenAI key (or local Ollama) |

## Compliance notes

- Group scraping continues only through the owner's own linked WhatsApp
  session (existing behavior); no unauthorized extraction added. Consent
  log + opt-out enforcement strengthened; bulk sends append opt-out
  guidance where templates allow.
- No dummy data introduced anywhere; every new number/statistic comes from
  real database records, and unconfigured gateways say so plainly.
