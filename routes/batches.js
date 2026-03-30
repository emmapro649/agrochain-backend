'use strict';
const express = require('express');
const { body, param, validationResult } = require('express-validator');
const { v4: uuidv4 } = require('uuid');
const QRCode  = require('qrcode');
const { Batch, Farmer } = require('../models');

const router = express.Router();

const CROP_VARIETIES = {
  COFFEE:     ['Arabica', 'Robusta', 'SL14', 'SL28', 'RUIRU11'],
  MAIZE:      ['SC403', 'SC513', 'LONGE5', 'LONGE10H', 'KATUMANI'],
  BEANS:      ['K132', 'NABE15', 'NABE16', 'KABLANKETI'],
  BANANA:     ['Matoke', 'Gonja', 'Bogoya', 'Kivuvu'],
  FRUITS_VEG: ['Tomato', 'Capsicum', 'Watermelon', 'Mango', 'Avocado'],
};

// ── POST /api/batches ─────────────────────────────────────────────────────────
router.post('/', [
  body('crop').isIn(['COFFEE', 'MAIZE', 'BEANS', 'BANANA', 'FRUITS_VEG']),
  body('planting.date').isISO8601(),
  body('planting.fieldGps.lat').isFloat(),
  body('planting.fieldGps.lng').isFloat(),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

  const farmer = await Farmer.findOne({ uid: req.user.uid });
  if (!farmer) return res.status(403).json({ error: 'Register as a farmer first' });

  const batchId = `BATCH-UG-${new Date().getFullYear()}-${farmer.farmerId.slice(-6)}-${uuidv4().slice(0, 6).toUpperCase()}`;

  // Generate QR code as base64 PNG
  const qrUrl  = `${process.env.APP_URL || 'https://app.agrochain.ug'}/trace/${batchId}`;
  const qrCode = await QRCode.toDataURL(qrUrl, { errorCorrectionLevel: 'H', width: 400 });

  const batch = await Batch.create({
    batchId,
    farmerId:  farmer.farmerId,
    crop:      req.body.crop,
    variety:   req.body.variety,
    stage:     'PLANTED',
    stages: [{
      stage:     'PLANTED',
      timestamp: new Date(req.body.planting.date),
      actorUid:  req.user.uid,
      actorRole: 'FARMER',
      notes:     req.body.notes,
      gps:       req.body.planting.fieldGps,
    }],
    planting:  req.body.planting,
    qrCode,
  });

  res.status(201).json({ batch });
});

// ── GET /api/batches ──────────────────────────────────────────────────────────
router.get('/', async (req, res) => {
  const farmer = await Farmer.findOne({ uid: req.user.uid });
  if (!farmer) return res.status(403).json({ error: 'Not registered' });

  const batches = await Batch.find({ farmerId: farmer.farmerId, isActive: true })
    .sort({ createdAt: -1 }).lean();
  res.json({ batches });
});

// ── GET /api/batches/:batchId ─────────────────────────────────────────────────
router.get('/:batchId', async (req, res) => {
  const batch = await Batch.findOne({ batchId: req.params.batchId }).lean();
  if (!batch) return res.status(404).json({ error: 'Batch not found' });
  res.json({ batch });
});

// ── PUT /api/batches/:batchId/stage ───────────────────────────────────────────
router.put('/:batchId/stage', [
  body('stage').isIn(['PLANTED','GROWING','HARVESTED','PROCESSING','IN_TRANSIT','EXPORTED','SOLD']),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

  const farmer = await Farmer.findOne({ uid: req.user.uid });
  const batch  = await Batch.findOne({ batchId: req.params.batchId });
  if (!batch) return res.status(404).json({ error: 'Batch not found' });
  if (batch.farmerId !== farmer?.farmerId) return res.status(403).json({ error: 'Forbidden' });

  batch.stage = req.body.stage;
  batch.stages.push({
    stage:     req.body.stage,
    timestamp: new Date(),
    actorUid:  req.user.uid,
    actorRole: req.body.actorRole || 'FARMER',
    notes:     req.body.notes,
    gps:       req.body.gps,
    ipfsHash:  req.body.ipfsHash,
  });

  // Auto-update credit score for positive milestone
  if (['SOLD', 'EXPORTED'].includes(req.body.stage)) {
    await Farmer.updateOne({ farmerId: farmer.farmerId }, { $inc: { creditScore: 15 } });
  }

  await batch.save();
  res.json({ batch });
});

// ── POST /api/batches/:batchId/inputs ─────────────────────────────────────────
router.post('/:batchId/inputs', async (req, res) => {
  const batch = await Batch.findOne({ batchId: req.params.batchId });
  if (!batch) return res.status(404).json({ error: 'Batch not found' });

  batch.inputs.push({
    type:        req.body.type,
    product:     req.body.product,
    quantity:    req.body.quantity,
    unit:        req.body.unit,
    dateApplied: req.body.dateApplied ? new Date(req.body.dateApplied) : new Date(),
    verified:    req.body.verified || false,
    rfidTag:     req.body.rfidTag,
  });
  await batch.save();
  res.json({ inputs: batch.inputs });
});

// ── POST /api/batches/:batchId/sensors ───────────────────────────────────────
router.post('/:batchId/sensors', async (req, res) => {
  const batch = await Batch.findOne({ batchId: req.params.batchId });
  if (!batch) return res.status(404).json({ error: 'Batch not found' });

  batch.sensorReadings.push({
    timestamp:    req.body.timestamp ? new Date(req.body.timestamp) : new Date(),
    soilMoisture: req.body.soilMoisture,
    temperature:  req.body.temperature,
    humidity:     req.body.humidity,
    rainfall:     req.body.rainfall,
  });
  await batch.save();
  res.json({ message: 'Sensor reading logged', count: batch.sensorReadings.length });
});

// ── POST /api/batches/:batchId/harvest ───────────────────────────────────────
router.post('/:batchId/harvest', [
  body('quantityKg').isFloat({ min: 0.1 }),
  body('grade').isIn(['AA', 'A', 'B', 'FAQ', 'GRADE1', 'GRADE2']),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

  const batch = await Batch.findOne({ batchId: req.params.batchId });
  if (!batch) return res.status(404).json({ error: 'Batch not found' });

  batch.harvest = {
    date:        new Date(),
    quantityKg:  req.body.quantityKg,
    grade:       req.body.grade,
    moisturePct: req.body.moisturePct,
    photos:      req.body.photos || [],
  };
  batch.stage = 'HARVESTED';
  batch.stages.push({
    stage: 'HARVESTED', timestamp: new Date(),
    actorUid: req.user.uid, actorRole: 'FARMER',
    notes: `${req.body.quantityKg}kg ${req.body.grade} grade harvested`,
  });

  // Estimate carbon credits (rough: 0.02 credits per kg crop)
  batch.carbonCredits = Math.floor(req.body.quantityKg * 0.02);

  await batch.save();
  res.json({ batch });
});

module.exports = router;
