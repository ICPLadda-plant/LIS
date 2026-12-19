const mongoose = require('mongoose');

// ชื่อสามัญที่ Lab เลือกเติมให้เลขตัวอย่างที่ขาดช่วงในหน้า "สรุปผลการวิเคราะห์" (sortKey = ปี*1e6 + เลขตัวอย่าง)
const LabSummaryGapSchema = new mongoose.Schema({
  sortKey: { type: Number, required: true, unique: true },
  commonName: { type: String, required: true, trim: true },
  updatedBy: { type: String, default: '' },
}, { timestamps: true });

module.exports = mongoose.model('LabSummaryGap', LabSummaryGapSchema);
