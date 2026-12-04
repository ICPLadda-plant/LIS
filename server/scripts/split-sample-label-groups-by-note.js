// แยกชุดตัวอย่างของคำขอเก่าที่ผู้ใช้ไม่เลือก "ส่วน" แต่เขียนบน/ล่างในหมายเหตุ (เช่น P-2612-0009, P-2612-0023)
// ให้บันทึกผลแยกกันได้ โดยใช้เลขใบนำส่ง P/L เดิม (ไม่ออกเลขใหม่):
//   - items[].labelGroup = ลำดับหมายเหตุใน batch + ส่วนเดียวกัน (assignSampleLabelGroups)
//   - sampleLabelNumbers.groups: เพิ่มกลุ่ม key ใหม่ (BATCH||#1, BATCH||#2) ที่ qc/lab = เลขเดิม, กลุ่ม key เดิมเก็บไว้
//   - labelReceipts / labelDeliveries ของ key เดิม → คัดลอกไปทุก key ใหม่ (ส่ง/รับแล้วยังถือว่าส่ง/รับแล้ว)
//   - qcCompletedSlips / finalResultSets ที่อ้าง key เดิม → แยกตาม itemSeqs ของแต่ละ key ใหม่
// เฉพาะคำขอที่ยังไม่ปิด (ไม่ใช่ approved/rejected/cancelled) และไม่มี additionalSampleRequests
//
// dry-run เป็นค่าเริ่มต้น (อ่านอย่างเดียว + เขียน backup JSON). --apply = เขียนจริง (version guard __v + audit log)
// Usage: node scripts/split-sample-label-groups-by-note.js [--apply] [--petition P-2612-0009] [--backup-dir <dir>]
'use strict';

const path = require('path');
const fs = require('fs');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const mongoose = require('mongoose');
const { assignSampleLabelGroups, sampleLabelGroupKey } = require('../lib/sampleLabelNumber');

const APPLY = process.argv.includes('--apply');
const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; };
const ONLY = arg('--petition');
const BACKUP_DIR = arg('--backup-dir') || __dirname;
const CLOSED = ['approved', 'rejected', 'cancelled'];

// คืนแผนการแก้ หรือ null ถ้าคำขอนี้ไม่ต้องแยก
function plan(doc) {
  if (CLOSED.includes(doc.status) || doc.deletedAt) return null;
  if ((doc.items || []).some((item) => item.labelGroup)) return null;
  const groups = doc.sampleLabelNumbers?.groups || [];
  if (!groups.length) return null;
  const items = assignSampleLabelGroups(doc.items || []);
  const split = items.filter((item) => item.labelGroup);
  if (!split.length) return { skip: 'หมายเหตุเหมือนกัน ไม่ต้องแยก' };
  if ((doc.additionalSampleRequests || []).length) return { skip: 'มีรอบตัวอย่างเพิ่ม — แยกเองไม่ได้' };
  const oldKeyOf = (item) => sampleLabelGroupKey({ batchNo: item.batchNo, part: item.part });
  const newKeys = new Map(); // oldKey -> [{ key, itemSeqs }]
  for (const item of split) {
    const oldKey = oldKeyOf(item);
    const key = sampleLabelGroupKey(item);
    if (!newKeys.has(oldKey)) newKeys.set(oldKey, []);
    let entry = newKeys.get(oldKey).find((e) => e.key === key);
    if (!entry) newKeys.get(oldKey).push(entry = { key, itemSeqs: [] });
    entry.itemSeqs.push(Number(item.seq));
  }
  const nextGroups = [...groups];
  for (const [oldKey, list] of newKeys) {
    const old = groups.find((g) => g.key === oldKey);
    if (!old) return { skip: `ไม่พบเลขใบนำส่งของกลุ่ม ${oldKey}` };
    for (const { key } of list) {
      if (nextGroups.some((g) => g.key === key)) continue;
      const group = { key };
      if (old.qc) group.qc = old.qc;
      if (old.lab) group.lab = old.lab;
      nextGroups.push(group);
    }
  }
  const fanOut = (entries) => (entries || []).flatMap((entry) => {
    const list = newKeys.get(entry.key);
    return list ? [entry, ...list.map(({ key }) => ({ ...entry, key }))] : [entry];
  });
  // ใบที่บันทึก/ออกผลแล้วแบบรวม: แยกเป็นใบละ key ใหม่ตาม itemSeqs
  const splitSlips = (entries) => (entries || []).flatMap((entry) => {
    const list = newKeys.get(entry.key);
    if (!list) return [entry];
    return list.map(({ key, itemSeqs }) => ({ ...entry, key, itemSeqs: (entry.itemSeqs || []).map(Number).filter((seq) => itemSeqs.includes(seq)) }))
      .filter((e) => e.itemSeqs.length);
  });
  const set = {
    items,
    'sampleLabelNumbers.groups': nextGroups,
    labelReceipts: fanOut(doc.labelReceipts),
    labelDeliveries: fanOut(doc.labelDeliveries),
  };
  if ((doc.qcCompletedSlips || []).length) set.qcCompletedSlips = splitSlips(doc.qcCompletedSlips);
  if ((doc.finalResultSets || []).length) set.finalResultSets = splitSlips(doc.finalResultSets);
  return { set, newKeys: [...newKeys].map(([oldKey, list]) => ({ oldKey, groups: list })) };
}

async function main() {
  await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/LIS-DB');
  const petitions = mongoose.connection.db.collection('petitions');
  const query = { deletedAt: null, status: { $nin: CLOSED }, 'sampleLabelNumbers.groups.0': { $exists: true } };
  if (ONLY) query.petitionNo = ONLY;
  const docs = await petitions.find(query).toArray();
  const plans = docs.map((doc) => ({ doc, plan: plan(doc) })).filter((p) => p.plan);
  const todo = plans.filter((p) => p.plan.set);
  for (const { doc, plan: p } of plans) {
    if (p.skip) { console.log(`SKIP ${doc.petitionNo}: ${p.skip}`); continue; }
    console.log(`${doc.petitionNo} (${doc.status})`);
    for (const { oldKey, groups } of p.newKeys) {
      const old = doc.sampleLabelNumbers.groups.find((g) => g.key === oldKey);
      for (const g of groups) {
        const note = String(doc.items.find((it) => Number(it.seq) === g.itemSeqs[0])?.note || '').split(' | ')[0];
        console.log(`  ${oldKey} → ${g.key}  รายการ ${g.itemSeqs.join(',')}  เลขเดิม ${[old.qc, old.lab].filter(Boolean).join('/')}  หมายเหตุ ${note}`);
      }
    }
  }
  if (!todo.length) { console.log('ไม่มีคำขอที่ต้องแยก'); await mongoose.disconnect(); return; }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backup = path.join(BACKUP_DIR, `backup-split-label-groups-${stamp}.json`);
  fs.writeFileSync(backup, JSON.stringify(todo.map((p) => p.doc), null, 2));
  console.log(`backup: ${backup}`);
  if (!APPLY) { console.log('dry-run — ไม่ได้เขียนข้อมูล (ใส่ --apply เพื่อเขียนจริง)'); await mongoose.disconnect(); return; }
  const audits = mongoose.connection.db.collection('petitionauditlogs');
  for (const { doc, plan: p } of todo) {
    const res = await petitions.updateOne({ _id: doc._id, __v: doc.__v }, { $set: p.set, $inc: { __v: 1 } });
    if (res.modifiedCount !== 1) { console.log(`FAIL ${doc.petitionNo}: เอกสารเปลี่ยนระหว่างรัน — ข้าม`); continue; }
    await audits.insertOne({
      petitionId: doc._id, petitionNo: doc.petitionNo, event: 'updated', fromStatus: doc.status, toStatus: doc.status,
      actor: 'system', note: 'แยกชุดตัวอย่างตามหมายเหตุ (บน/ล่าง) ใช้เลขใบนำส่งเดิม',
      metadata: { type: 'splitLabelGroupsByNote', newKeys: p.newKeys }, createdAt: new Date(), updatedAt: new Date(),
    });
    console.log(`OK ${doc.petitionNo}`);
  }
  await mongoose.disconnect();
}

if (require.main === module) main().catch((err) => { console.error(err); process.exit(1); });
module.exports = { plan };
