const test = require('node:test');
const assert = require('node:assert/strict');
const router = require('./petitions');
const Petition = require('../models/Petition');
const User = require('../models/User');
const Role = require('../models/Role');
const AccessGroup = require('../models/AccessGroup');
const PetitionAuditLog = require('../models/PetitionAuditLog');

const user = (id, roles, extra = {}) => ({ _id: id, email: `${id}@t.test`, name: id, roles, status: 'active', ...extra });
const REQUESTER = user('requester', ['production']);
const ANALYST = user('analyst', ['lab-analyze'], { employeeId: 'E1' });
const LAB_HEAD = user('labhead', ['lab-head']);
const LAB_APPROVER = user('labapprover', ['lab-approver']);
const QC_APPROVER = user('qcapprover', ['qc-approver']); // role ที่ได้หน้า /qc-approval ผ่าน permission (ไม่ใช่ *-head)
const ADMIN = user('admin', ['admin']);

function handle(path, method) {
  return router.stack.find((e) => e.route && e.route.path === path && e.route.methods[method]).route.stack[0].handle;
}

async function call(method, path, doc, u, body) {
  const orig = [Petition.findById, User.findOne, PetitionAuditLog.create, Role.find, AccessGroup.find];
  Petition.findById = async () => doc;
  User.findOne = () => ({ lean: async () => u });
  PetitionAuditLog.create = async () => ({});
  Role.find = () => ({ lean: async () => [{ id: 'qc-approver', permissions: ['/qc-approval'] }] });
  AccessGroup.find = () => ({ lean: async () => [] });
  doc.save = async () => doc;
  const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  try {
    await handle(path, method)({ body, params: { id: 'p1' }, query: {}, headers: { 'x-lis-user': u.email }, get: (n) => (String(n).toLowerCase() === 'x-lis-user' ? u.email : undefined) }, res);
  } finally {
    [Petition.findById, User.findOne, PetitionAuditLog.create, Role.find, AccessGroup.find] = orig;
  }
  return res;
}

// คำร้องปกติ (ไม่มีรอบขอตัวอย่างเพิ่ม) ที่ Lab บันทึกผลแล้ว รออนุมัติ
const labDoc = () => new Petition({
  petitionNo: 'QA-APPROVER', status: 'inProgress', routeTargets: ['lab'],
  submittedBy: { name: 'ผู้ขอ', department: 'ผลิต 01' },
  assignedTo: { employeeId: 'E1', name: 'analyst' },
  items: [{ seq: 1, batchNo: 'A', sampleName: 'x', sendToQc: false, sendToLab: true }],
  labCompletedAt: new Date(), labCompletedBy: 'analyst',
});
const qcDoc = () => new Petition({
  petitionNo: 'QA-APPROVER-QC', status: 'success', routeTargets: ['qc'],
  submittedBy: { name: 'ผู้ขอ', department: 'ผลิต 01' },
  items: [{ seq: 1, batchNo: 'A', sampleName: 'x', sendToQc: true, sendToLab: false }],
  qcCompletedAt: new Date(), qcCompletedBy: 'qc',
});

const cases = {
  'lab-approve': (u) => call('post', '/:id/lab-approve', labDoc(), u, {}),
  'lab-reject': (u) => call('post', '/:id/lab-reject', labDoc(), u, { note: 'แก้ค่า' }),
  approve: (u) => call('patch', '/:id', qcDoc(), u, { status: 'approved' }),
  reject: (u) => call('patch', '/:id', qcDoc(), u, { status: 'rejected', revisionNote: 'แก้', target: 'qc' }),
};

test('requester / lab-analyze ได้ 403 ทั้ง 4 route บนคำร้องปกติ', async () => {
  for (const [name, run] of Object.entries(cases)) {
    for (const u of [REQUESTER, ANALYST]) {
      const res = await run(u);
      assert.equal(res.statusCode, 403, `${name} ${u.name}: ${JSON.stringify(res.body)}`);
    }
  }
});

test('ผู้อนุมัติที่ถูกต้องผ่านด่านสิทธิ์', async () => {
  // lab-approve/lab-reject แตะ DB หลังด่านสิทธิ์ → ใช้คำร้องที่อนุมัติ Lab แล้ว: ผ่านด่านแล้วหยุดที่ 400/409 (ไม่ใช่ 403)
  const approvedLab = () => Object.assign(labDoc(), { labApprovedAt: new Date() });
  for (const u of [LAB_HEAD, LAB_APPROVER, ADMIN]) {
    let res = await call('post', '/:id/lab-approve', approvedLab(), u, {});
    assert.equal(res.statusCode, 400, `lab-approve ${u.name}: ${JSON.stringify(res.body)}`);
    res = await call('post', '/:id/lab-reject', approvedLab(), u, { note: 'แก้ค่า' });
    assert.equal(res.statusCode, 409, `lab-reject ${u.name}: ${JSON.stringify(res.body)}`);
  }
  for (const u of [QC_APPROVER, ADMIN]) {
    for (const name of ['approve', 'reject']) {
      const res = await cases[name](u);
      assert.equal(res.statusCode, 200, `${name} ${u.name}: ${JSON.stringify(res.body)}`);
    }
  }
});
