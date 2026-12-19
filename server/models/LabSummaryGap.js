const mongoose = require('mongoose');

// ค่าที่ Lab เติมให้เลขตัวอย่างที่ขาดช่วงในหน้า "สรุปผลการวิเคราะห์" (sortKey = ปี*1e6 + เลขตัวอย่าง)
const LabSummaryGapSchema = new mongoose.Schema({
  sortKey: { type: Number, required: true, unique: true },
  values: { type: mongoose.Schema.Types.Mixed, default: {} }, // { sampleNo, receivedDate, sampleName, ... , manufacturer, seller }
  updatedBy: { type: String, default: '' },
}, { timestamps: true, minimize: false });

module.exports = mongoose.model('LabSummaryGap', LabSummaryGapSchema);
