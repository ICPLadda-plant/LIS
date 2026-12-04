// เติมเลขรันรายวัน (มุมขวาใบรายงานผลการวิเคราะห์) ให้คำขอที่ Lab รับก่อนมีระบบเลขรัน
//
// หลักการ:
// - ไล่ตามเวลาที่ Lab รับ (labReceivedAt หรือ receivedAt ของใบเก่าที่ยังไม่แยก Lab/QC) เวลาไทย เริ่ม 01 ใหม่ทุกวัน
// - ไม่ overwrite คำขอที่มีเลขแล้ว; ข้ามคำขอที่ถูกลบ; วันที่มีเลขอยู่แล้วจะต่อจากเลขล่าสุดของวันนั้น
// - อัปเดตตัวนับของแต่ละวันด้วย ($max) ให้การรับตัวอย่างใหม่วันเดียวกันไม่ได้เลขซ้ำ
// - dry-run เป็นค่าเริ่มต้น; ใส่ --commit เพื่อเขียนจริง; รันซ้ำได้ปลอดภัย
//
// Usage:
//   node scripts/backfill-lab-daily-run-no.js
//   node scripts/backfill-lab-daily-run-no.js --commit
'use strict';

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const mongoose = require('mongoose');
const Petition = require('../models/Petition');
const { LabReportCounter, planLabDailyRunNos } = require('../lib/labReportNumber');

const COMMIT = process.argv.includes('--commit');
const URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/LIS-DB';

async function main() {
  await mongoose.connect(URI);
  const petitions = await Petition.find({
    deletedAt: null,
    labDailyRunNo: { $in: [null, ''] },
    $or: [
      { labReceivedAt: { $ne: null } },
      { labelReceipts: { $elemMatch: { side: 'lab' } } },
      { receivedAt: { $ne: null }, labReceivedAt: null, qcReceivedAt: null },
    ],
  }).select('petitionNo labReceivedAt receivedAt labelReceipts').lean();

  // รับบางป้าย = เวลาที่ Lab รับป้ายแรก
  const firstLabReceipt = (p) => (p.labelReceipts || []).filter((r) => r.side === 'lab').map((r) => r.receivedAt).sort((a, b) => new Date(a) - new Date(b))[0];
  const rows = petitions
    .map((p) => ({ id: p._id, petitionNo: p.petitionNo, receivedAt: firstLabReceipt(p) || p.labReceivedAt || p.receivedAt }))
    .sort((a, b) => new Date(a.receivedAt) - new Date(b.receivedAt));

  const counters = {};
  for (const c of await LabReportCounter.find({ date: /^run-/ }).lean()) counters[c.date] = c.sequence;
  const plan = planLabDailyRunNos(rows, counters);

  console.log(`${COMMIT ? 'COMMIT' : 'DRY-RUN'}: ${plan.length} คำขอที่ Lab รับแล้วแต่ยังไม่มีเลขรัน`);
  plan.forEach(({ runNo }, i) => {
    const r = rows[i];
    console.log(`  ${new Date(r.receivedAt).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' })}  ${r.petitionNo} → ${runNo}`);
  });

  if (COMMIT && plan.length) {
    await Petition.bulkWrite(plan.map(({ id, runNo }) => ({
      updateOne: { filter: { _id: id, labDailyRunNo: { $in: [null, ''] } }, update: { $set: { labDailyRunNo: runNo } } },
    })));
    await LabReportCounter.bulkWrite(Object.entries(counters).map(([date, sequence]) => ({
      updateOne: { filter: { date }, update: { $max: { sequence } }, upsert: true },
    })));
    console.log('บันทึกแล้ว');
  }
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect();
  process.exit(1);
});
