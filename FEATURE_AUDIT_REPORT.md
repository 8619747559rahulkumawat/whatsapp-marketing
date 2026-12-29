# RSendix.pro — Complete Feature Audit Report

**Date:** 2026-12-29
**Site:** https://whatsapp-marketing-wcz3.onrender.com/
**Method:** Full source inspection (frontend pages, backend routes/controllers/services/models), API-usage scan per page, live health checks, and previously user-confirmed live tests (WhatsApp connect, bulk send, scrape, export).
**Sandbox limits:** Live WhatsApp/SMS sending cannot be executed from the audit sandbox (needs the owner's WhatsApp session and paid gateway credentials). Statuses below are based on code evidence unless marked "user-confirmed live".

**Status legend:** ✅ Working · 🟡 Partial · ❌ Not working / missing · 🔑 Needs credentials · ⚠️ Naming/UX confusion

---

## 1. Inventory (actual counts)

| Area | Count |
|---|---|
| Frontend pages | 55 |
| Backend route files | 44 (~260 endpoints) |
| Controllers | 42 |
| Database models | 48 |
| Services | 15 (WhatsApp, Cloud API, SMS fallback, email, scheduler, queue, billing, AI…) |

Live health at audit time: API up, MongoDB connected.

---

## 2. Feature-by-feature status

### Authentication & account
| Feature | Status | Evidence |
|---|---|---|
| Register (normal form: name+email+password) | ✅ | `Register.jsx` single form → `/auth/register`; disposable emails blocked, password policy ≥8 upper/lower/number |
| Login (email+password, httpOnly cookie) | ✅ | `authController.login`, bcrypt(12) compare in `User` model |
| Email-link registration (Firebase) | 🟡 | Implemented end-to-end, but UI now uses the normal form per owner decision; endpoints remain |
| Email OTP (6-digit) | 🟡 | Backend exists; UI no longer uses it; mail transport currently blocked (see Email) |
| Logout / session cookie / JWT 7d | ✅ | `setAuthCookie` httpOnly, Secure in prod, SameSite=lax |
| Login rate limiting | ✅ | `authLimiter` on auth routes |

### WhatsApp (Baileys QR session — the main channel)
| Feature | Status | Evidence |
|---|---|---|
| Connect WhatsApp (QR) / session restore | ✅ user-confirmed live | Sessions page + `sessionController`, 18 session endpoints |
| Single message send | ✅ | `messageController.sendMessage`, media variants |
| Bulk WhatsApp (text/image, personalization, pause/resume, credits) | ✅ user-confirmed live | `sendBulk`, `sendBulkWithImage`, `pauseBulk/resumeBulk`; min-delay safety |
| Bulk page naming | ⚠️ | Menu/page file is called **BulkSms.jsx** but heading is "Bulk WhatsApp Messaging" and it posts to `/messages/bulk` — confusing name, real WhatsApp feature |
| Message status/delivery tracking | 🟡 | Message model statuses + `updateMessageStatus`; true delivered/read receipts depend on Baileys events |
| Campaigns (create/list/detail) | ✅ | campaigns routes (11 endpoints), Campaigns/CampaignDetail pages |
| Scheduled campaigns | ✅ | `schedulerService` (node-cron + Bull queue, Redis fallback direct mode), ScheduledCampaigns page |
| Templates (local CRUD) | ✅ | templates routes (10), status guard for approved templates |
| Official WhatsApp Cloud API | 🟡 🔑 | `whatsappCloudService` + cloud template batch in `messageController`; needs `WHATSAPP_CLOUD_ACCESS_TOKEN` + phone-number ID to be usable |

### SMS
| Feature | Status | Evidence |
|---|---|---|
| SMS campaigns (single/bulk) | 🔑 ❌ until configured | `smsCampaignController` implements Twilio only; throws "Twilio SMS credentials are not configured" when env missing — **not set in Render today** |
| SMS fallback (WhatsApp fail → SMS) | 🟡 🔑 | `smsFallbackService`: Twilio fetch API or local gateway URL env; also needs credentials |
| SMS balance/delivery reports | 🟡 | Campaign stats tracked in DB; provider delivery receipts need configured gateway |

### Contacts
| Feature | Status | Evidence |
|---|---|---|
| CRUD + search | ✅ | contacts routes (27 endpoints), Contacts page |
| Bulk import (CSV + Excel) | ✅ | `importContacts`: csv-parser + xlsx loader |
| Export all contacts (CSV/XLSX) | ✅ user-confirmed live | `GET /contacts/export[/:format]`, frontend blob download |
| Export selected/filtered/by label | 🟡 | Verify exact filter coverage in Phase 2; base export works |
| Labels/groups | ✅ | ContactGroup model + endpoints |
| Duplicate handling | 🟡 | Import/scrape paths dedupe by phone; manual-add dedupe to re-verify in Phase 2 |
| Consent/opt-out fields | 🟡 | Compliance module exists (7 endpoints); per-contact consent flow to verify/strengthen in Phase 2 |

### Scrape Group
| Feature | Status | Evidence |
|---|---|---|
| Scrape group members (own linked session) | ✅ user-confirmed live | 11 scrape endpoints in contacts routes; members list + export + import-to-contacts |
| Scrape group messages + export | ✅ | `scrapeGroupMessages`, xlsx export |
| Compliance | ⚠️ | Works through the owner's own WhatsApp session. Phase 2 will add a consent-based import (CSV/Excel/opt-in) alongside, and label sources; it will not bypass WhatsApp restrictions |

### Messages & exports
| Feature | Status | Evidence |
|---|---|---|
| Message history/list | ✅ | `getMessages`, Messages page |
| **Messages export** | ❌ **Missing** | No export endpoint in `routes/messages.js`/`messageController.js`; Messages page has no export call. Reports export exists (`/reports/export`, generic) but is not a dedicated Messages Export with sent/received/failed/date/campaign/contact filters |
| Reports export (CSV blob) | ✅ | Reports page → `/reports/export` |

### Email
| Feature | Status | Evidence |
|---|---|---|
| Email campaigns/templates | 🟡 | Full UI+API (emailCampaigns 6, emailTemplates 5 endpoints) |
| Actual email sending | ❌ currently blocked | Transport order Brevo→Mailjet→SMTP. Brevo key not set; **Mailjet account temporarily blocked (mj-0001)**; SMTP port 587 times out on Render. Affects email campaigns + invoice/welcome mail. Registration no longer depends on email (normal form) |
| Invoice emails | 🟡 | Same transport issue as above |

### Dashboard & analytics
| Feature | Status | Evidence |
|---|---|---|
| Dashboard totals (messages sent/delivered/failed, campaigns, contacts, sessions) | ✅ real data | `reportController` uses `countDocuments` aggregations on Mongo — not dummy numbers |
| Monthly stats/chart data | ✅ | `/reports/monthly`, `/reports/dashboard` |
| Analytics page (realtime/funnel/timeline/campaigns) | 🟡 | Real endpoints exist; depth/accuracy of funnel metrics to verify in Phase 2 |
| SMS totals on dashboard | 🟡 | Message counts are WhatsApp Message model; SMS campaign stats are separate — Phase 2 will surface true SMS totals |

### Billing & payments
| Feature | Status | Evidence |
|---|---|---|
| Wallet/credits, invoice generation | ✅ | billing routes (18), wallet (4) |
| UPI manual submit + admin approve | ✅ | Live flow exists; one pending user re-submission from before still open on user side |
| Razorpay online payment | 🔑 | Code complete; **keys not yet added in Render** by owner (`RAZORPAY_KEY_ID/SECRET`) |

### Automation, AI, CRM suite
| Feature | Status | Evidence |
|---|---|---|
| Automation flows / AutoReply | 🟡 | automation + autoReply routes/services exist; trigger coverage to verify in Phase 2 |
| AI Assist | 🟡 🔑 optional | Gemini/OpenAI/Ollama env-driven; works only when keys (or local Ollama) configured |
| Deals/Tasks/Meetings/Products/Quotes/Contracts/Goals/Surveys/WebForms/KnowledgeBase/LeadScoring/FollowUp/DataCapture/Email | 🟡 basic CRUD | Each page has real API calls (3–9) and matching routes (mostly 5 endpoints) — thin CRUD modules, not dummy pages; advanced workflows (smart filters, history, scoring logic) vary and need Phase 2 verification |
| LiveChat / Support tickets | ✅ | chat + support routes, large pages (14 API calls each), ticket model with status |
| Team & roles | 🟡 | team (7) + roles (3) endpoints exist; permission enforcement depth to verify in Phase 2 |
| Webhooks / Integrations | 🟡 | webhook endpoints + integration routes (14) incl. Shopify/WooCommerce secrets env |
| Admin / Audit / Compliance / Cleanup | ✅ | admin (12), audit, compliance (7), cleanup scheduler with retention env |

### Security & platform
| Area | Status | Evidence |
|---|---|---|
| Password hashing | ✅ | bcrypt cost 12, `comparePassword` |
| Session | ✅ | httpOnly cookie JWT, Secure in prod |
| CSP (helmet) | ✅ patched this session | Firebase + Google Fonts + Razorpay allowances; `frameAncestors 'none'` |
| Rate limiting | ✅ | global limiter + auth limiter |
| Input sanitization | ✅ | `sanitize` middleware applied |
| File upload | 🟡 | auth+tenant protected upload route; deepen type/size validation in Phase 2 |
| Secrets | ✅ | env-only; no keys in frontend bundle except public Firebase/Razorpay identifiers |
| Backups | 🟡 | No automated backup job found — Phase 2/3 recommendation |

---

## 3. Priority fix list (Phase 2)

**P0 — broken/missing core**
1. **Messages Export missing** → add `GET /api/messages/export` (status/date/campaign/contact filters, CSV + XLSX) + Export buttons on Messages page.
2. **Email sending blocked** → unblock path: either Mailjet support unblock or add Brevo API key in Render (code already supports both). Until then email campaigns/invoice mail fail.
3. **SMS campaigns dead without Twilio** → add `TWILIO_*` envs (owner) — code already correct; also surface "gateway not configured" clearly in UI instead of silent failure.
4. **Razorpay keys missing** → owner adds keys in Render (code complete).

**P1 — correctness/clarity**
5. Rename/clarify "Bulk SMS" menu → "Bulk WhatsApp" (page is already WhatsApp); keep SMS Campaigns as the true SMS module.
6. Dashboard: add true SMS totals card from SmsCampaign records.
7. Contacts export: verify selected/filter-by-label coverage; add preview count before download if missing.
8. Consent tracking on contacts (source + opt-out flag) enforced in bulk send paths.

**P2 — depth & polish**
9. Template cloud approval sync verification (needs Meta credentials).
10. Thin CRM modules: smart filters, history, dedupe on manual add.
11. UI consistency/mobile pass; automated DB backup reminder/job.
12. Support-ticket assignment fields; team role enforcement audit.

## 4. Credentials the owner must add in Render (nothing is faked)

| Env | For | Status |
|---|---|---|
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER` | SMS campaigns + fallback | Not set |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | Online payments | Not set (UPI manual works) |
| `BREVO_API_KEY` **or** Mailjet unblock | Email sending | Mailjet blocked (mj-0001), Brevo key unset |
| `WHATSAPP_CLOUD_ACCESS_TOKEN`, `WHATSAPP_CLOUD_PHONE_NUMBER_ID` | Official WhatsApp Cloud API/templates | Not set (QR/Baileys path works without) |
| `GEMINI_API_KEY` / `OPENAI_API_KEY` (optional) | AI Assist | Optional |

## 5. Delivery plan
Phase 2 fixes land in small PR batches (tested: backend syntax/unit stubs, frontend build, live health), each verified on production after deploy. WhatsApp/SMS live-send verification requires the owner's connected session/gateway credentials and consenting test numbers only.

## 6. Post-audit verification addendum (2026-12-29)

Later batches closed the P0/P1 items above (Messages Export, dashboard SMS totals, menu naming, opt-out enforcement, smart filters, upload verification, dead automation triggers, team guard, backup script — see `BUG_FIX_REPORT.md`). Two final verification passes:

- **API cross-check:** all 290 frontend API calls matched against 350 backend route patterns — the 8 apparent mismatches were verified as dynamic-segment/concatenation artifacts with real backend routes behind them. No dead endpoints.
- **Support Tickets gap found & fixed:** the ticket API was complete but had no UI (Support page is chat-based). A full Tickets page (`/tickets`) now exists with create/list/filter/assign/status/notes; assign authorization switched to the owner-aware team-manager guard.
