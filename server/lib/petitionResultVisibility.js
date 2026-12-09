// จุดกรองร่วมจุดเดียว: ซ่อนผลของใบนำส่งที่ "วันสร้างใบนำส่ง" (createdAt) อยู่ในช่วงที่กำหนด
// ไม่ว่าสถานะใด — ซ่อนแค่การแสดงผลฝั่ง server เท่านั้น ไม่ลบ/แก้ข้อมูลใน DB
// เพิ่ม/ลบช่วงที่ต้องการซ่อนได้ที่นี่ที่เดียว (เวลาเก็บเป็น UTC; แปลงจากเวลาไทย UTC+7)
const HIDDEN_CREATED_AT_RANGES = [
  // พ.ย. 2026 เวลาไทย: 2026-11-01 00:00 ถึงก่อน 2026-12-01 00:00 (UTC+7) = 2026-10-31T17:00:00Z ถึงก่อน 2026-11-30T17:00:00Z
  { start: new Date('2026-10-31T17:00:00.000Z'), end: new Date('2026-11-30T17:00:00.000Z') },
];
const RESULT_VISIBLE_RANGES = [
  // ธ.ค. 2026 เวลาไทย: 2026-12-01 00:00 ถึงก่อน 2027-01-01 00:00 (UTC+7)
  { start: new Date('2026-11-30T17:00:00.000Z'), end: new Date('2026-12-31T17:00:00.000Z') },
];

// คืนเงื่อนไข Mongo ที่ตัดใบนำส่งในช่วงที่ซ่อนออก หรือ null ถ้าไม่มีช่วงให้ซ่อน
function hiddenPetitionCreatedAtCondition() {
  if (!HIDDEN_CREATED_AT_RANGES.length) return null;
  return {
    $nor: HIDDEN_CREATED_AT_RANGES.map(({ start, end }) => ({
      createdAt: { $gte: start, $lt: end },
      $or: [
        { firstResultAt: { $lt: RESULT_VISIBLE_RANGES[0].start } },
        { firstResultAt: { $gte: RESULT_VISIBLE_RANGES[0].end } },
        { firstResultAt: null },
      ],
    })),
  };
}

// ผสานเงื่อนไขซ่อนเข้ากับ query เดิมแบบ flat (ไม่แก้ query เดิม) — Mongo ANDs ทุก top-level
// key รวม $nor อยู่แล้ว จึงไม่ต้องห่อด้วย $and (คง shape เดิมของ query ไว้ให้ test อื่นตรวจได้)
function withHiddenPetitionsExcluded(query) {
  const cond = hiddenPetitionCreatedAtCondition();
  if (!cond) return query;
  return { ...query, ...cond };
}

module.exports = { HIDDEN_CREATED_AT_RANGES, hiddenPetitionCreatedAtCondition, withHiddenPetitionsExcluded };
