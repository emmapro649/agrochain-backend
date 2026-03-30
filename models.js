'use strict';
const mongoose = require('mongoose');
const { Schema } = mongoose;

// ─── Farmer ──────────────────────────────────────────────────────────────────
const FarmerSchema = new Schema({
  uid:          { type: String, required: true, unique: true }, // Firebase UID
  farmerId:     { type: String, required: true, unique: true }, // DID:AGRO:UG:xxxx
  fullName:     { type: String, required: true },
  phone:        { type: String, required: true },              // +256XXXXXXXXX
  nationalId:   { type: String },
  location: {
    district:   { type: String, required: true },
    village:    { type: String },
    gps:        { lat: Number, lng: Number },
  },
  crops:        [{ type: String, enum: ['COFFEE', 'MAIZE', 'BEANS', 'BANANA', 'FRUITS_VEG'] }],
  wallets: {
    mtnMomo:    { type: String },  // MTN phone number
    airtel:     { type: String },  // Airtel phone number
    agtAddress: { type: String },  // Polygon wallet
  },
  creditScore:  { type: Number, default: 500, min: 300, max: 850 },
  kycVerified:  { type: Boolean, default: false },
  photoUrl:     { type: String },
  language:     { type: String, enum: ['en', 'lg', 'sw'], default: 'en' }, // English, Luganda, Swahili
}, { timestamps: true });

// ─── Crop Batch ───────────────────────────────────────────────────────────────
const BatchSchema = new Schema({
  batchId:    { type: String, required: true, unique: true },
  farmerId:   { type: String, required: true, ref: 'Farmer' },
  crop:       { type: String, required: true, enum: ['COFFEE', 'MAIZE', 'BEANS', 'BANANA', 'FRUITS_VEG'] },
  variety:    { type: String },       // e.g. Arabica, SC403, K132
  stage:      {
    type: String,
    enum: ['PLANTED', 'GROWING', 'HARVESTED', 'PROCESSING', 'IN_TRANSIT', 'EXPORTED', 'SOLD'],
    default: 'PLANTED',
  },
  stages: [{
    stage:     String,
    timestamp: Date,
    actorUid:  String,
    actorRole: String,
    notes:     String,
    gps:       { lat: Number, lng: Number },
    ipfsHash:  String,
  }],
  planting: {
    date:      Date,
    fieldGps:  { lat: Number, lng: Number },
    seedLot:   String,
    seedAuth:  Boolean,
    areaHa:    Number,
  },
  harvest: {
    date:          Date,
    quantityKg:    Number,
    grade:         String,    // AA, A, B, FAQ
    moisturePct:   Number,
    photos:        [String],  // IPFS CIDs
  },
  inputs: [{
    type:       String,       // SEED | FERTILIZER | PESTICIDE | HERBICIDE
    product:    String,
    quantity:   Number,
    unit:       String,
    dateApplied: Date,
    verified:   Boolean,
    rfidTag:    String,
  }],
  sensorReadings: [{
    timestamp:    Date,
    soilMoisture: Number,
    temperature:  Number,
    humidity:     Number,
    rainfall:     Number,
  }],
  certifications: [{
    type:      String,   // ORGANIC | FAIR_TRADE | RAINFOREST | GAP
    issuer:    String,
    validUntil: Date,
    docHash:   String,
  }],
  carbonCredits: { type: Number, default: 0 },
  qrCode:     { type: String },    // generated URL
  nftTokenId: { type: String },
  txHash:     { type: String },    // blockchain tx
  isActive:   { type: Boolean, default: true },
}, { timestamps: true });

// QR-friendly text search
BatchSchema.index({ batchId: 1, farmerId: 1, crop: 1 });

// ─── Payment Transaction ──────────────────────────────────────────────────────
const PaymentSchema = new Schema({
  txId:        { type: String, required: true, unique: true },
  farmerId:    { type: String, required: true },
  batchId:     { type: String },
  type:        { type: String, enum: ['ESCROW_RELEASE', 'DIRECT', 'INSURANCE', 'CARBON', 'REWARD'] },
  provider:    { type: String, enum: ['MTN_MOMO', 'AIRTEL_MONEY', 'AGT_TOKEN'] },
  amount:      { type: Number, required: true },
  currency:    { type: String, default: 'UGX' },
  phone:       { type: String },
  status:      { type: String, enum: ['PENDING', 'SUCCESS', 'FAILED', 'REVERSED'], default: 'PENDING' },
  providerRef: { type: String },   // MTN/Airtel reference ID
  retries:     { type: Number, default: 0 },
  failReason:  { type: String },
}, { timestamps: true });

// ─── Offline Sync Queue ───────────────────────────────────────────────────────
const SyncQueueSchema = new Schema({
  deviceId:    { type: String, required: true },
  farmerId:    { type: String, required: true },
  operation:   { type: String, enum: ['CREATE_BATCH', 'UPDATE_STAGE', 'LOG_SENSOR', 'LOG_INPUT', 'LOG_HARVEST'] },
  payload:     { type: Schema.Types.Mixed },
  status:      { type: String, enum: ['PENDING', 'PROCESSED', 'FAILED'], default: 'PENDING' },
  offlineTs:   { type: Date },     // when the action was taken offline
  processedAt: { type: Date },
  error:       { type: String },
}, { timestamps: true });

module.exports = {
  Farmer:    mongoose.model('Farmer',    FarmerSchema),
  Batch:     mongoose.model('Batch',     BatchSchema),
  Payment:   mongoose.model('Payment',   PaymentSchema),
  SyncQueue: mongoose.model('SyncQueue', SyncQueueSchema),
};
