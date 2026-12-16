const test = require('node:test');
const assert = require('node:assert/strict');
process.env.PRODUCTION_INTEGRATION_TOKEN = 'test-token';
const router = require('./productionIntegration');
const Petition = require('../models/Petition');
const PetitionAuditLog = require('../models/PetitionAuditLog');
const SampleLabelCounter = require('../models/SampleLabelCounter');
const productionCallback = require('../lib/productionCallback');
const petitionSoftDelete = require('../lib/petitionSoftDelete');

function handler(path) {
  return router.stack.find((entry) => entry.route?.path === path && entry.route.methods.post).route.stack[0].handle;
}

// P-2612-0031: batch 154 ส่ง P409 + L202 (รับแล้ว), batch 155 ส่ง P410 (ยังไม่มาส่ง)
function makePetition(overrides = {}) {
  return {
    _id: 'p1', __v: 3, petitionNo: 'P-2612-0031', status: 'pendingReview',
    productionWorkflow: { requestNo: 'REQ-1' },
    sampleLabelNumbers: { year: 2569, groups: [{ key: '154|', qc: 'P409', lab: 'L202' }, { key: '155|', qc: 'P410' }] },
    labelReceipts: [{ key: '154|', side: 'qc', receivedAt: new Date('2026-12-01') }, { key: '154|', side: 'lab', receivedAt: new Date('2026-12-01') }],
    items: [
      { seq: 1, batchNo: '154', sampleName: 'A', sendToQc: true, sendToLab: false, labelQuantitySides: ['qc'] },
      { seq: 2, batchNo: '154', sampleName: 'A', sendToQc: false, sendToLab: true, labelQuantitySides: ['lab'] },
      { seq: 3, batchNo: '155', sampleName: 'A', sendToQc: true, sendToLab: false, labelQuantities: ['100 g'], labelQuantitySides: ['qc'], note: 'old | Item: X' },
    ],
    ...overrides,
  };
}

async function call(path, body, petition = makePetition(), { conflict = false } = {}) {
  const calls = { update: null, audit: null, notified: 0, softDeleted: null };
  const orig = {
    findOne: Petition.findOne, fou: Petition.findOneAndUpdate, audit: PetitionAuditLog.create,
    counter: SampleLabelCounter.findOneAndUpdate, notify: productionCallback.notifyProductionOnEvent,
    softDelete: petitionSoftDelete.softDeletePetitionTree,
  };
  Petition.findOne = () => ({ lean: async () => petition });
  Petition.findOneAndUpdate = async (filter, update) => {
    calls.update = { filter, update };
    if (conflict || filter.__v !== petition.__v) return null;
    const next = { ...petition, ...update.$set };
    next.sampleLabelNumbers = { ...petition.sampleLabelNumbers, groups: update.$set['sampleLabelNumbers.groups'] ?? petition.sampleLabelNumbers.groups };
    return { ...next, toObject: () => next };
  };
  PetitionAuditLog.create = async (doc) => { calls.audit = doc; };
  SampleLabelCounter.findOneAndUpdate = () => ({ lean: async () => ({ sequence: 203 }) });
  productionCallback.notifyProductionOnEvent = () => { calls.notified += 1; };
  petitionSoftDelete.softDeletePetitionTree = async (doc, actor) => { calls.softDeleted = { petitionNo: doc.petitionNo, actor }; };
  const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  try {
    await handler(path)({ body, params: { petitionNo: 'P-2612-0031' }, get: (h) => (h.toLowerCase() === 'x-integration-token' ? 'test-token' : '') }, res);
  } finally {
    Object.assign(Petition, { findOne: orig.findOne, findOneAndUpdate: orig.fou });
    PetitionAuditLog.create = orig.audit;
    SampleLabelCounter.findOneAndUpdate = orig.counter;
    productionCallback.notifyProductionOnEvent = orig.notify;
    petitionSoftDelete.softDeletePetitionTree = orig.softDelete;
  }
  return { res, calls };
}

const CANCEL = '/petitions/:petitionNo/labels/cancel';
const CHANGE = '/petitions/:petitionNo/labels/change-side';
const UPDATE = '/petitions/:petitionNo/labels/update';
const ADD = '/petitions/:petitionNo/labels/add-side';

test('add-side P410 + Lab: ใบเดิมคง ออก L203/69, รายการส่งทั้งสองฝั่ง', async () => {
  const { res, calls } = await call(ADD, { requestNo: 'REQ-1', labelNo: 'P410/69', toSide: 'lab', quantity: '500 G' });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.newLabelNo, 'L203/69');
  const byNo = Object.fromEntries(res.body.labels.map((l) => [l.label_no, l.status]));
  assert.equal(byNo['P410/69'], 'not_received');
  assert.equal(byNo['L203/69'], 'not_received');
  const item = calls.update.update.$set.items[2];
  assert.deepEqual([item.sendToQc, item.sendToLab], [true, true]);
  assert.deepEqual(item.labelQuantities, ['100 g', '500 G']);
  assert.deepEqual(item.labelQuantitySides, ['qc', 'lab']);
  assert.equal((await call(ADD, { requestNo: 'REQ-1', labelNo: 'P410/69', toSide: 'qc', quantity: '1 G' })).res.body.error.code, 'same_side');
  assert.equal((await call(ADD, { requestNo: 'REQ-1', labelNo: 'P410/69', toSide: 'lab' })).res.body.error.code, 'bad_request');
});

test('cancel P410/69: เฉพาะใบนั้น, audit, sync, ใบอื่นไม่เปลี่ยน', async () => {
  const { res, calls } = await call(CANCEL, { requestNo: 'REQ-1', labelNo: 'P410/69', reason: 'ไม่ส่ง' });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.status, 'cancelled');
  const byNo = Object.fromEntries(res.body.labels.map((l) => [l.label_no, l.status]));
  assert.deepEqual(byNo, { 'P409/69': 'received', 'L202/69': 'received', 'P410/69': 'cancelled' });
  assert.equal(calls.update.filter.__v, 3);
  assert.equal(calls.update.update.$set.items[2].sendToQc, false);
  assert.equal(calls.audit.metadata.type, 'labelCancelled');
  assert.equal(calls.notified, 1);
});

test('error codes: 400, 403, 404, 409 received/cancelled/last_label', async () => {
  assert.equal((await call(CANCEL, { requestNo: 'REQ-1', labelNo: 'P410/69' })).res.body.error.code, 'bad_request');
  assert.equal((await call(CANCEL, { requestNo: 'WRONG', labelNo: 'P410/69', reason: 'x' })).res.statusCode, 403);
  assert.equal((await call(CANCEL, { requestNo: 'REQ-1', labelNo: 'P999/69', reason: 'x' })).res.body.error.code, 'not_found');
  assert.equal((await call(CANCEL, { requestNo: 'REQ-1', labelNo: 'P409/69', reason: 'x' })).res.body.error.code, 'label_received');
  const cancelled = makePetition({ cancelledLabels: [{ key: '155|', side: 'qc', labelNo: 'P410' }], sampleLabelNumbers: { year: 2569, groups: [{ key: '154|', qc: 'P409', lab: 'L202' }, { key: '155|' }] } });
  assert.equal((await call(UPDATE, { requestNo: 'REQ-1', labelNo: 'P410/69', remark: 'x' }, cancelled)).res.body.error.code, 'label_cancelled');
});

test('ยกเลิกใบนำส่งใบสุดท้าย (ยังไม่รับตัวอย่าง) = ยกเลิกทั้งคำขอ', async () => {
  const single = makePetition({ labelReceipts: [], sampleLabelNumbers: { year: 2569, groups: [{ key: '155|', qc: 'P410' }] }, items: [makePetition().items[2]] });
  const { res, calls } = await call(CANCEL, { requestNo: 'REQ-1', labelNo: 'P410/69', reason: 'เลิกผลิต' }, single);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.status, 'cancelled');
  assert.equal(res.body.petitionCancelled, true);
  assert.equal(calls.audit.metadata.type, 'cancelled');
  assert.equal(calls.audit.metadata.source, 'production');
  assert.equal(calls.softDeleted.petitionNo, 'P-2612-0031');
});

test('ยกเลิกใบนำส่งใบสุดท้ายที่รับตัวอย่างแล้ว ยัง 409 label_received (ไม่ยกเลิกทั้งคำขอ)', async () => {
  const singleReceived = makePetition({
    sampleLabelNumbers: { year: 2569, groups: [{ key: '154|', qc: 'P409' }] },
    items: [makePetition().items[0]],
  });
  const { res, calls } = await call(CANCEL, { requestNo: 'REQ-1', labelNo: 'P409/69', reason: 'x' }, singleReceived);
  assert.equal(res.body.error.code, 'label_received');
  assert.equal(calls.softDeleted, null);
});

test('401 เมื่อไม่มี token', async () => {
  const res = { status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  await handler(CANCEL)({ body: { reason: 'x' }, params: {}, get: () => '' }, res);
  assert.equal(res.statusCode, 401);
});

test('change-side P410 → Lab: ยกเลิกใบเดิม ออก L203/69 ให้รายการเดิม', async () => {
  const { res, calls } = await call(CHANGE, { requestNo: 'REQ-1', labelNo: 'P410/69', toSide: 'lab' });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.cancelledLabelNo, 'P410/69');
  assert.equal(res.body.newLabelNo, 'L203/69');
  const old = res.body.labels.find((l) => l.label_no === 'P410/69');
  assert.equal(old.status, 'cancelled');
  assert.equal(old.replaced_by, 'L203/69');
  assert.equal(res.body.labels.find((l) => l.label_no === 'L203/69').status, 'not_received');
  const item = calls.update.update.$set.items[2];
  assert.equal(item.batchNo, '155');
  assert.equal(calls.update.update.$set.items.length, 3);
  assert.deepEqual([item.sendToQc, item.sendToLab], [false, true]);
  assert.equal((await call(CHANGE, { requestNo: 'REQ-1', labelNo: 'P410/69', toSide: 'qc' })).res.body.error.code, 'same_side');
  assert.equal((await call(CHANGE, { requestNo: 'REQ-1', labelNo: 'P410/69', toSide: 'x' })).res.body.error.code, 'bad_request');
  const both = makePetition({ sampleLabelNumbers: { year: 2569, groups: [{ key: '154|', qc: 'P409', lab: 'L202' }, { key: '155|', qc: 'P410', lab: 'L210' }] },
    items: [...makePetition().items, { seq: 4, batchNo: '155', sampleName: 'A', sendToQc: false, sendToLab: true, labelQuantitySides: ['lab'] }] });
  assert.equal((await call(CHANGE, { requestNo: 'REQ-1', labelNo: 'P410/69', toSide: 'lab' }, both)).res.body.error.code, 'side_exists');
});

test('update: แก้วันส่ง/ปริมาณ/หมายเหตุ เฉพาะใบนั้น, field อื่น 400 field_not_editable', async () => {
  const { res, calls } = await call(UPDATE, { requestNo: 'REQ-1', labelNo: 'P410/69', sendDate: '2026-12-10', quantity: '200 g', remark: 'ใหม่' });
  assert.equal(res.statusCode, 200);
  const items = calls.update.update.$set.items;
  assert.equal(items[2].labelSampledDate, '2026-12-10');
  assert.deepEqual(items[2].labelQuantities, ['200 g']);
  assert.equal(items[2].note, 'ใหม่ | Item: X');
  assert.deepEqual(items[0], makePetition().items[0]);
  const bad = await call(UPDATE, { requestNo: 'REQ-1', labelNo: 'P410/69', sendToLab: true });
  assert.equal(bad.res.statusCode, 400);
  assert.equal(bad.res.body.error.code, 'field_not_editable');
  assert.equal((await call(UPDATE, { requestNo: 'REQ-1', labelNo: 'P409/69', remark: 'x' })).res.body.error.code, 'label_received');
});

test('update: วันเก็บ/วันผลิต/หน่วย/ส่วนตัวอย่าง/Batch — เลขใบเดิมคงและหาใบเจอ, audit ระบุ field', async () => {
  const { res, calls } = await call(UPDATE, { requestNo: 'REQ-1', labelNo: 'P410/69', collectDate: '2026-11-29', productionDate: '2026-11-28', unit: 'cc', samplePart: 'ล่าง', batchNo: '155B' });
  assert.equal(res.statusCode, 200);
  const set = calls.update.update.$set;
  assert.deepEqual([set.items[2].collectDate, set.items[2].productionDate, set.items[2].batchNo, set.items[2].part], ['2026-11-29', '2026-11-28', '155B', 'ล่าง']);
  assert.deepEqual(set.items[2].labelQuantities, ['100 CC']);
  assert.deepEqual(set['sampleLabelNumbers.groups'][1], { key: '155B|ล่าง', qc: 'P410' });
  const p410 = res.body.labels.find((l) => l.label_no === 'P410/69');
  assert.deepEqual([p410.status, p410.batch_no], ['not_received', '155B']);
  assert.match(calls.audit.note, /วันเก็บตัวอย่าง 2026-11-29.*Batch 155B/);
  assert.deepEqual(calls.audit.metadata.fields, ['collectDate', 'productionDate', 'unit', 'samplePart', 'batchNo']);
});

test('update field ใหม่: validate และ 409 ใบรับแล้ว/ยกเลิก/key ชน', async () => {
  const code = async (body, p) => (await call(UPDATE, { requestNo: 'REQ-1', labelNo: 'P410/69', ...body }, p)).res.body.error?.code;
  assert.equal(await code({ productionDate: '2026-02-30' }), 'bad_request');
  assert.equal(await code({ collectDate: '29/11/2026' }), 'bad_request');
  assert.equal(await code({ unit: 'KG' }), 'bad_request');
  assert.equal(await code({ batchNo: ' ' }), 'bad_request');
  assert.equal(await code({ batchNo: '154' }), 'label_key_exists');
  assert.equal((await call(UPDATE, { requestNo: 'REQ-1', labelNo: 'P409/69', batchNo: 'X' })).res.body.error.code, 'label_received');
  const cancelled = makePetition({ cancelledLabels: [{ key: '155|', side: 'qc', labelNo: 'P410' }], sampleLabelNumbers: { year: 2569, groups: [{ key: '154|', qc: 'P409', lab: 'L202' }, { key: '155|' }] } });
  assert.equal(await code({ collectDate: '2026-11-29' }, cancelled), 'label_cancelled');
  const shared = makePetition({ sampleLabelNumbers: { year: 2569, groups: [{ key: '154|', qc: 'P409', lab: 'L202' }, { key: '155|', qc: 'P410', lab: 'L210' }] },
    items: [...makePetition().items, { seq: 4, batchNo: '155', sampleName: 'A', sendToQc: false, sendToLab: true, labelQuantitySides: ['lab'] }] });
  assert.equal(await code({ batchNo: '155B' }, shared), 'label_shared');
  assert.equal((await call(UPDATE, { requestNo: 'REQ-1', labelNo: 'P410/69', collectDate: '2026-11-29' }, shared)).res.statusCode, 200);
});

test('409 conflict เมื่อ __v เปลี่ยนระหว่างทาง ไม่ log ไม่ sync', async () => {
  const { res, calls } = await call(CANCEL, { requestNo: 'REQ-1', labelNo: 'P410/69', reason: 'x' }, makePetition(), { conflict: true });
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.error.code, 'conflict');
  assert.equal(calls.audit, null);
  assert.equal(calls.notified, 0);
});
