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

// เลขรันรายวันมุมขวาใบรายงานผลการวิเคราะห์: ตัวอย่างแรกที่ Lab รับในวันนั้น = 01 แล้วเริ่มใหม่ทุกวัน (เวลาไทย)
async function nextLabDailyRunNo(now = new Date()) {
  const { sequence } = await LabReportCounter.findOneAndUpdate(
    { date: `run-${bangkokDateKey(now)}` }, { $inc: { sequence: 1 } }, { upsert: true, new: true },
  ).lean();
  return String(sequence).padStart(2, '0');
}

// วางแผนเลขรันย้อนหลัง: rows ต้องเรียงตามเวลารับแล้ว ({ id, receivedAt }), counters = { 'run-<key>': sequence ล่าสุด }
// คืน [{ id, runNo }] และแก้ counters เป็นค่าสุดท้ายของแต่ละวัน
function planLabDailyRunNos(rows, counters) {
  return rows.map(({ id, receivedAt }) => {
    const key = `run-${bangkokDateKey(new Date(receivedAt))}`;
    counters[key] = (counters[key] || 0) + 1;
    return { id, runNo: String(counters[key]).padStart(2, '0') };
  });
}

module.exports = { LabReportCounter, bangkokDateKey, formatLabReportNo, nextLabReportNos, nextLabDailyRunNo, planLabDailyRunNos };
