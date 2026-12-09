const test = require('node:test');
const assert = require('node:assert/strict');
const router = require('./petitions');
const Petition = require('../models/Petition');
const User = require('../models/User');
const PetitionAuditLog = require('../models/PetitionAuditLog');

const QC = { _id: 'u-qc', email: 'qc@qc.test', name: 'QC Staff', roles: ['qc-staff'], status: 'active' };
const LAB = { _id: 'u-lab', email: 'lab@lab.test', name: 'Lab', employeeId: 'E9', roles: ['lab-analyze'], status: 'active' };
const PROD = { _id: 'u-prod', email: 'prod@x.test', name: 'Prod', roles: ['production'], status: 'active' };

function handle(path) {
  return router.stack.find((e) => e.route && e.route.path === path && e.route.methods.post).route.stack[0].handle;
}

async function call(path, doc, user, body) {
  const orig = [Petition.findById, User.findOne, PetitionAuditLog.create];
  Petition.findById = async () => doc;
  User.findOne = () => ({ lean: async () => user });
  PetitionAuditLog.create = async () => ({});
  doc.save = async () => doc;
  const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  try {
    await handle(path)({ body, params: { id: 'p1' }, query: {}, headers: { 'x-lis-user': user.email }, get: (n) => (String(n).toLowerCase() === 'x-lis-user' ? user.email : undefined) }, res);
  } finally {
    [Petition.findById, User.findOne, PetitionAuditLog.create] = orig;
  }
  return res;
}

// ใบ A (P417) seq 1, ใบ B (P418) seq 2 — รับป้าย QC แล้วทั้งคู่
function makeDoc(overrides = {}) {
  return new Petition({
    petitionNo: 'QA-QC-GUARD', status: 'inProgress', routeTargets: ['qc'],
    submittedBy: { name: 'ผู้ขอ', department: 'ผลิต 01' },
    qcReceivedAt: new Date(),
    sampleLabelNumbers: { year: 2569, groups: [{ key: 'A|', qc: 'P417' }, { key: 'B|', qc: 'P418' }] },
    items: [
      { seq: 1, batchNo: 'A', sampleName: 'x', sendToQc: true, sendToLab: false },
      { seq: 2, batchNo: 'B', sampleName: 'y', sendToQc: true, sendToLab: false },
    ],
    ...overrides,
  });
}

test('ผู้ไม่มีสิทธิ์ฝั่ง QC บันทึกผล QC ไม่ได้ (403)', async () => {
  for (const user of [LAB, PROD]) {
    assert.equal((await call('/:id/qc-slip-complete', makeDoc(), user, { key: 'A|' })).statusCode, 403);
    assert.equal((await call('/:id/complete', makeDoc(), user, { side: 'qc' })).statusCode, 403);
  }
});

test('ผู้ไม่มีสิทธิ์ฝั่ง Lab บันทึกผล Lab ไม่ได้ (403)', async () => {
  const doc = () => makeDoc({ routeTargets: ['lab'], assignedTo: { employeeId: 'E1', name: 'Other' } });
  for (const user of [QC, PROD, LAB]) {
    assert.equal((await call('/:id/lab-slip-complete', doc(), user, { slip: 'L1/69', itemSeqs: [1] })).statusCode, 403);
    assert.equal((await call('/:id/complete', doc(), user, { side: 'lab' })).statusCode, 403);
  }
});

test('หลายใบนำส่ง: /complete qc ปิดไม่ได้ถ้ายังมีใบที่ไม่บันทึก', async () => {
  const doc = makeDoc({ qcCompletedSlips: [{ key: 'A|', slip: 'P417/69', itemSeqs: [1], completedAt: new Date() }] });
  let res = await call('/:id/complete', doc, QC, { side: 'qc' });
  assert.equal(res.statusCode, 409, JSON.stringify(res.body));
  assert.match(res.body.error.message, /P418/);
  assert.equal(doc.qcCompletedAt, undefined);
  // UI flow ใบสุดท้าย: slip-complete แล้ว /complete
  res = await call('/:id/qc-slip-complete', doc, QC, { key: 'B|' });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  res = await call('/:id/complete', doc, QC, { side: 'qc' });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.ok(doc.qcCompletedAt);
});

test('ใบเดียว และงานส่งกลับแก้ ปิดด้วย /complete ได้เหมือนเดิม', async () => {
  const single = makeDoc({ sampleLabelNumbers: { year: 2569, groups: [{ key: 'A|', qc: 'P417' }] }, items: [{ seq: 1, batchNo: 'A', sampleName: 'x', sendToQc: true, sendToLab: false }] });
  let res = await call('/:id/complete', single, QC, { side: 'qc' });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  const returned = makeDoc({ qcReturnNote: 'แก้ค่า' });
  res = await call('/:id/complete', returned, QC, { side: 'qc', redoExplanation: 'ทำใหม่' });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
});
