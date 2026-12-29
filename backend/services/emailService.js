let nodemailer = null;
try {
  nodemailer = require('nodemailer');
} catch { console.warn('[Email] nodemailer not installed - email sending disabled'); }

let transporter = null;
let transporterPromise = null;

const transporterReady = () => !!transporter;

// Some hosts (e.g. Render) have no usable IPv6 route, so connecting to a
// hostname that resolves to an AAAA record first fails with ENETUNREACH
// even though IPv4 SMTP would work. Resolve the A (IPv4) record ourselves
// and connect to the IP directly, keeping the original hostname as the
// TLS servername so certificate validation still applies.
const resolveHostIpv4 = async (host) => {
  const net = require('net');
  const dns = require('dns');
  try {
    if (net.isIP(host)) return { host, servername: undefined };
    const addresses = await dns.promises.resolve4(host);
    if (addresses && addresses.length) {
      return { host: addresses[0], servername: host };
    }
  } catch (err) {
    console.warn('[Email] IPv4 resolve failed, using hostname:', err.message);
  }
  return { host, servername: undefined };
};

const initTransporter = () => {
  if (transporter) return Promise.resolve(transporter);
  if (!nodemailer) return Promise.resolve(null);
  if (!process.env.SMTP_HOST || !process.env.SMTP_USER || !process.env.SMTP_PASS) {
    console.warn('[Email] SMTP not fully configured (SMTP_HOST, SMTP_USER, SMTP_PASS required)');
    return Promise.resolve(null);
  }
  if (!transporterPromise) {
    transporterPromise = (async () => {
      try {
        const { host, servername } = await resolveHostIpv4(process.env.SMTP_HOST);
        const transport = nodemailer.createTransport({
          host,
          ...(servername ? { servername } : {}),
          port: parseInt(process.env.SMTP_PORT) || 587,
          secure: process.env.SMTP_SECURE === 'true',
          auth: {
            user: process.env.SMTP_USER,
            pass: process.env.SMTP_PASS
          }
        });
        await transport.verify();
        console.log('[Email] SMTP connection verified');
        transporter = transport;
        return transporter;
      } catch (err) {
        console.warn('[Email] SMTP verification failed:', err.message);
        transporterPromise = null;
        return null;
      }
    })();
  }
  return transporterPromise;
};

// Initialize immediately but don't block
initTransporter();

exports.sendEmail = async ({ to, subject, html, text }) => {
  const transport = await initTransporter();
  if (!transport) {
    console.log('Email not sent - SMTP not configured');
    return { success: false, error: 'SMTP not configured' };
  }
  try {
    const info = await transport.sendMail({
      from: `"${process.env.SMTP_FROM_NAME || 'RSendix.pro'}" <${process.env.SMTP_FROM || process.env.SMTP_USER}>`,
      to,
      subject,
      html,
      text
    });
    console.log('Email sent:', info.messageId);
    return { success: true, info };
  } catch (err) {
    console.error('Email send error:', err.message);
    return { success: false, error: err.message };
  }
};

const emailModule = exports;

exports.sendInvoiceEmail = async (invoice, userEmail) => {
  return emailModule.sendEmail({
    to: userEmail,
    subject: `Invoice ${invoice.invoiceNumber} from RSendix.pro`,
    html: `
      <h2>Invoice #${invoice.invoiceNumber}</h2>
      <p>Amount: ${invoice.currency} ${invoice.amount}</p>
      <p>Status: ${invoice.status}</p>
      <p>Date: ${new Date(invoice.createdAt).toLocaleDateString()}</p>
    `
  });
};

exports.sendSubscriptionConfirmation = async (email, planName) => {
  return emailModule.sendEmail({
    to: email,
    subject: `Subscription Activated - ${planName}`,
    html: `<h2>Welcome to ${planName} Plan!</h2><p>Your subscription is now active.</p>`
  });
};
