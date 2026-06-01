const mongoose = require('mongoose');

const counterSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  documentType: { type: String, required: true, index: true },
  track: { type: String, required: true, default: 'default', index: true },
  periodKey: { type: String, required: true, default: 'global', index: true },
  seq: { type: Number, required: true, default: 0 },
  startValue: { type: Number, required: true, default: 1 },
  prefix: { type: String, default: '' },
  suffix: { type: String, default: '' },
  padding: { type: Number, default: 4 },
  label: { type: String },
}, {
  timestamps: true
});

counterSchema.index(
  { documentType: 1, track: 1, periodKey: 1 },
  {
    unique: true,
    partialFilterExpression: {
      documentType: { $exists: true },
      track: { $exists: true },
      periodKey: { $exists: true },
    },
  }
);

module.exports = mongoose.model('Counter', counterSchema);
