// ปิดงาน assign (substanceAssignments) ที่ค้าง ทั้งที่ใบนำส่ง L ที่ผูกอยู่บันทึกผลรายใบแล้ว (labCompletedSlips)
// เคส P-2612-0018: ใบบันทึกก่อนมีการปิดงานรายใบ → /complete ไม่เคยครบ คำร้องค้าง
// ค่าเริ่มต้นเป็น dry-run; ใส่ --commit เพื่อเขียนจริง (สำรองเอกสารเดิมเป็น JSON ก่อนเขียน)
// งานที่ปิดใช้ completedAt/By ของใบนั้น; ถ้าทุกงานปิดครบ ตั้ง labCompletedAt และ status success ตามเงื่อนไขเดิม
'use strict';

const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const mongoose = require('mongoose');
const Petition = require('../models/Petition');
const PetitionAuditLog = require('../models/PetitionAuditLog');
const { slipAssignmentEntries } = require('../lib/assignmentStart');
const { isPetitionComplete } = require('../lib/petitionStatusLog');

const COMMIT = process.argv.includes('--commit');
const URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/LIS-DB';
const REASON = 'ปิดงาน assign ของใบนำส่งที่บันทึกผลรายใบแล้ว';

function staleEntries(doc) {
  const out = [];
  for (const slip of doc.labCompletedSlips || []) {
    const items = (doc.items || []).filter((it) => (slip.itemSeqs || []).map(Number).includes(Number(it.seq)));
    for (const entry of slipAssignmentEntries(doc, items, slip.slip)) {
      if (!entry.completedAt && !out.some((o) => o.entry === entry)) out.push({ entry, slip });
    }
  }
  return out;
}

async function main() {
  await mongoose.connect(URI);
  const docs = await Petition.find({
    status: { $nin: ['approved', 'rejected'] },
    deletedAt: null,
    'labCompletedSlips.0': { $exists: true },
    substanceAssignments: { $elemMatch: { completedAt: null } },
  });
  const backup = [];
  let changed = 0;
  for (const doc of docs) {
    const stale = staleEntries(doc);
    if (!stale.length) continue;
    changed += 1;
    const sampleIds = [...new Set(stale.flatMap(({ slip }) => (doc.items || [])
      .filter((it) => (slip.itemSeqs || []).map(Number).includes(Number(it.seq))).map((it) => it.sampleId).filter(Boolean)))];
    const before = doc.toObject();
    stale.forEach(({ entry, slip }) => { entry.completedAt = slip.completedAt || new Date(); entry.completedBy = slip.completedBy || 'system'; });
    doc.markModified('substanceAssignments');
    const allDone = (doc.substanceAssignments || []).every((e) => e.completedAt);
    const now = new Date();
    if (allDone && !doc.labCompletedAt) { doc.labCompletedAt = now; doc.labCompletedBy = 'system'; }
    const toSuccess = allDone && isPetitionComplete(doc) && doc.status !== 'success';
    if (toSuccess) { doc.status = 'success'; if (!doc.completedAt) doc.completedAt = now; }
    console.log(`${doc.petitionNo} · sampleId ${sampleIds.join(', ') || '-'} · ปิด ${stale.length} งาน (${stale.map(({ entry, slip }) => `${entry.name} ${slip.slip}`).join(', ')})`
      + ` · labCompletedAt ${allDone ? 'ตั้ง' : 'ยังไม่ครบ'}${toSuccess ? ' · status success' : ''}`);
    if (COMMIT) {
      backup.push(before);
      await doc.save();
      await PetitionAuditLog.create({
        petitionId: doc._id, petitionNo: doc.petitionNo, event: 'updated', toStatus: doc.status, actor: 'system',
        note: `${REASON} (${stale.length} งาน)`, metadata: { side: 'lab', kind: 'slipAssignmentBackfill', groupKeys: stale.map(({ entry }) => entry.groupKey) },
      });
    }
  }
  if (COMMIT && backup.length) {
    const file = path.join(__dirname, `backup-slip-assignments-${Date.now()}.json`);
    fs.writeFileSync(file, JSON.stringify(backup, null, 2));
    console.log('สำรองไว้ที่ ' + file);
  }
  console.log(`คำร้องที่ต้องแก้: ${changed}`);
  console.log(COMMIT ? 'เขียนข้อมูลแล้ว' : 'DRY-RUN — ยังไม่เขียนข้อมูล (ใส่ --commit เพื่อเขียน)');
  await mongoose.disconnect();
}

main().catch(async (error) => {
  console.error(error);
  await mongoose.disconnect().catch(() => undefined);
  process.exit(1);
});
