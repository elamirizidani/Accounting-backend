// models/Invoice.js
const mongoose = require('mongoose');

const invoiceSchema = new mongoose.Schema({
  invoiceNumber: { type: String, unique: true, sparse: true },
  invoiceTrack: {
    type: String,
    enum: ['structured', 'unstructured'],
    required: true,
    default: 'structured',
    index: true
  },
  sequenceNumber: { type: Number, index: true },
  periodKey: { type: String, index: true },
  idempotencyKey: { type: String, unique: false, sparse: true },
  quotation: { 
    type: mongoose.Schema.Types.ObjectId, 
    ref: 'Quotation',
    required: true 
  },
  invoiceDate: { type: Date, default: Date.now },
  dueDate: { type: Date, required: true },
  status: { 
    type: String, 
    enum: ['draft', 'unpaid', 'paid', 'overdue', 'cancelled'],
    default: 'draft'
  },
  paymentTerms: String,
  paymentMethod: String,
  totalAmount:String,
  notes: String,
  paidAt: { type: Date, default: null },
  extraEmail: {type: String,default:null},
  issuedAt: { type: Date },
  auditTrail: [{
    action: { type: String, required: true },
    actor: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    message: String,
    createdAt: { type: Date, default: Date.now },
  }],
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now }
});

invoiceSchema.index(
  { invoiceTrack: 1, periodKey: 1, sequenceNumber: 1 },
  {
    unique: true,
    partialFilterExpression: {
      sequenceNumber: { $exists: true },
      periodKey: { $exists: true },
    },
  }
);

invoiceSchema.pre('save', function(next) {
  this.updatedAt = new Date();
  next();
});

module.exports = mongoose.model('Invoice', invoiceSchema);
