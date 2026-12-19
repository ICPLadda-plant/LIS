'use strict';

const { normalizeRoles } = require('./roles');
const { assignmentKeyCovers, parseGroupKey } = require('./assignmentStart');

function isLabAssignHead(user) {
  return normalizeRoles(user).some((role) => role === 'admin' || role === 'lab-head');
}

function sameUser(holder, user) {
  return Boolean((user?.employeeId && holder?.employeeId === user.employeeId)
    || (!user?.employeeId && user?.name && holder?.name === user.name));
}

function itemAssignmentEntries(petition, item) {
  const base = `${String(item?.sampleName || '').trim().toLowerCase()}||${String(item?.commonName || '').trim().toLowerCase()}`;
  return (petition?.substanceAssignments || []).filter((entry) => parseGroupKey(entry.groupKey).base === base);
}

function isValidLabResultGroup(petition, item, groupKey) {
  const entries = itemAssignmentEntries(petition, item);
  // มอบหมายแบบเก่า (assignedTo ทั้งคำร้อง) ไม่มีกลุ่มให้เทียบ — หน้าเว็บอาจส่ง groupKey มาด้วย ไม่ต้องปฏิเสธ
  if (!entries.length) return true;
  if (!groupKey) return false;
  return entries.some((entry) => entry.groupKey === groupKey);
}

function canWriteLabResult(user, petition, item, groupKey) {
  if (!isValidLabResultGroup(petition, item, groupKey)) return false;
  if (isLabAssignHead(user)) return true;
  if (!normalizeRoles(user).includes('lab-analyze')) return false;
  const entries = itemAssignmentEntries(petition, item);
  if (!entries.length) return sameUser(petition?.assignedTo, user) || slipAssigneesForItem(petition, item).some((a) => sameUser(a, user));
  if (!groupKey || parseGroupKey(groupKey).base !== parseGroupKey(entries[0].groupKey).base) return false;
  return entries.some((entry) => sameUser(entry, user) && assignmentKeyCovers(entry.groupKey, groupKey));
}

// ผู้รับรายชุดใบนำส่ง (slipStates) ของชุดที่มีรายการนี้ — งานพ่วงที่เปลี่ยนคนแล้วไม่มี assignedTo ระดับคำร้อง
function slipAssigneesForItem(petition, item) {
  const { approvalSlipSets } = require('./approvalSlipSets');
  const keys = new Set(approvalSlipSets(petition).filter((s) => s.itemSeqs.map(Number).includes(Number(item?.seq))).map((s) => s.key));
  return (petition?.slipStates || []).filter((e) => keys.has(e.key) && e.assignee).map((e) => e.assignee);
}

module.exports = { isLabAssignHead, canWriteLabResult, itemAssignmentEntries, isValidLabResultGroup };
