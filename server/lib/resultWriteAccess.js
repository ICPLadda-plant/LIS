'use strict';

const { normalizeRoles } = require('./roles');
const { assignmentKeyCovers, parseGroupKey, itemDayKey } = require('./assignmentStart');
const { approvalSlipSets } = require('./approvalSlipSets');

function isLabAssignHead(user) {
  return normalizeRoles(user).some((role) => role === 'admin' || role === 'lab-head');
}

function sameUser(holder, user) {
  return Boolean((user?.employeeId && holder?.employeeId === user.employeeId)
    || (!user?.employeeId && user?.name && holder?.name === user.name));
}

const normLabel = (value) => String(value || '').replace(/\s+/g, '').toUpperCase();
const hasSeq = (seqs, item) => (seqs || []).map(Number).includes(Number(item?.seq));
const lower = (value) => String(value || '').trim().toLowerCase();

/** ชุดใบนำส่ง (batch + ส่วน) ที่มีรายการนี้ */
function itemSlipSet(petition, item) {
  return approvalSlipSets(petition).find((set) => hasSeq(set.itemSeqs, item)) || null;
}

// งานมอบหมายรายสารของรายการ — ชื่อสารเดียวกันในชุดอื่น (เลขใบ/วันส่งต่างกัน) ไม่นับ
function itemAssignmentEntries(petition, item) {
  const base = lower(item?.sampleName) + '||' + lower(item?.commonName);
  const labels = (itemSlipSet(petition, item)?.labels || []).map(normLabel).filter(Boolean);
  const day = item?.labelSampledDate ? itemDayKey(item.labelSampledDate) : null;
  return (petition?.substanceAssignments || []).filter((entry) => {
    const key = parseGroupKey(entry.groupKey);
    if (key.base !== base) return false;
    if (key.label !== undefined && labels.length && !labels.some((l) => normLabel(key.label).endsWith(l))) return false;
    return key.day === undefined || !day || key.day === day;
  });
}

/** ผู้รับรายชุดใบนำส่ง (slipStates) ของชุดที่มีรายการนี้ */
function slipAssigneeForItem(petition, item) {
  const set = itemSlipSet(petition, item);
  const own = set ? (petition?.slipStates || []).find((e) => e.key === set.key)?.assignee : null;
  return own?.employeeId || own?.name ? own : null;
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
  // ผู้รับของชุดก่อน (งานพ่วงเปลี่ยนคนรายชุด) แล้วจึงผู้รับหลักของคำร้อง
  if (!entries.length) return sameUser(slipAssigneeForItem(petition, item) || petition?.assignedTo, user);
  if (!groupKey || parseGroupKey(groupKey).base !== parseGroupKey(entries[0].groupKey).base) return false;
  return entries.some((entry) => sameUser(entry, user) && assignmentKeyCovers(entry.groupKey, groupKey));
}

/**
 * ผล/หมายเหตุ Lab ของรายการนี้ถูกล็อกหรือไม่ (ใช้ร่วมบันทึกผลและหมายเหตุ)
 * 'closed' = คำร้องหรือชุดออก Final Result แล้ว (เฉพาะหัวหน้า), 'edit' = บันทึกแล้ว ต้องเปิด "แก้ไข" ก่อน, null = แก้ได้
 */
function labResultLock(petition, item) {
  const session = petition?.labEditSession;
  const editCoversItem = session && (!session.itemSeqs?.length || hasSeq(session.itemSeqs, item));
  const completedSlip = (petition?.labCompletedSlips || []).some((slip) => hasSeq(slip.itemSeqs, item));
  if (!editCoversItem && (petition?.labApprovedAt || petition?.labCompletedAt || completedSlip)) return 'edit';
  if (['approved', 'rejected'].includes(petition?.status)) return 'closed';
  if ((petition?.finalResultSets || []).some((set) => hasSeq(set.itemSeqs, item))) return 'closed';
  return null;
}

module.exports = { isLabAssignHead, canWriteLabResult, itemAssignmentEntries, isValidLabResultGroup, slipAssigneeForItem, labResultLock };
