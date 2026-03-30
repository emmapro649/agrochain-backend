'use strict';
/**
 * AgroChain Payment Routes
 * Providers: MTN MoMo Uganda + Airtel Money Uganda
 * Uses Africa's Talking aggregator (best coverage for UG)
 */
const express = require('express');
const axios   = require('axios');
const { v4: uuidv4 } = require('uuid');
const { Farmer, Payment } = require('../models');

const router = express.Router();

// ── Africa's Talking config (covers MTN + Airtel Uganda) ─────────────────────
const AT_BASE   = 'https://api.africastalking.com/version1';
const AT_SBASE  = 'https://payments.africastalking.com/mobile/checkout/request';
const AT_HEADERS = {
  apiKey:  process.env.AT_API_KEY,
  Accept: 'application/json',
  'Content-Type': 'application/x-www-form-urlencoded',
};

// Detect provider from Uganda phone number
function detectProvider(phone) {
  // Uganda MTN: 077, 078, 039, 031
  // Uganda Airtel: 070, 075, 074
  const digits = phone.replace('+256', '').replace(/^0/, '');
  const prefix = digits.slice(0, 2);
  if (['77','78','39','31'].includes(prefix)) return 'MTN_MOMO';
  if (['70','75','74'].includes(prefix)) return 'AIRTEL_MONEY';
  return null;
}

// ── POST /api/payments/request ────────────────────────────────────────────────
// Farmer initiates payment request (B2C — platform pays farmer)
router.post('/request', async (req, res) => {
  const farmer = await Farmer.findOne({ uid: req.user.uid });
  if (!farmer) return res.status(403).json({ error: 'Not registered' });

  const phone    = req.body.phone || farmer.wallets?.mtnMomo || farmer.wallets?.airtel;
  const provider = detectProvider(phone || '');

  if (!provider) return res.status(400).json({ error: 'Invalid Uganda phone number' });

  const txId = `AGRO-PAY-${uuidv4().slice(0, 8).toUpperCase()}`;
  const payment = await Payment.create({
    txId,
    farmerId: farmer.farmerId,
    batchId:  req.body.batchId,
    type:     req.body.type || 'DIRECT',
    provider,
    amount:   req.body.amount,
    currency: req.body.currency || 'UGX',
    phone,
    status:   'PENDING',
  });

  try {
    // Africa's Talking B2C (business → customer mobile money disbursement)
    const params = new URLSearchParams({
      username:    process.env.AT_USERNAME || 'sandbox',
      productName: 'AgroChain',
      recipients: JSON.stringify([{
        phoneNumber:   phone,
        currencyCode:  'UGX',
        amount:        req.body.amount,
        metadata:      { txId, farmerId: farmer.farmerId, batchId: req.body.batchId || '' },
      }]),
    });

    const atRes = await axios.post(
      `${AT_BASE}/payments/transfer`,
      params.toString(),
      { headers: AT_HEADERS, timeout: 15000 }
    );

    const entry = atRes.data?.entries?.[0];
    if (entry?.status === 'Queued') {
      await Payment.updateOne({ txId }, {
        status:      'PENDING',
        providerRef: entry.transactionId,
      });
    } else {
      throw new Error(entry?.errorMessage || 'Payment provider error');
    }

    res.json({ txId, status: 'PENDING', provider, amount: req.body.amount });

  } catch (err) {
    await Payment.updateOne({ txId }, { status: 'FAILED', failReason: err.message });
    // Return 202 — payment recorded but will retry
    res.status(202).json({ txId, status: 'FAILED', error: err.message, retryable: true });
  }
});

// ── POST /api/payments/stk-push ───────────────────────────────────────────────
// Customer-initiated: buyer pays into escrow (C2B)
router.post('/stk-push', async (req, res) => {
  const farmer = await Farmer.findOne({ uid: req.user.uid });
  const txId   = `AGRO-STK-${uuidv4().slice(0, 8).toUpperCase()}`;

  const params = new URLSearchParams({
    username:    process.env.AT_USERNAME || 'sandbox',
    productName: 'AgroChain',
    providerChannel: detectProvider(req.body.phone) === 'MTN_MOMO' ? '33580' : '35680',
    phoneNumber: req.body.phone,
    currencyCode: 'UGX',
    amount:       req.body.amount,
    metadata:     JSON.stringify({ txId, batchId: req.body.batchId }),
  });

  try {
    const atRes = await axios.post(AT_SBASE, params.toString(), {
      headers: AT_HEADERS, timeout: 15000,
    });
    res.json({ txId, atResponse: atRes.data });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/payments/webhook ────────────────────────────────────────────────
// Africa's Talking payment notification callback
router.post('/webhook', express.urlencoded({ extended: true }), async (req, res) => {
  res.sendStatus(200); // Acknowledge immediately
  const { transactionId, status, value, phoneNumber } = req.body;
  if (!transactionId) return;

  const finalStatus = status === 'Success' ? 'SUCCESS' : 'FAILED';
  const payment = await Payment.findOneAndUpdate(
    { providerRef: transactionId },
    { status: finalStatus, $set: { 'meta.rawCallback': req.body } },
    { new: true }
  );

  if (!payment) return;

  // If payment succeeded and batch-linked → update credit score
  if (finalStatus === 'SUCCESS' && payment.batchId) {
    const { Farmer: F, Batch } = require('../models');
    const batch = await Batch.findOne({ batchId: payment.batchId });
    if (batch) {
      await F.updateOne({ farmerId: payment.farmerId }, { $inc: { creditScore: 10 } });
    }
  }
});

// ── GET /api/payments/history ─────────────────────────────────────────────────
router.get('/history', async (req, res) => {
  const farmer = await Farmer.findOne({ uid: req.user.uid });
  if (!farmer) return res.status(403).json({ error: 'Not registered' });

  const payments = await Payment.find({ farmerId: farmer.farmerId })
    .sort({ createdAt: -1 })
    .limit(50)
    .lean();

  const total = payments
    .filter(p => p.status === 'SUCCESS')
    .reduce((s, p) => s + p.amount, 0);

  res.json({ payments, totalReceivedUGX: total });
});

module.exports = router;
