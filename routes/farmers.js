'use strict';
const express = require('express');
const { body, validationResult } = require('express-validator');
const { v4: uuidv4 } = require('uuid');
const { Farmer } = require('../models');

const router = express.Router();

// Helper: generate DID
const makeFarmerId = () =>
  `DID:AGRO:UG:0x${uuidv4().replace(/-/g, '').slice(0, 8).toUpperCase()}`;

// ── POST /api/farmers/register ────────────────────────────────────────────────
router.post('/register', [
  body('fullName').trim().notEmpty(),
  body('phone').matches(/^\+256[0-9]{9}$/),
  body('district').trim().notEmpty(),
  body('crops').isArray({ min: 1 }),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

  try {
    // Idempotent — if farmer already registered return existing
    const existing = await Farmer.findOne({ uid: req.user.uid });
    if (existing) return res.json({ farmer: existing, created: false });

    const farmer = await Farmer.create({
      uid:      req.user.uid,
      farmerId: makeFarmerId(),
      fullName: req.body.fullName,
      phone:    req.body.phone,
      nationalId: req.body.nationalId,
      location: {
        district: req.body.district,
        village:  req.body.village,
        gps:      req.body.gps,
      },
      crops:    req.body.crops,
      wallets: {
        mtnMomo:  req.body.mtnPhone,
        airtel:   req.body.airtelPhone,
      },
      language: req.body.language || 'en',
    });

    res.status(201).json({ farmer, created: true });
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({ error: 'Farmer already registered' });
    }
    throw err;
  }
});

// ── GET /api/farmers/me ───────────────────────────────────────────────────────
router.get('/me', async (req, res) => {
  const farmer = await Farmer.findOne({ uid: req.user.uid }).lean();
  if (!farmer) return res.status(404).json({ error: 'Farmer not found. Please register.' });
  res.json({ farmer });
});

// ── PATCH /api/farmers/me ─────────────────────────────────────────────────────
router.patch('/me', async (req, res) => {
  const allowed = ['fullName', 'location', 'crops', 'wallets', 'language', 'photoUrl'];
  const updates = {};
  allowed.forEach(k => { if (req.body[k] !== undefined) updates[k] = req.body[k]; });

  const farmer = await Farmer.findOneAndUpdate(
    { uid: req.user.uid }, { $set: updates }, { new: true }
  );
  if (!farmer) return res.status(404).json({ error: 'Farmer not found' });
  res.json({ farmer });
});

// ── GET /api/farmers/me/credit ────────────────────────────────────────────────
router.get('/me/credit', async (req, res) => {
  const farmer = await Farmer.findOne({ uid: req.user.uid }, 'creditScore farmerId').lean();
  if (!farmer) return res.status(404).json({ error: 'Not found' });

  const { Batch, Payment } = require('../models');
  const [batchCount, payments] = await Promise.all([
    Batch.countDocuments({ farmerId: farmer.farmerId }),
    Payment.find({ farmerId: farmer.farmerId, status: 'SUCCESS' }).lean(),
  ]);

  // Simple credit factors
  const totalPaid = payments.reduce((s, p) => s + p.amount, 0);
  const tier =
    farmer.creditScore >= 750 ? 'EXCELLENT' :
    farmer.creditScore >= 700 ? 'GOOD' :
    farmer.creditScore >= 650 ? 'FAIR' : 'BUILDING';

  res.json({
    score:      farmer.creditScore,
    tier,
    factors: {
      batchesRecorded: batchCount,
      paymentsReceived: payments.length,
      totalPaidUGX:    totalPaid,
    },
    loanEligible: farmer.creditScore >= 650,
    maxLoanUSD:   farmer.creditScore >= 750 ? 2000 :
                  farmer.creditScore >= 700 ? 1200 :
                  farmer.creditScore >= 650 ? 600 : 0,
  });
});

module.exports = router;
