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

test('ตัวอย่างเก่าที่ถูกแก้วันนี้ ไม่ทับค่าของตัวอย่างวันนี้', () => {
  const out = pickDailyCalibration([
    doc({ [R]: '0.99974' }, { [R]: { at: today(9) } }, { commonName: 'X 1%', enteredAt: today(9) }),
    doc({ [R]: '0.99965' }, { [R]: { at: today(10) } }, { commonName: 'X 1%', enteredAt: yesterday }),
  ], [], NOW);
  assert.equal(out[R].bySubstance.x, '0.99974');
});

const X = { commonName: 'X 1%' };

test('ใช้ค่าล่าสุดของวันนี้', () => {
  const out = pickDailyCalibration([
    doc({ [R]: '0.9991' }, { [R]: { at: today(8) } }, X),
    doc({ [R]: '0.9995' }, { [R]: { at: today(10) } }, X),
  ], [], NOW);
  assert.equal(out[R].bySubstance.x, '0.9995');
});

test('ล้างแล้วไม่เติมซ้ำ และ fallback ไปค่าล่าสุดของวันนี้ที่ไม่ถูกล้าง', () => {
  const docs = [doc({ [R]: '0.9991' }, { [R]: { at: today(8) } }, X), doc({ [R]: '0.9995' }, { [R]: { at: today(10) } }, X)];
  const out = pickDailyCalibration(docs, [{ label: R, substance: 'x', value: '0.9995', clearedAt: today(11) }], NOW);
  assert.equal(out[R].bySubstance.x, '0.9991');
  const none = pickDailyCalibration(docs, [
    { label: R, substance: 'x', value: '0.9995', clearedAt: today(11) },
    { label: R, substance: 'x', value: '0.9991', clearedAt: today(11) },
  ], NOW);
  assert.equal(none[R].bySubstance.x, undefined);
});

test('ล้างแล้วกรอกค่าใหม่ (แม้ค่าเดิม) หลังเวลาล้าง ใช้ค่าใหม่', () => {
  const docs = [doc({ [R]: '0.9995' }, { [R]: { at: today(12) } }, X)];
  const out = pickDailyCalibration(docs, [{ label: R, substance: 'x', value: '0.9995', clearedAt: today(11) }], NOW);
  assert.equal(out[R].bySubstance.x, '0.9995');
});

test('r ตามสาร: ไม่มีค่ารวม any ข้ามสาร', () => {
  const out = pickDailyCalibration([
    doc({ [R]: '0.99990' }, { [R]: { at: today(9) } }, { commonName: 'ANILOFOS 30% EC' }),
    doc({ [`${R}::CLOMAZONE`]: '0.99800' }, { [`${R}::CLOMAZONE`]: { at: today(10) } }),
  ], [], NOW);
  assert.equal(out[R].any, undefined);
  assert.deepEqual(out[R].bySubstance, { anilofos: '0.99990', clomazone: '0.99800' });
});

test('ทศนิยม/ศูนย์ท้ายคงตามที่กรอก', () => {
  const vals = { 'Area Inj.1': '12345.678', 'Mid-level Standard Conc. (mg/mL)': '0.5020', [CCS]: '0.5010', 'Control Sample': '98.50' };
  const stamps = Object.fromEntries(Object.keys(vals).map((k) => [k, { at: today(9) }]));
  const out = pickDailyCalibration([doc(vals, stamps, { commonName: 'ANILOFOS 30% EC' })], [], NOW);
  for (const [k, v] of Object.entries(vals)) assert.equal(out[k].bySubstance.anilofos, v);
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

test('drugKey คงตัวเลขในชื่อสาร (2,4-D) และสารเดิมได้ key เดิม', () => {
  const { drugKey } = require('./dailyCalibration');
  assert.equal(drugKey('2,4-D-BUTYL 60% EC'), '24dbutyl');
  assert.notEqual(drugKey('2,4-D DIMETHYLAMMONIUM 84% SL'), drugKey('2,4-D-BUTYL 60% EC'));
  assert.equal(drugKey('GLUFOSINATE-AMMONIUM 15% W/V SL (GREEN)'), 'glufosinateammonium');
  assert.equal(drugKey('GLUFOSINATE-AMMONIUM 15% W/V SL (BLUE)'), 'glufosinateammonium');
  assert.equal(drugKey('Cartap HCl 4% GR'), 'cartaphcl');
  assert.equal(drugKey('ABAMECTIN 1.8% W/V EC'), 'abamectin');
  const { substanceNameKey } = require('./dailyCalibration');
  assert.equal(substanceNameKey('2,4-d', 'ANILOFOS 27.84% + 2,4-D BE 66.55%'), substanceNameKey('2,4-d-butyl', '2,4-D-BUTYL 3.76% + ANILOFOS 1.5% GR (RED)'));
  assert.notEqual(substanceNameKey('2,4-d', '2,4-D DIMETHYLAMMONIUM 84% SL'), '24dbutyl');
});

test('สารขึ้นต้นตัวเลข (2,4-D-BUTYL) ได้ค่า Area ของวันนี้แยกตามสาร', () => {
  const out = pickDailyCalibration([
    doc({ 'Area Inj.1::2,4-D-BUTYL': '555' }, { 'Area Inj.1::2,4-D-BUTYL': { at: today(9) } }),
    doc({ 'Area Inj.1': '777' }, { 'Area Inj.1': { at: today(9) } }, { commonName: '2,4-D DIMETHYLAMMONIUM 84% SL' }),
  ], [], NOW);
  assert.equal(out['Area Inj.1'].bySubstance['24dbutyl'], '555');
  assert.equal(out['Area Inj.1'].bySubstance['24ddimethylammonium'], '777');
});
