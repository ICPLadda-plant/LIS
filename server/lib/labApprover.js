// งาน Lab ที่หัวหน้า Lab (lab-head) เป็นผู้ทดสอบเอง ต้องให้ Lab Approver (lab-approver) ออกผล
// ส่วน Lab Approver เห็น/ออกผลได้เฉพาะงานที่หัวหน้า Lab เป็นผู้ทดสอบ
const mongoose = require('mongoose');
const User = require('../models/User');
const { normalizeRoles } = require('./roles');
const { syntheticDevRolesFromEmail } = require('./syntheticDevRoles');

const LAB_APPROVER_ROLE = 'lab-approver';

const norm = (v) => String(v || '').trim().toLowerCase();

/** ชื่อผู้ทดสอบ (completedBy) ทั้งหมดที่ยังรอออกผลของคำร้อง */
function labTesterNames(petition) {
  const names = [petition?.labCompletedBy];
  for (const s of petition?.labCompletedSlips || []) if (!s?.approvedAt) names.push(s?.completedBy);
  return [...new Set(names.map(norm).filter((n) => n && n !== 'system'))];
}

/** คืน Set ของชื่อ (lowercase) ที่เป็นหัวหน้า Lab */
async function labHeadNameSet(names) {
  const list = [...new Set((names || []).map(norm).filter(Boolean))];
  const out = new Set();
  if (!list.length) return out;
  for (const n of list) {
    if (syntheticDevRolesFromEmail(n).includes('lab-head')) out.add(n);
  }
  if (mongoose.connection.readyState !== 1) return out; // ไม่มีการเชื่อมต่อ DB (เช่น unit test)
  const users = await User.find({
    deletedAt: null,
    $or: [{ roles: 'lab-head' }, { role: 'lab-head' }],
  }).select('name email').lean();
  const byName = new Set(users.flatMap((u) => [norm(u.name), norm(u.email)]).filter(Boolean));
  for (const n of list) if (byName.has(n)) out.add(n);
  return out;
}

async function isLabHeadTester(name) {
  const n = norm(name);
  if (!n) return false;
  return (await labHeadNameSet([n])).has(n);
}

/** แนบ labHeadTesters (ชื่อ lowercase ของผู้ทดสอบที่เป็นหัวหน้า Lab) ให้ object คำร้อง */
async function annotateLabHeadTesters(objs) {
  const arr = Array.isArray(objs) ? objs : [objs];
  const heads = await labHeadNameSet(arr.flatMap(labTesterNames));
  for (const o of arr) if (o) o.labHeadTesters = labTesterNames(o).filter((n) => heads.has(n));
  return objs;
}

/**
 * ตรวจสิทธิ์ออกผล Lab ตามผู้ทดสอบ คืนข้อความ error หรือ null
 * - admin ออกผลได้ทุกงาน
 * - ผู้ทดสอบเป็นหัวหน้า Lab → ต้องเป็น lab-approver
 * - ผู้ทดสอบไม่ใช่หัวหน้า Lab → lab-approver (ที่ไม่ได้เป็น lab-head) ออกผลไม่ได้
 */
function labApproverGateError(user, testerIsHead) {
  const roles = normalizeRoles(user);
  if (roles.includes('admin')) return null;
  if (testerIsHead) {
    return roles.includes(LAB_APPROVER_ROLE) ? null : 'งานนี้หัวหน้า Lab เป็นผู้ทดสอบ ต้องให้ Lab Approver ออกผล';
  }
  if (roles.includes(LAB_APPROVER_ROLE) && !roles.includes('lab-head')) {
    return 'Lab Approver ออกผลได้เฉพาะงานที่หัวหน้า Lab เป็นผู้ทดสอบ';
  }
  return null;
}

module.exports = {
  LAB_APPROVER_ROLE, labTesterNames, labHeadNameSet, isLabHeadTester, annotateLabHeadTesters, labApproverGateError,
};
