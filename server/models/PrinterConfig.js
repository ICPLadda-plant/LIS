const mongoose = require('mongoose');
const { softDeletePlugin } = require('../lib/softDelete');

// A printer destination. Documents route to one of these by "kind"
// (see server/lib/printerRouting.js). CUPS-only — the URL carries the queue.
const PrinterConfigSchema = new mongoose.Schema({
  kind: { type: String, enum: ['a4', 'sticker'], required: true, index: true },
  label: { type: String, default: '' },            // display name, optional
  cupsPrinterUrl: { type: String, default: '' },   // e.g. https://192.168.0.237:631/printers/HP-A4
  isDefault: { type: Boolean, default: false },    // legacy flag; new printers are not auto-defaulted
  assignments: [{
    userEmail: { type: String, default: '', lowercase: true, trim: true },
    department: { type: String, default: '' },
    docTypes: [{ type: String, enum: ['sample-label', 'stock-label', 'coa', 'service-request', 'daily-check-report', 'goods-receipt'] }],
    paperSize: { type: String, enum: ['A4', 'label-100x50', 'label-65x25'], default: 'A4' },
  }],
}, { timestamps: true });

PrinterConfigSchema.plugin(softDeletePlugin);
module.exports = mongoose.model('PrinterConfig', PrinterConfigSchema);
