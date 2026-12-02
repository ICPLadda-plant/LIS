const mongoose = require('mongoose');

// วันหยุด/วันที่ไม่ได้ทำงานของแต่ละห้อง (หน้า Daily Check อุณหภูมิ/ความชื้น)
const EnvHolidaySchema = new mongoose.Schema({
  room: { type: String, enum: ['balance', 'sample-prep', 'analysis'], required: true },
  date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  reason: { type: String, required: true, trim: true },
  recorder: { type: String, required: true },
  recorderId: { type: String, default: '' },
}, { timestamps: true });

EnvHolidaySchema.index({ room: 1, date: 1 }, { unique: true });

module.exports = mongoose.model('EnvHoliday', EnvHolidaySchema);
