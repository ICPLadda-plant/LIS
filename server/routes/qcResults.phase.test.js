const test = require('node:test');
const assert = require('node:assert/strict');
const User = require('../models/User');
const Petition = require('../models/Petition');
const Parameter = require('../models/Parameter');
const QCTestResult = require('../models/QCTestResult');
const PetitionAuditLog = require('../models/PetitionAuditLog');
const qcResults = require('./qcResults');

const petitionId = '507f1f77bcf86cd799439011';
const parameterId = '507f1f77bcf86cd799439012';

// PUT /qc-results บนใบหลัก (ไม่มีรอบตัวอย่างเพิ่ม) — mock ทุก model ไม่แตะ DB จริง
async function put(context, petition, phase, extraBody = {}) {
  const writes = [];
  const audits = [];
  context.mock.method(User, 'findOne', () => ({ lean: async () => null }));
  context.mock.method(Petition, 'findById', () => ({ lean: async () => ({
    _id: petitionId, petitionNo: 'P-1', status: 'inProgress', items: [{ seq: 1 }],
    additionalSampleRequests: [], ...petition,
  }) }));
  context.mock.method(Parameter, 'findById', () => ({ lean: async () => ({
    _id: parameterId, scope: 'qc', hasPhases: true, valueFields: [{ label: 'สี', type: 'text', phase: 'both' }],
  }) }));
  context.mock.method(QCTestResult, 'findOne', async () => null);
  context.mock.method(QCTestResult, 'findOneAndUpdate', async (filter, update) => {
    writes.push(update);
    return update.$set;
  });
  context.mock.method(PetitionAuditLog, 'create', async (entry) => { audits.push(entry); return entry; });

  const layer = qcResults.stack.find((entry) => entry.route?.path === '/' && entry.route.methods.put);
  const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
  await layer.route.stack[0].handle({
    body: { petitionId, petitionNo: 'P-1', itemSeq: 1, parameterId, parameterName: 'กายภาพ', fieldLabel: 'สี', value: 'แดง', phase, ...extraBody },
    currentUser: { name: 'QC จริง', email: 'qc@x', roles: ['qc-staff'], status: 'active' },
    headers: {}, ip: '10.0.0.5', get: () => undefined,
  }, res);
  return { res, writes, audits };
}

test('ค่าที่ระบบเติมให้เอง (ค่าประจำวัน) ไม่บันทึกคนที่เปิดหน้าเป็นผู้บันทึกผล', async (context) => {
  const viewer = { name: 'คนเปิดหน้า', email: 'viewer@x' };
  const { res, writes, audits } = await put(context, { currentPhase: 1 }, 1, { enteredBy: viewer, autoFilled: true });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(writes[0].$set.enteredBy, undefined);
  assert.equal(writes[0].$set.updatedBy, undefined);
  assert.deepEqual(writes[0].$set.values, { 'สี': 'แดง' });
  assert.notEqual(audits[0].actor, viewer.name);
});

test('ค่าที่คนกรอกเองบันทึกชื่อผู้ใช้จริง ไม่เชื่อชื่อจาก body', async (context) => {
  const tester = { name: 'ผู้ทดสอบ', email: 'tester@x' };
  const { writes } = await put(context, { currentPhase: 1 }, 1, { enteredBy: tester });
  assert.deepEqual(writes[0].$set.enteredBy, { name: 'QC จริง', email: 'qc@x' });
  assert.deepEqual(writes[0].$set.updatedBy, { name: 'QC จริง', email: 'qc@x' });
});

test('บันทึก Phase 2 ของใบหลักที่ยังอยู่ Phase 1 ไม่ได้ (409) และไม่เขียนผล', async (context) => {
  const { res, writes } = await put(context, { currentPhase: 1, phase2DueAt: null }, 2);
  assert.equal(res.statusCode, 409, JSON.stringify(res.body));
  assert.equal(writes.length, 0);
});

test('บันทึก Phase 2 ไม่ได้ถ้า timer ยังไม่ครบเวลา', async (context) => {
  const future = new Date(Date.now() + 3600_000);
  const { res, writes } = await put(context, { currentPhase: 1, phase2DueAt: future }, 2);
  assert.equal(res.statusCode, 409, JSON.stringify(res.body));
  assert.equal(writes.length, 0);
});

test('บันทึก Phase 2 ได้เมื่อใบเข้า Phase 2 แล้ว', async (context) => {
  const { res, writes } = await put(context, { currentPhase: 2 }, 2);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.deepEqual(writes[0].$set.valuesPhase2, { 'สี': 'แดง' });
});

test('บันทึก Phase 2 ได้เมื่อ timer ครบเวลาแล้วแต่ยังไม่มีใครเปิดใบให้ lazy advance', async (context) => {
  const past = new Date(Date.now() - 3600_000);
  const { res } = await put(context, { currentPhase: 1, phase2DueAt: past }, 2);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
});

test('บันทึก Phase 1 ไม่ได้รับผลกระทบ', async (context) => {
  const { res, writes } = await put(context, { currentPhase: 1 }, 1);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.deepEqual(writes[0].$set.values, { 'สี': 'แดง' });
});

test('ผลเดิมที่ยังไม่มีผู้บันทึก (enteredBy ว่าง) → คนแรกที่กรอกเองได้ชื่อ', async (context) => {
  const tester = { name: 'Dev Lab Analyze', email: 'lab@x' };
  const existing = QCTestResult.hydrate({ _id: '507f1f77bcf86cd799439013', petitionId, itemSeq: 1, parameterId, sampleRoundId: '', values: { 'สี': 'เดิม' } });
  const writes = [];
  context.mock.method(User, 'findOne', () => ({ lean: async () => null }));
  context.mock.method(Petition, 'findById', () => ({ lean: async () => ({ _id: petitionId, petitionNo: 'P-1', status: 'inProgress', items: [{ seq: 1 }], additionalSampleRequests: [], currentPhase: 1 }) }));
  context.mock.method(Parameter, 'findById', () => ({ lean: async () => ({ _id: parameterId, scope: 'qc', valueFields: [{ label: 'สี', type: 'text' }] }) }));
  context.mock.method(QCTestResult, 'findOne', async () => existing);
  context.mock.method(QCTestResult, 'findOneAndUpdate', async (filter, update) => { writes.push(update); return update.$set; });
  context.mock.method(PetitionAuditLog, 'create', async (entry) => entry);
  const layer = qcResults.stack.find((entry) => entry.route?.path === '/' && entry.route.methods.put);
  const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
  await layer.route.stack[0].handle({
    body: { petitionId, petitionNo: 'P-1', itemSeq: 1, parameterId, parameterName: 'กายภาพ', fieldLabel: 'สี', value: 'แดง', phase: 1, enteredBy: tester },
    currentUser: { ...tester, roles: ['qc-staff'], status: 'active' },
    headers: {}, ip: '10.0.0.5', get: () => undefined,
  }, res);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.deepEqual(writes[0].$set.enteredBy, tester);
});

test('สองคนแก้ช่องเดียวกันจากค่าเดิมเดียวกัน คนที่สองได้ 409 ไม่ทับค่าใหม่', async (context) => {
  const existing = QCTestResult.hydrate({ _id: '507f1f77bcf86cd799439013', petitionId, itemSeq: 1, parameterId, sampleRoundId: '', values: { 'สี': 'แดง' } });
  context.mock.method(User, 'findOne', () => ({ lean: async () => null }));
  context.mock.method(Petition, 'findById', () => ({ lean: async () => ({ _id: petitionId, petitionNo: 'P-1', status: 'inProgress', items: [{ seq: 1 }], additionalSampleRequests: [], currentPhase: 1 }) }));
  context.mock.method(Parameter, 'findById', () => ({ lean: async () => ({ _id: parameterId, scope: 'qc', valueFields: [{ label: 'สี', type: 'text' }] }) }));
  context.mock.method(QCTestResult, 'findOne', async () => existing);
  context.mock.method(QCTestResult, 'findOneAndUpdate', async () => { throw new Error('must not overwrite'); });
  const layer = qcResults.stack.find((entry) => entry.route?.path === '/' && entry.route.methods.put);
  const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
  await layer.route.stack[0].handle({
    body: { petitionId, petitionNo: 'P-1', itemSeq: 1, parameterId, fieldLabel: 'สี', value: 'เขียว', expectedValue: 'ฟ้า', phase: 1 },
    currentUser: { name: 'QC', email: 'qc@x', roles: ['qc-staff'], status: 'active' },
    headers: {}, ip: '10.0.0.5', get: () => undefined,
  }, res);
  assert.equal(res.statusCode, 409);
  assert.match(res.body.error, /ผู้ใช้อื่น/);
});

test('หน้าที่โหลดตอนช่องยังว่างได้ 409 เมื่ออีกคนกรอกค่าก่อน', async (context) => {
  const existing = QCTestResult.hydrate({ petitionId, itemSeq: 1, parameterId, sampleRoundId: '', values: { 'สี': 'แดง' } });
  context.mock.method(User, 'findOne', () => ({ lean: async () => null }));
  context.mock.method(Petition, 'findById', () => ({ lean: async () => ({ _id: petitionId, status: 'inProgress', items: [{ seq: 1 }], additionalSampleRequests: [], currentPhase: 1 }) }));
  context.mock.method(Parameter, 'findById', () => ({ lean: async () => ({ _id: parameterId, scope: 'qc', valueFields: [{ label: 'สี', type: 'text' }] }) }));
  context.mock.method(QCTestResult, 'findOne', async () => existing);
  context.mock.method(QCTestResult, 'findOneAndUpdate', async () => { throw new Error('must not overwrite'); });
  const layer = qcResults.stack.find((entry) => entry.route?.path === '/' && entry.route.methods.put);
  const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
  await layer.route.stack[0].handle({ body: { petitionId, itemSeq: 1, parameterId, fieldLabel: 'สี', value: 'เขียว', expectedValue: null }, currentUser: { name: 'QC', email: 'qc@x', roles: ['qc-staff'], status: 'active' }, headers: {}, get: () => undefined }, res);
  assert.equal(res.statusCode, 409);
});
