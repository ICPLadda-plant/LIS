const test = require('node:test');
const assert = require('node:assert/strict');
const PhysicalResult = require('../models/PhysicalResult');
const Petition = require('../models/Petition');
const PetitionAuditLog = require('../models/PetitionAuditLog');
const router = require('./physicalResults');

async function post(context, user, body = {}) {
  const writes = [];
  const audits = [];
  const petition = { _id: '507f1f77bcf86cd799439011', petitionNo: 'P-1', status: 'pendingReview', items: [{ sampleId: 'S1' }], async save() { return this; } };
  context.mock.method(Petition, 'findOne', async () => petition);
  context.mock.method(PhysicalResult, 'findOneAndUpdate', async (filter, update) => { writes.push({ filter, update }); return update; });
  context.mock.method(PetitionAuditLog, 'create', async (entry) => { audits.push(entry); return entry; });
  const layer = router.stack.find((entry) => entry.route?.path === '/' && entry.route.methods.post);
  const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; } };
  await layer.route.stack[0].handle({ currentUser: user, body: { sampleId: 'S1', density: '1.05', actor: 'ปลอม', hacked: true, ...body }, headers: {}, get: () => undefined }, res);
  await new Promise((resolve) => setImmediate(resolve));
  return { res, writes, audits };
}

test('physical-results บังคับ login และสิทธิ์ QC', async (context) => {
  assert.equal((await post(context, null)).res.statusCode, 401);
  assert.equal((await post(context, { name: 'Lab', roles: ['lab-analyze'] })).res.statusCode, 403);
});

test('physical-results ใช้ actor จริงและทิ้ง field นอก whitelist', async (context) => {
  const { res, writes, audits } = await post(context, { name: 'QC จริง', email: 'qc@x', roles: ['qc-staff'] });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.deepEqual(writes[0].update, { sampleId: 'S1', density: '1.05' });
  assert.equal(audits[0].actor, 'QC จริง');
});
