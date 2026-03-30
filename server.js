'use strict';
/**
 * AgroChain API Server
 * Node.js / Express — Uganda / East Africa Launch
 * Mobile Money: MTN MoMo + Airtel Uganda
 */

const express     = require('express');
const cors        = require('cors');
const helmet      = require('helmet');
const morgan      = require('morgan');
const rateLimit   = require('express-rate-limit');
const compression = require('compression');
const admin       = require('firebase-admin');
const mongoose    = require('mongoose');
require('dotenv').config();

const farmersRouter  = require('./routes/farmers');
const batchesRouter  = require('./routes/batches');
const paymentsRouter = require('./routes/payments');
const traceRouter    = require('./routes/trace');
const syncRouter     = require('./routes/sync');
const { authenticate } = require('./middleware/auth');

const app  = express();
const PORT = process.env.PORT || 8080;

// ── Firebase Admin ─────────────────────────────────────────────────────────
if (!admin.apps.length) {
  admin.initializeApp({
    credential: process.env.FIREBASE_SA_PATH
  ? admin.credential.cert(require(require('path').resolve(process.env.FIREBASE_SA_PATH)))
  : process.env.FIREBASE_SA_JSON
  ? admin.credential.cert(JSON.parse(process.env.FIREBASE_SA_JSON))
  : admin.credential.applicationDefault(),
  });
}

// ── MongoDB ────────────────────────────────────────────────────────────────
mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/agrochain')
  .then(() => console.log('✅ MongoDB connected'))
  .catch(e => console.error('❌ MongoDB:', e.message));

// ── Middleware ─────────────────────────────────────────────────────────────
app.use(helmet());
app.use(compression());
app.use(cors({ origin: process.env.ALLOWED_ORIGINS?.split(',') || '*' }));
app.use(express.json({ limit: '10mb' }));
app.use(morgan(process.env.NODE_ENV === 'production' ? 'combined' : 'dev'));
app.use(rateLimit({ windowMs: 15 * 60 * 1000, max: 300, standardHeaders: true }));

// ── Health ─────────────────────────────────────────────────────────────────
app.get('/health', (_, res) => res.json({
  status: 'ok', version: '1.0.0', region: 'africa-east1',
  db: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
  timestamp: new Date().toISOString(),
}));

// ── Public routes ──────────────────────────────────────────────────────────
app.use('/api/trace', traceRouter);   // consumer QR lookup — no auth

// ── Authenticated routes ───────────────────────────────────────────────────
app.use('/api/farmers',  authenticate, farmersRouter);
app.use('/api/batches',  authenticate, batchesRouter);
app.use('/api/payments', authenticate, paymentsRouter);
app.use('/api/sync',     authenticate, syncRouter);

// ── Error handlers ─────────────────────────────────────────────────────────
app.use((_, res) => res.status(404).json({ error: 'Not found' }));
app.use((err, req, res, _next) => {
  console.error(err.stack);
  res.status(err.status || 500).json({
    error: process.env.NODE_ENV === 'production' ? 'Server error' : err.message,
  });
});

app.listen(PORT, '0.0.0.0', () =>
  console.log(`🌱 AgroChain API → port ${PORT}`));

module.exports = app;
