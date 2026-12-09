const test = require('node:test');
const assert = require('node:assert/strict');
const { assignSampleLabelGroups, withSampleLabelGroups, assignMissingSampleLabelNumbers, sampleLabelGroupKey, planLabelDelivery, sideLabelGroups } = require('./sampleLabelNumber');
const { batchResults, deliveryLabels } = require('./productionCallback');
const { plan } = require('../scripts/split-sample-label-groups-by-note');

const suffix = ' | Item: RS-CMZ12-PPN27 | MF: MF26120024 | Priority: normal';
const row = (seq, side, note, extra = {}) => ({
  seq, sampleName: 'CMZ+PPN', batchNo: '26S-CMZ12+PPN27-015', sendToQc: side === 'qc', sendToLab: side === 'lab',
  note: `(ถังผสม 3,000 ลิตร)(${note})${suffix}`, lineRef: `L${seq}`, ...extra,
});
const fourRows = () => [row(1, 'qc', 'ตัวอย่างบน'), row(2, 'lab', 'ตัวอย่างบน'), row(3, 'qc', 'ตัวอย่างล่าง'), row(4, 'lab', 'ตัวอย่างล่าง')];
const counter = () => { const c = {}; return async (side) => { c[side] = (c[side] || 0) + 1; return c[side] + (side === 'qc' ? 400 : 200); }; };

test('หมายเหตุต่างกันใน batch + ส่วนเดียวกัน = คนละชุด; QC/Lab หมายเหตุเดียวกันอยู่ชุดเดียวกัน', () => {
  const items = assignSampleLabelGroups(fourRows());
  assert.deepEqual(items.map((it) => it.labelGroup), ['1', '1', '2', '2']);
  assert.deepEqual([...new Set(items.map(sampleLabelGroupKey))], ['26S-CMZ12+PPN27-015||#1', '26S-CMZ12+PPN27-015||#2']);
});

test('หมายเหตุเหมือนกันทั้งหมด = key เดิม (QC 100 + QC 500 + Lab ยังเป็นใบเดียว)', () => {
  const items = assignSampleLabelGroups([row(1, 'qc', 'x'), row(2, 'qc', 'x'), row(3, 'lab', 'x')]);
  assert.ok(items.every((it) => it.labelGroup === undefined));
  assert.equal(sampleLabelGroupKey(items[0]), '26S-CMZ12+PPN27-015|');
});

test('ของใหม่: ออกเลข P/L แยกใบ (2 P + 2 L)', async () => {
  const items = withSampleLabelGroups(fourRows());
  const numbers = await assignMissingSampleLabelNumbers({ submittedBy: { department: 'Production' }, routeTargets: ['qc', 'lab'], items }, { nextSequence: counter() });
  assert.deepEqual(numbers.groups, [
    { key: '26S-CMZ12+PPN27-015||#1', qc: 'P401', lab: 'L201' },
    { key: '26S-CMZ12+PPN27-015||#2', qc: 'P402', lab: 'L202' },
  ]);
});

test('ของเก่าที่ออกเลขแล้วแต่ยังไม่แยก: แก้รายการไม่เปลี่ยน key (ไม่ออกเลขใหม่)', () => {
  const before = { items: fourRows(), sampleLabelNumbers: { year: 2569, groups: [{ key: '26S-CMZ12+PPN27-015|', qc: 'P371', lab: 'L179' }] } };
  const items = withSampleLabelGroups(fourRows(), before);
  assert.ok(items.every((it) => !it.labelGroup));
});

test('callback: delivery_labels และ batch_results แยกตามชุด พร้อมหมายเหตุ/line_refs', () => {
  const items = assignSampleLabelGroups(fourRows());
  const petition = {
    status: 'inProgress', routeTargets: ['qc', 'lab'], submittedBy: { department: 'Production' }, items,
    sampleLabelNumbers: { year: 2569, groups: [{ key: '26S-CMZ12+PPN27-015||#1', qc: 'P401', lab: 'L201' }, { key: '26S-CMZ12+PPN27-015||#2', qc: 'P402', lab: 'L202' }] },
  };
  const labels = deliveryLabels(petition);
  assert.equal(labels.length, 2);
  assert.deepEqual(labels.map((l) => [l.qc, l.lab, l.note, l.line_refs]), [
    ['P401/69', 'L201/69', '(ถังผสม 3,000 ลิตร)(ตัวอย่างบน)', ['L1', 'L2']],
    ['P402/69', 'L202/69', '(ถังผสม 3,000 ลิตร)(ตัวอย่างล่าง)', ['L3', 'L4']],
  ]);
  const sgId = 'sg';
  const qc = [
    { itemSeq: 1, parameterId: sgId, values: { 'ค่า ถพ.': '1.050' } },
    { itemSeq: 3, parameterId: sgId, values: { 'ค่า ถพ.': '1.080' } },
  ];
  const rows = batchResults(petition, qc, new Set([sgId]));
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((r) => [r.label_group, r.line_refs]), [['1', ['L1', 'L2']], ['2', ['L3', 'L4']]]);
});

test('สคริปต์ย้ายข้อมูล: แยก key โดยใช้เลขเดิม + คัดลอกการส่ง/รับ', () => {
  const doc = {
    petitionNo: 'P-2612-0009', status: 'inProgress', items: fourRows(),
    sampleLabelNumbers: { year: 2569, groups: [{ key: '26S-CMZ12+PPN27-015|', qc: 'P371', lab: 'L179' }] },
    labelReceipts: [{ key: '26S-CMZ12+PPN27-015|', side: 'qc' }],
    labelDeliveries: [{ key: '26S-CMZ12+PPN27-015|' }],
    qcCompletedSlips: [{ key: '26S-CMZ12+PPN27-015|', slip: 'P371/69', itemSeqs: [1, 3] }],
  };
  const { set } = plan(doc);
  assert.deepEqual(set['sampleLabelNumbers.groups'].map((g) => [g.key, g.qc, g.lab]), [
    ['26S-CMZ12+PPN27-015|', 'P371', 'L179'],
    ['26S-CMZ12+PPN27-015||#1', 'P371', 'L179'],
    ['26S-CMZ12+PPN27-015||#2', 'P371', 'L179'],
  ]);
  assert.equal(set.labelReceipts.filter((r) => r.side === 'qc').length, 3);
  assert.deepEqual(set.qcCompletedSlips.map((s) => [s.key, s.itemSeqs]), [['26S-CMZ12+PPN27-015||#1', [1]], ['26S-CMZ12+PPN27-015||#2', [3]]]);
  const after = { ...doc, ...set, sampleLabelNumbers: { year: 2569, groups: set['sampleLabelNumbers.groups'] } };
  // เลขเดิมเลขเดียว แต่บันทึก/รับแยกได้ 2 ชุด
  assert.deepEqual(sideLabelGroups(after, 'lab').map((g) => [g.key, g.label]), [['26S-CMZ12+PPN27-015||#1', 'L179/69'], ['26S-CMZ12+PPN27-015||#2', 'L179/69']]);
  // ปิดแล้ว/แยกแล้ว ไม่แตะ
  assert.equal(plan({ ...doc, status: 'approved' }), null);
  assert.equal(plan({ ...doc, items: assignSampleLabelGroups(fourRows()) }), null);
});

test('สแกนเลขใบนำส่งเดิมที่แชร์กัน → ส่งทุกชุดของเลขนั้นที่ค้าง', () => {
  const items = assignSampleLabelGroups([...fourRows(), { seq: 5, sampleName: 'X', batchNo: 'B2', sendToQc: true, sendToLab: false }]);
  const petition = {
    status: 'deliveringQC', routeTargets: ['qc', 'lab'], submittedBy: { department: 'Production' }, items,
    sampleLabelNumbers: { year: 2569, groups: [
      { key: '26S-CMZ12+PPN27-015||#1', qc: 'P371', lab: 'L179' }, { key: '26S-CMZ12+PPN27-015||#2', qc: 'P371', lab: 'L179' }, { key: 'B2|', qc: 'P372' },
    ] },
  };
  const p = planLabelDelivery(petition, { label: 'L179/69' });
  assert.deepEqual(p.keys, ['26S-CMZ12+PPN27-015||#1', '26S-CMZ12+PPN27-015||#2']);
});

test('ส่งทีละใบ: sampleSentAt ถูกตั้งตอน Lab รับครบ ใบที่ยังไม่ส่งยังสแกนส่งได้ (P-2612-0031 P410)', () => {
  const items = assignSampleLabelGroups([
    { seq: 1, sampleName: 'X', batchNo: 'B-154', sendToQc: true, sendToLab: true },
    { seq: 2, sampleName: 'X', batchNo: 'B-155', sendToQc: true, sendToLab: false },
  ]);
  const petition = {
    status: 'sampleSent', sampleSentAt: new Date(), routeTargets: [], submittedBy: { department: 'Production' }, items,
    sampleLabelNumbers: { year: 2569, groups: [{ key: 'B-154|', qc: 'P409', lab: 'L202' }, { key: 'B-155|', qc: 'P410' }] },
    labelDeliveries: [{ key: 'B-154|', sentAt: new Date() }],
  };
  const p = planLabelDelivery(petition, { label: 'P410/69' });
  assert.deepEqual(p.keys, ['B-155|']);
  assert.equal(p.complete, true);
  assert.equal(planLabelDelivery({ ...petition, labelDeliveries: [] }), null);
});
