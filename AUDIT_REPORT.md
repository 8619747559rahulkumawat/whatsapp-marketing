# Comprehensive Code Audit Report

**Project:** D:\WhatsApp Marketing
**Date:** 2026-07-04
**Scope:** Backend (controllers, models, services, middleware, routes, utils, config) + Frontend (React)

---

## Executive Summary

Total files examined: ~220+
- Backend controllers: 55
- Backend models: 48
- Backend services: 16
- Backend middleware: 7
- Backend routes: 53
- Backend utils: 6
- Backend root files: 13
- Frontend pages: 55
- Frontend components: 10
- Frontend contexts: 4
- Frontend hooks: 2
- Frontend utils: 2
- Frontend stores: 1
- Frontend layouts: 3

---

## CRITICAL Issues (12)

### C-01: Hardcoded JWT_SECRET in .env committed to repository
**File:** backend/.env, Line 5
**Description:** JWT_SECRET is hardcoded and committed to the repository.
**Fix:** Rotate the secret immediately. Remove .env from git tracking.

### C-02: Hardcoded ADMIN_PASSWORD in .env committed to repository
**File:** backend/.env, Line 6
**Description:** ADMIN_PASSWORD=Admin@123 is hardcoded and committed.
**Fix:** Remove from repo immediately. Generate secure password.

### C-03: ENCRYPTION_KEY regenerated randomly on every server restart
**File:** backend/controllers/emailController.js, Line 5
**Description:** crypto.randomBytes(32).toString('hex') fallback makes stored encrypted data unreadable after restart.
**Fix:** Always set EMAIL_ENCRYPTION_KEY in environment.

### C-04: XSS vulnerability via template variable injection
**File:** backend/controllers/previewController.js, Lines 8-11
**Description:** Template variables replaced without HTML sanitization.
**Fix:** Apply HTML entity encoding to variable values.

### C-05: Fire-and-forget AuditLog.create() silently swallows errors
**Files:** backend/middleware/audit.js (Line 27), backend/middleware/tenant.js (Lines 27-34)
**Description:** Audit log writes use .catch(() => {}) swallowing all errors.
**Fix:** Log errors properly. Use write-behind queue with persistence.

### C-06: Error messages leak internal details to API clients
**Files:** ALL 55+ controller files
**Description:** res.status(500).json({ message: err.message }) leaks internal details.
**Fix:** Return generic error in production. Log full error server-side.

### C-07: Mass Assignment vulnerability across all CRUD endpoints
**Files:** Multiple controllers
**Description:** req.body passed directly to Model.create() and findByIdAndUpdate().
**Fix:** Whitelist allowed fields. Use validation library.

### C-08: CORS_ORIGIN allows boolean 'true' (wide open CORS)
**File:** backend/server.js
**Description:** process.env.CORS_ORIGIN || true allows any origin.
**Fix:** Default to specific origin or false.

### C-09: No security headers (helmet not used)
**File:** backend/server.js
**Description:** No X-Content-Type-Options, X-Frame-Options, CSP, HSTS headers.
**Fix:** Add app.use(require('helmet')()).

### C-10: Missing input/request validation across ALL endpoints
**Files:** ALL controllers and routes
**Description:** No express-validator, Joi, or Zod usage.
**Fix:** Implement validation layer.

### C-11: NoSQL injection vulnerability via unvalidated query operators
**Files:** Multiple controllers
**Description:** User input used directly in MongoDB queries.
**Fix:** Sanitize params. Reject keys starting with .

### C-12: sessionController.js in-memory state may cause memory leaks
**File:** backend/controllers/sessionController.js (~45K chars)
**Description:** Complex in-memory state without cleanup guarantees.
**Fix:** Implement proper session cleanup. Use WeakRef or periodic Map cleanup.

---

## HIGH Issues (18)

### H-01: console.log in production code
**Files:** Multiple backend files
**Fix:** Use structured logging library.

### H-02: Polling-based SMS fallback blocks event loop
**File:** backend/services/smsFallbackService.js, Lines 108-124
**Fix:** Use event-driven approach.

### H-03: Missing phone number validation
**Files:** backend/controllers/contactController.js, backend/models/Contact.js
**Fix:** Add google-libphonenumber validation.

### H-04: Frontend JWT token stored in localStorage
**Files:** frontend/src/utils/api.js, frontend/src/contexts/AuthContext.jsx
**Fix:** Use httpOnly cookies.

### H-05: No CSRF protection
**Files:** backend/server.js, all routes
**Fix:** Implement CSRF protection.

### H-06: File upload path traversal risk
**File:** backend/middleware/upload.js
**Fix:** Sanitize filenames. Use UUID-based names.

### H-07: Rate limiting missing on critical endpoints
**Files:** backend/routes/messages.js, backend/routes/api.js
**Fix:** Implement per-tenant and per-user rate limiting.

### H-08: Webhook security bypass in development mode
**File:** backend/routes/integration.js, Lines 20-21
**Fix:** Remove dev-only security bypass.

### H-09: Automation webhook node allows SSRF
**File:** backend/services/automationService.js, Lines 102-112
**Fix:** Implement URL validation with DNS resolution.

### H-10: Template variable substitution without sanitization
**File:** backend/services/automationService.js, Lines 43-48
**Fix:** Apply proper escaping.

### H-11: No pagination limits on list endpoints
**Files:** Multiple controllers
**Fix:** Apply maximum page size limits.

### H-12: Direct MongoDB  from req.body
**File:** backend/routes/scheduler.js, Lines 38-40
**Fix:** Whitelist allowed fields for update.

### H-13: Socket.IO handlers may lack permission checks
**File:** backend/socket.js
**Fix:** Add permission checks in each event handler.

### H-14: No request body size limiting
**File:** backend/server.js
**Fix:** Set express.json({ limit: '10mb' }).

### H-15: Insecure Direct Object Reference (IDOR) risks
**Files:** Multiple controllers
**Fix:** Scope queries with tenantId and userId.

### H-16: Shopify HMAC uses JSON.stringify on parsed body
**File:** backend/services/ecommerceService.js, Line 24
**Fix:** Use req.rawBody for HMAC verification.

### H-17: Missing brute force protection on login
**File:** backend/controllers/authController.js
**Fix:** Implement account lockout after N failures.

### H-18: SMS credentials not validated at startup
**File:** backend/services/smsFallbackService.js, Lines 6-8
**Fix:** Validate required credentials at startup.

---

## MEDIUM Issues (25)

M-01: Graceful shutdown not implemented - backend/server.js
M-02: Missing request logging middleware - backend/server.js
M-03: Use of == instead of === - Multiple files
M-04: Environment variables without validation - Multiple files
M-05: __dirname usage may break in production - Multiple files
M-06: No request ID for distributed tracing - backend/server.js
M-07: Circular dependency workaround - backend/services/queueService.js
M-08: No MIME type validation on uploads - backend/middleware/upload.js
M-09: Email webhook shared secret bypass - backend/routes/emailSync.js
M-10: Intent cache lacks TTL eviction - backend/services/intentService.js
M-11: SMS fallback test creates orphaned logs - backend/routes/smsFallback.js
M-12: Campaign automationFlow uses Mixed type - backend/models/Campaign.js
M-13: Contact variables/customFields use Mixed type - backend/models/Contact.js
M-14: Duplicate Webhook models - backend/models/Webhook.js, WebhookEndpoint.js
M-15: SurveyResponse export inconsistency - backend/models/Survey.js
M-16: No SSL/TLS enforcement - backend/server.js
M-17: Missing validation on API key creation - backend/controllers/apiController.js
M-18: Cron cleanup jobs could overlap - backend/services/cleanupScheduleService.js
M-19: KnowledgeBase embeddings may exceed doc size - backend/models/KnowledgeBase.js
M-20: Bot controller may grant automated access - backend/controllers/botController.js
M-21: No Content Security Policy header - backend/server.js
M-22: Email encryption key potentially exposed - backend/controllers/emailController.js
M-23: No account deletion API for GDPR - All controllers
M-24: Webhook retry loop may be unbounded - backend/services/automationService.js
M-25: Inconsistent error response format - All controllers and routes

---

## LOW Issues (15)

L-01: Inconsistent code formatting
L-02: Missing JSDoc on exported functions
L-03: Magic numbers used throughout
L-04: Hardcoded string literals for enums
L-05: Error handler middleware underutilized
L-06: Missing health check endpoint
L-07: No API versioning
L-08: Frontend lacks 404 page
L-09: Hardcoded phone number in Header
L-10: API base URL hardcoded
L-11: Notification polling interval hardcoded
L-12: Toast duration hardcoded
L-13: Module-level mutable state in chatStore
L-14: ErrorBoundary exposes error messages
L-15: API keys stored in plaintext

---

## Summary Statistics

| Severity | Count |
|----------|-------|
| CRITICAL | 12    |
| HIGH     | 18    |
| MEDIUM   | 25    |
| LOW      | 15    |
| TOTAL    | 70    |

## Top Priority Remediation Items

1. **Immediately rotate JWT_SECRET and ADMIN_PASSWORD** - Remove .env from git
2. **Set EMAIL_ENCRYPTION_KEY** - Prevent data loss on restart
3. **Fix XSS in previewController** - Sanitize template variables
4. **Remove console.log from production paths** - Use structured logging
5. **Add request validation** - Prevent mass assignment and NoSQL injection
6. **Fix audit log error swallowing** - Ensure audit trail integrity
7. **Implement helmet and CORS hardening** - Add security headers
8. **Fix webhook signature verification** - Use rawBody for HMAC
9. **Add rate limiting to message endpoints** - Prevent abuse
10. **Implement proper tenant isolation** - Scope all queries by tenantId

---

*Report generated by automated code audit on 2026-07-04*

---

## Re-audit — 2027-01-02 (verified against running code)

Full-repository inspection repeated on the current branch, with every finding
re-verified against the actual source and a live HTTP boot of the API.
Prior-report claims were checked, not trusted.

### Architecture (verified)
- Backend: Express 4 + Mongoose 8, 53 route modules, 55 controllers, 48 models,
  16 services. Single Node process; Socket.IO for chat/bulk progress;
  BullMQ/ioredis with a direct-mode fallback for the scheduler.
- Frontend: React 18 + Vite + Tailwind, 55 pages, built clean (`npm run build` ✓).
- Deployment: `render.yaml` builds frontend then backend, health-checks
  `/api/health`, free plan. Sessions persisted under `SESSIONS_DIR`.

### Verified working (booted and exercised end-to-end this pass)
- Auth: register (policy + disposable-email + duplicate checks), login
  (bcrypt-12, httpOnly cookie, attempt lockout), me, logout, protected routes.
- Contacts: CRUD with owner scoping, smart filters (search/group/tag/status/
  source/country/date), CSV + XLSX import, CSV/XLSX/JSON export.
- Messages: send + credit charge/refund, bulk with pause/resume and consent
  filtering, Cloud API template batches, status updates, filtered export.
- Campaigns: CRUD, duplicate, schedule, pause/resume/cancel, analytics.
- Templates: CRUD + approval lifecycle. SMS campaigns: Twilio path with
  per-recipient consent enforcement and stats.
- Dashboard: aggregates from real Message/Campaign/SmsCampaign records.

### Problems found and fixed this pass
| # | Finding | Root cause | Fix |
|---|---|---|---|
| 1 | Admin mutations were not audit-logged | `auditMiddleware` existed but no admin/wallet route used it | Wired into all admin + wallet mutation routes; audit now recorded and verified |
| 2 | Import had no preview mode (spec requires validate-before-save) | Save loop ran immediately after parsing | `?preview=true` returns validated rows + invalid/duplicate counts with zero writes; tags/group columns now imported |
| 3 | Messages export lacked the spec'd columns + JSON | Export rows were ad-hoc; JSON fell through to CSV | Rows now carry Message ID, Contact Name, Phone Number, Message Content, Channel, Campaign Name, Sending Date/Time, Delivery Status, Provider Message ID, Error Details; JSON branch added |
| 4 | `tenantMiddleware` polluted `req.user.tenantId` | It replaced `req.user` with a populated copy, so saved docs embedded the whole tenant object instead of the id | Middleware now resolves the tenant doc into `req.tenant` and leaves `req.user` untouched |
| 5 | SMS campaigns always failed with "undefined gateway" | `gateway` had no default; `sendTwilioCampaign` rejected non-'twilio' values | Defaults to `twilio` on create |

### Still blocked on owner credentials (not code bugs)
- WhatsApp Cloud API / Twilio / Razorpay / mail transport: env vars unset in
  Render. Code paths fail cleanly with explicit "not configured" errors —
  no fake success paths exist.
- Baileys QR sessions: functional but unofficial WhatsApp Web automation.
  The official Cloud API path is the compliant channel and is fully
  implemented; Baileys stays as a legacy path with ban risk.

### Test evidence
`backend/tests/runIntegrationTests.js` — 42/42 pass (real HTTP against real
routes; models in-memory; providers stubbed at module boundary). See
`TEST_REPORT.md`.
