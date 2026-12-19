// สถานะ "เริ่มงานแล้ว" ต่อกลุ่มสาร/ใบนำส่ง (groupKey) — mirror ของ src/lib/assignmentStart.ts
// groupKey = `${sample}||${common}[@@YYYY-MM-DD][##L189/69][$$idx]` (src/lib/labSubstanceGroups.ts)
// จับคู่ entry กับกลุ่มด้วยกติกาเดียวกับแอป (assignmentKeyCovers/assignmentsForGroup): key ตรงกันก่อน ไม่มีจึงใช้ key เก่าที่ครอบกลุ่ม
// กลุ่มเริ่มงานแล้วเมื่อ
//   1) entry ที่ครอบกลุ่มมี acceptedAt, หรือ
//   2) ผู้รับของกลุ่มคือผู้รับหลัก (assignedTo) ที่กดเริ่มงานแล้ว และวันส่งของกลุ่ม <= วันที่กดเริ่ม (Asia/Bangkok)
//      (กลุ่มไม่มีวันส่ง = เริ่มพร้อมผู้รับหลัก) — งานพรุ่งนี้ที่ assign ล่วงหน้าจึงยังไม่นับว่าเริ่ม
'use strict';

const DAY = '@@';
const LABEL = '##';
const SUB = '$$';

function parseGroupKey(groupKey) {
  const [withoutSub, sub] = String(groupKey || '').split(SUB);
  const [withoutLabel, label] = withoutSub.split(LABEL);
  const [base, day] = withoutLabel.split(DAY);
  return { base, day, label, sub };
}

/** mirror src/lib/labSubstanceGroups.ts assignmentKeyCovers */
function assignmentKeyCovers(assignedKey, groupKey) {
  if (assignedKey === groupKey) return true;
  const a = parseGroupKey(assignedKey);
  const g = parseGroupKey(groupKey);
  return a.base === g.base
    && (a.sub === g.sub || g.sub === undefined)
    && (a.day === undefined || a.day === g.day)
    && (a.label === undefined || a.label === g.label);
}

function plain(entry) {
  return entry && typeof entry.toObject === 'function' ? entry.toObject() : entry;
}

/** mirror assignmentsForGroup */
function assignmentsForGroup(entries, groupKey) {
  const exact = entries.filter((e) => e.groupKey === groupKey);
  return exact.length ? exact : entries.filter((e) => assignmentKeyCovers(e.groupKey, groupKey));
}

function groupDayKey(groupKey) {
  return parseGroupKey(groupKey).day || null;
}

function bangkokDayKey(value) {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return new Date(d.getTime() + 7 * 3600 * 1000).toISOString().slice(0, 10);
}

/** ผู้รับของกลุ่ม (entry แรกที่ครอบ) หรือผู้รับหลักเมื่อมอบหมายทั้งใบ */
function groupAssignees(doc, groupKey) {
  const entries = (doc?.substanceAssignments || []).map(plain);
  const found = assignmentsForGroup(entries, groupKey);
  if (found.length) return found;
  if (entries.length === 0) {
    // ผู้รับของชุดก่อน (งานพ่วงเปลี่ยนคนรายชุดใน slipStates) แล้วจึงผู้รับหลัก
    const { label } = parseGroupKey(groupKey);
    const { approvalSlipSets } = require('./approvalSlipSets');
    const keys = new Set(approvalSlipSets(doc).filter((s) => label === undefined || s.labels.some((l) => normLabel(label).endsWith(normLabel(l)))).map((s) => s.key));
    const own = (doc?.slipStates || []).filter((e) => keys.has(e.key) && plain(e.assignee)?.employeeId)
      .map((e) => ({ ...plain(e.assignee), groupKey }));
    if (own.length) return own;
    if (doc?.assignedTo?.employeeId) return [{ ...plain(doc.assignedTo), groupKey }];
  }
  return [];
}

function groupAssignee(doc, groupKey) {
  return groupAssignees(doc, groupKey)[0] || null;
}

function entryStarted(doc, entry, groupKey) {
  if (!entry) return false;
  if (entry.acceptedAt) return true;
  const primary = doc?.assignedTo;
  if (!primary?.acceptedAt || !primary.employeeId || entry.employeeId !== primary.employeeId) return false;
  const day = groupDayKey(groupKey);
  if (!day) return true;
  const startedDay = bangkokDayKey(primary.acceptedAt);
  return Boolean(startedDay) && day <= startedDay;
}

function isGroupStarted(doc, groupKey) {
  return groupAssignees(doc, groupKey).some((entry) => entryStarted(doc, entry, groupKey));
}

/** มีกลุ่มใดในใบนี้ที่เริ่มงานแล้ว (ผู้รับหลักหรือผู้รับรายกลุ่ม) */
function anyGroupStarted(doc) {
  if (doc?.assignedTo?.acceptedAt) return true;
  return (doc?.substanceAssignments || []).some((e) => Boolean(plain(e).acceptedAt));
}

function itemDayKey(value) {
  const raw = String(value || '').trim();
  if (!raw) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10);
  const dmy = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(raw);
  if (dmy) {
    const year = Number(dmy[3]) > 2400 ? Number(dmy[3]) - 543 : Number(dmy[3]);
    return `${year}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  return bangkokDayKey(raw);
}

const normLabel = (value) => String(value || '').replace(/\s+/g, '').toUpperCase();

/** งาน assign (substanceAssignments) ที่ครอบรายการในใบนำส่ง L นี้ — ใบส่งอนุมัติได้เมื่อทุกงานบันทึกครบ */
function slipAssignmentEntries(doc, items, slip) {
  const entries = doc?.substanceAssignments || [];
  return entries.filter((entry) => {
    const { base, day, label } = parseGroupKey(entry.groupKey);
    if (label !== undefined && normLabel(label) !== normLabel(slip)) return false;
    return items.some((item) => base === `${String(item.sampleName || '').trim().toLowerCase()}||${String(item.commonName || '').trim().toLowerCase()}`
      && (day === undefined || !item.labelSampledDate || day === itemDayKey(item.labelSampledDate)));
  });
}

module.exports = { itemDayKey, slipAssignmentEntries, parseGroupKey, assignmentKeyCovers, assignmentsForGroup, groupDayKey, bangkokDayKey, groupAssignee, groupAssignees, isGroupStarted, anyGroupStarted };
