const test = require('node:test');
const assert = require('node:assert/strict');
const { hiddenPetitionCreatedAtCondition, withHiddenPetitionsExcluded } = require('./petitionResultVisibility');

// ประเมินเงื่อนไข $nor ง่าย ๆ เหมือน Mongo: ผ่าน = ไม่ถูกซ่อน
function matchesCondition(createdAt, condition) {
  if (!condition.$nor) return true;
  return !condition.$nor.some((clause) => {
    const range = clause.createdAt;
    if (!(createdAt >= range.$gte && createdAt < range.$lt)) return false;
    const resultAt = clause.__resultAt;
    return !resultAt || clause.$or.some(({ firstResultAt }) => {
      if (firstResultAt === null) return resultAt === null;
      if (firstResultAt.$lt) return resultAt < firstResultAt.$lt;
      return resultAt >= firstResultAt.$gte;
    });
  });
}

test('พ.ย. 2026 (เวลาไทย) ถูกซ่อนทั้งเดือน', () => {
  const cond = hiddenPetitionCreatedAtCondition();
  const samples = [
    new Date('2026-11-01T00:00:00+07:00'), // ต้นเดือน
    new Date('2026-11-15T12:00:00+07:00'), // กลางเดือน
    new Date('2026-11-30T23:59:59+07:00'), // ปลายเดือน
  ];
  for (const d of samples) assert.equal(matchesCondition(d, cond), false, d.toISOString());
});

test('ใบนำส่ง พ.ย. 2026 ที่บันทึกผลใน ธ.ค. 2026 แสดงได้', () => {
  const cond = hiddenPetitionCreatedAtCondition();
  const clause = { ...cond.$nor[0], __resultAt: new Date('2026-12-10T12:00:00+07:00') };
  assert.equal(matchesCondition(new Date('2026-11-15T12:00:00+07:00'), { $nor: [clause] }), true);
});

test('พ.ย. 2025 (ปีอื่น) ยังแสดงปกติ', () => {
  const cond = hiddenPetitionCreatedAtCondition();
  const d = new Date('2025-11-15T12:00:00+07:00');
  assert.equal(matchesCondition(d, cond), true);
});

test('ต.ค. 2026 และ ธ.ค. 2026 ยังแสดงปกติ (ขอบเขตวัน)', () => {
  const cond = hiddenPetitionCreatedAtCondition();
  const beforeNov = new Date('2026-10-31T23:59:59+07:00');
  const afterNov = new Date('2026-12-01T00:00:00+07:00');
  assert.equal(matchesCondition(beforeNov, cond), true);
  assert.equal(matchesCondition(afterNov, cond), true);
});

test('withHiddenPetitionsExcluded ผสานเงื่อนไขเดิมแบบ flat โดยไม่แก้ query เดิม', () => {
  const original = { status: 'approved' };
  const merged = withHiddenPetitionsExcluded(original);
  assert.deepEqual(original, { status: 'approved' }, 'query เดิมต้องไม่ถูกแก้');
  assert.equal(merged.status, 'approved');
  assert.ok(merged.$nor);
});
