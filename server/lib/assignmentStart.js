// สถานะ "เริ่มงานแล้ว" ต่อกลุ่มสาร/ใบนำส่ง (groupKey) — mirror ของ src/lib/assignmentStart.ts
// groupKey = `${sample}||${common}[@@YYYY-MM-DD][##L189/69][$$idx]` (src/lib/labSubstanceGroups.ts)
// กติกา: กลุ่มเริ่มงานแล้วเมื่อ
//   1) entry ของกลุ่มใน substanceAssignments มี acceptedAt, หรือ
//   2) ผู้รับของกลุ่มคือผู้รับหลัก (assignedTo) ที่กดเริ่มงานแล้ว และวันส่งของกลุ่ม <= วันที่กดเริ่ม (Asia/Bangkok)
//      (กลุ่มไม่มีวันส่ง = เริ่มพร้อมผู้รับหลัก) — งานพรุ่งนี้ที่ assign ล่วงหน้าจึงยังไม่นับว่าเริ่ม
'use strict';

const DAY_RX = /@@(\d{4}-\d{2}-\d{2})/;

function groupDayKey(groupKey) {
  const m = DAY_RX.exec(String(groupKey || ''));
  return m ? m[1] : null;
}

function bangkokDayKey(value) {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return new Date(d.getTime() + 7 * 3600 * 1000).toISOString().slice(0, 10);
}

function plain(entry) {
  return entry && typeof entry.toObject === 'function' ? entry.toObject() : entry;
}

/** ผู้รับของกลุ่ม: entry ใน substanceAssignments หรือผู้รับหลักเมื่อมอบหมายทั้งใบ */
function groupAssignee(doc, groupKey) {
  const entries = (doc?.substanceAssignments || []).map(plain);
  const entry = entries.find((e) => e.groupKey === groupKey);
  if (entry) return entry;
  if (entries.length === 0 && doc?.assignedTo?.employeeId) return { ...plain(doc.assignedTo), groupKey };
  return null;
}

function isGroupStarted(doc, groupKey) {
  const entry = groupAssignee(doc, groupKey);
  if (!entry) return false;
  if (entry.acceptedAt) return true;
  const primary = doc?.assignedTo;
  if (!primary?.acceptedAt || !primary.employeeId || entry.employeeId !== primary.employeeId) return false;
  const day = groupDayKey(groupKey);
  if (!day) return true;
  const startedDay = bangkokDayKey(primary.acceptedAt);
  return Boolean(startedDay) && day <= startedDay;
}

module.exports = { groupDayKey, bangkokDayKey, groupAssignee, isGroupStarted };
