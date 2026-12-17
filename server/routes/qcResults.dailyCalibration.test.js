const test = require('node:test');
const assert = require('node:assert/strict');
const QCTestResult = require('../models/QCTestResult');
const Petition = require('../models/Petition');
const DailyCalibrationClear = require('../models/DailyCalibrationClear');
const User = require('../models/User');
const qcResults = require('./qcResults');

const R = 'ค่า Correlation coefficient ( r ) ที่ได้';
const handler = (path, method) => qcResults.stack.find((e) => e.route?.path === path && e.route.methods[method]).route.stack[0].handle;
const response = () => ({ statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } });
const req = (body = {}) => ({ body, query: {}, headers: {}, currentUser: { name: 'QC', roles: ['qc-staff'], status: 'active' }, get: () => undefined });

test('ผลใบเดิมยังอยู่ข้ามวัน แต่ไม่ใช้เติมผลของวันใหม่', async (context) => {
  context.mock.method(Petition, 'findById', () => ({ select: () => ({ lean: async () => ({ status: 'inProgress' }) }) }));
  const yesterday = new Date(Date.now() - 24 * 3600 * 1000);
  const values = { 'Area Inj.1': '123', 'CCS Conc. (mg/mL)': '0.5', 'Control Sample': '51' };
  const doc = { values, commonName: 'CLOMAZONE 48% EC', calibStamps: Object.keys(values).map((label) => ({ label, at: yesterday })), enteredAt: new Date() };
  context.mock.method(QCTestResult, 'find', () => ({ lean: async () => [doc], sort: () => ({ select: () => ({ limit: () => ({ lean: async () => [doc] }) }) }) }));
  context.mock.method(DailyCalibrationClear, 'find', () => ({ lean: async () => [] }));
  const saved = response();
  await handler('/:petitionId', 'get')({ ...req(), params: { petitionId: 'p1' } }, saved);
  assert.deepEqual(saved.body[0].values, values);
  const daily = response();
  await handler('/daily-calibration', 'get')(req(), daily);
  assert.equal(daily.statusCode, 200);
  assert.deepEqual(daily.body, {});
});

test('GET /daily-calibration ดึงเฉพาะวันนี้ และไม่ใช้ค่าที่ถูกล้าง', async (context) => {
  let filter;
  const now = new Date();
  const earlier = new Date(Math.max(now.getTime() - 60 * 1000, now.getTime() - 1));
  context.mock.method(QCTestResult, 'find', (f) => {
    filter = f;
    return { sort: () => ({ select: () => ({ limit: () => ({ lean: async () => [
      { values: { [R]: '0.9991' }, calibStamps: [{ label: R, at: earlier }], commonName: 'X 1%' },
      { values: { [R]: '0.9995' }, calibStamps: [{ label: R, at: now }], commonName: 'X 1%' },
    ] }) }) }) };
  });
  context.mock.method(DailyCalibrationClear, 'find', () => ({ lean: async () => [{ label: R, substance: 'x', value: '0.9995', clearedAt: new Date(now.getTime() + 1000) }] }));
  const res = response();
  await handler('/daily-calibration', 'get')(req(), res);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  const since = filter.$or[0]['calibStamps.at'].$gte;
  assert.ok(since instanceof Date && now.getTime() - since.getTime() <= 24 * 3600 * 1000);
  assert.equal(res.body[R].any, undefined);
  assert.equal(res.body[R].bySubstance.x, '0.9991');
});

test('POST /daily-calibration/clear บันทึกค่าที่ล้าง (ค่ารวม + ตามสาร Area)', async (context) => {
  let saved;
  context.mock.method(User, 'findOne', () => ({ lean: async () => null }));
  context.mock.method(DailyCalibrationClear, 'insertMany', async (docs) => { saved = docs; return docs; });
  const res = response();
  await handler('/daily-calibration/clear', 'post')(req({
    entries: [{ key: R, value: '0.9995' }, { key: 'Area Inj.1', value: '111' }, { key: 'Control ช่วงต่ำสุด', value: '1' }, { key: 'CCS Conc. (mg/mL)', value: '' }],
    commonName: 'CLOMAZONE 48% EC', petitionId: 'p1', itemSeq: 2,
  }), res);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.deepEqual(saved.map((d) => [d.label, d.substance, d.value]), [[R, 'clomazone', '0.9995'], ['Area Inj.1', 'clomazone', '111']]);
});

test('POST /daily-calibration/clear ต้องเข้าสู่ระบบ', async () => {
  const res = response();
  await handler('/daily-calibration/clear', 'post')({ ...req({ entries: [{ key: R, value: '1' }] }), currentUser: undefined }, res);
  assert.equal(res.statusCode, 401);
});
