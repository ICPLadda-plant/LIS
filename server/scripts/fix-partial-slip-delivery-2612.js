// แก้คำร้องที่ถูกสแกนส่ง "ทั้งคำร้อง" ทั้งที่ของมาไม่ครบทุกใบนำส่ง (P-2612-0005, P-2612-0006)
// ให้กลับเป็น state เดียวกับการส่ง/รับทีละใบนำส่งตามปกติ:
//   - status deliveringQC, ไม่มี sampleSentAt (คำร้องยังส่งไม่ครบ)
//   - labelDeliveries = ใบที่ส่งมาแล้ว (sentAt = เวลาสแกนส่งเดิม)
//   - labelReceipts ฝั่ง QC เหลือเฉพาะใบที่ส่งมาแล้ว
//   - unset qcReceivedAt/qcReceivedBy/receivedAt/receivedBy (ตั้งใหม่เองเมื่อ QC รับใบสุดท้ายครบ)
//   - คง assignedTo, labrequests, ผล QC เดิม
// พอของมาจริง: สแกนส่งใบนั้น (/deliver รายใบ) → QC/Lab รับตาม flow ปกติ
//
// dry-run เป็นค่าเริ่มต้น (อ่านอย่างเดียว + เขียน backup JSON). --apply = เขียนจริง (version guard __v + audit log)
// Usage: node scripts/fix-partial-slip-delivery-2612.js [--apply] [--backup-dir <dir>]
'use strict';

const path = require('path');
const fs = require('fs');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const mongoose = require('mongoose');

const APPLY = process.argv.includes('--apply');
const dirFlag = process.argv.indexOf('--backup-dir');
const BACKUP_DIR = dirFlag > 0 ? process.argv[dirFlag + 1] : __dirname;

// ใบนำส่งที่ "ยังไม่มาส่ง" ตามที่ผู้ใช้ยืนยัน (group key = batch|ส่วน)
const TARGETS = [
  { id: '6b0e78bb06cb5db29603df97', petitionNo: 'P-2612-0005', notSentKeys: ['26S-ANF1.5+24D3.76-471|'], labels: 'P363/69 + L177/69' },
  { id: '6b0e793706cb5db29603e568', petitionNo: 'P-2612-0006', notSentKeys: ['26S-ANF1.5+24D3.76-B-121|'], labels: 'P365/69 + L178/69' },
];

function plan(doc, target) {
  const groups = doc.sampleLabelNumbers?.groups ?? [];
  const keys = groups.map((g) => g.key);
  for (const key of target.notSentKeys) if (!keys.includes(key)) throw new Error(`${doc.petitionNo}: ไม่พบ group ${key}`);
  if (doc.status !== 'inProgress' && doc.status !== 'pendingReview' && doc.status !== 'sampleSent') throw new Error(`${doc.petitionNo}: status ${doc.status} ไม่ตรงที่คาด`);
  if (doc.labReceivedAt || (doc.labelReceipts ?? []).some((r) => r.side === 'lab')) throw new Error(`${doc.petitionNo}: Lab รับแล้ว — หยุด`);
  if (doc.qcCompletedAt || doc.labCompletedAt) throw new Error(`${doc.petitionNo}: บันทึกผลแล้ว — หยุด`);
  if ((doc.labelDeliveries ?? []).length) throw new Error(`${doc.petitionNo}: มี labelDeliveries แล้ว — หยุด`);
  const sentAt = doc.sampleSentAt;
  const sentKeys = keys.filter((key) => !target.notSentKeys.includes(key));
  const set = {
    status: 'deliveringQC',
    labelDeliveries: sentKeys.map((key) => ({ key, sentAt, sentBy: 'system', deliveredBy: doc.deliveredBy?.name })),
    labelReceipts: (doc.labelReceipts ?? []).filter((r) => !target.notSentKeys.includes(r.key)),
  };
  const unset = { sampleSentAt: '', qcReceivedAt: '', qcReceivedBy: '', receivedAt: '', receivedBy: '' };
  return { set, unset, sentKeys };
}

function pick(doc) {
  const { status, sampleSentAt, qcReceivedAt, qcReceivedBy, receivedAt, receivedBy, labelReceipts, labelDeliveries, assignedTo, __v } = doc;
  return { status, sampleSentAt, qcReceivedAt, qcReceivedBy, receivedAt, receivedBy, labelReceipts, labelDeliveries, assignedTo: assignedTo?.name, __v };
}

async function main() {
  await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/LIS-DB');
  const db = mongoose.connection.db;
  const petitions = db.collection('petitions');
  const docs = await petitions.find({ _id: { $in: TARGETS.map((t) => new mongoose.Types.ObjectId(t.id)) } }).toArray();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backup = path.join(BACKUP_DIR, `backup-partial-slip-delivery-${stamp}.json`);
  fs.writeFileSync(backup, JSON.stringify(docs, null, 2));
  console.log(`backup: ${backup} (${docs.length} docs)`);
  console.log(APPLY ? '*** APPLY ***' : '--- DRY RUN (ไม่เขียน DB) ---');

  for (const target of TARGETS) {
    const doc = docs.find((d) => String(d._id) === target.id);
    if (!doc) throw new Error(`ไม่พบ ${target.petitionNo}`);
    const { set, unset, sentKeys } = plan(doc, target);
    const after = { ...pick(doc), ...set, __v: (doc.__v ?? 0) + 1 };
    for (const key of Object.keys(unset)) delete after[key];
    console.log(`\n== ${doc.petitionNo} (ยังไม่ส่ง: ${target.labels}; ส่งแล้ว: ${sentKeys.join(', ')})`);
    console.log('before:', JSON.stringify(pick(doc), null, 1));
    console.log('after :', JSON.stringify(after, null, 1));
    if (!APPLY) continue;
    const res = await petitions.updateOne(
      { _id: doc._id, __v: doc.__v, status: doc.status },
      { $set: set, $unset: unset, $inc: { __v: 1 } },
    );
    if (res.modifiedCount !== 1) throw new Error(`${doc.petitionNo}: เอกสารเปลี่ยนไปแล้ว (__v ไม่ตรง) — ไม่ได้แก้`);
    await db.collection('petitionauditlogs').insertOne({
      petitionId: doc._id,
      petitionNo: doc.petitionNo,
      event: 'statusChanged',
      fromStatus: doc.status,
      toStatus: 'deliveringQC',
      actor: 'system',
      note: `แก้ข้อมูล: สแกนส่งทั้งคำร้องแต่ใบนำส่ง ${target.labels} ยังไม่มาส่ง — กลับเป็นส่งทีละใบ (ส่งแล้ว ${sentKeys.length}/${sentKeys.length + target.notSentKeys.length} ใบ)`,
      metadata: { kind: 'dataFix', script: path.basename(__filename), notSentKeys: target.notSentKeys, sentKeys, backup: path.basename(backup), before: pick(doc) },
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    console.log('applied');
  }
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error('ERROR:', err.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
