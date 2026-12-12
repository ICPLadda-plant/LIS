const test = require('node:test');
const assert = require('node:assert/strict');
const QCTestResult = require('../models/QCTestResult');
const StockUnit = require('../models/StockUnit');
const qcResults = require('./qcResults');

test('PBZ ใช้ Peak area และ Internal std ล่าสุดวันนี้จากรายการอื่น รวมใบเดียวกันและเอกสารที่ไม่มี commonName', async (context) => {
  let weightFilter;
  let dailyFilter;
  context.mock.method(StockUnit, 'findOne', () => ({ sort: () => ({ select: () => ({ lean: async () => null }) }) }));
  context.mock.method(QCTestResult, 'findOne', (filter) => {
    weightFilter = filter;
    return { sort: () => ({ lean: async () => null }) };
  });
  context.mock.method(QCTestResult, 'find', (filter) => {
    dailyFilter = filter;
    return { sort: () => ({ select: () => ({ limit: () => ({ lean: async () => [
      { values: { 'PBZ Std 1 Peak area 1': '3773-area' } },
    ] }) }) }) };
  });

  const layer = qcResults.stack.find((entry) => entry.route?.path === '/paclobutrazol-std-weights');
  const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
  const petitionId = '507f1f77bcf86cd799439011';
  await layer.route.stack[0].handle({ query: { commonName: 'PACLOBUTRAZOL 25% SC', excludePetitionId: petitionId, excludeItemSeq: '4' } }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(weightFilter.commonName, undefined, 'น้ำหนัก Std ยังใช้ค่าล่าสุดจนเปลี่ยนขวด');
  assert.deepEqual(dailyFilter.$and, [{ $or: [
    { commonName: 'PACLOBUTRAZOL 25% SC' },
    { commonName: '' },
    { commonName: { $exists: false } },
  ] }]);
  assert.deepEqual(dailyFilter.$nor, [{ petitionId, itemSeq: 4 }], 'กันเฉพาะรายการตัวเอง ไม่กันรายการอื่นในใบเดียวกัน');
  assert.ok(dailyFilter.updatedAt.$gte instanceof Date);
  assert.ok(Date.now() - dailyFilter.updatedAt.$gte.getTime() < 24 * 3600 * 1000);
  assert.equal(res.body.internalStd['PBZ Std 1 Peak area 1'], '3773-area');
});
