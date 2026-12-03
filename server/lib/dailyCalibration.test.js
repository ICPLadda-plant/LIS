const test = require('node:test');
const assert = require('node:assert/strict');
const { pickDailyCalibration, bkkDayStart } = require('./dailyCalibration');

const R = 'ค่า Correlation coefficient ( r ) ที่ได้';
const CCS = 'CCS Conc. (mg/mL)';
// 2026-12-02 15:00 เวลาไทย
const NOW = new Date('2026-12-02T08:00:00Z');
const today = (h) => new Date(Date.UTC(2026, 11, 2, h - 7));
const yesterday = new Date('2026-12-01T10:00:00Z');
const doc = (values, stamps = {}, extra = {}) => ({
  values,
  calibStamps: Object.entries(stamps).map(([label, s]) => ({ label, ...s })),
  ...extra,
});

test('bkkDayStart = เที่ยงคืนเวลาไทย', () => {
  assert.equal(bkkDayStart(NOW).toISOString(), '2026-12-01T17:00:00.000Z');
});

test('ไม่ข้ามวัน: ค่าของเมื่อวานไม่ถูกใช้ ไม่มีค่าวันนี้ = ว่าง', () => {
  const out = pickDailyCalibration([doc({ [R]: '0.99993', [CCS]: '105.835' }, { [R]: { at: yesterday }, [CCS]: { at: yesterday } })], [], NOW);
  assert.deepEqual(out, {});
});

test('ค่าที่ระบบเติม (auto) ไม่นับเป็นต้นทาง แม้ stamp เป็นวันนี้', () => {
  const out = pickDailyCalibration([doc({ [R]: '0.99993' }, { [R]: { at: today(9), auto: true } })], [], NOW);
  assert.equal(out[R], undefined);
});

test('ใช้ค่าล่าสุดของวันนี้', () => {
  const out = pickDailyCalibration([
    doc({ [R]: '0.9991' }, { [R]: { at: today(8) } }),
    doc({ [R]: '0.9995' }, { [R]: { at: today(10) } }),
  ], [], NOW);
  assert.equal(out[R].any, '0.9995');
});

test('ล้างแล้วไม่เติมซ้ำ และ fallback ไปค่าล่าสุดของวันนี้ที่ไม่ถูกล้าง', () => {
  const docs = [doc({ [R]: '0.9991' }, { [R]: { at: today(8) } }), doc({ [R]: '0.9995' }, { [R]: { at: today(10) } })];
  const out = pickDailyCalibration(docs, [{ label: R, substance: '', value: '0.9995', clearedAt: today(11) }], NOW);
  assert.equal(out[R].any, '0.9991');
  const none = pickDailyCalibration(docs, [
    { label: R, substance: '', value: '0.9995', clearedAt: today(11) },
    { label: R, substance: '', value: '0.9991', clearedAt: today(11) },
  ], NOW);
  assert.equal(none[R].any, undefined);
});

test('ล้างแล้วกรอกค่าใหม่ (แม้ค่าเดิม) หลังเวลาล้าง ใช้ค่าใหม่', () => {
  const docs = [doc({ [R]: '0.9995' }, { [R]: { at: today(12) } })];
  const out = pickDailyCalibration(docs, [{ label: R, substance: '', value: '0.9995', clearedAt: today(11) }], NOW);
  assert.equal(out[R].any, '0.9995');
});

test('Area Inj แยกตามสาร ล้างของสารหนึ่งไม่กระทบอีกสาร', () => {
  const docs = [
    doc({ 'Area Inj.1': '111' }, { 'Area Inj.1': { at: today(9) } }, { commonName: 'CLOMAZONE 48% EC' }),
    doc({ 'Area Inj.1': '222' }, { 'Area Inj.1': { at: today(9) } }, { commonName: 'ANILOFOS 30% EC' }),
  ];
  const out = pickDailyCalibration(docs, [{ label: 'Area Inj.1', substance: 'clomazone', value: '111', clearedAt: today(10) }], NOW);
  assert.equal(out['Area Inj.1'].any, undefined);
  assert.equal(out['Area Inj.1'].bySubstance.clomazone, undefined);
  assert.equal(out['Area Inj.1'].bySubstance.anilofos, '222');
});
