const test = require('node:test');
const assert = require('node:assert/strict');
const QCTestResult = require('../models/QCTestResult');
const StockUnit = require('../models/StockUnit');
const Petition = require('../models/Petition');
const qcResults = require('./qcResults');

test('PBZ ใช้ Peak area และ Internal std เฉพาะชื่อยาเดียวกันในวันนี้ รวมคำร้องเดียวกัน', async (context) => {
  let weightFilter;
  let dailyFilter;
  const pid = '6b1b74bfc8bf7ef67a23759c';
  context.mock.method(StockUnit, 'findOne', () => ({ sort: () => ({ select: () => ({ lean: async () => null }) }) }));
  context.mock.method(QCTestResult, 'findOne', (filter) => {
    weightFilter = filter;
    return { sort: () => ({ lean: async () => null }) };
  });
  const docs = [
    { commonName: 'PACLOBUTRAZOL 15% WP', values: { 'PBZ Std 1 Peak area 1': '999' } },
    { petitionId: pid, itemSeq: 2, values: { 'PBZ Std 1 Peak area 1': '219.502' } },
  ];
  context.mock.method(QCTestResult, 'find', (filter) => {
    dailyFilter = filter;
    return { sort: () => ({ select: () => ({ limit: () => ({ lean: async () => docs }) }) }) };
  });
  context.mock.method(Petition, 'find', () => ({ select: () => ({ lean: async () => [{ _id: pid, items: [{ seq: 2, commonName: 'PACLOBUTRAZOL 25% SC' }] }] }) }));

  const layer = qcResults.stack.find((entry) => entry.route?.path === '/paclobutrazol-std-weights');
  const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
  await layer.route.stack[0].handle({ query: { commonName: 'PACLOBUTRAZOL 25% SC', excludePetitionId: pid } }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(weightFilter.commonName, undefined, 'น้ำหนัก Std ยังใช้ค่าล่าสุดจนเปลี่ยนขวด');
  assert.equal(dailyFilter.petitionId, undefined, 'ใบอื่นในคำร้องเดียวกันใช้ Std ร่วมกัน');
  assert.deepEqual(res.body.internalStd, { 'PBZ Std 1 Peak area 1': '219.502' });
  assert.ok(dailyFilter.updatedAt.$gte instanceof Date);
  assert.ok(Date.now() - dailyFilter.updatedAt.$gte.getTime() < 24 * 3600 * 1000);
});
