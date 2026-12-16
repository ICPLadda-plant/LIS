const test = require('node:test');
const assert = require('node:assert/strict');
const User = require('../models/User');
const Petition = require('../models/Petition');
const Parameter = require('../models/Parameter');
const QCTestResult = require('../models/QCTestResult');
const PetitionAuditLog = require('../models/PetitionAuditLog');
const qcResults = require('./qcResults');

const petitionId = '507f1f77bcf86cd799439011';
const sgParameterId = '507f1f77bcf86cd799439012';
const waterItem = { seq: 1, sampleName: 'ไซเปอร์', commonName: 'CYPERMETHRIN 25% W/V EC', batchNo: '26S-CYP-001', sendToLab: true, sendToQc: true };

function call(path, method, body, email = 'qc@icpladda.com', currentUser) {
  const layer = qcResults.stack.find((entry) => entry.route?.path === path && entry.route.methods[method]);
  const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; } };
  return layer.route.stack[0].handle({ body, headers: {}, ip: '10.0.0.5', currentUser: currentUser ?? (email ? { name: 'QC รายวัน', email, roles: ['qc-staff'], status: 'active' } : undefined), get: (name) => (name === 'X-LIS-User' ? email : undefined) }, res).then(() => res);
}

function mockSgConfirm(context, { entry, entryBySeq, roles = ['qc-staff'], items = [{ ...waterItem }] }) {
  const doc = {
    _id: petitionId, petitionNo: 'P-2611-0002', status: 'pendingReview', submittedBy: { department: 'LDI' },
    items, saved: 0,
    toObject() { return { ...this, items: this.items.map((item) => ({ ...item })) }; },
    increment() {},
    async save() { this.saved += 1; return this; },
  };
  const audits = [];
  context.mock.method(User, 'findOne', () => ({ lean: async () => ({ name: 'QC รายวัน', email: 'qc@icpladda.com', roles, status: 'active' }) }));
  context.mock.method(Petition, 'findById', async () => doc);
  context.mock.method(QCTestResult, 'find', (filter) => ({ lean: async () => [{ petitionId, itemSeq: filter.itemSeq, parameterId: sgParameterId, values: {}, entries: [entryBySeq?.[filter.itemSeq] ?? entry] }] }));
  context.mock.method(Parameter, 'find', () => ({ lean: async () => [{ _id: sgParameterId, scope: 'qc', valueFields: [{ label: 'ค่าถพ.' }, { label: 'อุณหภูมิ' }] }] }));
  context.mock.method(PetitionAuditLog, 'create', async (row) => { audits.push(row); return row; });
  return { doc, audits };
}

test('ยืนยันค่า ถพ. ไม่ได้ถ้ายังไม่มีอุณหภูมิ', async (context) => {
  const { doc } = mockSgConfirm(context, { entry: { 'ค่าถพ.': 1.052, 'อุณหภูมิ': '' } });
  const res = await call('/sg-confirm', 'post', { petitionId, itemSeq: 1 });
  assert.equal(res.statusCode, 400, JSON.stringify(res.body));
  assert.equal(doc.saved, 0);
});

test('QC ยืนยันค่า ถพ. แล้วบันทึกต่อ item พร้อม audit (งานไป Lab อยู่แล้ว)', async (context) => {
  const { doc, audits } = mockSgConfirm(context, { entry: { 'ค่าถพ.': 1.052, 'อุณหภูมิ': 30 } });
  const res = await call('/sg-confirm', 'post', { petitionId, itemSeq: 1 });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(doc.saved, 1);
  assert.ok(doc.items[0].sgConfirmedAt instanceof Date);
  assert.equal(doc.items[0].sgConfirmedBy, 'QC รายวัน');
  assert.equal(doc.items[0].sgConfirmedValue, '1.052');
  assert.equal(doc.items[0].sgConfirmedTemperature, '30');
  assert.equal(audits.length, 1);
  assert.equal(audits[0].metadata.kind, 'sgConfirmed');
  assert.equal(audits[0].metadata.releasedToLab, false);
});

test('ผู้ใช้ที่ไม่ใช่ QC ยืนยันค่า ถพ. ไม่ได้', async (context) => {
  mockSgConfirm(context, { entry: { 'ค่าถพ.': 1.052, 'อุณหภูมิ': 30 }, roles: ['lab-analyze'] });
  const res = await call('/sg-confirm', 'post', { petitionId, itemSeq: 1 }, 'lab@x', { name: 'Lab', roles: ['lab-analyze'], status: 'active' });
  assert.equal(res.statusCode, 403, JSON.stringify(res.body));
});

test('บันทึกหมายเหตุต่อ parameter ต่อตัวอย่างลง QCTestResult.remark พร้อม audit', async (context) => {
  const writes = [];
  const audits = [];
  context.mock.method(Petition, 'findById', () => ({ lean: async () => ({ _id: petitionId, petitionNo: 'P-1', status: 'inProgress', items: [{ seq: 1 }], additionalSampleRequests: [] }) }));
  context.mock.method(Parameter, 'findById', () => ({ lean: async () => ({ _id: sgParameterId, name: 'สี', scope: 'qc', valueFields: [] }) }));
  context.mock.method(QCTestResult, 'findOne', () => ({ lean: async () => ({ remark: '' }) }));
  context.mock.method(QCTestResult, 'findOneAndUpdate', async (filter, update) => { writes.push({ filter, update }); return { ...filter, ...update.$set }; });
  context.mock.method(PetitionAuditLog, 'create', async (row) => { audits.push(row); return row; });

  const res = await call('/remark', 'put', {
    petitionId, petitionNo: 'P-1', itemSeq: 1, parameterId: sgParameterId, parameterName: 'สี',
    remark: '  สีเข้มกว่าปกติ  ', enteredBy: { name: 'QC', email: 'qc@icpladda.com' },
  });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.deepEqual(writes[0].filter, { petitionId, itemSeq: 1, parameterId: sgParameterId });
  assert.equal(writes[0].update.$set.remark, 'สีเข้มกว่าปกติ');
  assert.equal(res.body.remark, 'สีเข้มกว่าปกติ');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(audits[0].metadata.kind, 'remark');
});

test('split QC-only + Lab-only items of the same water sample: confirming on QC also confirms the paired Lab item', async (context) => {
  const items = [
    { ...waterItem, seq: 1, sendToLab: false, sendToQc: true },
    { ...waterItem, seq: 2, sendToLab: true, sendToQc: false },
    { ...waterItem, seq: 3, batchNo: 'OTHER', sendToLab: true, sendToQc: false },
  ];
  const { doc } = mockSgConfirm(context, { entry: { 'ค่าถพ.': 1.156, 'อุณหภูมิ': 30 }, items });
  const res = await call('/sg-confirm', 'post', { petitionId, itemSeq: 1 });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(doc.items[0].sgConfirmedValue, '1.156');
  assert.equal(doc.items[1].sgConfirmedValue, '1.156');
  assert.equal(doc.items[1].sgConfirmedTemperature, '30');
  assert.equal(doc.items[2].sgConfirmedAt, undefined);
});

test('ยืนยันค่า ถพ. ครบทุก item ของตัวอย่างเดียวกัน', async (context) => {
  const items = [
    { ...waterItem, seq: 1 },
    { ...waterItem, seq: 2 },
    { ...waterItem, seq: 3, batchNo: 'OTHER' },
  ];
  const { doc } = mockSgConfirm(context, { entry: { 'ค่าถพ.': 1.157, 'อุณหภูมิ': 30 }, items });
  const res = await call('/sg-confirm', 'post', { petitionId, itemSeq: 1 });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.ok(doc.items[0].sgConfirmedAt instanceof Date);
  assert.equal(doc.items[1].sgConfirmedAt, doc.items[0].sgConfirmedAt);
  assert.equal(doc.items[1].sgConfirmedValue, '1.157');
  assert.equal(doc.items[1].sgConfirmedTemperature, '30');
  assert.equal(doc.items[2].sgConfirmedAt, undefined);
});

test('/sg-confirm rejects a non-numeric or zero SG value with a Thai message', async (context) => {
  const { doc } = mockSgConfirm(context, { entry: { 'ค่าถพ.': 'abc', 'อุณหภูมิ': 30 } });
  const res = await call('/sg-confirm', 'post', { petitionId, itemSeq: 1 });
  assert.equal(res.statusCode, 400, JSON.stringify(res.body));
  assert.match(res.body.error, /มากกว่า 0/);
  assert.equal(doc.saved, 0);
});

test('ยืนยันค่า ถพ. รายการบนไม่ยืนยันรายการล่างในใบนำส่งเดียวกัน', async (context) => {
  const items = [{ ...waterItem, seq: 1, labelGroup: '1' }, { ...waterItem, seq: 2, labelGroup: '2' }];
  const { doc } = mockSgConfirm(context, { entry: { 'ค่าถพ.': 1.052, 'อุณหภูมิ': 30 }, items });
  const res = await call('/sg-confirm', 'post', { petitionId, itemSeq: 1 });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.ok(doc.items[0].sgConfirmedAt instanceof Date);
  assert.equal(doc.items[1].sgConfirmedAt, undefined);
  assert.equal(doc.items[1].sgConfirmedValue, undefined);
});

test('ยืนยันค่า ถพ. QC-only ยังผูก Lab-only twin ของตัวอย่างเดียวกัน', async (context) => {
  const items = [{ ...waterItem, seq: 1, sendToLab: false }, { ...waterItem, seq: 2, sendToQc: false }];
  const { doc } = mockSgConfirm(context, { entry: { 'ค่าถพ.': 1.052, 'อุณหภูมิ': 30 }, items });
  const res = await call('/sg-confirm', 'post', { petitionId, itemSeq: 1 });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(doc.items[1].sgConfirmedValue, '1.052');
});

test('ยืนยันค่า ถพ. ทีละ 3 batch เก็บค่าและเวลาแยกอิสระ พร้อม twin/แถวซ่อน', async (context) => {
  const items = [
    { ...waterItem, seq: 1, batchNo: '484', part: 'บน', labelGroup: 'A', sendToLab: false, sendToQc: true },
    { ...waterItem, seq: 2, batchNo: '484', part: 'บน', labelGroup: 'A', sendToLab: true, sendToQc: false },
    { ...waterItem, seq: 3, batchNo: '484', part: 'บน', labelGroup: 'A', sendToLab: false, sendToQc: true },
    { ...waterItem, seq: 4, batchNo: '485', sendToLab: false, sendToQc: true },
    { ...waterItem, seq: 5, batchNo: '485', sendToLab: true, sendToQc: false },
    { ...waterItem, seq: 6, batchNo: '486', sendToLab: false, sendToQc: true },
    { ...waterItem, seq: 7, batchNo: '486', sendToLab: true, sendToQc: false },
  ];
  const { doc } = mockSgConfirm(context, { items, entryBySeq: {
    1: { 'ค่าถพ.': 1.084, 'อุณหภูมิ': 30 },
    4: { 'ค่าถพ.': 1.085, 'อุณหภูมิ': 31 },
    6: { 'ค่าถพ.': 1.086, 'อุณหภูมิ': 32 },
  } });
  for (const seq of [1, 4, 6]) {
    if (seq !== 1) await new Promise((resolve) => setTimeout(resolve, 2));
    const before = new Set(doc.items.filter((item) => item.sgConfirmedAt).map((item) => item.seq));
    const res = await call('/sg-confirm', 'post', { petitionId, itemSeq: seq });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.ok(doc.items.filter((item) => before.has(item.seq)).every((item) => item.sgConfirmedAt));
  }
  assert.deepEqual(doc.items.filter((item) => item.sgConfirmedAt).map((item) => item.seq), [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(doc.items.map((item) => item.sgConfirmedValue), ['1.084', '1.084', '1.084', '1.085', '1.085', '1.086', '1.086']);
  assert.equal(doc.items[0].sgConfirmedAt, doc.items[1].sgConfirmedAt);
  assert.equal(doc.items[3].sgConfirmedAt, doc.items[4].sgConfirmedAt);
  assert.equal(doc.items[5].sgConfirmedAt, doc.items[6].sgConfirmedAt);
  assert.notEqual(doc.items[0].sgConfirmedAt, doc.items[3].sgConfirmedAt);
});

test('ยืนยัน 484 ซ้ำบันทึกค่าล่าสุดและ previous audit โดยไม่แตะ 485/486', async (context) => {
  const items = [
    { ...waterItem, seq: 1, batchNo: '484' },
    { ...waterItem, seq: 2, batchNo: '485', sgConfirmedValue: '1.085', sgConfirmedTemperature: '31' },
    { ...waterItem, seq: 3, batchNo: '486', sgConfirmedValue: '1.086', sgConfirmedTemperature: '32' },
  ];
  const entryBySeq = { 1: { 'ค่าถพ.': 1.084, 'อุณหภูมิ': 30 } };
  const { doc, audits } = mockSgConfirm(context, { items, entryBySeq });
  await call('/sg-confirm', 'post', { petitionId, itemSeq: 1 });
  const firstAt = doc.items[0].sgConfirmedAt;
  entryBySeq[1] = { 'ค่าถพ.': 1.094, 'อุณหภูมิ': 29 };
  const res = await call('/sg-confirm', 'post', { petitionId, itemSeq: 1 });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(doc.items[0].sgConfirmedValue, '1.094');
  assert.equal(doc.items[0].sgConfirmedTemperature, '29');
  assert.deepEqual(audits[1].metadata.previous, { at: firstAt, by: 'QC รายวัน', value: '1.084', temperature: '30' });
  assert.deepEqual(doc.items.slice(1).map((item) => [item.sgConfirmedValue, item.sgConfirmedTemperature]), [['1.085', '31'], ['1.086', '32']]);
});

test('ไม่เข้าสู่ระบบยืนยันค่า ถพ. ไม่ได้', async (context) => {
  context.mock.method(User, 'findOne', () => ({ lean: async () => null }));
  const res = await call('/sg-confirm', 'post', { petitionId, itemSeq: 1 }, '');
  assert.equal(res.statusCode, 401, JSON.stringify(res.body));
});
