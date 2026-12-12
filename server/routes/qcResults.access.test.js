const test = require('node:test');
const assert = require('node:assert/strict');
const Petition = require('../models/Petition');
const Parameter = require('../models/Parameter');
const QCTestResult = require('../models/QCTestResult');
const PetitionAuditLog = require('../models/PetitionAuditLog');
const qcResults = require('./qcResults');

const petitionId = '507f1f77bcf86cd799439011';
const parameterId = '507f1f77bcf86cd799439012';

async function save(context, { user, scope = 'lab', petition = {}, body = {}, path = '/' }) {
  const writes = [];
  const audits = [];
  context.mock.method(Petition, 'findById', () => ({ lean: async () => ({
    _id: petitionId, petitionNo: 'P-1', status: 'inProgress',
    items: [{ seq: 1, sampleName: 'S', commonName: 'Mix' }], additionalSampleRequests: [], ...petition,
  }) }));
  context.mock.method(Parameter, 'findById', () => ({ lean: async () => ({ _id: parameterId, scope, valueFields: [{ label: 'ค่า' }] }) }));
  context.mock.method(QCTestResult, 'findOne', () => path === '/remark' ? { lean: async () => null } : null);
  context.mock.method(QCTestResult, 'findOneAndUpdate', async (filter, update) => { writes.push(update.$set); return update.$set; });
  context.mock.method(PetitionAuditLog, 'create', async (entry) => { audits.push(entry); return entry; });
  const layer = qcResults.stack.find((entry) => entry.route?.path === path && entry.route.methods.put);
  const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; } };
  await layer.route.stack[0].handle({
    currentUser: user,
    body: { petitionId, petitionNo: 'P-1', itemSeq: 1, parameterId, parameterName: 'ทดสอบ', fieldLabel: 'ค่า', value: '1', remark: 'หมายเหตุ', enteredBy: { name: 'ปลอม' }, ...body },
    headers: {}, get: () => undefined,
  }, res);
  await new Promise((resolve) => setImmediate(resolve));
  return { res, writes, audits };
}

test('qc-results บังคับ login และใช้ผู้ใช้จริงแทน enteredBy จาก body', async (context) => {
  const unauth = await save(context, {});
  assert.equal(unauth.res.statusCode, 401);
});

test('Lab ผู้ไม่รับงานถูกปฏิเสธ ผู้รับและหัวหน้าบันทึกได้', async (context) => {
  const petition = { assignedTo: { employeeId: 'E1', name: 'ผู้รับ' } };
  const denied = await save(context, { user: { employeeId: 'E2', name: 'คนอื่น', roles: ['lab-analyze'] }, petition });
  assert.equal(denied.res.statusCode, 403);

  const owner = await save(context, { user: { employeeId: 'E1', name: 'ผู้รับ', email: 'owner@x', roles: ['lab-analyze'] }, petition });
  assert.equal(owner.res.statusCode, 200, JSON.stringify(owner.res.body));
  assert.equal(owner.writes[0].enteredBy.name, 'ผู้รับ');
  assert.equal(owner.writes[0].updatedBy.name, 'ผู้รับ');
  assert.equal(owner.audits[0].actor, 'ผู้รับ');

  const head = await save(context, { user: { employeeId: 'H1', name: 'หัวหน้า', roles: ['lab-head'] }, petition });
  assert.equal(head.res.statusCode, 200, JSON.stringify(head.res.body));
});

test('Lab substanceAssignments ตรวจ groupKey เต็ม และ QC/rอบเพิ่มยังผ่าน', async (context) => {
  const split = { substanceAssignments: [{ groupKey: 's||mix$$0', employeeId: 'E1', name: 'ผู้รับ' }] };
  assert.equal((await save(context, { user: { employeeId: 'E1', name: 'ผู้รับ', roles: ['lab-analyze'] }, petition: split, body: { groupKey: 's||mix$$1' } })).res.statusCode, 403);
  assert.equal((await save(context, { user: { employeeId: 'E1', name: 'ผู้รับ', roles: ['lab-analyze'] }, petition: split, body: { groupKey: 's||mix$$0' } })).res.statusCode, 200);
  assert.equal((await save(context, { user: { name: 'หัวหน้า', roles: ['lab-head'] }, petition: split, body: { groupKey: 's||mix$$0' } })).res.statusCode, 200);
  assert.equal((await save(context, { user: { name: 'หัวหน้า', roles: ['lab-head'] }, petition: split, body: { groupKey: 's||mix$$99' } })).res.statusCode, 403);
  assert.equal((await save(context, { user: { employeeId: 'E1', name: 'ผู้รับ', roles: ['lab-analyze'] }, petition: { assignedTo: { employeeId: 'E1', name: 'ผู้รับ' } } })).res.statusCode, 200);
  assert.equal((await save(context, { scope: 'qc', user: { name: 'QC', roles: ['qc-staff'] } })).res.statusCode, 200);
  const round = { _id: '507f1f77bcf86cd799439099', side: 'qc', status: 'received', currentPhase: 1, items: [{ itemSeq: 1 }] };
  assert.equal((await save(context, { scope: 'qc', user: { name: 'QC', roles: ['qc-staff'] }, petition: { additionalSampleRequests: [round] }, body: { sampleRoundId: String(round._id) } })).res.statusCode, 200);
});

test('Lab remark ตรวจผู้รับและ groupKey จริงของ item โดยหัวหน้าและ legacy ยังผ่าน', async (context) => {
  const user = { employeeId: 'E1', name: 'ผู้รับ', roles: ['lab-analyze'] };
  const split = { substanceAssignments: [{ groupKey: 's||mix$$0', employeeId: 'E1', name: 'ผู้รับ' }] };
  assert.equal((await save(context, { path: '/remark', user, petition: split, body: { groupKey: 's||mix$$0' } })).res.statusCode, 200);
  assert.equal((await save(context, { path: '/remark', user, petition: split, body: { groupKey: 's||mix$$1' } })).res.statusCode, 403);
  assert.equal((await save(context, { path: '/remark', user, petition: split, body: { groupKey: 's||mix$$99' } })).res.statusCode, 403);
  assert.equal((await save(context, { path: '/remark', user: { name: 'หัวหน้า', roles: ['lab-head'] }, petition: split, body: { groupKey: 's||mix$$0' } })).res.statusCode, 200);
  assert.equal((await save(context, { path: '/remark', user, petition: { assignedTo: { employeeId: 'E1', name: 'ผู้รับ' } } })).res.statusCode, 200);
});
