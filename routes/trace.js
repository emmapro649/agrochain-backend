'use strict';
const express = require('express');
const { Batch, Farmer } = require('../models');

const router = express.Router();

// ── GET /api/trace/:batchId ────────────────────────────────────────────────────
// Public — scanned by consumer, buyer, regulator. NO auth required.
router.get('/:batchId', async (req, res) => {
  const batch = await Batch.findOne({
    batchId:  req.params.batchId,
    isActive: true,
  }).lean();

  if (!batch) return res.status(404).json({ error: 'Batch not found or invalid QR code' });

  // Fetch farmer public info only — never expose UID/nationalId/wallets
  const farmer = await Farmer.findOne(
    { farmerId: batch.farmerId },
    'fullName farmerId location.district location.village location.gps crops kycVerified photoUrl'
  ).lean();

  // Build clean consumer-facing trace record
  const trace = {
    batchId:   batch.batchId,
    crop:      batch.crop,
    variety:   batch.variety,
    currentStage: batch.stage,
    farmer: farmer ? {
      name:     farmer.fullName,
      farmerId: farmer.farmerId,
      district: farmer.location?.district,
      village:  farmer.location?.village,
      gps:      farmer.location?.gps,
      verified: farmer.kycVerified,
      photo:    farmer.photoUrl,
    } : null,
    planting: {
      date:    batch.planting?.date,
      areaHa:  batch.planting?.areaHa,
      seedLot: batch.planting?.seedLot,
      seedAuthenticated: batch.planting?.seedAuth,
    },
    harvest: batch.harvest ? {
      date:        batch.harvest.date,
      quantityKg:  batch.harvest.quantityKg,
      grade:       batch.harvest.grade,
      moisturePct: batch.harvest.moisturePct,
    } : null,
    journey: batch.stages.map(s => ({
      stage:     s.stage,
      timestamp: s.timestamp,
      role:      s.actorRole,
      notes:     s.notes,
      gps:       s.gps,
    })),
    inputs: batch.inputs.map(i => ({
      type:    i.type,
      product: i.product,
      verified: i.verified,
    })),
    certifications: batch.certifications || [],
    carbonCredits:  batch.carbonCredits,
    trustScore:     _computeTrustScore(batch, farmer),
    verifiedAt:     new Date().toISOString(),
  };

  res.json({ trace });
});

function _computeTrustScore(batch, farmer) {
  let score = 40; // base
  if (farmer?.kycVerified) score += 10;
  if (batch.planting?.seedAuth) score += 10;
  if (batch.sensorReadings?.length >= 3) score += 10;
  if (batch.harvest?.grade === 'AA') score += 10;
  if (batch.certifications?.length > 0) score += 10;
  if (batch.stages?.length >= 4) score += 10;
  return Math.min(100, score);
}

module.exports = router;
