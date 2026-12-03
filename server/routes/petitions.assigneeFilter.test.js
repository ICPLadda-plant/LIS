const test = require('node:test');
const assert = require('node:assert/strict');
const router = require('./petitions');
const Petition = require('../models/Petition');
const User = require('../models/User');

// ตัวกรอง "คน" (?assignee=) หน้า Lab — กรองทั้งชุดฝั่ง server, total/สถิติสอดคล้อง, รายชื่อมาจากทั้งชุด, ไม่ขยายสิทธิ์

function handler(path, method) {
  const layer = router.stack.find((e) => e.route && e.route.path === path && e.route.methods[method]);
  return layer.route.stack[0].handle;
}

async function list(query, user = { _id: 'u1', email: 'head@lab.test', roles: ['lab-head'], status: 'active' }) {
  const orig = { find: Petition.find, count: Petition.countDocuments, agg: Petition.aggregate, distinct: Petition.distinct, userFindOne: User.findOne };
  const seen = { find: null, counts: [], aggs: [], distinct: [] };
  Petition.find = (q) => { seen.find = q; return { sort: () => ({ skip: () => ({ limit: async () => [] }) }) }; };
  Petition.countDocuments = async (q) => { seen.counts.push(q); return 3; };
  Petition.aggregate = async (p) => { seen.aggs.push(p); return []; };
  Petition.distinct = async (field, q) => { seen.distinct.push({ field, q }); return ['สมหญิง', 'สมชาย', '', null, 'สมชาย']; };
  User.findOne = () => ({ lean: async () => user });
  const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  try {
    await handler('/', 'get')({ query, params: {}, body: {}, headers: {}, get: (h) => (String(h).toLowerCase() === 'x-lis-user' ? user?.email || '' : undefined) }, res);
  } finally {
    Object.assign(Petition, { find: orig.find, countDocuments: orig.count, aggregate: orig.agg, distinct: orig.distinct });
    User.findOne = orig.userFindOne;
  }
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  return { seen, body: res.body };
}

const LAB = { status: 'sampleSent,pendingReview,inProgress,success', labPending: 'true', page: '2', limit: '50' };

test('assignee=<ชื่อ> กรองรายการ + total + summary ทั้งชุดฝั่ง server', async () => {
  const { seen } = await list({ ...LAB, assignee: 'สมชาย' });
  assert.deepEqual(seen.find.$and[1], { 'assignedTo.name': 'สมชาย' });
  assert.equal(seen.find.$and[0].labApprovedAt, null, 'เงื่อนไขเดิมยังอยู่');
  assert.deepEqual(seen.counts[0].$and[1], { 'assignedTo.name': 'สมชาย' }, 'total');
  assert.deepEqual(seen.counts[1].$and[1], { 'assignedTo.name': 'สมชาย' }, 'summaryTotal');
  assert.deepEqual(seen.aggs[0][0].$match.$and[1], { 'assignedTo.name': 'สมชาย' }, 'statusCounts');
});

test('assignee=__none__ = ยังไม่มีผู้รับ', async () => {
  const { seen } = await list({ ...LAB, assignee: '__none__' });
  const cond = seen.find.$and[1];
  assert.ok(cond.$or.some((c) => c['assignedTo.name'] === null));
  assert.ok(cond.$or.some((c) => c['assignedTo.name'] && c['assignedTo.name'].$exists === false));
});

test('ไม่ส่ง assignee = query เดิม (ไม่เปลี่ยนพฤติกรรม)', async () => {
  const { seen, body } = await list({ ...LAB });
  assert.equal(seen.find.$and, undefined);
  assert.equal(body.assignees, undefined);
});

test('ผู้ใช้ทั่วไปใส่ชื่อคนอื่น → AND กับเงื่อนไขสิทธิ์เดิม (assignedToName ของตัวเอง) จึงไม่เห็นงานคนอื่น', async () => {
  const { seen } = await list({ ...LAB, assignedToName: 'ฉันเอง', assignee: 'คนอื่น' });
  const [base, cond] = seen.find.$and;
  const scope = base.$and ? base.$and.find((c) => c.$or) : base;
  assert.ok(JSON.stringify(scope).includes('ฉันเอง'), 'เงื่อนไขสิทธิ์เดิมยังบังคับ');
  assert.ok(!JSON.stringify(base).includes('คนอื่น'));
  assert.deepEqual(cond, { 'assignedTo.name': 'คนอื่น' });
});

test('includeAssignees=true → รายชื่อจากทั้งชุดก่อนกรองคน (distinct) + hasNone', async () => {
  const { seen, body } = await list({ ...LAB, assignee: 'สมชาย', includeAssignees: 'true' });
  assert.equal(seen.distinct[0].field, 'assignedTo.name');
  const [scope, live] = seen.distinct[0].q.$and;
  assert.deepEqual(live, { deletedAt: null }, 'distinct ไม่ผ่าน soft-delete hook จึงต้องตัดคำร้องที่ถูกลบเอง');
  assert.ok(!JSON.stringify(scope).includes('สมชาย'), 'รายชื่อไม่ถูกกรองด้วยคนที่เลือก');
  assert.equal(scope.labApprovedAt, null, 'แต่ใช้ขอบเขตเดิม');
  assert.deepEqual(body.assignees.names, ['สมชาย', 'สมหญิง'].sort((a, b) => a.localeCompare(b, 'th')));
  assert.equal(body.assignees.hasNone, true);
});

const ANALYST = { _id: 'u9', email: 'somchai@lab.test', name: 'QA สมชาย', employeeId: 'E9', roles: ['lab-analyze'], status: 'active' };

test('lab-analyze ตัด assignedToName + assignee=คนอื่น → server บังคับงานของตัวเองจาก session, ไม่ใช้ assignee', async () => {
  const { seen, body } = await list({ ...LAB, assignee: 'QA สมหญิง', includeAssignees: 'true' }, ANALYST);
  const json = JSON.stringify(seen.find);
  assert.ok(json.includes('"assignedTo.employeeId":"E9"'), json);
  assert.ok(json.includes('QA สมชาย'));
  assert.ok(!json.includes('QA สมหญิง'), 'ไม่ใช้ชื่อคนอื่นจาก param');
  assert.equal(body.assignees, undefined, 'ไม่คืนรายชื่อ');
  assert.equal(seen.distinct.length, 0);
  assert.ok(JSON.stringify(seen.counts[0]).includes('"assignedTo.employeeId":"E9"'), 'total ก็ถูกจำกัด');
});

test('lab-analyze ส่ง assignedToName=คนอื่น → ยัง AND กับงานตัวเอง (ไม่เห็นงานคนอื่น)', async () => {
  const { seen } = await list({ ...LAB, assignedToName: 'QA สมหญิง' }, ANALYST);
  const and = seen.find.$and;
  assert.ok(and.some((c) => JSON.stringify(c).includes('"assignedTo.employeeId":"E9"')));
});

test('ไม่ได้ login + labPending → ไม่เห็นงานใด', async () => {
  const { seen } = await list({ ...LAB }, null);
  assert.ok(JSON.stringify(seen.find).includes('"_id":{"$exists":false}'));
});

test('admin คงเดิม: assignee/includeAssignees ใช้ได้', async () => {
  const { seen, body } = await list({ ...LAB, assignee: 'QA สมหญิง', includeAssignees: 'true' }, { _id: 'a', email: 'admin@lab.test', roles: ['admin'], status: 'active' });
  assert.ok(JSON.stringify(seen.find).includes('QA สมหญิง'));
  assert.ok(body.assignees);
});

test('หน้าอื่นที่ไม่ใช่มุม Lab (ไม่มี labPending) ไม่ถูกจำกัดเพิ่ม', async () => {
  const { seen } = await list({ status: 'sampleSent', page: '1', limit: '50' }, ANALYST);
  assert.ok(!JSON.stringify(seen.find).includes('E9'));
});

test('soft delete: hook ของ plugin ครอบ countDocuments แต่ไม่ครอบ distinct (เหตุผลที่ assigneeOptions ใส่ deletedAt เอง)', () => {
  const { QUERY_HOOKS } = require('../lib/softDelete');
  if (QUERY_HOOKS) {
    assert.ok(QUERY_HOOKS.includes('countDocuments'));
    assert.ok(!QUERY_HOOKS.includes('distinct'));
  }
});
