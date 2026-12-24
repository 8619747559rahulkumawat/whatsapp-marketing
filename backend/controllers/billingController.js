const Invoice = require('../models/Invoice');
const SubscriptionPlan = require('../models/SubscriptionPlan');
const User = require('../models/User');
const Tenant = require('../models/Tenant');
const billingService = require('../services/billingService');
const Transaction = require('../models/Transaction');
const { calculatePagination } = require('../utils/helpers');
const { pick } = require('../utils/response');

exports.getPlans = async (req, res) => {
  try {
    const plans = await SubscriptionPlan.find({ isActive: true }).sort({ price: 1 });
    res.json({ success: true, plans });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.createPlan = async (req, res) => {
  try {
    const plan = await SubscriptionPlan.create(pick(req.body, ['planId', 'name', 'price', 'currency', 'duration', 'features', 'isActive']));
    res.status(201).json({ success: true, plan });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.updatePlan = async (req, res) => {
  try {
    const plan = await SubscriptionPlan.findByIdAndUpdate(req.params.id, pick(req.body, ['planId', 'name', 'price', 'currency', 'duration', 'features', 'isActive']), { new: true, runValidators: true });
    if (!plan) return res.status(404).json({ success: false, message: 'Plan not found' });
    res.json({ success: true, plan });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.deletePlan = async (req, res) => {
  try {
    await SubscriptionPlan.findByIdAndUpdate(req.params.id, { isActive: false });
    res.json({ success: true, message: 'Plan deactivated' });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.getInvoices = async (req, res) => {
  try {
    const filter = { tenantId: req.tenant._id, userId: req.user._id };
    const { skip, limit, page } = calculatePagination(req.query.page, req.query.limit);
    const [invoices, total] = await Promise.all([
      Invoice.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
      Invoice.countDocuments(filter)
    ]);
    res.json({ success: true, invoices, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.createInvoice = async (req, res) => {
  try {
    const { amount, currency, items, billingDetails, planId } = req.body;
    const invoice = await billingService.createInvoice({
      tenantId: req.tenant._id,
      userId: req.user._id,
      amount,
      currency,
      items,
      billingDetails,
      planId
    });
    res.status(201).json({ success: true, invoice });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.createRazorpayOrder = async (req, res) => {
  try {
    if (!billingService.isRazorpayConfigured()) {
      return res.status(503).json({ success: false, message: 'Online payment is not configured yet. Please use the UPI payment option below, or contact admin.' });
    }
    const { amount, currency } = req.body;
    const amountNum = Number(amount);
    if (!Number.isFinite(amountNum) || amountNum <= 0) {
      return res.status(400).json({ success: false, message: 'Valid amount is required' });
    }
    const rate = await billingService.getCreditRate();
    const credits = Math.floor(amountNum / rate);
    const order = await billingService.createRazorpayOrder(amountNum, currency, `credits_${req.user._id}`);
    const invoice = await billingService.createInvoice({
      tenantId: req.tenant._id,
      userId: req.user._id,
      amount: amountNum,
      currency: currency || 'INR',
      items: [{ description: `${credits} Credits`, quantity: 1, unitPrice: amountNum, total: amountNum }],
      planId: null
    });
    // Razorpay's order object does not contain key_id, but Checkout needs
    // the public key id on the client — return it explicitly (top-level
    // and inside order for existing frontend code). Secret never leaves server.
    const keyId = billingService.getRazorpayKeyId();
    res.json({ success: true, key_id: keyId, order: { ...order, key_id: keyId }, invoice, credits, rate });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.verifyRazorpayPayment = async (req, res) => {
  try {
    if (!billingService.isRazorpayConfigured()) {
      return res.status(503).json({ success: false, message: 'Online payment is not configured yet. Please contact admin.' });
    }
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature, invoiceId } = req.body;
    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature || !invoiceId) {
      return res.status(400).json({ success: false, message: 'Missing payment details' });
    }
    const isValid = billingService.verifyRazorpayPayment(razorpay_order_id, razorpay_payment_id, razorpay_signature);
    if (!isValid) {
      return res.status(400).json({ success: false, message: 'Payment verification failed' });
    }
    const invoice = await Invoice.findById(invoiceId);
    if (!invoice) return res.status(404).json({ success: false, message: 'Invoice not found' });
    const rate = await billingService.getCreditRate();
    const credits = Math.floor(invoice.amount / rate);
    const result = await billingService.processCreditPurchase({
      userId: req.user._id,
      amount: invoice.amount,
      credits,
      paymentMethod: 'razorpay',
      paymentId: razorpay_payment_id,
      invoiceId
    });
    res.json({ success: true, message: 'Payment successful', ...result });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.createStripePaymentIntent = async (req, res) => {
  try {
    const { amount, currency } = req.body;
    const rate = await billingService.getCreditRate();
    const credits = Math.floor(amount / rate);
    const paymentIntent = await billingService.createStripePaymentIntent(amount, currency || 'usd');
    const invoice = await billingService.createInvoice({
      tenantId: req.tenant._id,
      userId: req.user._id,
      amount,
      currency: currency || 'USD',
      items: [{ description: `${credits} Credits`, quantity: 1, unitPrice: amount, total: amount }]
    });
    res.json({ success: true, clientSecret: paymentIntent.client_secret, paymentIntentId: paymentIntent.id, invoice, credits, rate });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.confirmStripePayment = async (req, res) => {
  try {
    const { paymentIntentId, invoiceId } = req.body;
    if (!paymentIntentId || !invoiceId) {
      return res.status(400).json({ success: false, message: 'paymentIntentId and invoiceId are required' });
    }
    const invoice = await Invoice.findById(invoiceId);
    if (!invoice) return res.status(404).json({ success: false, message: 'Invoice not found' });
    if (invoice.userId.toString() !== req.user._id.toString() || invoice.tenantId.toString() !== req.tenant._id.toString()) {
      return res.status(403).json({ success: false, message: 'Invoice does not belong to your account' });
    }
    if (invoice.status === 'paid') {
      return res.status(400).json({ success: false, message: 'Invoice already paid. Credits were already added.' });
    }
    // Verify with Stripe server-side; never trust a client-supplied payment id.
    let stripeOk = false;
    try {
      stripeOk = await billingService.verifyStripePayment(paymentIntentId, invoice.amount);
    } catch (err) {
      return res.status(400).json({ success: false, message: 'Stripe verification failed: ' + err.message });
    }
    if (!stripeOk) {
      return res.status(400).json({ success: false, message: 'Stripe payment verification failed' });
    }
    const rate = await billingService.getCreditRate();
    const credits = Math.floor(invoice.amount / rate);
    const result = await billingService.processCreditPurchase({
      userId: req.user._id,
      amount: invoice.amount,
      credits,
      paymentMethod: 'stripe',
      paymentId: paymentIntentId,
      invoiceId
    });
    await Invoice.findByIdAndUpdate(invoiceId, { stripePaymentIntentId: paymentIntentId });
    res.json({ success: true, message: 'Payment confirmed', ...result });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.subscribeToPlan = async (req, res) => {
  try {
    const { planId, paymentMethod } = req.body;
    if (!planId) return res.status(400).json({ success: false, message: 'Plan ID required' });

    let plan;
    const isValidObjectId = require('mongoose').Types.ObjectId.isValid(planId);
    if (isValidObjectId) {
      plan = await SubscriptionPlan.findById(planId);
      if (!plan || !plan.isActive) return res.status(404).json({ success: false, message: 'Plan not found' });
    } else {
      const defaultPlans = {
        free: { name: 'Free', price: 0, currency: 'INR', interval: 'month' },
        starter: { name: 'Starter', price: 499, currency: 'INR', interval: 'month' },
        professional: { name: 'Professional', price: 1999, currency: 'INR', interval: 'month' },
        enterprise: { name: 'Enterprise', price: 9999, currency: 'INR', interval: 'month' }
      };
      if (!defaultPlans[planId]) return res.status(404).json({ success: false, message: 'Plan not found' });
      plan = defaultPlans[planId];
    }

    if (plan.price === 0) {
      await Tenant.findByIdAndUpdate(req.tenant._id, {
        plan: plan.name.toLowerCase(),
        'billing.currentPeriodEnd': new Date(Date.now() + 365 * 24 * 60 * 60 * 1000)
      });
      return res.json({ success: true, plan: { name: plan.name }, message: `Subscribed to ${plan.name} plan` });
    }

    if (paymentMethod === 'razorpay' && !billingService.isRazorpayConfigured()) {
      return res.status(503).json({ success: false, message: 'Online payment is not configured yet. Please use UPI payment, or contact admin.' });
    }

    const invoice = await billingService.createInvoice({
      tenantId: req.tenant._id,
      userId: req.user._id,
      amount: plan.price,
      currency: plan.currency,
      items: [{ description: `${plan.name} Plan - ${plan.interval}ly`, quantity: 1, unitPrice: plan.price, total: plan.price }],
      planId: isValidObjectId ? plan._id : null
    });

    if (paymentMethod === 'razorpay') {
      const order = await billingService.createRazorpayOrder(plan.price, plan.currency, `plan_${planId}`);
      await Invoice.findByIdAndUpdate(invoice._id, { razorpayOrderId: order.id });
      const keyId = billingService.getRazorpayKeyId();
      return res.json({ success: true, key_id: keyId, order: { ...order, key_id: keyId }, invoice, plan, paymentMethod: 'razorpay' });
    }

    if (paymentMethod === 'stripe') {
      const paymentIntent = await billingService.createStripePaymentIntent(plan.price, plan.currency);
      await Invoice.findByIdAndUpdate(invoice._id, { stripePaymentIntentId: paymentIntent.id });
      return res.json({ success: true, clientSecret: paymentIntent.client_secret, invoice, plan, paymentMethod: 'stripe' });
    }

    res.status(400).json({ success: false, message: 'Invalid payment method' });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.confirmPlanSubscription = async (req, res) => {
  try {
    const { invoiceId, paymentId, paymentMethod } = req.body;
    const invoice = await Invoice.findById(invoiceId).populate('planId');
    if (!invoice) return res.status(404).json({ success: false, message: 'Invoice not found' });
    if (!invoice.planId) return res.status(400).json({ success: false, message: 'Not a subscription invoice' });

    const plan = invoice.planId;
    await Invoice.findByIdAndUpdate(invoiceId, {
      status: 'paid',
      paymentMethod,
      paymentId,
      paidAt: new Date()
    });

    const periodEnd = new Date();
    periodEnd.setMonth(periodEnd.getMonth() + (plan.intervalCount || 1));

    await Tenant.findByIdAndUpdate(req.tenant._id, {
      plan: plan.name.toLowerCase(),
      'billing.subscriptionId': paymentId,
      'billing.currentPeriodEnd': periodEnd,
      'billing.invoiceDate': new Date(),
      'settings.limits.contacts': plan.limits?.contacts || 0,
      'settings.limits.messagesPerDay': plan.limits?.messagesPerDay || 0,
      'settings.limits.users': plan.limits?.users || 0
    });

    res.json({
      success: true,
      message: `Successfully subscribed to ${plan.name} plan`,
      plan: { name: plan.name, features: plan.features, periodEnd }
    });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.getCreditRate = async (req, res) => {
  try {
    const rate = await billingService.getCreditRate();
    res.json({ success: true, rate });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

/**
 * UPI QR payments cannot be verified automatically (no gateway callback).
 * SECURITY FIX: previously any client could send a fake transaction id and
 * get credits instantly. Now the payment is recorded as PENDING and credits
 * are added only after an admin approves it (see approveUpiPayment).
 */
exports.verifyUpiPayment = async (req, res) => {
  try {
    const { upiTransactionId, amount, planId } = req.body;
    if (!upiTransactionId || !amount) {
      return res.status(400).json({ success: false, message: 'UPI transaction ID and amount required' });
    }
    const amt = Number(amount);
    if (!Number.isFinite(amt) || amt <= 0) {
      return res.status(400).json({ success: false, message: 'Invalid amount' });
    }
    // Reject duplicate submissions of the same UPI transaction id.
    const duplicate = await Invoice.findOne({ paymentId: String(upiTransactionId), paymentMethod: 'upi_qr', status: { $in: ['sent', 'paid'] } });
    if (duplicate) {
      return res.status(400).json({ success: false, message: 'This UPI transaction was already submitted' });
    }
    const rate = await billingService.getCreditRate();
    const credits = Math.floor(amt / rate);
    // req.tenant is not always set (e.g. super_admin without a tenant
    // switch) — falling back to the user's tenant avoids a TypeError 500.
    const tenantId = req.tenant?._id || req.user?.tenantId;
    if (!tenantId) {
      return res.status(400).json({ success: false, message: 'Your account is not linked to a billing tenant yet. Please contact admin.' });
    }
    const invoice = await billingService.createInvoice({
      tenantId,
      userId: req.user._id,
      amount: amt,
      currency: 'INR',
      items: [{ description: `${credits} Credits via UPI QR (pending review)`, quantity: 1, unitPrice: amt, total: amt }],
      planId: planId || null
    });
    await Invoice.findByIdAndUpdate(invoice._id, {
      status: 'sent', // pending admin review
      paymentMethod: 'upi_qr',
      paymentId: String(upiTransactionId)
    });
    res.status(202).json({
      success: true,
      message: 'UPI payment submitted. Credits will be added after admin verification.',
      invoiceId: invoice._id,
      invoiceNumber: invoice.invoiceNumber,
      credits,
      status: 'pending_review'
    });
  } catch (err) {
    console.error('[billing] verifyUpiPayment failed:', err);
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

/** Admin: list UPI payments awaiting review. */
exports.getPendingUpiPayments = async (req, res) => {
  try {
    const invoices = await Invoice.find({ paymentMethod: 'upi_qr', status: 'sent' })
      .populate('userId', 'name email')
      .sort({ createdAt: -1 })
      .limit(100);
    res.json({ success: true, invoices });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

/** Admin: approve a pending UPI payment and add credits. */
exports.approveUpiPayment = async (req, res) => {
  try {
    const invoice = await Invoice.findById(req.params.id);
    if (!invoice) return res.status(404).json({ success: false, message: 'Invoice not found' });
    if (req.user.role !== 'super_admin' && req.tenant?._id && String(invoice.tenantId) !== String(req.tenant._id)) {
      return res.status(403).json({ success: false, message: 'Invoice does not belong to your account' });
    }
    if (invoice.paymentMethod !== 'upi_qr' || invoice.status !== 'sent') {
      return res.status(400).json({ success: false, message: 'Invoice is not a pending UPI payment' });
    }
    const rate = await billingService.getCreditRate();
    const credits = Math.floor(invoice.amount / rate);
    const result = await billingService.processCreditPurchase({
      userId: invoice.userId,
      amount: invoice.amount,
      credits,
      paymentMethod: 'upi_qr',
      paymentId: invoice.paymentId,
      invoiceId: invoice._id
    });
    res.json({ success: true, message: 'UPI payment approved. Credits added.', ...result });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

/** Admin: reject a pending UPI payment. */
exports.rejectUpiPayment = async (req, res) => {
  try {
    const invoice = await Invoice.findById(req.params.id);
    if (!invoice) return res.status(404).json({ success: false, message: 'Invoice not found' });
    if (invoice.paymentMethod !== 'upi_qr' || invoice.status !== 'sent') {
      return res.status(400).json({ success: false, message: 'Invoice is not a pending UPI payment' });
    }
    await Invoice.findByIdAndUpdate(invoice._id, { status: 'cancelled' });
    res.json({ success: true, message: 'UPI payment rejected' });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.getAllInvoices = async (req, res) => {
  try {
    const filter = { tenantId: req.tenant._id };
    const { skip, limit, page } = calculatePagination(req.query.page, req.query.limit);
    const [invoices, total] = await Promise.all([
      Invoice.find(filter).populate('userId', 'name email').sort({ createdAt: -1 }).skip(skip).limit(limit),
      Invoice.countDocuments(filter)
    ]);
    res.json({ success: true, invoices, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};
