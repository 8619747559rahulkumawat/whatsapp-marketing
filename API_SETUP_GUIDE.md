# RSendix.pro — API Setup Guide

Every integration is configured through **environment variables** on Render
(Dashboard → your service `whatsapp-marketing` → Environment). **Never put keys
in code, chat, or screenshots.** After adding/changing any variable, Render
redeploys automatically — wait ~2–3 minutes and check
`GET /api/health`.

Site: https://whatsapp-marketing-wcz3.onrender.com/

---

## 1. WhatsApp — QR session (Baileys) — works today, no keys needed ✅

The default path. In the app: **WhatsApp Sessions → Add Session → scan QR**.
No environment variables required. This is the free, working channel used by
single/bulk sends, campaigns, scheduler, automation and LiveChat.

Optional tuning:
| Variable | Meaning |
|---|---|
| `RESTORE_WHATSAPP_SESSIONS` | Restore saved sessions on boot (`true`/`false`) |
| `SESSIONS_DIR` | Where session files are stored (Render disk/ephemeral) |

## 2. WhatsApp Cloud API (official Meta) — optional 🔑

Needed only for the official Cloud template batches and template approval sync.
Get from Meta for Developers → your app → WhatsApp:
| Variable | Meaning |
|---|---|
| `WHATSAPP_CLOUD_ACCESS_TOKEN` | Meta access token (keep server-side only) |
| `WHATSAPP_CLOUD_PHONE_NUMBER_ID` | WhatsApp business phone-number ID |
| `WHATSAPP_GRAPH_API_VERSION` | Graph API version (optional) |

Without these, QR/Baileys sending is unaffected; Cloud features report
"not configured" instead of failing silently.

## 2A. Private Business Growth Engine (Phase 6) — Super Admin / authorized Admin only 🔑

Owner-only lead pipeline (website/design/marketing services). Access is
enforced server-side: `super_admin` always; `admin` only when their
`growthEngineAccess` user flag is true. Manual lead entry, scoring and
export work without any API key. Live "Discover businesses" uses the
Google Places API (New):

| Variable | Meaning |
|---|---|
| `GOOGLE_PLACES_API_KEY` | Google Places API (New) key — enables live discovery (Places API must be enabled for the key in Google Cloud) |
| `GEMINI_API_KEY` / `OPENAI_API_KEY` | One of these enables the AI pitch drafts (see AI section) |

Without `GOOGLE_PLACES_API_KEY`, discovery honestly reports
"not configured" (503) — manual lead entry still works. The AI assistant
only ever produces drafts; nothing is sent automatically.

## 3. SMS — Twilio 🔑 (required for SMS Campaigns + SMS Fallback)

SMS campaigns currently send through Twilio only. Create a free Twilio
trial account, buy/activate a number with SMS capability, then set:
| Variable | Meaning |
|---|---|
| `TWILIO_ACCOUNT_SID` | Twilio Account SID |
| `TWILIO_AUTH_TOKEN` | Twilio Auth Token |
| `TWILIO_PHONE_NUMBER` | Sending number, E.164 format e. `+14155550123` |

Optional tuning: `SMS_BATCH_SIZE` (default 5), `SMS_BATCH_DELAY_MS`
(default 6000), `SMS_CAMPAIGN_MAX_RECIPIENTS` (default 5000),
`SMS_PROVIDER`, `LOCAL_SMS_GATEWAY_URL` + `LOCAL_SMS_API_KEY` (local gateway
alternative for the fallback service).

Dashboard shows an honest "SMS gateway is not configured yet" warning until
these are set. Opted-out (blacklisted) recipients are always skipped.

## 4. Payments — Razorpay 🔑 (online) / UPI manual works now ✅

| Variable | Meaning |
|---|---|
| `RAZORPAY_KEY_ID` | Razorpay Key ID (the `rzp_test_…`/`rzp_live_…` public id) |
| `RAZORPAY_KEY_SECRET` | Razorpay Key Secret (server-side only) |

Until set, the built-in manual-UPI flow works: user submits transaction ID +
amount in Billing, admin approves, credits are added. Stripe keys
(`STRIPE_SECRET_KEY`) exist in code but Razorpay is the wired checkout.

## 5. Email sending 🔑 (currently blocked — pick one working transport)

Transport order in `emailService`: **Brevo → Mailjet → SMTP**.
 affects email campaigns, invoice mail and welcome mail. Registration does
**not** depend on email (normal form).

- **Brevo (recommended):** create account, verify sender domain/address,
  set `BREVO_API_KEY` (and optionally `BREVO_FROM`).
- **Mailjet:** `MAILJET_API_KEY`, `MAILJET_API_SECRET`, `MAILJET_FROM`.
  ⚠️ The current Mailjet account is temporarily blocked server-side
  (`mj-0001`) — use Brevo or a new Mailjet account.
- **SMTP:** `SMTP_HOST/PORT/USER/PASS/FROM`. ⚠️ Render blocks outbound SMTP
  ports, so SMTP times out in production — prefer an HTTPS API transport.
- Alternatives in code: `SENDGRID_API_KEY`, `SENDGRID_FROM_EMAIL`.

## 6. AI Assist (optional) 🔑

| Variable | Meaning |
|---|---|
| `GEMINI_API_KEY` | Google Gemini (AI Assist chat/optimize) |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | OpenAI features + key management UI |
| `OLLAMA_BASE_URL`, `OLLAMA_MODEL` | Local Ollama (self-hosted only) |

## 7. Firebase (optional now) 🔑

Registration no longer uses Firebase (plain form). The email-link endpoints
remain available if re-enabled. Build-time vars must be set **before** a
frontend build to take effect: `VITE_FIREBASE_API_KEY`,
`VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`,
`VITE_FIREBASE_APP_ID`, plus server-side `FIREBASE_PROJECT_ID`.

## 8. Webhooks / store integrations

| Variable | Meaning |
|---|---|
| `SHOPIFY_WEBHOOK_SECRET` | Shopify webhook verification |
| `WOOCOMMERCE_WEBHOOK_SECRET` | WooCommerce webhook verification |
| `EMAIL_WEBHOOK_SECRET` | Email-event webhook verification |

## 9. Core platform variables (already set)

`MONGODB_URI`, `JWT_SECRET` (auto-generated), `JWT_EXPIRES_IN` (7d),
`NODE_ENV=production`, `PORT=10000`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`,
`CORS_ORIGIN`, `MAX_FILE_SIZE`, `UPLOAD_DIR`, `SESSIONS_DIR`,
`DEFAULT_COUNTRY_CODE` (91), retention vars (`CLEANUP_ENABLED`,
`DATA_RETENTION_ENABLED`, `*_RETENTION_DAYS`), queue vars
(`MESSAGE_QUEUE_CONCURRENCY`, `CAMPAIGN_*`, `WA_FALLBACK_TIMEOUT`),
`BACKUP_DIR`, `GROUP_SCRAPE_MAX_PARTICIPANTS`, `GROUP_SCRAPE_MAX_MESSAGES`.

## 10. How to verify each integration

1. `/api/health` — API + MongoDB connected.
2. WhatsApp: connect a session, send one message to your own number.
3. SMS: Dashboard SMS card warning disappears once Twilio vars are set;
   send one campaign to your own number.
4. Razorpay: Billing → recharge with a test card/UPI in test mode.
5. Email: trigger an invoice-email/welcome flow and confirm delivery inbox.
