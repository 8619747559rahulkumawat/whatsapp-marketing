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

## Next fixes queued (Phase 2)

- Dashboard SMS totals from real SmsCampaign records.
- "Bulk SMS" menu naming clarification (page is Bulk WhatsApp).
- Contacts export coverage check (selected/label/date) + consent fields.
