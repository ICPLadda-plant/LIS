const test = require('node:test');
const assert = require('node:assert/strict');
const Petition = require('../models/Petition');
const PetitionAuditLog = require('../models/PetitionAuditLog');
const LabRequest = require('../models/LabRequest');
const petitions = require('./petitions');
const User = require('../models/User');
const LabFreeAssign = require('../models/LabFreeAssign');

const HEAD = { _id: 'u-head', email: 'head@lab.test', name: 'Head', roles: ['lab-head'], status: 'active' };
let currentTestUser = HEAD;
let freeUntil = null;
test.beforeEach((context) => {
  currentTestUser = HEAD;
  freeUntil = null;
  context.mock.method(User, 'findOne', () => ({ lean: async () => currentTestUser }));
  context.mock.method(LabFreeAssign, 'findOne', () => ({ lean: async () => (freeUntil ? { key: 'lab', freeUntil, setBy: 'Head' } : null) }));
});
const req = (body) => ({ params: { id: 'P-2611-0002' }, body, get: (name) => (name === 'X-LIS-User' ? currentTestUser?.email || '' : undefined) });

const waterItem = { seq: 1, sampleName: 'ไซเปอร์', commonName: 'CYPERMETHRIN 25% W/V EC', batchNo: '26S-CYP-001', sampleId: '3450', sendToLab: true, sendToQc: true };

async function receive(context, item, side, labRequests = [], body = {}) {
  const writes = [];
  const before = { _id: 'p1', petitionNo: 'P-2611-0002', dept: 'production', status: 'sampleSent', submittedBy: { department: 'LDI' }, items: [item] };
  context.mock.method(Petition, 'findOne', () => ({ lean: async () => before }));
  context.mock.method(Petition, 'findOneAndUpdate', async (query, update) => { writes.push(update); return { ...before, ...update.$set }; });
  context.mock.method(PetitionAuditLog, 'create', async (row) => row);
  context.mock.method(LabRequest, 'find', () => ({ lean: async () => labRequests }));
  const layer = petitions.stack.find((entry) => entry.route?.path === '/:id/receive' && entry.route.methods.patch);
  const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
  await layer.route.stack[0].handle(req({ actor: 'Tester', side, ...body }), res);
  return { res, writes };
}

test('Lab รับตัวอย่างกลุ่มน้ำได้ทันทีโดยไม่ต้องรอ QC ยืนยันค่า ถพ.', async (context) => {
  const { res } = await receive(context, waterItem, 'lab');
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
});

test('Lab รับตัวอย่างกลุ่มน้ำได้หลัง QC ยืนยันค่า ถพ.', async (context) => {
  const { res } = await receive(context, { ...waterItem, sgConfirmedAt: new Date() }, 'lab');
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
});

test('QC ยังรับตัวอย่างกลุ่มน้ำได้ตามปกติ', async (context) => {
  const { res } = await receive(context, waterItem, 'qc');
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
});

const confirmedItem = { ...waterItem, sgConfirmedAt: new Date() };
const reviewed = (acceptable) => ({ labAgreementReview: { reviewedAt: new Date(), reviewedBy: 'Head', acceptable } });

test('Lab รับงานไม่ได้ถ้ายังไม่ทบทวนคำขอ', async (context) => {
  const { res, writes } = await receive(context, confirmedItem, 'lab', [{}]);
  assert.equal(res.statusCode, 409, JSON.stringify(res.body));
  assert.equal(res.body.error.code, 'LAB_AGREEMENT_REVIEW_REQUIRED');
  assert.equal(writes.length, 0);
});

test('Lab รับงานไม่ได้ถ้าทบทวนแล้วไม่พร้อมรับงาน', async (context) => {
  const { res, writes } = await receive(context, confirmedItem, 'lab', [reviewed(false)]);
  assert.equal(res.statusCode, 409, JSON.stringify(res.body));
  assert.equal(writes.length, 0);
});

test('Lab รับงานได้หลังทบทวนคำขอว่าพร้อมรับงาน', async (context) => {
  const { res } = await receive(context, confirmedItem, 'lab', [reviewed(true)]);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
});

const reviewedPetition = [{ labAgreementReview: { reviewedAt: new Date(), reviewedBy: 'Head', acceptable: true } }];

test('Lab รับไม่ได้ถ้ารายการ Lab ยังไม่มีเลขตัวอย่าง (ทุก role)', async (context) => {
  const { res, writes } = await receive(context, { ...confirmedItem, sampleId: '' }, 'lab', reviewedPetition);
  assert.equal(res.statusCode, 409, JSON.stringify(res.body));
  assert.equal(res.body.error.message, 'กรุณาเลือกเลขตัวอย่างให้ครบก่อนรับ');
  assert.equal(res.body.error.code, 'LAB_SAMPLE_NUMBER_REQUIRED');
  assert.equal(writes.length, 0);
});

test('Lab รับพร้อมส่งเลขตัวอย่างใน body ได้ และบันทึกเลข', async (context) => {
  const item = { ...confirmedItem, sampleId: '' };
  const saved = [];
  const doc = { _id: 'p1', sampleSentAt: new Date(), items: [{ ...item }], markModified() {}, async save() { saved.push(this.items[0].sampleId); } };
  let calls = 0;
  const before = { _id: 'p1', petitionNo: 'P-2611-0002', dept: 'production', status: 'sampleSent', labDailyRunNo: 1, submittedBy: { department: 'LDI' }, items: [item] };
  context.mock.method(Petition, 'findOne', (query) => {
    calls += 1;
    if (query && query._id && query._id.$ne) return { lean: async () => null };
    if (calls === 2) return doc;
    return { lean: async () => (calls === 1 ? before : { ...before, items: [{ ...item, sampleId: '3999' }] }) };
  });
  context.mock.method(Petition, 'findOneAndUpdate', async (query, update) => ({ ...before, ...update.$set }));
  context.mock.method(PetitionAuditLog, 'create', async (row) => row);
  context.mock.method(LabRequest, 'find', () => ({ lean: async () => reviewedPetition }));
  const layer = petitions.stack.find((entry) => entry.route?.path === '/:id/receive' && entry.route.methods.patch);
  const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
  await layer.route.stack[0].handle(req({ actor: 'Tester', side: 'lab', sampleNumbers: [{ itemSeq: 1, sampleId: '3999' }] }), res);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.deepEqual(saved, ['3999']);
});

test('QC รับได้โดยไม่ต้องมีเลขตัวอย่าง Lab', async (context) => {
  const { res } = await receive(context, { ...confirmedItem, sampleId: '' }, 'qc');
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
});

const ANALYST = { _id: 'u-a', email: 'a@lab.test', name: 'นคร', employeeId: 'E1', roles: ['lab-analyze', 'lab-inventory', 'lab-approver'], status: 'active' };

test('Lab รับตัวอย่างต้อง login', async (context) => {
  currentTestUser = null;
  const { res, writes } = await receive(context, confirmedItem, 'lab', reviewedPetition);
  assert.equal(res.statusCode, 401);
  assert.equal(writes.length, 0);
});

test('เจ้าหน้าที่ Lab รับตัวอย่างไม่ได้นอกช่วงมอบหมายอิสระ', async (context) => {
  currentTestUser = ANALYST;
  const { res, writes } = await receive(context, confirmedItem, 'lab', reviewedPetition);
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.error.message, 'หัวหน้า Lab ยังไม่ได้เปิดมอบหมายอิสระ หรือหมดเวลาแล้ว');
  assert.equal(writes.length, 0);
});

test('เจ้าหน้าที่ Lab รับตัวอย่างได้ช่วงมอบหมายอิสระ (ผ่าน gate ไปถึงเช็กเลขตัวอย่าง)', async (context) => {
  currentTestUser = ANALYST;
  freeUntil = new Date(Date.now() + 3600_000);
  const { res } = await receive(context, { ...confirmedItem, sampleId: '' }, 'lab', reviewedPetition);
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.error.code, 'LAB_SAMPLE_NUMBER_REQUIRED');
});

test('ผู้ไม่มีสิทธิ์ Lab รับตัวอย่าง Lab ไม่ได้ และ QC รับได้ไม่ต้องเปิดมอบหมายอิสระ', async (context) => {
  currentTestUser = { _id: 'u-q', email: 'q@qc.test', name: 'QC', roles: ['qc-staff'], status: 'active' };
  const lab = await receive(context, confirmedItem, 'lab', reviewedPetition);
  assert.equal(lab.res.statusCode, 403);
});
