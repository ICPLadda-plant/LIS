const test = require('node:test');
const assert = require('node:assert/strict');
const router = require('./approvals');
const Petition = require('../models/Petition');
const User = require('../models/User');
const PetitionAuditLog = require('../models/PetitionAuditLog');
const productionCallback = require('../lib/productionCallback');

function handler(path, method) {
  const layer = router.stack.find((entry) => entry.route && entry.route.path === path && entry.route.methods[method]);
  return layer.route.stack[0].handle;
}

function response() {
  return {
    statusCode: 200,
    body: undefined,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

const ADMIN = { _id: 'u-admin', email: 'admin@qc.test', name: 'QC Admin', roles: ['admin'], status: 'active' };

// คำร้อง 2 ชุดใบนำส่ง: ชุด A (P417 + L207) seq 1 QC, seq 2 Lab; ชุด B (P418 + L208) seq 3 QC, seq 4 Lab
function makeDoc(overrides = {}) {
  const doc = new Petition({
    petitionNo: 'QA-SLIPSET-1',
    status: 'inProgress',
    routeTargets: ['qc', 'lab'],
    submittedBy: { name: 'ผลิต', department: 'ผลิต 01' },
    sampleLabelNumbers: {
      year: 2569,
      groups: [{ key: 'A|', qc: 'P417', lab: 'L207' }, { key: 'B|', qc: 'P418', lab: 'L208' }],
    },
    items: [
      { seq: 1, batchNo: 'A', sampleName: 'x', sendToQc: true, sendToLab: false },
      { seq: 2, batchNo: 'A', sampleName: 'x', sendToQc: false, sendToLab: true },
      { seq: 3, batchNo: 'B', sampleName: 'y', sendToQc: true, sendToLab: false },
      { seq: 4, batchNo: 'B', sampleName: 'y', sendToQc: false, sendToLab: true },
    ],
    ...overrides,
  });
  return doc;
}

async function invoke(path, doc, body) {
  const originals = { findById: Petition.findById, userFindOne: User.findOne, audit: PetitionAuditLog.create, notify: productionCallback.notifyProductionBatches };
  Petition.findById = async () => doc;
  User.findOne = () => ({ lean: async () => ADMIN });
  PetitionAuditLog.create = async () => ({});
  doc.save = async () => doc;
  const res = response();
  try {
    await handler(path, 'post')({ body, params: { id: 'p1' }, query: {}, headers: {}, get: (name) => (String(name).toLowerCase() === 'x-lis-user' ? ADMIN.email : undefined) }, res);
  } finally {
    Petition.findById = originals.findById;
    User.findOne = originals.userFindOne;
    PetitionAuditLog.create = originals.audit;
  }
  return res;
}

test('multi-set petition requires setKey and rejects items from another set', async () => {
  const doc = makeDoc({ qcCompletedAt: new Date() });
  let res = await invoke('/petitions/:id/items', doc, { side: 'qc', decision: 'approve', items: [{ seq: 1 }] });
  assert.equal(res.statusCode, 400);
  assert.match(res.body.error.message, /เลือกชุดใบนำส่ง/);
  res = await invoke('/petitions/:id/items', doc, { side: 'qc', decision: 'approve', setKey: 'A|', items: [{ seq: 3 }] });
  assert.equal(res.statusCode, 400);
  assert.match(res.body.error.message, /ไม่อยู่ในชุดใบนำส่ง P417\/69, L207\/69/);
});

test('B3: L slip approved by Lab head can be approved before P result; set final waits for P', async () => {
  const doc = makeDoc({ labCompletedSlips: [{ slip: 'L207/69', itemSeqs: [2], completedAt: new Date(), completedBy: 'A', approvedAt: new Date(), approvedBy: 'H' }] });
  let res = await invoke('/petitions/:id/items', doc, { side: 'lab', decision: 'approve', setKey: 'A|', items: [{ seq: 2 }] });
  assert.equal(res.statusCode, 200);
  assert.equal(doc.itemApprovals.find((e) => e.seq === 2).status, 'approved');
  assert.equal((doc.finalResultSets || []).length, 0);
  // P ยังไม่บันทึกผล → อนุมัติฝั่ง QC ไม่ได้
  res = await invoke('/petitions/:id/items', doc, { side: 'qc', decision: 'approve', setKey: 'A|', items: [{ seq: 1 }] });
  assert.equal(res.statusCode, 409);
  // QC บันทึกใบ P417 แล้ว → อนุมัติ → ชุด A ออก Final Result แต่คำร้องยังไม่ปิด
  doc.qcCompletedSlips = [{ key: 'A|', slip: 'P417/69', itemSeqs: [1], completedAt: new Date(), completedBy: 'Q' }];
  res = await invoke('/petitions/:id/items', doc, { side: 'qc', decision: 'approve', setKey: 'A|', items: [{ seq: 1 }] });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(doc.finalResultSets.map((s) => s.key), ['A|']);
  assert.deepEqual([...doc.finalResultSets[0].labels], ['P417/69', 'L207/69']);
  assert.notEqual(doc.status, 'approved');
  // ชุดที่ออก Final แล้วตัดสินซ้ำไม่ได้
  res = await invoke('/petitions/:id/items', doc, { side: 'qc', decision: 'reject', setKey: 'A|', note: 'x', items: [{ seq: 1 }] });
  assert.equal(res.statusCode, 409);
});

test('last set final closes the petition as approved', async () => {
  const now = new Date();
  const doc = makeDoc({
    qcCompletedAt: now,
    labCompletedAt: now, labApprovedAt: now,
    itemApprovals: [{ seq: 1, side: 'qc', status: 'approved', conclusion: 'pass' }, { seq: 2, side: 'lab', status: 'approved', conclusion: 'pass' }],
    finalResultSets: [{ key: 'A|', labels: ['P417/69', 'L207/69'], itemSeqs: [1, 2], at: now, by: 'x', conclusion: 'pass' }],
  });
  let res = await invoke('/petitions/:id/items', doc, { side: 'qc', decision: 'approve', setKey: 'B|', items: [{ seq: 3 }] });
  assert.equal(res.statusCode, 200);
  assert.notEqual(doc.status, 'approved');
  res = await invoke('/petitions/:id/items', doc, { side: 'lab', decision: 'approve', setKey: 'B|', items: [{ seq: 4 }] });
  assert.equal(res.statusCode, 200);
  assert.equal(doc.status, 'approved');
  assert.deepEqual(doc.finalResultSets.map((s) => s.key), ['A|', 'B|']);
});

test('AC6: QC ปฏิเสธผล Lab = ค่าไม่ผ่าน ไม่ตีกลับ/ไม่ล้างผล Lab; callback ai_status=fail', async () => {
  const now = new Date();
  const doc = makeDoc({ qcCompletedAt: now, qcCompletedBy: 'Q', labCompletedAt: now, labCompletedBy: 'A', labApprovedAt: now, labApprovedBy: 'H' });
  const res = await invoke('/petitions/:id/items', doc, { side: 'lab', decision: 'reject', setKey: 'B|', note: 'ค่าเกิน', items: [{ seq: 4 }] });
  assert.equal(res.statusCode, 200);
  assert.ok(doc.labApprovedAt, 'ผล Lab ที่ออกแล้วต้องคงไว้');
  assert.ok(doc.labCompletedAt);
  assert.equal(doc.labReturnNote, undefined, 'ไม่เปิดงาน Lab ใหม่');
  assert.equal(doc.itemApprovals.find((e) => e.seq === 4 && e.side === 'lab').status, 'rejected');
  assert.ok(doc.qcCompletedAt, 'ฝั่ง QC ไม่ถูกส่งกลับ');
  const row = productionCallback.batchResults(doc.toObject()).find((r) => r.batch_no === 'B');
  assert.equal(row.ai_status, 'fail');
  // ชุด A ยังอนุมัติฝั่ง Lab ได้
  const ok = await invoke('/petitions/:id/items', doc, { side: 'lab', decision: 'approve', setKey: 'A|', items: [{ seq: 2 }] });
  assert.equal(ok.statusCode, 200);
});

test('rejecting a Lab set preserves a sibling slip already saved without a current label mapping', async () => {
  const now = new Date();
  const doc = makeDoc({
    labCompletedAt: now, labApprovedAt: now,
    labCompletedSlips: [{ slip: 'L207/69', itemSeqs: [2], completedAt: now, approvedAt: now }],
  });
  doc.sampleLabelNumbers.groups.find((group) => group.key === 'A|').lab = undefined;
  const res = await invoke('/petitions/:id/items', doc, { side: 'lab', decision: 'reject', setKey: 'B|', note: 'ค่าเกิน', items: [{ seq: 4 }] });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(doc.labCompletedSlips.map((s) => [s.slip, [...s.itemSeqs], Boolean(s.approvedAt)]), [['L207/69', [2], true]]);
});

test('legacy petition without label groups is a single set (no setKey needed)', async () => {
  const doc = makeDoc({ sampleLabelNumbers: undefined, qcCompletedAt: new Date() });
  const res = await invoke('/petitions/:id/items', doc, { side: 'qc', decision: 'approve', items: [{ seq: 1 }, { seq: 3 }] });
  assert.equal(res.statusCode, 200);
});

test('/final on the last set records it in finalResultSets before closing', async () => {
  const now = new Date();
  const doc = makeDoc({
    qcCompletedAt: now, labCompletedAt: now, labApprovedAt: now,
    itemApprovals: [1, 3].map((seq) => ({ seq, side: 'qc', status: 'approved', conclusion: 'pass' }))
      .concat([2, 4].map((seq) => ({ seq, side: 'lab', status: 'approved', conclusion: 'pass' }))),
    finalResultSets: [{ key: 'A|', labels: ['P417/69', 'L207/69'], itemSeqs: [1, 2], at: now, by: 'x', conclusion: 'pass' }],
  });
  const res = await invoke('/petitions/:id/final', doc, { setKey: 'B|' });
  assert.equal(res.statusCode, 200);
  assert.equal(doc.status, 'approved');
  assert.deepEqual(doc.finalResultSets.map((s) => s.key), ['A|', 'B|']);
});

test('clearing approvals (lab recheck/reject) reopens final sets so they can be approved again', async () => {
  const { clearSideApprovals } = require('../lib/itemApprovals');
  const now = new Date();
  const doc = makeDoc({
    labCompletedSlips: [{ slip: 'L207/69', itemSeqs: [2], completedAt: now, approvedAt: now }],
    qcCompletedSlips: [{ key: 'A|', slip: 'P417/69', itemSeqs: [1], completedAt: now }],
    itemApprovals: [{ seq: 1, side: 'qc', status: 'approved', conclusion: 'pass' }, { seq: 2, side: 'lab', status: 'approved', conclusion: 'pass' }],
    finalResultSets: [{ key: 'A|', labels: ['P417/69', 'L207/69'], itemSeqs: [1, 2], at: now, by: 'x', conclusion: 'pass' }],
  });
  clearSideApprovals(doc, 'lab');
  assert.equal((doc.finalResultSets || []).length, 0);
  const res = await invoke('/petitions/:id/items', doc, { side: 'lab', decision: 'approve', setKey: 'A|', items: [{ seq: 2 }] });
  assert.equal(res.statusCode, 200);
});
