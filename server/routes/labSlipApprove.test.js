const test = require('node:test');
const assert = require('node:assert/strict');
const router = require('./petitions');
const approvals = require('./approvals');
const Petition = require('../models/Petition');
const User = require('../models/User');
const LabFreeAssign = require('../models/LabFreeAssign');
const PetitionAuditLog = require('../models/PetitionAuditLog');
const labSlipAbnormal = require('../lib/labSlipAbnormal');
const labReportNumber = require('../lib/labReportNumber');
const { batchResults } = require('../lib/productionCallback');

const LAB_HEAD = { _id: 'u-head', email: 'head@lab.test', name: 'Lab Head', roles: ['lab-head'], status: 'active' };
const ADMIN = { _id: 'u-admin', email: 'admin@qc.test', name: 'QC Admin', roles: ['admin'], status: 'active' };

function handle(r, path) {
  return r.stack.find((e) => e.route && e.route.path === path && e.route.methods.post).route.stack[0].handle;
}

async function call(r, path, doc, user, body, abnormal = false) {
  const orig = [Petition.findById, User.findOne, LabFreeAssign.findOne, PetitionAuditLog.create, labSlipAbnormal.isLabSlipAbnormal, labReportNumber.nextLabReportNos];
  Petition.findById = async () => doc;
  User.findOne = () => ({ lean: async () => user });
  LabFreeAssign.findOne = () => ({ lean: async () => null });
  PetitionAuditLog.create = async () => ({});
  labSlipAbnormal.isLabSlipAbnormal = async () => abnormal;
  doc.save = async () => doc;
  const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  try {
    await handle(r, path)({ body, params: { id: 'p1' }, query: {}, headers: { 'x-lis-user': user.email }, get: (n) => (String(n).toLowerCase() === 'x-lis-user' ? user.email : undefined) }, res);
  } finally {
    [Petition.findById, User.findOne, LabFreeAssign.findOne, PetitionAuditLog.create, labSlipAbnormal.isLabSlipAbnormal, labReportNumber.nextLabReportNos] = orig;
  }
  return res;
}

// ใบ A (P417 + L207) seq 1 QC, seq 2 Lab; ใบ B (P418 + L208) seq 3 QC, seq 4 Lab
function makeDoc(overrides = {}) {
  return new Petition({
    petitionNo: 'QA-SLIP-APPROVE', status: 'inProgress', routeTargets: ['qc', 'lab'],
    submittedBy: { name: 'ผู้ขอ', department: 'ผลิต 01' },
    sampleLabelNumbers: { year: 2569, groups: [{ key: 'A|', qc: 'P417', lab: 'L207' }, { key: 'B|', qc: 'P418', lab: 'L208' }] },
    items: [
      { seq: 1, batchNo: 'A', sampleName: 'x', sendToQc: true, sendToLab: false, labReportNo: 'R1' },
      { seq: 2, batchNo: 'A', sampleName: 'x', sendToQc: false, sendToLab: true, labReportNo: 'R2' },
      { seq: 3, batchNo: 'B', sampleName: 'y', sendToQc: true, sendToLab: false, labReportNo: 'R3' },
      { seq: 4, batchNo: 'B', sampleName: 'y', sendToQc: false, sendToLab: true, labReportNo: 'R4' },
    ],
    labCompletedSlips: [
      { slip: 'L207/69', itemSeqs: [2], completedAt: new Date(), completedBy: 'Analyst A' },
      { slip: 'L208/69', itemSeqs: [4], completedAt: new Date(), completedBy: 'Analyst B' },
    ],
    ...overrides,
  });
}

test('ใบ A อนุมัติแล้วไปหน้าอนุมัติ QC ได้โดยไม่รอใบ B', async () => {
  const doc = makeDoc({ qcCompletedSlips: [{ key: 'A|', slip: 'P417/69', itemSeqs: [1], completedAt: new Date(), completedBy: 'Q' }] });
  let res = await call(router, '/:id/lab-slip-approve', doc, LAB_HEAD, { slip: 'L207/69' });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(doc.labApprovedAt, undefined); // ใบ B ยังไม่อนุมัติ — คำขอยังไม่จบงาน Lab
  res = await call(approvals, '/petitions/:id/items', doc, ADMIN, { side: 'lab', decision: 'approve', setKey: 'A|', items: [{ seq: 2 }] });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  res = await call(approvals, '/petitions/:id/items', doc, ADMIN, { side: 'qc', decision: 'approve', setKey: 'A|', items: [{ seq: 1 }] });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.deepEqual(doc.finalResultSets.map((s) => s.key), ['A|']);
  const rows = batchResults(doc);
  assert.equal(rows.find((r) => r.batch_no === 'A').slip_status, 'final');
  assert.equal(rows.find((r) => r.batch_no === 'B').slip_status, 'analyzing');
  // ใบ B อนุมัติ = ครบทุกใบ L → งาน Lab ของคำขอจบ
  res = await call(router, '/:id/lab-slip-approve', doc, LAB_HEAD, { slip: 'L208/69' });
  assert.equal(res.statusCode, 200);
  assert.ok(doc.labApprovedAt);
});

test('ผลผิดปกติ: ต้องเลือกเอง — อนุมัติตามค่าแล้ว QC เห็นเครื่องหมายผิดปกติ', async () => {
  const doc = makeDoc();
  let res = await call(router, '/:id/lab-slip-approve', doc, LAB_HEAD, { slip: 'L207/69' }, true);
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.error.code, 'LAB_ABNORMAL_DECISION_REQUIRED');
  assert.equal(doc.labCompletedSlips[0].approvedAt, undefined);
  res = await call(router, '/:id/lab-slip-approve', doc, LAB_HEAD, { slip: 'L207/69', confirmAbnormal: true, note: 'ยืนยันค่า' }, true);
  assert.equal(res.statusCode, 200);
  const slip = doc.labCompletedSlips.find((s) => s.slip === 'L207/69');
  assert.ok(slip.approvedAt);
  assert.equal(slip.abnormal, true);
  assert.equal(batchResults(doc).find((r) => r.batch_no === 'A').lab_abnormal, true);
  // อนุมัติตามค่า ≠ ผ่าน: QC ยังต้องตัดสินที่หน้าอนุมัติ QC
  assert.equal((doc.itemApprovals || []).length, 0);
});

test('ผลผิดปกติ: ตรวจซ้ำ กลับไปผู้วิเคราะห์เฉพาะใบนั้น', async () => {
  const doc = makeDoc();
  let res = await call(router, '/:id/lab-slip-approve', doc, LAB_HEAD, { slip: 'L207/69', decision: 'recheck' }, true);
  assert.equal(res.statusCode, 400); // ต้องมีเหตุผล
  res = await call(router, '/:id/lab-slip-approve', doc, LAB_HEAD, { slip: 'L207/69', decision: 'recheck', note: 'ค่าสูงผิดปกติ' }, true);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(doc.labCompletedSlips.map((s) => s.slip), ['L208/69']);
  // อนุมัติใบที่ตรวจซ้ำไม่ได้จนกว่าผู้วิเคราะห์บันทึกใหม่
  res = await call(router, '/:id/lab-slip-approve', doc, LAB_HEAD, { slip: 'L207/69' });
  assert.equal(res.statusCode, 400);
});

test('R&D (ไม่มีเส้น QC): ใบ L อนุมัติครบ = งาน Lab จบ ไม่ต้องรอ QC', async () => {
  const doc = makeDoc({
    routeTargets: ['lab'], submittedBy: { name: 'นักวิจัย', department: 'R&D' },
    sampleLabelNumbers: { year: 2569, groups: [{ key: 'A|', lab: 'L207' }] },
    items: [{ seq: 1, batchNo: 'A', sampleName: 'x', sendToQc: false, sendToLab: true, labReportNo: 'R1' }],
    labCompletedSlips: [{ slip: 'L207/69', itemSeqs: [1], completedAt: new Date(), completedBy: 'Analyst A' }],
  });
  const res = await call(router, '/:id/lab-slip-approve', doc, LAB_HEAD, { slip: 'L207/69' });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.ok(doc.labApprovedAt);
  assert.equal(doc.status, 'success');
});
