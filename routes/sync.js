'use strict';
/**
 * Offline Sync Route
 * Flutter app queues operations locally (SQLite) while offline.
 * When internet returns, app POSTs entire queue here.
 * We process in order, return results for each item.
 */
const express = require('express');
const { Farmer, Batch, SyncQueue } = require('../models');
const { v4: uuidv4 } = require('uuid');
const QRCode = require('qrcode');

const router = express.Router();

// ── POST /api/sync ─────────────────────────────────────────────────────────────
router.post('/', async (req, res) => {
  const { operations, deviceId } = req.body; // Array of queued ops
  if (!Array.isArray(operations) || operations.length === 0) {
    return res.status(400).json({ error: 'operations array required' });
  }

  const farmer = await Farmer.findOne({ uid: req.user.uid });
  if (!farmer) return res.status(403).json({ error: 'Not registered' });

  const results = [];

  for (const op of operations) {
    const syncRecord = await SyncQueue.create({
      deviceId: deviceId || 'unknown',
      farmerId: farmer.farmerId,
      operation: op.operation,
      payload:   op.payload,
      offlineTs: op.timestamp ? new Date(op.timestamp) : new Date(),
    });

    try {
      let result;

      switch (op.operation) {
        case 'CREATE_BATCH': {
          const batchId = op.payload.batchId ||
            `BATCH-UG-${new Date().getFullYear()}-${farmer.farmerId.slice(-6)}-${uuidv4().slice(0,6).toUpperCase()}`;
          const qrUrl  = `${process.env.APP_URL || 'https://app.agrochain.ug'}/trace/${batchId}`;
          const qrCode = await QRCode.toDataURL(qrUrl, { errorCorrectionLevel: 'H', width: 400 });

          const batch = await Batch.findOneAndUpdate(
            { batchId },
            {
              $setOnInsert: {
                batchId, farmerId: farmer.farmerId,
                crop: op.payload.crop, variety: op.payload.variety,
                stage: 'PLANTED',
                stages: [{ stage: 'PLANTED', timestamp: new Date(op.timestamp || Date.now()),
                  actorUid: req.user.uid, actorRole: 'FARMER' }],
                planting: op.payload.planting, qrCode,
              }
            },
            { upsert: true, new: true }
          );
          result = { batchId: batch.batchId, qrCode: batch.qrCode };
          break;
        }

        case 'UPDATE_STAGE': {
          const batch = await Batch.findOne({ batchId: op.payload.batchId });
          if (batch && batch.farmerId === farmer.farmerId) {
            batch.stage = op.payload.stage;
            batch.stages.push({
              stage:     op.payload.stage,
              timestamp: new Date(op.timestamp || Date.now()),
              actorUid:  req.user.uid, actorRole: 'FARMER',
              notes:     op.payload.notes, gps: op.payload.gps,
            });
            await batch.save();
            result = { updated: true };
          } else {
            result = { updated: false, reason: 'not found or forbidden' };
          }
          break;
        }

        case 'LOG_INPUT': {
          const batch = await Batch.findOne({ batchId: op.payload.batchId });
          if (batch) {
            batch.inputs.push({
              type: op.payload.type, product: op.payload.product,
              quantity: op.payload.quantity, unit: op.payload.unit,
              dateApplied: new Date(op.timestamp || Date.now()),
              verified: false, rfidTag: op.payload.rfidTag,
            });
            await batch.save();
            result = { logged: true };
          }
          break;
        }

        case 'LOG_SENSOR': {
          const batch = await Batch.findOne({ batchId: op.payload.batchId });
          if (batch) {
            batch.sensorReadings.push({
              timestamp:    new Date(op.timestamp || Date.now()),
              soilMoisture: op.payload.soilMoisture,
              temperature:  op.payload.temperature,
              humidity:     op.payload.humidity,
              rainfall:     op.payload.rainfall,
            });
            await batch.save();
            result = { logged: true };
          }
          break;
        }

        case 'LOG_HARVEST': {
          const batch = await Batch.findOne({ batchId: op.payload.batchId });
          if (batch) {
            batch.harvest = {
              date: new Date(op.timestamp || Date.now()),
              quantityKg:  op.payload.quantityKg,
              grade:       op.payload.grade,
              moisturePct: op.payload.moisturePct,
              photos:      op.payload.photos || [],
            };
            batch.stage = 'HARVESTED';
            batch.carbonCredits = Math.floor(op.payload.quantityKg * 0.02);
            await batch.save();
            result = { harvested: true, carbonCredits: batch.carbonCredits };
          }
          break;
        }

        default:
          result = { skipped: true, reason: 'unknown operation' };
      }

      await SyncQueue.updateOne({ _id: syncRecord._id },
        { status: 'PROCESSED', processedAt: new Date() });
      results.push({ localId: op.localId, operation: op.operation, success: true, result });

    } catch (err) {
      await SyncQueue.updateOne({ _id: syncRecord._id },
        { status: 'FAILED', error: err.message });
      results.push({ localId: op.localId, operation: op.operation, success: false, error: err.message });
    }
  }

  res.json({
    synced: results.filter(r => r.success).length,
    failed: results.filter(r => !r.success).length,
    results,
  });
});

module.exports = router;
