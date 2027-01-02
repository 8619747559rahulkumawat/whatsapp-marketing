// RSendix.pro — real-HTTP integration suite (Phase 17).
// Boots the actual route modules on a real express app + ephemeral port.
// Models are served by the in-memory fakeMongoose engine; external
// providers (WhatsApp Baileys, Twilio, Meta Cloud API, SMTP) are stubbed
// at the module boundary so every controller/route/middleware path runs
// for real. Nothing is sent to any real provider.
//
// Run: cd backend && node tests/runIntegrationTests.js

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-jwt-secret-0123456789abcdef0123456789abcdef';
process.env.JWT_EXPIRES_IN = '7d';
process.env.TWILIO_ACCOUNT_SID = 'ACtest0000000000000000000000000000';
process.env.TWILIO_AUTH_TOKEN = 'test-auth-token';
process.env.TWILIO_PHONE_NUMBER = '+15550001111';
process.env.WHATSAPP_CLOUD_ACCESS_TOKEN = 'test-meta-token';
process.env.WHATSAPP_CLOUD_PHONE_NUMBER_ID = '1234567890';
process.env.SMS_BATCH_DELAY_MS = '0';
process.env.DEFAULT_COUNTRY_CODE = '91';
process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN = 'test-wa-verify-token';

const assert = require('assert');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const express = require('express');
const cookieParser = require('cookie-parser');
const Module = require('module');
const { execSync } = require('child_process');

// --- module interception ---------------------------------------------------

const { createModel, stores } = require('./fakeMongoose');

const userMethods = {
  comparePassword: async function (candidate) {
    return bcrypt.compare(candidate, this.password || '');
  }
};

const modelCache = {};
const getModel = (name) => {
  if (!modelCache[name]) {
    const methods = name === 'User' ? userMethods : {};
    modelCache[name] = createModel(name, methods);
  }
  return modelCache[name];
};

// Hash plain passwords on User.create (mirrors the mongoose pre('save') hook).
const rawUserCreate = () => modelCache.User.create;
modelCache.UserPreloaded = false;

const MODEL_NAMES = ['User', 'Tenant', 'Contact', 'ContactGroup', 'Message', 'Campaign',
  'SmsCampaign', 'Session', 'Template', 'Transaction', 'Setting', 'AuditLog',
  'Compliance', 'ScheduledCampaign', 'Notification', 'ApiKey', 'WebhookEndpoint',
  'GroupScrape', 'Chat', 'AutoReply', 'AutomationFlow', 'SubscriptionPlan', 'Invoice',
  'SupportTicket', 'Notification', 'SmsFallbackLog', 'Subscriber', 'Deal', 'Task',
  'TeamMember', 'Role', 'Activity', 'EmailTemplate', 'EmailCampaign', 'KnowledgeBase'];

const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'mongoose') {
    return {
      Types: { ObjectId: { isValid: (s) => /^[0-9a-fA-F]{24}$/.test(String(s || '')) } },
      connection: { readyState: 1, get readyState() { return 1; } }
    };
  }
  if (request === 'sharp') {
    const chain = { toBuffer: async () => Buffer.from('') };
    const proxy = () => new Proxy(chain, { get: (t, p) => (p === 'toBuffer' ? t.toBuffer : () => proxy()) });
    return { default: proxy, __esModule: true };
  }
  if (request === 'node-fetch') {
    return fakeFetch;
  }
  if (request === 'twilio') {
    return (sid, token) => ({
      messages: {
        create: async (opts) => {
          twilioCalls.push(opts);
          if (String(opts.to).endsWith('99999999999')) {
            const err = new Error('21211: The ' + opts.to + ' number is invalid');
            err.status = 400;
            throw err;
          }
          return { sid: 'SM' + Math.random().toString(36).slice(2, 10), status: 'queued', ...opts };
        }
      }
    });
  }
  if (/[\\/]models[\\/](\w+)$/.test(request)) {
    const name = request.match(/[\\/]models[\\/](\w+)$/)[1];
    return getModel(name);
  }
  if (/[\\/]services[\\/]whatsappService$/.test(request)) {
    return whatsappStub;
  }
  if (/[\\/]services[\\/]emailService$/.test(request)) {
    return { sendEmail: async () => ({ ok: true }), transporterReady: () => true };
  }
  if (request === '../socket' || request === './socket' || /[\\/]socket\.js$/.test(request)) {
    return { getIoInstance: () => null, setIoInstance: () => {} };
  }
  return origLoad.apply(this, arguments);
};

// --- provider stubs ---------------------------------------------------------

const twilioCalls = [];
const whatsappStub = {
  sessions: new Map(),
  isSessionConnected: (sessionId) => whatsappStub.sessions.has(String(sessionId)),
  sendTextMessage: async (sessionId, phone, text) => ({ id: 'wamid.test' + Math.random().toString(36).slice(2, 8), remoteJid: `${phone.replace('+', '')}@s.whatsapp.net` }),
  sendMediaMessage: async (sessionId, phone, url, type, text) => ({ id: 'wamid.media' + Math.random().toString(36).slice(2, 8), remoteJid: `${phone.replace('+', '')}@s.whatsapp.net` }),
  sendButtonMessage: async (sessionId, phone, text, buttons) => ({ id: 'wamid.btn' + Math.random().toString(36).slice(2, 8), remoteJid: `${phone.replace('+', '')}@s.whatsapp.net` }),
  startSession: async () => { throw new Error('QR flow not stubbed in tests'); },
  getQrCode: async () => { throw new Error('QR flow not stubbed in tests'); }
};

let metaApiCalls = [];
const fakeFetch = async (url, opts = {}) => {
  const body = opts.body ? JSON.parse(opts.body) : {};
  if (String(url).includes('graph.facebook.com')) {
    metaApiCalls.push({ url, body });
    const to = String(body.to || '');
    const resp = {
      ok: true,
      status: 200,
      json: async () => ({
        messages: [{ id: 'wamid.meta' + Math.random().toString(36).slice(2, 10) }]
      })
    };
    if (to.endsWith('99999999999')) {
      return {
        ok: false,
        status: 400,
        json: async () => ({ error: { message: 'Recipient phone number is invalid' } })
      };
    }
    return resp;
  }
  return { ok: true, status: 200, json: async () => ({ ok: true }) };
};

// --- app ---------------------------------------------------------------------

const { sanitize } = require('../middleware/sanitize');
const errorHandler = require('../middleware/errorHandler');

const app = express();
app.set('trust proxy', 1);
app.use(cookieParser());
app.use(express.json({ limit: '10mb', verify: (req, res, buf) => { req.rawBody = buf; } }));
app.use('/api/webhooks/whatsapp', require('../routes/waStatus'));
app.use(sanitize);
app.get('/api/health', (req, res) => res.json({ success: true, status: 'ok', database: { status: 'connected' } }));

app.use('/api/auth', require('../routes/auth'));
app.use('/api/contacts', require('../routes/contacts'));
app.use('/api/messages', require('../routes/messages'));
app.use('/api/reports', require('../routes/reports'));
app.use('/api/templates', require('../routes/templates'));
app.use('/api/campaigns', require('../routes/campaigns'));
app.use('/api/wallet', require('../routes/wallet'));
app.use('/api/admin', require('../routes/admin'));
app.use('/api/sms-campaigns', require('../routes/smsCampaigns'));
app.use('/api/import-contacts', require('../routes/importContacts'));
app.use('/api/segments', require('../routes/segments'));
app.use('/api/roi', require('../routes/roi'));
app.use('/api/frequency-caps', require('../routes/frequencyCaps'));
app.use('/api/ai/commands', require('../routes/nlCommand'));
app.use('/api/cloud-account', require('../routes/cloudAccount'));
app.use('/api/ab-tests', require('../routes/abTests'));
app.use(errorHandler);

// --- test helpers ------------------------------------------------------------

let baseUrl = '';
let server = null;
const results = [];

async function api(method, path, body, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (body && !(body instanceof FormData) && typeof body !== 'string') headers['Content-Type'] = 'application/json';
  if (opts.cookie) headers['Cookie'] = opts.cookie;
  const res = await fetch(baseUrl + path, {
    method,
    headers,
    body: body instanceof FormData ? body : body != null ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
    redirect: 'manual'
  });
  const setCookie = res.headers.get('set-cookie');
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* binary or csv */ }
  return { status: res.status, json, text, headers: res.headers, cookie: setCookie ? setCookie.split(';')[0] : null };
}

async function test(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`PASS  ${name}`);
  } catch (err) {
    results.push({ name, ok: false, err });
    console.log(`FAIL  ${name}\n      ${err.message}`);
  }
}

const csvEscape = (v) => `"${String(v).replace(/"/g, '""')}"`;

// --- seed --------------------------------------------------------------------

const TENANT_ID = '5f1a2b3c4d5e6f7a8b9c0d1e';
const ADMIN_ID = '5f1a2b3c4d5e6f7a8b9c0d1f';

async function seed() {
  const Tenant = getModel('Tenant');
  const User = getModel('User');
  await Tenant.create({ _id: TENANT_ID, name: 'Test Tenant', domain: 'test', plan: 'free', status: 'active' });
  await User.create({
    _id: ADMIN_ID,
    name: 'Admin',
    email: 'admin@rsendix.test',
    password: await bcrypt.hash('AdminPass1', 12),
    role: 'admin',
    credits: 100000,
    tenantId: TENANT_ID,
    isActive: true
  });
  // Wrap User.create so plain passwords get hashed like the mongoose pre-save hook.
  const origCreate = User.create.bind(User);
  User.create = async (doc) => {
    if (doc && doc.password && !doc.password.startsWith('$2')) {
      doc.password = await bcrypt.hash(doc.password, 12);
    }
    if (doc && doc.isActive === undefined) doc.isActive = true;
    return origCreate(doc);
  };
}

// --- suite -------------------------------------------------------------------

async function main() {
  await seed();

  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  let adminCookie = '';
  let userCookie = '';
  let user = null;

  await test('health endpoint responds', async () => {
    const r = await api('GET', '/api/health');
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.success, true);
  });

  await test('register rejects weak password', async () => {
    const r = await api('POST', '/api/auth/register', { name: 'Weak', email: 'weak@rsendix.test', password: 'weak' });
    assert.strictEqual(r.status, 400);
    assert.match(r.json.message, /password/i);
  });

  await test('register rejects disposable email', async () => {
    const r = await api('POST', '/api/auth/register', { name: 'Temp', email: 'temp@mailinator.com', password: 'StrongPass1' });
    assert.strictEqual(r.status, 400);
    assert.match(r.json.message, /disposable|temporary/i);
  });

  await test('register creates account + tenant + token', async () => {
    const r = await api('POST', '/api/auth/register', { name: 'Ravi', email: 'ravi@rsendix.test', password: 'StrongPass1', businessName: 'Ravi Traders' });
    assert.strictEqual(r.status, 201, JSON.stringify(r.json));
    assert.ok(r.json.token);
    assert.strictEqual(r.json.user.role, 'user');
    assert.strictEqual(r.json.user.credits, 100);
    assert.ok(!('password' in r.json.user), 'response must never contain the password');
    userCookie = r.cookie;
    user = r.json.user;
  });

  await test('register rejects duplicate email', async () => {
    const r = await api('POST', '/api/auth/register', { name: 'Ravi2', email: 'ravi@rsendix.test', password: 'StrongPass1' });
    assert.strictEqual(r.status, 400);
    assert.match(r.json.message, /already registered/i);
  });

  await test('login wrong password → 401', async () => {
    const r = await api('POST', '/api/auth/login', { email: 'ravi@rsendix.test', password: 'WrongPass1' });
    assert.strictEqual(r.status, 401);
  });

  await test('login success sets httpOnly cookie', async () => {
    const r = await api('POST', '/api/auth/login', { email: 'ravi@rsendix.test', password: 'StrongPass1' });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.ok(r.cookie && r.cookie.startsWith('token='));
    userCookie = r.cookie;
  });

  await test('login admin works', async () => {
    const r = await api('POST', '/api/auth/login', { email: 'admin@rsendix.test', password: 'AdminPass1' });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    adminCookie = r.cookie;
  });

  await test('me endpoint returns current user', async () => {
    const r = await api('GET', '/api/auth/me', null, { cookie: userCookie });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.user.email, 'ravi@rsendix.test');
  });

  await test('protected route without token → 401', async () => {
    const r = await api('GET', '/api/contacts');
    assert.strictEqual(r.status, 401);
  });

  await test('RBAC: normal user blocked from admin routes', async () => {
    const r = await api('GET', '/api/admin/users', null, { cookie: userCookie });
    assert.strictEqual(r.status, 403);
  });

  await test('RBAC: admin allowed on admin routes', async () => {
    const r = await api('GET', '/api/admin/users', null, { cookie: adminCookie });
    assert.strictEqual(r.status, 200);
    assert.ok(Array.isArray(r.json.users || r.json.data));
  });

  // --- Contacts (Workflow B part 1) ---
  await test('create contact validates + formats phone', async () => {
    const r = await api('POST', '/api/contacts', { name: 'Priya Sharma', phone: '9876543210', email: 'priya@x.test' }, { cookie: userCookie });
    assert.strictEqual(r.status, 201, JSON.stringify(r.json));
    assert.strictEqual(r.json.contact.phone, '+919876543210');
  });

  await test('create contact rejects duplicate phone', async () => {
    const r = await api('POST', '/api/contacts', { name: 'Dup', phone: '+919876543210' }, { cookie: userCookie });
    assert.strictEqual(r.status, 400);
    assert.match(r.json.message, /already exists/i);
  });

  await test('contacts list + search filter', async () => {
    await api('POST', '/api/contacts', { name: 'Amit Verma', phone: '+919999988888' }, { cookie: userCookie });
    const all = await api('GET', '/api/contacts?search=Priya', null, { cookie: userCookie });
    assert.strictEqual(all.status, 200);
    assert.ok(all.json.contacts.length >= 1);
    assert.ok(all.json.contacts.every((c) => /priya/i.test(c.name) || /priya/i.test(c.phone)));
  });

  await test('contact update is owner-scoped', async () => {
    const list = await api('GET', '/api/contacts', null, { cookie: userCookie });
    const target = list.json.contacts[0];
    const r = await api('PUT', `/api/contacts/${target._id}`, { name: 'Priya Updated' }, { cookie: userCookie });
    assert.strictEqual(r.status, 200);
    // Admin (different user) cannot edit another user's contact as a non-owner path is tenant-wide:
    const other = await api('PUT', `/api/contacts/${target._id}`, { name: 'Hijacked' }, { cookie: adminCookie });
    // admin role bypasses ownership (documented behaviour); verify a plain second user cannot
    const r2 = await api('POST', '/api/auth/register', { name: 'Other', email: 'other@rsendix.test', password: 'StrongPass1' });
    const r2login = await api('POST', '/api/auth/login', { email: 'other@rsendix.test', password: 'StrongPass1' });
    const r3 = await api('PUT', `/api/contacts/${target._id}`, { name: 'Hijacked' }, { cookie: r2login.cookie });
    assert.ok(r3.status === 404 || r3.status === 403, `expected 404/403, got ${r3.status}: ${r3.text}`);
  });

  await test('contact delete removes record', async () => {
    const c = await api('POST', '/api/contacts', { name: 'ToDelete', phone: '+918888877777' }, { cookie: userCookie });
    const del = await api('DELETE', `/api/contacts/${c.json.contact._id}`, null, { cookie: userCookie });
    assert.strictEqual(del.status, 200);
    const check = await api('GET', `/api/contacts?search=ToDelete`, null, { cookie: userCookie });
    assert.strictEqual(check.json.contacts.length, 0);
  });

  await test('CSV import saves contacts + dedupes', async () => {
    const csvBody = ['Name,Phone,Email,Tags,Group', 'Ishaan Patel,9000001111,ishaan@x.test,vip,Sales', 'Priya Sharma,9876543210,priya@x.test,,Sales', 'Bad Number,abc,bad@x.test,,Sales'].join('\n');
    const fd = new FormData();
    fd.append('file', new Blob([csvBody], { type: 'text/csv' }), 'contacts.csv');
    const r = await api('POST', '/api/contacts/import', fd, { cookie: userCookie });
    assert.strictEqual(r.status, 200, r.text);
    assert.strictEqual(r.json.imported, 1, `expected 1 imported, got ${JSON.stringify(r.json)}`);
  });

  await test('CSV import preview returns validated rows without saving', async () => {
    const csvBody = ['Name,Phone,Email,Tags,Group', 'Preview One,91111100001,p1@x.test,vip,Sales', 'Preview Two,91111100002,p2@x.test,,Sales', 'Bad,abc,bad@x.test,,Sales'].join('\n');
    const fd = new FormData();
    fd.append('file', new Blob([csvBody], { type: 'text/csv' }), 'preview.csv');
    const r = await api('POST', '/api/contacts/import?preview=true', fd, { cookie: userCookie });
    assert.strictEqual(r.status, 200, r.text);
    assert.strictEqual(r.json.preview, true);
    assert.strictEqual(r.json.valid, 2);
    assert.strictEqual(r.json.invalid, 1);
    assert.strictEqual(r.json.willImport, 2);
    assert.deepStrictEqual(r.json.rows[0].tags, ['vip']);
    assert.strictEqual(r.json.rows[0].group, 'Sales');
    // nothing persisted by preview
    const check = await api('GET', '/api/contacts?search=Preview', null, { cookie: userCookie });
    assert.strictEqual(check.json.contacts.length, 0, 'preview must not save contacts');
  });

  await test('contacts export CSV honors search filter', async () => {
    const r = await api('GET', '/api/contacts/export?format=csv&search=Ishaan', null, { cookie: userCookie });
    assert.strictEqual(r.status, 200);
    assert.match(r.headers.get('content-type'), /text\/csv/);
    assert.ok(r.text.includes('Ishaan'), 'exported CSV must contain the filtered contact');
    assert.ok(!r.text.includes('Amit Verma'), 'exported CSV must exclude filtered-out contacts');
    assert.strictEqual(r.headers.get('x-export-count'), '1');
  });

  await test('contacts export XLSX is a real spreadsheet', async () => {
    const r = await api('GET', '/api/contacts/export?format=xlsx', null, { cookie: userCookie });
    assert.strictEqual(r.status, 200);
    const buf = Buffer.from(await (await fetch(baseUrl + '/api/contacts/export?format=xlsx', { headers: { Cookie: userCookie } })).arrayBuffer());
    assert.strictEqual(buf[0], 0x50, 'xlsx must start with ZIP magic bytes');
    assert.strictEqual(buf[1], 0x4b);
  });

  // --- Templates ---
  await test('template CRUD + approval status', async () => {
    const c = await api('POST', '/api/templates', { name: 'hello_world', language: 'en', category: 'greeting', content: 'Hi {{1}}, welcome to {{2}}' }, { cookie: userCookie });
    assert.strictEqual(c.status, 201, JSON.stringify(c.json));
    const tpl = c.json.template;
    const upd = await api('PUT', `/api/templates/${tpl._id}`, { content: 'Hi {{1}}, welcome!' }, { cookie: userCookie });
    assert.strictEqual(upd.status, 200);
    const list = await api('GET', '/api/templates', null, { cookie: userCookie });
    assert.ok(list.json.templates.some((t) => t._id === tpl._id));
    const del = await api('DELETE', `/api/templates/${tpl._id}`, null, { cookie: userCookie });
    assert.strictEqual(del.status, 200);
  });

  // --- Campaigns ---
  let campaignId = '';
  let abTestId = '';
  await test('campaign create/list/duplicate/cancel lifecycle', async () => {
    const c = await api('POST', '/api/campaigns', { name: 'January Sale', type: 'bulk', message: 'Hello {name}', contactIds: [], groupIds: [] }, { cookie: userCookie });
    assert.strictEqual(c.status, 201, JSON.stringify(c.json));
    campaignId = c.json.campaign._id;
    const dup = await api('POST', '/api/campaigns', { name: 'January Sale Copy', type: 'bulk', message: 'Hello {name}', contactIds: [], groupIds: [] }, { cookie: userCookie });
    assert.strictEqual(dup.status, 201);
    const list = await api('GET', '/api/campaigns', null, { cookie: userCookie });
    assert.ok(list.json.campaigns.length >= 2);
    const cancel = await api('POST', `/api/campaigns/${campaignId}/cancel`, {}, { cookie: userCookie });
    assert.strictEqual(cancel.status, 200);
  });

  // --- Dashboard (Workflow A) ---
  await test('dashboard stats come from real records', async () => {
    // Seed a message directly through the model layer to keep the assertion honest.
    const Message = getModel('Message');
    await Message.create({ userId: user._id, tenantId: TENANT_ID, to: '+919876543210', content: 'seed', status: 'delivered', messageType: 'text', sentAt: new Date() });
    const r = await api('GET', '/api/reports/dashboard', null, { cookie: userCookie });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.stats.totalMessages >= 1, true);
    assert.strictEqual(r.json.stats.deliveredMessages >= 1, true);
    assert.ok(typeof r.json.stats.deliveryRate === 'string' || typeof r.json.stats.deliveryRate === 'number');
  });

  // --- Messages (Workflow A part 2, Workflow C) ---
  await test('single WhatsApp send records message + charges credits', async () => {
    whatsappStub.sessions.set('sess-test-1', { user: { id: 'x' } });
    const before = await api('GET', '/api/wallet/balance', null, { cookie: userCookie });
    const r = await api('POST', '/api/messages/send', { sessionId: 'sess-test-1', to: '+919999988888', message: 'Hello there' }, { cookie: userCookie });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.strictEqual(r.json.message.status, 'sent');
    const after = await api('GET', '/api/wallet/balance', null, { cookie: userCookie });
    assert.ok(after.json.balance < before.json.balance, 'credits must decrease');
  });

  await test('single send refunds credits when provider fails', async () => {
    const before = await api('GET', '/api/wallet/balance', null, { cookie: userCookie });
    whatsappStub.sendTextMessage = async () => { throw new Error('connection lost'); };
    const r = await api('POST', '/api/messages/send', { sessionId: 'sess-test-1', to: '+919999988888', message: 'will fail' }, { cookie: userCookie });
    assert.strictEqual(r.status, 500);
    whatsappStub.sendTextMessage = async (sessionId, phone, text) => ({ id: 'wamid.test2', remoteJid: '99999998888@s.whatsapp.net' });
    const after = await api('GET', '/api/wallet/balance', null, { cookie: userCookie });
    assert.strictEqual(after.json.balance, before.json.balance, 'credits must be refunded on failure');
  });

  await test('consent: opted-out contact is never sent to (single)', async () => {
    const c = await api('POST', '/api/contacts', { name: 'Opted Out', phone: '+917777766666' }, { cookie: userCookie });
    await api('PUT', `/api/contacts/${c.json.contact._id}`, { isBlacklisted: true, blacklistReason: 'STOP received' }, { cookie: userCookie });
    const r = await api('POST', '/api/messages/send', { sessionId: 'sess-test-1', to: '+917777766666', message: 'hey' }, { cookie: userCookie });
    assert.strictEqual(r.status, 400);
    assert.strictEqual(r.json.code, 'OPTED_OUT');
  });

  await test('consent: bulk filters opted-out before charging', async () => {
    const c = await api('POST', '/api/contacts', { name: 'Bulk Opt', phone: '+916666655555' }, { cookie: userCookie });
    await api('PUT', `/api/contacts/${c.json.contact._id}`, { isBlacklisted: true }, { cookie: userCookie });
    const before = await api('GET', '/api/wallet/balance', null, { cookie: userCookie });
    const r = await api('POST', '/api/messages/bulk', {
      sessionId: 'sess-test-1',
      message: 'Hi {name}',
      contacts: [{ phone: '+917777766666', name: 'Opted' }, { phone: '+919999988888', name: 'Fine' }]
    }, { cookie: userCookie });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.strictEqual(r.json.optedOut, 1);
    assert.ok(r.json.results.some((x) => x.status === 'opted_out'), 'opted-out contact reported as opted_out');
    assert.strictEqual(r.json.sent, 1);
    const after = await api('GET', '/api/wallet/balance', null, { cookie: userCookie });
    assert.strictEqual(after.json.balance, before.json.balance - 1, 'only the eligible contact is charged');
  });

  await test('messages list honors status filter', async () => {
    const r = await api('GET', '/api/messages?status=delivered', null, { cookie: userCookie });
    assert.strictEqual(r.status, 200);
    assert.ok(r.json.messages.every((m) => m.status === 'delivered'));
    const unfiltered = await api('GET', '/api/messages', null, { cookie: userCookie });
    const bad = await api('GET', '/api/messages?status=bogus', null, { cookie: userCookie });
    assert.strictEqual(bad.status, 200);
    assert.strictEqual(bad.json.messages.length, unfiltered.json.messages.length, 'invalid status is ignored, list stays unfiltered');
  });

  await test('messages export CSV filters by status + guards formula injection', async () => {
    const Message = getModel('Message');
    await Message.create({ userId: user._id, tenantId: TENANT_ID, to: '+919111122222', content: '=SUM(A1:A9)', status: 'failed', messageType: 'text' });
    const r = await api('GET', '/api/messages/export?format=csv&status=failed', null, { cookie: userCookie });
    assert.strictEqual(r.status, 200);
    assert.match(r.text, /'=SUM\(A1:A9\)/, 'formula-injection guard must prefix dangerous cells');
    assert.ok(!r.text.includes('Hello there'), 'failed-status export must exclude sent messages');
    const headers = r.text.split('\r\n')[0].toLowerCase();
    for (const col of ['message id', 'contact name', 'phone number', 'message content', 'channel', 'campaign name', 'sending date', 'sending time', 'delivery status', 'provider message id', 'error details']) {
      assert.ok(headers.includes(col), `missing column: ${col} (got: ${headers})`);
    }
  });

  await test('messages export XLSX + JSON are real files', async () => {
    const xl = await api('GET', '/api/messages/export?format=xlsx', null, { cookie: userCookie });
    assert.strictEqual(xl.status, 200);
    assert.match(xl.headers.get('content-type'), /spreadsheetml/);
    const js = await api('GET', '/api/messages/export?format=json', null, { cookie: userCookie });
    assert.strictEqual(js.status, 200);
    const parsed = JSON.parse(js.text);
    assert.ok(Array.isArray(parsed.messages || parsed.rows || parsed.data));
  });

  await test('message status update endpoint records delivery status', async () => {
    const list = await api('GET', '/api/messages?status=sent', null, { cookie: userCookie });
    const sent = list.json.messages.find((m) => m.status === 'sent');
    const r = await api('PUT', `/api/messages/${sent._id}/status`, { status: 'delivered' }, { cookie: userCookie });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    const after = await api('GET', `/api/messages/${sent._id}`, null, { cookie: userCookie });
    assert.strictEqual(after.json.message.status, 'delivered');
  });

  // --- WhatsApp Cloud API (Workflow E) ---
  await test('Cloud template batch sends + records per-recipient results', async () => {
    metaApiCalls = [];
    const r = await api('POST', '/api/messages/cloud-template-batch', {
      contacts: [{ phone: '+919999988888', name: 'Cloud One' }, { phone: '+919876543210', name: 'Cloud Two' }],
      templateName: 'hello_world',
      languageCode: 'en_US',
      batchSize: 10,
      batchDelayMs: 0,
      confirmOptIn: true
    }, { cookie: userCookie });
    assert.ok([200, 202].includes(r.status), JSON.stringify(r.json));
    const jobId = r.json.job.id;
    // wait for the in-memory batch to complete
    let status = null;
    for (let i = 0; i < 40; i++) {
      const s = await api('GET', `/api/messages/cloud-template-batch/${jobId}`, null, { cookie: userCookie });
      status = s.json.job;
      if (status && (status.status === 'completed' || status.status === 'failed')) break;
      await new Promise((res) => setTimeout(res, 100));
    }
    assert.strictEqual(status.status, 'completed', JSON.stringify(status));
    assert.strictEqual(status.sent, 2);
    assert.strictEqual(metaApiCalls.length, 2, 'Meta API must be called once per recipient');
  });

  await test('Cloud batch requires explicit opt-in confirmation', async () => {
    const r = await api('POST', '/api/messages/cloud-template-batch', {
      contacts: [{ phone: '+919999988888' }], templateName: 'hello_world', confirmOptIn: false
    }, { cookie: userCookie });
    assert.strictEqual(r.status, 400);
    assert.match(r.json.message, /opt-in/i);
  });

  await test('Cloud batch records provider failures as failed messages', async () => {
    const r = await api('POST', '/api/messages/cloud-template-batch', {
      contacts: [{ phone: '+99999999999' }], templateName: 'hello_world', batchDelayMs: 0, confirmOptIn: true
    }, { cookie: userCookie });
    assert.ok([200, 202].includes(r.status), JSON.stringify(r.json));
    let status = null;
    for (let i = 0; i < 40; i++) {
      const s = await api('GET', `/api/messages/cloud-template-batch/${r.json.job.id}`, null, { cookie: userCookie });
      status = s.json.job;
      if (status && status.status === 'completed') break;
      await new Promise((res) => setTimeout(res, 100));
    }
    assert.strictEqual(status.failed, 1);
    assert.match(status.results[0].error, /invalid/i);
  });

  // --- SMS (Workflow D) ---
  await test('SMS campaign fails cleanly when gateway missing', async () => {
    const saved = { sid: process.env.TWILIO_ACCOUNT_SID, token: process.env.TWILIO_AUTH_TOKEN, from: process.env.TWILIO_PHONE_NUMBER };
    delete process.env.TWILIO_ACCOUNT_SID; delete process.env.TWILIO_AUTH_TOKEN; delete process.env.TWILIO_PHONE_NUMBER;
    const c = await api('POST', '/api/sms-campaigns', { name: 'No Gateway', message: 'test', recipients: [{ phone: '+919999988888' }] }, { cookie: userCookie });
    assert.strictEqual(c.status, 201);
    const s = await api('POST', `/api/sms-campaigns/${c.json.campaign._id}/send`, {}, { cookie: userCookie });
    assert.strictEqual(s.status, 200);
    await new Promise((res) => setTimeout(res, 200));
    const got = await api('GET', `/api/sms-campaigns/${c.json.campaign._id}`, null, { cookie: userCookie });
    assert.strictEqual(got.json.campaign.status, 'failed');
    assert.match(got.json.campaign.error, /not configured/i);
    process.env.TWILIO_ACCOUNT_SID = saved.sid; process.env.TWILIO_AUTH_TOKEN = saved.token; process.env.TWILIO_PHONE_NUMBER = saved.from;
  });

  await test('SMS campaign sends via Twilio + records status + consent', async () => {
    twilioCalls.length = 0;
    // mark one recipient opted out
    const c1 = await api('POST', '/api/contacts', { name: 'Sms Opt', phone: '+915555544444' }, { cookie: userCookie });
    await api('PUT', `/api/contacts/${c1.json.contact._id}`, { isBlacklisted: true }, { cookie: userCookie });
    const c = await api('POST', '/api/sms-campaigns', {
      name: 'SMS Test', message: 'Your OTP is 123456',
      recipients: [{ phone: '+919999988888' }, { phone: '+915555544444' }]
    }, { cookie: userCookie });
    assert.strictEqual(c.status, 201, JSON.stringify(c.json));
    const s = await api('POST', `/api/sms-campaigns/${c.json.campaign._id}/send`, {}, { cookie: userCookie });
    assert.strictEqual(s.status, 200, JSON.stringify(s.json));
    await new Promise((res) => setTimeout(res, 300));
    const got = await api('GET', `/api/sms-campaigns/${c.json.campaign._id}`, null, { cookie: userCookie });
    const campaign = got.json.campaign;
    assert.strictEqual(campaign.stats.sent, 1, `only the non-opted-out recipient is sent: ${JSON.stringify(campaign)}`);
    assert.strictEqual(campaign.stats.failed, 1, 'opted-out recipient recorded as failed with reason');
    const optedRecipient = campaign.recipients.find((r) => r.phone === '+915555544444');
    assert.match(optedRecipient.error, /opted out/i);
    assert.strictEqual(twilioCalls.length, 1, 'Twilio called exactly once');
    assert.strictEqual(twilioCalls[0].to, '+919999988888');
  });

  await test('SMS campaign rejects invalid recipients', async () => {
    const r = await api('POST', '/api/sms-campaigns', { name: 'Bad', message: 'x', recipients: [{ phone: 'not-a-number' }] }, { cookie: userCookie });
    assert.strictEqual(r.status, 400);
  });

  // --- Wallet / billing ---
  await test('wallet transactions are recorded for charges', async () => {
    const r = await api('GET', '/api/wallet/transactions', null, { cookie: userCookie });
    assert.strictEqual(r.status, 200);
    assert.ok(r.json.transactions.length > 0);
    assert.ok(r.json.transactions.every((t) => ['debit', 'credit'].includes(t.type)));
  });

  await test('admin credit add is admin-only + tenant-scoped', async () => {
    const r = await api('POST', '/api/wallet/add', { userId: user._id, amount: 50 }, { cookie: userCookie });
    assert.strictEqual(r.status, 403);
    // cross-tenant: the registered user's tenant differs from the admin's
    const cross = await api('POST', '/api/wallet/add', { userId: user._id, amount: 50 }, { cookie: adminCookie });
    assert.strictEqual(cross.status, 404, 'admin cannot credit a user outside their tenant');
    // same-tenant user created by admin, then credited
    const created = await api('POST', '/api/admin/users', { name: 'Same Tenant User', email: 'same@rsendix.test', password: 'StrongPass1', credits: 0 }, { cookie: adminCookie });
    assert.strictEqual(created.status, 201, JSON.stringify(created.json));
    const ok = await api('POST', '/api/wallet/add', { userId: created.json.user._id, amount: 50 }, { cookie: adminCookie });
    assert.strictEqual(ok.status, 200, `same-tenant add failed: ${JSON.stringify(ok.json)} created=${JSON.stringify(created.json)}`);
    assert.strictEqual(ok.json.balance, 50);
  });

  // --- audit / logout ---
  await test('audit log records admin actions', async () => {
    const AuditLog = getModel('AuditLog');
    const docs = stores.get('AuditLog') || [];
    assert.ok(docs.length > 0, 'admin action must write an audit log');
  });

  await test('logout clears the session cookie', async () => {
    const r = await api('POST', '/api/auth/logout', {}, { cookie: userCookie });
    assert.strictEqual(r.status, 200);
    assert.ok(r.cookie && (r.cookie === 'token=' || r.cookie.startsWith('token=;')), `expected cleared cookie, got ${r.cookie}`);
  });

  // --- Meta Cloud API status webhook ---
  await test('WA status webhook rejects bad signature (403)', async () => {
    const body = JSON.stringify({ entry: [{ changes: [{ field: 'messages', value: { statuses: [{ id: 'wamid.x', status: 'delivered' }] } }] }] });
    const r = await api('POST', '/api/webhooks/whatsapp', body, { headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': 'sha256=deadbeef' } });
    assert.strictEqual(r.status, 403);
    assert.strictEqual(r.json.ok, false);
  });

  await test('WA status webhook updates message to delivered + read', async () => {
    // send a message first so there is a record with a wamid
    whatsappStub.sendTextMessage = async (sessionId, phone, text) => ({ id: 'wamid.statustest1', remoteJid: '99999998888@s.whatsapp.net' });
    const sent = await api('POST', '/api/messages/send', { sessionId: 'sess-test-1', to: '+919999988888', message: 'for status' }, { cookie: userCookie });
    assert.strictEqual(sent.status, 200, JSON.stringify(sent.json));
    whatsappStub.sendTextMessage = async (sessionId, phone, text) => ({ id: 'wamid.test2', remoteJid: '99999998888@s.whatsapp.net' });

    const bodyObj = { entry: [{ changes: [{ field: 'messages', value: { statuses: [
      { id: 'wamid.statustest1', status: 'delivered', timestamp: 1735700000 },
      { id: 'wamid.statustest1', status: 'read', timestamp: 1735700001 }
    ] } }] }] };
    const body = JSON.stringify(bodyObj);
    const sig = 'sha256=' + crypto.createHmac('sha256', process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN).update(body).digest('hex');
    const r = await api('POST', '/api/webhooks/whatsapp', body, { headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': sig } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.strictEqual(r.json.ok, true);
    assert.strictEqual(r.json.updated, 2);
    const list = await api('GET', '/api/messages?search=for status', null, { cookie: userCookie });
    const msg = list.json.messages.find((m) => m.content === 'for status');
    assert.strictEqual(msg.status, 'read');
    assert.ok(msg.readAt, 'readAt must be set from the webhook');
    assert.ok(msg.deliveredAt, 'deliveredAt must be set from the webhook');
  });

  await test('WA status webhook handles unknown wamid as skipped', async () => {
    const bodyObj = { entry: [{ changes: [{ field: 'messages', value: { statuses: [{ id: 'wamid.doesnotexist', status: 'delivered' }] } }] }] };
    const body = JSON.stringify(bodyObj);
    const sig = 'sha256=' + crypto.createHmac('sha256', process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN).update(body).digest('hex');
    const r = await api('POST', '/api/webhooks/whatsapp', body, { headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': sig } });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.ignored, 1);
  });

  await test('WA webhook verification handshake echoes challenge', async () => {
    const r = await api('GET', '/api/webhooks/whatsapp?hub.mode=subscribe&hub.challenge=1234567890&hub.verify_token=test-wa-verify-token');
    assert.strictEqual(r.status, 200, `status=${r.status} text=${JSON.stringify(r.text)}`);
    assert.strictEqual(r.text, '1234567890', `text=${JSON.stringify(r.text)}`);
  });

  // --- Frequency capping ---
  const CAP_PHONE = '+917000011111';
  await test('frequency cap blocks the second send to a contact', async () => {
    const upd = await api('PUT', '/api/frequency-caps', { enabled: true, perContactDaily: 1, perContactWeekly: 0 }, { cookie: userCookie });
    assert.strictEqual(upd.status, 200, JSON.stringify(upd.json));
    const first = await api('POST', '/api/messages/send', { sessionId: 'sess-test-1', to: CAP_PHONE, message: 'cap one' }, { cookie: userCookie });
    assert.strictEqual(first.status, 200, JSON.stringify(first.json));
    const second = await api('POST', '/api/messages/send', { sessionId: 'sess-test-1', to: CAP_PHONE, message: 'cap two' }, { cookie: userCookie });
    assert.strictEqual(second.status, 429);
    assert.strictEqual(second.json.code, 'FREQUENCY_CAPPED');
  });

  await test('frequency cap filters bulk contacts before charging', async () => {
    const before = await api('GET', '/api/wallet/balance', null, { cookie: userCookie });
    const r = await api('POST', '/api/messages/bulk', {
      sessionId: 'sess-test-1',
      message: 'cap bulk',
      contacts: [{ phone: CAP_PHONE }, { phone: '+918888877777' }]
    }, { cookie: userCookie });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.strictEqual(r.json.capped, 1);
    assert.strictEqual(r.json.sent, 1);
    const after = await api('GET', '/api/wallet/balance', null, { cookie: userCookie });
    assert.strictEqual(after.json.balance, before.json.balance - 1, 'only the uncapped contact is charged');
  });

  await test('frequency cap dry-run check endpoint', async () => {
    const r = await api('GET', `/api/frequency-caps/check?phone=${CAP_PHONE}`, null, { cookie: userCookie });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.allowed, false);
    assert.match(r.json.reason, /Frequency cap/i);
  });

  await test('frequency cap disable restores sending', async () => {
    const upd = await api('PUT', '/api/frequency-caps', { enabled: false }, { cookie: userCookie });
    assert.strictEqual(upd.status, 200);
    const r = await api('POST', '/api/messages/send', { sessionId: 'sess-test-1', to: CAP_PHONE, message: 'after cap off' }, { cookie: userCookie });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
  });

  // --- Saved segments ---
  await test('segment CRUD + resolve against real contacts', async () => {
    const c = await api('POST', '/api/segments', { name: 'VIP India', filters: { country: '91', tag: 'vip' } }, { cookie: userCookie });
    assert.strictEqual(c.status, 201, JSON.stringify(c.json));
    const seg = c.json.segment;
    const dup = await api('POST', '/api/segments', { name: 'VIP India', filters: {} }, { cookie: userCookie });
    assert.strictEqual(dup.status, 400, 'duplicate segment name rejected');
    const bad = await api('POST', '/api/segments', { name: 'Bad', filters: { groupId: 'notanid' } }, { cookie: userCookie });
    assert.strictEqual(bad.status, 400, 'invalid groupId rejected');
    const list = await api('GET', '/api/segments', null, { cookie: userCookie });
    assert.ok(list.json.segments.some((s) => s._id === seg._id));
    const resolved = await api('GET', `/api/segments/${seg._id}/resolve`, null, { cookie: userCookie });
    assert.strictEqual(resolved.status, 200);
    assert.ok(Array.isArray(resolved.json.contacts));
    const del = await api('DELETE', `/api/segments/${seg._id}`, null, { cookie: userCookie });
    assert.strictEqual(del.status, 200);
  });

  await test('segments are owner-scoped', async () => {
    const c = await api('POST', '/api/segments', { name: 'Mine Only', filters: {} }, { cookie: userCookie });
    const seg = c.json.segment;
    const other = await api('POST', '/api/auth/register', { name: 'SegOther', email: 'segother@rsendix.test', password: 'StrongPass1' });
    const otherLogin = await api('POST', '/api/auth/login', { email: 'segother@rsendix.test', password: 'StrongPass1' });
    const r = await api('GET', `/api/segments/${seg._id}/resolve`, null, { cookie: otherLogin.cookie });
    assert.strictEqual(r.status, 404);
  });

  // --- Campaign ROI + financial analytics ---
  await test('campaign costs computed from real message records', async () => {
    const r = await api('GET', '/api/roi/campaign-costs', null, { cookie: userCookie });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    const row = r.json.campaigns.find((c) => c.campaignId === campaignId);
    assert.ok(row, 'campaign row present');
    assert.ok(row.messagesSent >= 0 && typeof row.estimatedCostCredits === 'number');
  });

  await test('ROI calculator returns real math from ledger cost', async () => {
    const Message = getModel('Message');
    await Message.create({ userId: user._id, tenantId: TENANT_ID, campaignId, to: '+919999988888', content: 'roi seed', status: 'delivered', messageType: 'text', sentAt: new Date() });
    const r = await api('POST', '/api/roi/calculate', { campaignId, revenue: 500 }, { cookie: userCookie });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    const { costCredits, revenue, profitCredits, roiPercent } = r.json.result;
    assert.strictEqual(revenue, 500);
    assert.strictEqual(profitCredits, 500 - costCredits);
    assert.strictEqual(roiPercent, Number((((500 - costCredits) / costCredits) * 100).toFixed(2)));
  });

  await test('ROI calculator validates input', async () => {
    const bad = await api('POST', '/api/roi/calculate', { campaignId, revenue: -5 }, { cookie: userCookie });
    assert.strictEqual(bad.status, 400);
    const missing = await api('POST', '/api/roi/calculate', { revenue: 10 }, { cookie: userCookie });
    assert.strictEqual(missing.status, 400);
  });

  await test('financial summary reads the real credit ledger', async () => {
    const r = await api('GET', '/api/roi/financial', null, { cookie: userCookie });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.ok(typeof r.json.summary.creditsSpent === 'number');
    assert.ok(typeof r.json.summary.messagesSent === 'number');
  });

  // --- NL AI command engine ---
  await test('NL command lists available commands', async () => {
    const r = await api('GET', '/api/ai/commands/', null, { cookie: userCookie });
    assert.strictEqual(r.status, 200, `status=${r.status} body=${JSON.stringify(r.json).slice(0,200)}`);
    assert.ok(r.json.commands.length >= 6, `n=${r.json.commands?.length}`);
    assert.ok(r.json.commands.some((c) => c.name === 'campaign_performance'));
  });

  await test('NL command: show best-performing campaigns (read)', async () => {
    const r = await api('POST', '/api/ai/commands/command', { command: 'Show me my best performing campaigns' }, { cookie: userCookie });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.strictEqual(r.json.intent, 'campaign_performance');
    assert.ok(Array.isArray(r.json.data.campaigns));
  });

  await test('NL command: campaign ROI (read)', async () => {
    const r = await api('POST', '/api/ai/commands/command', { command: 'Analyze my campaign ROI' }, { cookie: userCookie });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.intent, 'campaign_roi');
    assert.ok(typeof r.json.data.totalCostCredits === 'number');
  });

  await test('NL command: find inactive customers (read)', async () => {
    const r = await api('POST', '/api/ai/commands/command', { command: 'Find customers who have not replied' }, { cookie: userCookie });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.intent, 'find_inactive');
    assert.ok(Array.isArray(r.json.data.inactive));
  });

  await test('NL write command requires confirmation first', async () => {
    const r = await api('POST', '/api/ai/commands/command', { command: 'Create a campaign for Jaipur customers' }, { cookie: userCookie });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.intent, 'create_campaign');
    assert.strictEqual(r.json.confirmRequired, true);
  });

  await test('NL write command executes on confirm', async () => {
    const r = await api('POST', '/api/ai/commands/command', { command: 'Create a campaign for Jaipur customers', confirm: true, body: { campaignName: 'NL Jaipur Camp' } }, { cookie: userCookie });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.strictEqual(r.json.confirmRequired, false);
    assert.match(r.json.answer, /NL Jaipur Camp/);
  });

  await test('NL command: create segment', async () => {
    const r = await api('POST', '/api/ai/commands/command', { command: 'Create a segment named NL Seg', confirm: true, body: { segmentName: 'NL Seg' } }, { cookie: userCookie });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.strictEqual(r.json.intent, 'create_segment');
    assert.strictEqual(r.json.data.segment.name, 'NL Seg');
  });

  await test('NL command: unknown intent returns help', async () => {
    const r = await api('POST', '/api/ai/commands/command', { command: 'teleport me to the moon' }, { cookie: userCookie });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.intent, 'unknown');
    assert.ok(r.json.answer.includes("didn't understand"));
  });

  // --- Meta Cloud account management ---
  await test('cloud account fails cleanly without credentials', async () => {
    const tok = process.env.WHATSAPP_CLOUD_ACCESS_TOKEN; const pid = process.env.WHATSAPP_CLOUD_PHONE_NUMBER_ID;
    delete process.env.WHATSAPP_CLOUD_ACCESS_TOKEN; delete process.env.WHATSAPP_CLOUD_PHONE_NUMBER_ID;
    const r = await api('POST', '/api/cloud-account/account/sync', {}, { cookie: userCookie });
    process.env.WHATSAPP_CLOUD_ACCESS_TOKEN = tok; process.env.WHATSAPP_CLOUD_PHONE_NUMBER_ID = pid;
    assert.strictEqual(r.status, 503, `status=${r.status} body=${JSON.stringify(r.json).slice(0,200)}`);
    assert.strictEqual(r.json.code, 'CLOUD_API_UNAVAILABLE');
  });

  await test('cloud templates sync fails cleanly without credentials', async () => {
    const tok = process.env.WHATSAPP_CLOUD_ACCESS_TOKEN; const pid = process.env.WHATSAPP_CLOUD_PHONE_NUMBER_ID;
    delete process.env.WHATSAPP_CLOUD_ACCESS_TOKEN; delete process.env.WHATSAPP_CLOUD_PHONE_NUMBER_ID;
    const r = await api('POST', '/api/cloud-account/templates/sync', {}, { cookie: userCookie });
    process.env.WHATSAPP_CLOUD_ACCESS_TOKEN = tok; process.env.WHATSAPP_CLOUD_PHONE_NUMBER_ID = pid;
    assert.strictEqual(r.status, 503, `status=${r.status} body=${JSON.stringify(r.json).slice(0,200)}`);
  });

  await test('cloud account/templates list endpoints work empty', async () => {
    const a = await api('GET', '/api/cloud-account/account', null, { cookie: userCookie });
    assert.strictEqual(a.status, 200);
    const t = await api('GET', '/api/cloud-account/templates', null, { cookie: userCookie });
    assert.strictEqual(t.status, 200);
    const e = await api('GET', '/api/cloud-account/errors', null, { cookie: userCookie });
    assert.strictEqual(e.status, 200);
  });

  // --- A/B testing ---
  await test('A/B test create + validate variants', async () => {
    const r = await api('POST', '/api/ab-tests', {
      name: 'Subject Line Test',
      baseCampaignId: campaignId,
      variantSize: 1,
      variants: [{ label: 'A', message: 'Variant A text' }, { label: 'B', message: 'Variant B text' }]
    }, { cookie: userCookie });
    assert.strictEqual(r.status, 201, JSON.stringify(r.json));
    assert.strictEqual(r.json.test.variants.length, 2);
    assert.strictEqual(r.json.test.status, 'draft');
    abTestId = r.json.test._id;
  });

  await test('A/B test rejects fewer than 2 variants', async () => {
    const r = await api('POST', '/api/ab-tests', { name: 'Bad', baseCampaignId: campaignId, variants: [{ label: 'A', message: 'x' }] }, { cookie: userCookie });
    assert.strictEqual(r.status, 400);
  });

  await test('A/B test start fails cleanly without Cloud credentials', async () => {
    const tok = process.env.WHATSAPP_CLOUD_ACCESS_TOKEN; const pid = process.env.WHATSAPP_CLOUD_PHONE_NUMBER_ID;
    delete process.env.WHATSAPP_CLOUD_ACCESS_TOKEN; delete process.env.WHATSAPP_CLOUD_PHONE_NUMBER_ID;
    const r = await api('POST', `/api/ab-tests/${abTestId}/start`, {}, { cookie: userCookie });
    process.env.WHATSAPP_CLOUD_ACCESS_TOKEN = tok; process.env.WHATSAPP_CLOUD_PHONE_NUMBER_ID = pid;
    assert.strictEqual(r.status, 503, `status=${r.status} body=${JSON.stringify(r.json).slice(0,200)}`);
    assert.strictEqual(r.json.code, 'CLOUD_API_UNAVAILABLE');
  });

  await test('A/B test finish computes metrics from real records + picks winner', async () => {
    const Message = getModel('Message');
    const ABTestModel = getModel('ABTest');
    const t = await api('GET', `/api/ab-tests/${abTestId}`, null, { cookie: userCookie });
    const testDoc = await ABTestModel.findOne({ _id: abTestId });
    testDoc.variants[0].contacts = ['+917770001234'];
    testDoc.variants[1].contacts = ['+917770005678'];
    await testDoc.save();
    const User = getModel('User');
    const registered = await User.findOne({ email: 'ravi@rsendix.test' });
    const userTenant = registered.tenantId;
    await Message.create({ userId: user._id, tenantId: userTenant, to: '+917770001234', content: 'ab A', status: 'delivered', messageType: 'text', sentAt: new Date() });
    await Message.create({ userId: user._id, tenantId: userTenant, to: '+917770001234', content: 'ab A2', status: 'read', messageType: 'text', sentAt: new Date() });
    const r = await api('POST', `/api/ab-tests/${abTestId}/finish`, {}, { cookie: userCookie });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json).slice(0,300));
    assert.strictEqual(r.json.test.status, 'completed');
    assert.strictEqual(r.json.test.winnerLabel, 'A', `winner=${r.json.test.winnerLabel} variants=${JSON.stringify(r.json.test.variants)}`);
    assert.ok(r.json.test.variants[0].readCount >= 1);
  });

  await test('A/B test list + delete', async () => {
    const l = await api('GET', '/api/ab-tests', null, { cookie: userCookie });
    assert.strictEqual(l.status, 200);
    assert.ok(l.json.tests.some((t) => t._id === abTestId));
    const d = await api('DELETE', `/api/ab-tests/${abTestId}`, null, { cookie: userCookie });
    assert.strictEqual(d.status, 200);
  });

  // --- summary ---
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} integration tests passed`);
  if (failed.length) {
    console.log('Failures:');
    for (const f of failed) console.log(` - ${f.name}: ${f.err.message}`);
  }
  if (server) server.close();
  process.exit(failed.length ? 1 : 0);
}

main().catch((err) => {
  console.error('Suite crashed:', err);
  process.exit(1);
});
