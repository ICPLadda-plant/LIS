const mongoose = require('mongoose');

// เลขที่รายงาน 10 หลัก: ลำดับรายวัน 2 หลัก + วันที่รายงาน ddmmyyyy (พ.ศ.) เช่น 0127102569
// ponytail: ลำดับเกิน 99 ต่อวันจะยาวเป็น 11 หลัก — ขยาย padStart ถ้างานจริงเกิน
const LabReportCounter = mongoose.models.LabReportCounter || mongoose.model('LabReportCounter', new mongoose.Schema(
  { date: { type: String, required: true, unique: true }, sequence: { type: Number, default: 0 } },
  { timestamps: true },
));

function bangkokDateKey(now = new Date()) {
  const [y, m, d] = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(now).split('-');
  return `${d}${m}${Number(y) + 543}`;
}

const formatLabReportNo = (sequence, dateKey) => `${String(sequence).padStart(2, '0')}${dateKey}`;

async function nextLabReportNos(count, now = new Date()) {
  const date = bangkokDateKey(now);
  const { sequence } = await LabReportCounter.findOneAndUpdate(
    { date }, { $inc: { sequence: count } }, { upsert: true, new: true },
  ).lean();
  return Array.from({ length: count }, (_, i) => formatLabReportNo(sequence - count + 1 + i, date));
}

module.exports = { bangkokDateKey, formatLabReportNo, nextLabReportNos };
