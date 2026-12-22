const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const Petition = require('../models/Petition');
const Sample = require('../models/Sample');
const PhysicalResult = require('../models/PhysicalResult');
const Approval = require('../models/Approval');
const RealtimeDensity = require('../models/RealtimeDensity');
const PetitionAuditLog = require('../models/PetitionAuditLog');
const { buildSearchRankingStages } = require('../lib/searchRanking');
const { PRODUCTION_PREFIX_RX, productionLineLabel, productionLineQueryRegex } = require('../lib/productionDepartment');
const { labResultDocs, snapshotOf, clearLabResults, restoreLabResults } = require('../lib/labResultActions');
const { maybeAdvancePhase } = require('../lib/phaseAdvance');
const QCTestResult = require('../models/QCTestResult');
const Parameter = require('../models/Parameter');
const LabRequest = require('../models/LabRequest');
const StandardTime = require('../models/StandardTime');
const LabFreeAssign = require('../models/LabFreeAssign');
const { buildStatusLog, hasLabTrack, shouldSendItemToLab, isPetitionComplete } = require('../lib/petitionStatusLog');
const { labSgPendingItems, labSgPendingMessage, withServerSgConfirmation } = require('../lib/sgConfirmation');
const { refreshLabExpected, isLabRecheckPending, isLabRecheckOpenForReassign } = require('../lib/petitionEstimate');
const { notifyPetitionEvent } = require('../lib/lineNotify');
const { router: additionalSamplesRouter, changeAdditionalSampleState, currentUser, authenticatedSessionUser, canTestSide } = require('./additionalSamples');
const { normalizeRoles } = require('../lib/roles');
const { isLabHeadTester, annotateLabHeadTesters, labApproverGateError, LAB_APPROVER_ROLE } = require('../lib/labApprover');
const { serializePetitionWrite } = require('../lib/petitionWriteQueue');
const { approvalSlipSets } = require('../lib/approvalSlipSets');
const { ensureSlipEntry } = require('../lib/slipSetState');
const { pendingAdditionalSamples, additionalSampleCompletionError } = require('../lib/additionalSamples');
router.use(additionalSamplesRouter);
const { normalizeAnalysisName, canonicalAnalysisName } = require('../lib/analysisName');
const { buildProductionWorkflow } = require('../lib/productionWorkflow');
const { resolveEmployeeActor } = require('../lib/employeeResolver');
const { clearSideApprovals, upsertItemApproval, itemRequiresSide, findItemApproval, approvedBatchNos } = require('../lib/itemApprovals');
const { resolveApprovalTabs } = require('../lib/qcApprovalAccess');
const {
  isResearchAndDevelopmentDepartment,
  normalizePetitionItems,
  normalizeSampledBy,
  requiresDeliveryAndBatch,
  requiresQcTrack,
  routeTargetsForSubmission,
  validatePetitionSubmission,
} = require('../lib/petitionSubmissionRules');
const { canEditWholePetition } = require('../lib/productionPetitionEdit');
const { assignMissingSampleLabelNumbers, withSampleLabelGroups, planLabelReceipt, pendingSideLabels, planLabelDelivery, undeliveredLabelKeys, sideLabelGroups, sampleLabelGroupKey } = require('../lib/sampleLabelNumber');
const { sendProductionCancel, notifyProductionOnEvent } = require('../lib/productionCallback');
const labSlipAbnormal = require('../lib/labSlipAbnormal');
const { sampleIdsFromPetition, softDeletePetitionTree } = require('../lib/petitionSoftDelete');
const { recordQcHandlerFromRequest } = require('../lib/qcHandlers');
const { nextLabReportNos, nextLabDailyRunNo, bangkokDateKey } = require('../lib/labReportNumber');
const User = require('../models/User');
const { withHiddenPetitionsExcluded } = require('../lib/petitionResultVisibility');

// คำร้องเฉพาะ Admin (ทุกสาร) — ซ่อนจากทุกคนที่ไม่ใช่ admin และไม่ปนกับรายการปกติ
const NOT_ADMIN_ONLY = { adminOnly: { $ne: true } };
const { isGroupStarted, anyGroupStarted, assignmentKeyCovers, parseGroupKey, slipAssignmentEntries } = require('../lib/assignmentStart');
const { isLabAssignHead } = require('../lib/resultWriteAccess');

async function viewerIsAdmin(req) {
  const user = await currentUser(req).catch(() => null);
  return Boolean(user && normalizeRoles(user).includes('admin'));
}

// ตัวกรอง "คน" ฝั่ง server (mirror src/lib/personFilter.ts: PERSON_NONE = '__none__')
const ASSIGNEE_NONE = '__none__';
const NO_ASSIGNEE = { $or: [{ 'assignedTo.name': { $exists: false } }, { 'assignedTo.name': null }, { 'assignedTo.name': '' }] };

function assigneeCondition(raw) {
  const value = String(raw ?? '').trim().slice(0, 200);
  if (!value) return null;
  return value === ASSIGNEE_NONE ? NO_ASSIGNEE : { 'assignedTo.name': value };
}

// เงื่อนไข "งานของฉัน" จากผู้ใช้ใน session (mirror src/lib/assignment.ts assigneeNamesForUser) — ไม่มีผู้ใช้ = ไม่เห็นอะไร
function selfAssigneeCondition(user) {
  const or = [];
  const employeeId = String(user?.employeeId || '').trim();
  if (employeeId) or.push({ 'assignedTo.employeeId': employeeId }, { 'substanceAssignments.employeeId': employeeId }, { 'slipStates.assignee.employeeId': employeeId });
  const name = String(user?.name || '').trim();
  const names = name ? [name, ...(name === 'Dev Lab Analyze' ? ['Dev Lab Analyst'] : [])] : [];
  names.forEach((n) => or.push({ 'assignedTo.name': n }, { 'substanceAssignments.name': n }, { 'slipStates.assignee.name': n }));
  return or.length ? { $or: or } : { _id: { $exists: false } };
}

function withAssigneeFilter(q, raw) {
  const cond = assigneeCondition(raw);
  return cond ? { $and: [q, cond] } : q;
}

async function assigneeOptions(q) {
  const [names, noneCount] = await Promise.all([
    // distinct ไม่ผ่าน hook ของ softDeletePlugin (QUERY_HOOKS) — ตัดคำร้องที่ถูกลบเองด้วยเงื่อนไขเดียวกับ plugin
    Petition.distinct('assignedTo.name', { $and: [q, { deletedAt: null }] }),
    Petition.countDocuments({ $and: [q, NO_ASSIGNEE] }),
  ]);
  return {
    names: [...new Set(names.map((n) => String(n ?? '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'th')),
    hasNone: noneCount > 0,
  };
}

async function hiddenFromViewer(req, doc) {
  return Boolean(doc?.adminOnly) && !(await viewerIsAdmin(req));
}

function logAudit(petition, payload) {
  if (!petition) return;
  PetitionAuditLog.create({
    petitionId: petition._id,
    petitionNo: petition.petitionNo,
    ...payload,
  }).catch((err) => {
    console.error('[audit-log] failed to write:', err.message);
  });
  // Fan out to LINE groups (fire-and-forget; no-op unless configured + groups bound).
  notifyPetitionEvent(petition, payload);
}

// ผล %AI ต่อรายการ ณ ตอนหัวหน้า Lab ออกผล — แนบไปกับแจ้งเตือนให้ผู้ยื่นดูคร่าว ๆ
async function labAiResults(doc) {
  try {
    const { aiFromQcResults } = require('../lib/coaErp');
    const results = await QCTestResult.find({ petitionId: String(doc._id) }).lean();
    return (doc.items || [])
      .filter((item) => itemRequiresSide(doc, item, 'lab'))
      .map((item) => {
        const found = aiFromQcResults(results.filter((r) => Number(r.itemSeq) === Number(item.seq)), item.commonName);
        return found?.result ? { itemSeq: item.seq, result: found.result } : null;
      })
      .filter(Boolean);
  } catch (err) {
    console.error('[lab-approve] read %AI failed:', err.message);
    return [];
  }
}

// งานที่ถูกสั่ง Re-check แล้วกำลังมอบหมายใหม่ — ใช้บอกผู้รับงานเดิมว่างานไปอยู่กับใคร
async function recheckAssignmentContext(doc) {
  if (!(doc.labRecheckCount > 0) || !doc.labRecheckRequestedAt || doc.labApprovedAt) return {};
  const log = await PetitionAuditLog.findOne({ petitionId: doc._id, event: 'recheck', 'metadata.round': { $exists: true } })
    .sort({ createdAt: -1 })
    .lean();
  if (!log) return {};
  return { recheckRound: log.metadata.round, recheckPreviousAssignee: log.metadata.previousAssignee || null };
}

// เลขรายการ (itemSeq) ที่ผล Lab เปลี่ยนระหว่าง snapshot ก่อน/หลังแก้ไข
function changedLabResultSeqs(before, after) {
  const fingerprint = (docs) => {
    const map = new Map();
    for (const d of docs || []) {
      const key = `${d.itemSeq}__${d.parameterId}`;
      map.set(key, JSON.stringify([d.values ?? null, d.valuesPhase2 ?? null, d.entries ?? null, d.remark ?? null]));
    }
    return map;
  };
  const a = fingerprint(before);
  const b = fingerprint(after);
  const seqs = new Set();
  for (const key of new Set([...a.keys(), ...b.keys()])) {
    if (a.get(key) !== b.get(key)) seqs.add(Number(key.split('__')[0]));
  }
  return [...seqs].filter(Number.isInteger).sort((x, y) => x - y);
}

// Generate next petition number from DocumentNumberConfig (default: P-YYMM-####).
const { nextDocumentNumber } = require('../lib/documentNumber');
function nextPetitionNo() {
  return nextDocumentNumber('petition', Petition, 'petitionNo');
}
function nextAdminPetitionNo() {
  return nextDocumentNumber('adminPetition', Petition, 'petitionNo');
}

// Production แก้คำขอที่ส่งเข้า LIS แล้วแบบเพิ่ม/ลดรายการ → ผู้ใช้ตรวจซ้ำในหน้าคำขอแผนกผลิต
// แล้วบันทึกทับใบเดิม (เลขคำขอเดิม) เพื่อพิมพ์สติกเกอร์ใหม่ ไม่สร้างใบที่สองซ้อน
async function replaceProductionPetition(body, res) {
  const petitionNo = String(body.replacePetitionNo || '').trim();
  const requestNo = String(body.productionWorkflow?.requestNo || '').trim();
  const petition = await Petition.findOne({ petitionNo, deletedAt: null });
  if (!petition) return res.status(404).json({ error: { message: `ไม่พบคำขอ ${petitionNo}` } });
  if (!requestNo || petition.productionWorkflow?.requestNo !== requestNo) {
    return res.status(403).json({ error: { message: 'requestNo ไม่ตรงกับคำขอ' } });
  }
  if (!canEditWholePetition(petition)) {
    return res.status(409).json({ error: { message: 'รับตัวอย่างแล้ว แก้ไขรายการไม่ได้' } });
  }
  const previous = petition.toObject().items || [];
  const items = withSampleLabelGroups(normalizePetitionItems(withServerSgConfirmation(body.items), { department: petition.submittedBy?.department, petitionNo })
    .map((item, index) => {
      const old = previous[index];
      return old?.sampleId && Number(old.seq) === Number(item.seq) ? { ...item, sampleId: old.sampleId, sampleIdAt: old.sampleIdAt } : item;
    }), petition.toObject());
  const update = { items, routeTargets: routeTargetsForSubmission(body, items) ?? [] };
  if (Array.isArray(body.prodOrderNos)) update.prodOrderNos = body.prodOrderNos;
  const sampleLabelNumbers = await assignMissingSampleLabelNumbers({ ...petition.toObject(), ...update });
  if (sampleLabelNumbers) update.sampleLabelNumbers = sampleLabelNumbers;
  const sampledBy = normalizeSampledBy(body.sampledBy);
  if (sampledBy) update.sampledBy = sampledBy;
  const submittedBy = body.submittedBy ? await resolveEmployeeActor(body.submittedBy) : null;
  const saved = await Petition.findOneAndUpdate(
    { _id: petition._id, status: petition.status, __v: petition.__v == null ? { $exists: false } : petition.__v },
    { $set: update, $inc: { __v: 1 } },
    { new: true, runValidators: true },
  );
  if (!saved) return res.status(409).json({ error: { message: 'คำขอเปลี่ยนแปลงแล้ว กรุณาโหลดใหม่' } });
  // ใบคำขอรับบริการ Lab ผูกกับรายการ Lab ตัวแรก — ย้ายตามรายการที่แก้ (หน้าเว็บอัปเดตรายละเอียดต่อ)
  const labRequest = await LabRequest.findOne({ petitionId: saved._id, deletedAt: null }).sort({ createdAt: 1 }).lean();
  const firstLab = saved.items.find((item) => item.sendToLab === true);
  if (labRequest && firstLab) {
    await LabRequest.updateOne({ _id: labRequest._id }, { $set: { batchNo: firstLab.batchNo, sampleSeq: firstLab.seq } });
  }
  logAudit(saved, {
    event: 'updated',
    toStatus: saved.status,
    actor: body.actor || submittedBy?.name || 'Production System',
    note: 'Production แก้ไขรายการและตรวจใบคำขออีกครั้ง: ' + saved.items.map((it) => `#${it.seq} ${it.batchNo || '-'}`).join(', '),
    metadata: { type: 'productionEdit', mode: 'review' },
  });
  return res.json({ ...saved.toObject(), existingLabRequestId: labRequest ? String(labRequest._id) : null });
}

function badRequest(res, message) {
  return res.status(400).json({ error: { message } });
}

async function latestDeliverableRevision(petition) {
  let current = petition;
  for (let depth = 0; depth < 20 && current?.status === 'rejected'; depth += 1) {
    const query = Petition.findOne({
      revisionOf: current._id,
      status: { $ne: 'approved' },
    });
    const next = await (typeof query.sort === 'function'
      ? query.sort({ createdAt: -1 }).lean()
      : query.lean());
    if (!next || String(next._id) === String(current._id)) break;
    current = next;
  }
  return current;
}

async function additionalCompletionError(petition, sides) {
  if (!petition.additionalSampleRequests?.length) return null;
  const results = await QCTestResult.find({ petitionId: String(petition._id) }).lean();
  for (const side of sides) {
    const error = additionalSampleCompletionError(petition, side, results);
    if (error) return error;
  }
  return null;
}

// ผู้วิเคราะห์ (labCompletedBy) ห้ามเป็นผู้ออกผล Lab ของงานตัวเอง — ต้องให้หัวหน้า Lab อีกคนออกผล
function normalizeActorName(name) {
  const value = String(name || '').trim().toLowerCase();
  return value && value !== 'system' ? value : '';
}

function isSameActor(names, other) {
  const target = normalizeActorName(other);
  if (!target) return false;
  return names.some((name) => normalizeActorName(name) === target);
}

// field สถานะ/ผลที่ระบบควบคุม — ห้ามตั้งจาก body ตอนสร้างคำร้อง (POST /) ทั้งหน้าเว็บและ Production integration
const SYSTEM_MANAGED_CREATE_FIELDS = [
  'assignedTo', 'substanceAssignments', 'assignedMachines', 'labExpected',
  'qcCompletedAt', 'qcCompletedBy', 'qcCompletedSlips', 'labCompletedAt', 'labCompletedBy', 'labCompletedSlips', 'labApprovedAt', 'labApprovedBy', 'labApprovedAbnormal',
  'labEditSession', 'labRecheckRequestedAt', 'labRecheckRequestedBy', 'labRecheckReason', 'labRecheckCount',
  'completedAt', 'approvedAt', 'rejectedAt', 'qcReceivedAt', 'qcReceivedBy', 'labReceivedAt', 'labReceivedBy',
  'receivedAt', 'receivedBy', 'sampleSentAt', 'labelDeliveries', 'labelReceipts', 'itemApprovals', 'finalResultSets', 'slipStates', 'reviewHistory',
  'currentPhase', 'phase2UnlockedAt', 'phase2TriggeredBy', 'deletedAt', 'deletedBy', 'cancellation', '_id', '__v',
];

function withoutSystemManagedFields(body) {
  const out = { ...body };
  for (const key of SYSTEM_MANAGED_CREATE_FIELDS) delete out[key];
  for (const key of Object.keys(out)) if (key.startsWith('$') || key.includes('.')) delete out[key];
  return out;
}

async function additionalActor(req, res, petition, side, headOnly = false) {
  // ทุกเส้นทางที่ใช้ helper นี้เปลี่ยนสถานะผล (complete/lab-approve/lab-reject/approve) — ต้อง login เสมอ ไม่เชื่อ actor จาก body
  const user = await currentUser(req);
  if (!user) {
    res.status(401).json({ error: { message: 'กรุณาเข้าสู่ระบบ' } });
    return null;
  }
  // บันทึกผลฝั่ง qc/lab ต้องมีสิทธิ์ฝั่งนั้นเสมอ; headOnly = admin/หัวหน้าฝั่ง (ฝั่ง lab รวม lab-approver ตาม labApproverGateError)
  // 'gated' = route ตรวจสิทธิ์อนุมัติเองแล้ว (PATCH approve/reject ใช้ resolveApprovalTabs) เช็กเพิ่มเฉพาะรอบขอตัวอย่างเพิ่ม
  if (headOnly === 'gated' && !petition.additionalSampleRequests?.length) return user.name || user.email;
  const allowed = headOnly
    ? normalizeRoles(user).some(role => role === 'admin' || role === side + '-head' || (side === 'lab' && role === LAB_APPROVER_ROLE))
    : canTestSide(user, petition, side);
  if (!allowed) {
    res.status(403).json({ error: { message: 'ไม่มีสิทธิ์ยืนยันผลให้ฝ่ายนี้' } });
    return null;
  }
  return user.name || user.email;
}

function machineTypeOf(machine) {
  const text = `${machine?.code || ''} ${machine?.name || ''}`.toUpperCase();
  if (text.includes('HPLC')) return 'HPLC';
  if (text.includes('GC')) return 'GC';
  return '';
}

function queryStringList(value) {
  const raw = Array.isArray(value) ? value : [value];
  return raw
    .flatMap((entry) => String(entry || '').split(','))
    .map((entry) => entry.trim())
    .filter(Boolean);
}

async function matchStandardTime(machine) {
  const commonName = normalizeAnalysisName(machine.commonName);
  const machineType = machineTypeOf(machine);
  if (!commonName || !machineType) return null;
  const exact = await StandardTime.findOne({
    machineType,
    normalizedAnalysisName: commonName,
    hasData: true,
  }).sort({ standardTimeMin: 1 }).lean();
  if (exact) return exact;

  const key = canonicalAnalysisName(commonName);
  const candidates = await StandardTime.find({ machineType, hasData: true })
    .select('_id instrument analysisName standardTimeMin')
    .sort({ standardTimeMin: 1 })
    .lean();
  return candidates.find((row) => canonicalAnalysisName(row.analysisName) === key) || null;
}

// GET /api/petitions?page=1&limit=20&status=&search=
// ?submitterGroup=production → เฉพาะคำร้องที่ผู้ยื่นอยู่แผนกผลิต (มุมมองของฝ่ายผลิต)
// ?submitterDepartment=ผลิต 3 → เฉพาะสายผลิตนั้น ("ผลิต 03" นับเป็นสายเดียวกัน)
router.get('/', async (req, res) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
    const status = req.query.status;
    const dept = req.query.dept;
    const search = (req.query.search || '').trim();
    const assignedToEmployeeId = String(req.query.assignedToEmployeeId || '').trim();
    const assignedToNames = queryStringList(req.query.assignedToName);
    const productionOnly = req.query.submitterGroup === 'production';
    const submitterDepartment = String(req.query.submitterDepartment || '').trim();

    const q = {};
    if (dept && ['production', 'rm', 'fg'].includes(String(dept))) q.dept = dept;
    const andConditions = [];
    // มุม Lab (labPending / ตัวกรองคน): ผู้ที่ไม่ใช่หัวหน้า Lab/admin เห็นเฉพาะงานของตัวเองจาก session — ไม่เชื่อ param จาก client
    const labScoped = req.query.labPending === 'true' || req.query.assignee !== undefined || req.query.includeAssignees === 'true';
    const viewer = labScoped ? await currentUser(req).catch(() => null) : null;
    const restrictToSelf = labScoped && !isLabAssignHead(viewer);
    if (restrictToSelf) {
      andConditions.push(selfAssigneeCondition(viewer));
      delete req.query.assignee;
      delete req.query.includeAssignees;
    }
    if (productionOnly) andConditions.push({ 'submittedBy.department': PRODUCTION_PREFIX_RX });
    if (submitterDepartment) andConditions.push({ 'submittedBy.department': productionLineQueryRegex(submitterDepartment) });
    const assigneeConditions = [];
    if (assignedToEmployeeId) assigneeConditions.push({ 'assignedTo.employeeId': assignedToEmployeeId });
    if (assignedToEmployeeId) assigneeConditions.push({ 'substanceAssignments.employeeId': assignedToEmployeeId });
    if (assignedToEmployeeId) assigneeConditions.push({ 'slipStates.assignee.employeeId': assignedToEmployeeId });
    assignedToNames.forEach((name) => {
      assigneeConditions.push({ 'assignedTo.name': name });
      assigneeConditions.push({ 'substanceAssignments.name': name });
      assigneeConditions.push({ 'slipStates.assignee.name': name });
    });
    if (assigneeConditions.length > 1) {
      andConditions.push({
        $or: assigneeConditions,
      });
    } else if (assigneeConditions.length === 1) Object.assign(q, assigneeConditions[0]);
    if (search) {
      const rx = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      const labelCode = /^([PL]\d{1,4})(?:\/\d{2})?$/i.exec(search.replace(/\s+/g, ''))?.[1];
      const labelRx = labelCode ? new RegExp(`^${labelCode.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i') : rx;
      andConditions.push({
        $or: [
          { petitionNo: rx },
          { prodOrderNos: rx },
          { 'productionWorkflow.requestNo': rx },
          { 'productionWorkflow.lisPetitionNo': rx },
          { 'submittedBy.name': rx },
          { 'items.batchNo': rx },
          { 'items.sampleId': rx },
          { 'items.itemNo': rx },
          { 'items.lotNo': rx },
          { 'items.sampleName': rx },
          { 'items.commonName': rx },
          { 'sampleLabelNumbers.groups.qc': labelRx },
          { 'sampleLabelNumbers.groups.lab': labelRx },
        ],
      });
    }
    // ค่าเริ่มต้นซ่อนคำร้องเฉพาะ Admin; admin ขอดูแยกด้วย ?adminOnly=true
    const viewerAdmin = await viewerIsAdmin(req);
    // ?cancelled=true (admin เท่านั้น) → รายการที่ถูกยกเลิก (ลบแบบซ่อน) พร้อมเหตุผลและผู้ยกเลิก
    if (req.query.cancelled === 'true') {
      if (!viewerAdmin) return res.status(403).json({ error: { message: 'เฉพาะ Admin' } });
      const cq = { deletedAt: { $ne: null }, 'cancellation.reason': { $exists: true } };
      if (search) {
        const rx = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        cq.$or = [{ petitionNo: rx }, { 'productionWorkflow.requestNo': rx }, { 'submittedBy.name': rx }, { 'items.batchNo': rx }, { 'items.sampleName': rx }, { 'cancellation.by': rx }];
      }
      const opts = { withDeleted: true };
      const [rows, cTotal] = await Promise.all([
        Petition.find(cq).setOptions(opts).sort({ deletedAt: -1 }).skip((page - 1) * limit).limit(limit),
        Petition.countDocuments(cq).setOptions(opts),
      ]);
      return res.json({ items: rows.map((d) => d.toObject()), total: cTotal, page, limit });
    }
    Object.assign(q, req.query.adminOnly === 'true' && viewerAdmin ? { adminOnly: true } : NOT_ADMIN_ONLY);
    if (andConditions.length === 1) Object.assign(q, andConditions[0]);
    else if (andConditions.length > 1) q.$and = andConditions;
    if (status) {
      const list = String(status).split(',').map((s) => s.trim()).filter(Boolean);
      q.status = list.length > 1 ? { $in: list } : list[0];
    }
    // คิว popup QC ต้องกรองก่อนแบ่งหน้า มิฉะนั้นงานรอรับอาจตกหลัง 50 งานทั่วไปแล้วหายจาก dropdown
    if (req.query.qcPendingReceive === 'true') {
      q.qcReceivedAt = null;
      q.status = { $in: ['deliveringQC', 'sampleSent', 'pendingReview', 'inProgress'] };
      andConditions.push({ $or: [
        { routeTargets: 'qc' },
        { 'routeTargets.0': { $exists: false }, 'submittedBy.department': { $not: /^\s*r\s*&\s*d\s*$/i } },
      ] });
      andConditions.push({ $or: [
        { status: { $ne: 'deliveringQC' } },
        { sampleSentAt: { $ne: null } },
        { 'labelDeliveries.0': { $exists: true } },
      ] });
      if (andConditions.length === 1) Object.assign(q, andConditions[0]);
      else if (andConditions.length > 1) q.$and = andConditions;
    }
    // ตารางทดสอบ QC: รับเฉพาะงานที่ QC รับแล้วก่อนแบ่งหน้า เพื่อไม่ให้งานหายหลัง 50 คำร้องทั่วไป
    if (req.query.qcTestingReceived === 'true') {
      q.status = { $in: ['deliveringQC', 'sampleSent', 'pendingReview', 'inProgress', 'success'] };
      andConditions.push({ $or: [
        { qcReceivedAt: { $ne: null } },
        { labelReceipts: { $elemMatch: { side: 'qc' } } },
        { qcReceivedAt: null, labReceivedAt: null, receivedAt: { $ne: null } },
      ] });
      if (andConditions.length === 1) Object.assign(q, andConditions[0]);
      else if (andConditions.length > 1) q.$and = andConditions;
    }
    // ?labPending=true → ซ่อนคำร้องที่ Lab อนุมัติผลแล้ว (งานฝั่ง Lab จบ ย้ายไปหน้าผลวิเคราะห์ Lab)
    if (req.query.labPending === 'true') q.labApprovedAt = null;
    // ?urgent=true → เฉพาะงานด่วนที่ยังเปิดอยู่ (ใช้โดยตัวเตือนงานด่วนทุกชั่วโมง)
    if (req.query.urgent === 'true') {
      q.priority = { $in: [1, '1'] };
      if (!status) q.status = { $nin: ['approved', 'rejected'] };
    }

    // ?ids=a,b,c → ดึงเฉพาะใบที่ระบุ (ใช้โดยการไฮไลท์จากแดชบอร์ด) — ไม่แบ่งหน้า
    const idsRaw = String(req.query.ids || '').trim();
    if (idsRaw) {
      const ids = idsRaw.split(',').map((s) => s.trim()).filter((s) => mongoose.isValidObjectId(s));
      if (ids.length === 0) return res.json({ items: [], total: 0, page: 1, limit: 0 });
      const docs = await Petition.find(withHiddenPetitionsExcluded({ _id: { $in: ids }, ...(viewerAdmin ? {} : NOT_ADMIN_ONLY) })).sort({ createdAt: -1 });
      const items = docs.map((doc) => doc.toObject());
      return res.json({ items, total: items.length, page: 1, limit: items.length });
    }

    if (req.query.awaitingQcApproval === 'true') {
      q.status = { $nin: ['approved', 'rejected'] };
      const completedTrack = {
        $or: [
          { qcCompletedAt: { $ne: null } },
          { 'qcCompletedSlips.0': { $exists: true } },
          // ผล Lab เข้าคิว QC เมื่อหัวหน้า Lab ออกผลแล้ว (ทั้งคำร้อง หรือบางใบ L)
          { labCompletedAt: { $ne: null }, labApprovedAt: { $ne: null } },
          { labCompletedSlips: { $elemMatch: { approvedAt: { $ne: null } } } },
        ],
      };
      if (q.$or) {
        q.$and = [...(q.$and || []), { $or: q.$or }, completedTrack];
        delete q.$or;
      } else if (q.$and) {
        q.$and.push(completedTrack);
      } else {
        Object.assign(q, completedTrack);
      }
    }
    if (req.query.awaitingLabApproval === 'true') {
      // ส่งผลทั้งใบแล้ว หรือบันทึกผลบางใบนำส่ง (เช่น L153) ที่ยังไม่ออกผล
      const slipWaiting = { labCompletedSlips: { $elemMatch: { completedAt: { $ne: null }, approvedAt: null } } };
      (q.$and = q.$and || []).push({ $or: [{ labCompletedAt: { $ne: null } }, slipWaiting] });
      q.labApprovedAt = null;
      // Lab ส่งผลแล้ว = รออนุมัติ ไม่ว่า status หลักจะค้างที่ sampleSent/received (เช่นใบที่ QC อนุมัติไปก่อน)
      q.status = { $nin: ['approved', 'rejected'] };
    }
    if (req.query.labApproved === 'true') {
      // ออกผลทั้งคำร้อง หรือออกผลบางใบ L แล้ว (เช่น L281 ออกก่อน L282)
      (q.$and = q.$and || []).push({ $or: [
        { labApprovedAt: { $ne: null } },
        { labCompletedSlips: { $elemMatch: { approvedAt: { $ne: null } } } },
      ] });
    }
    // งาน Re-check ที่หัวหน้า Lab ยังไม่ออกผลรอบใหม่ — บอร์ด Assign ใช้เปลี่ยนผู้รับงาน
    // (mirror ของ isLabRecheckPending ฝั่ง FE)
    if (req.query.labRecheckPending === 'true') {
      q.labRecheckRequestedAt = { $ne: null };
      q.status = { $nin: ['approved', 'rejected'] };
      const notApprovedSince = {
        $or: [
          { labApprovedAt: null },
          { $expr: { $lt: ['$labApprovedAt', '$labRecheckRequestedAt'] } },
        ],
      };
      q.$and = [...(q.$and || []), ...(q.$or ? [{ $or: q.$or }] : []), notApprovedSince];
      delete q.$or;
    }

    // ?assignee=<ชื่อ> | __none__ → ตัวกรอง "คน" (ผู้รับผิดชอบ assignedTo.name) ทั้งชุดข้อมูล ไม่ใช่แค่หน้าที่โหลด
    // เป็นเงื่อนไข AND เพิ่ม — แคบลงจากสิทธิ์/ตัวกรองเดิมเท่านั้น ผู้ใช้ทั่วไปใส่ชื่อคนอื่นก็ไม่เห็นงานเพิ่ม
    // ซ่อนผลใบนำส่งตามช่วงวันสร้าง (petitionResultVisibility) — จุดกรองร่วมจุดเดียว ทุกสถานะ ทุกตัวกรองด้านบน
    // summary/count/list ใช้ query สุดท้ายชุดเดียวกัน รวม qcPendingReceive และ filter พิเศษทั้งหมด
    const summaryQ = { ...q };
    const listQ = withHiddenPetitionsExcluded(withAssigneeFilter(q, req.query.assignee));
    // ?includeAssignees=true → รายชื่อผู้รับผิดชอบจากทั้งชุดที่ผู้ใช้เห็นได้ (ก่อนกรองคน) สำหรับ dropdown
    const assigneesPromise = req.query.includeAssignees === 'true' ? assigneeOptions(q) : Promise.resolve(undefined);
    const [docs, total, summaryTotal, statusCountRows, productionDepartmentRows, assignees] = await Promise.all([
      search
        ? Petition.aggregate([
          { $match: { ...listQ, deletedAt: null } },
          ...buildSearchRankingStages(search, {
            primary: ['petitionNo'],
            secondary: ['prodOrderNos', 'productionWorkflow.requestNo', 'productionWorkflow.lisPetitionNo', 'submittedBy.name', 'items.batchNo', 'items.sampleId', 'items.itemNo', 'items.lotNo', 'items.sampleName', 'items.commonName', 'sampleLabelNumbers.groups.qc', 'sampleLabelNumbers.groups.lab'],
          }, { createdAt: -1 }),
          { $skip: (page - 1) * limit },
          { $limit: limit },
        ]).then((rows) => rows.map((row) => Petition.hydrate(row)))
        // งานด่วน (priority = 1) ขึ้นก่อนเสมอ เพื่อไม่ให้ตกไปอยู่หน้าถัดไปของคิว
        : Petition.find(listQ).sort({ priority: -1, createdAt: -1 }).skip((page - 1) * limit).limit(limit),
      Petition.countDocuments(listQ),
      Petition.countDocuments(withHiddenPetitionsExcluded(withAssigneeFilter(summaryQ, req.query.assignee))),
      Petition.aggregate([
        { $match: withHiddenPetitionsExcluded(withAssigneeFilter(summaryQ, req.query.assignee)) },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),
      productionOnly
        ? Petition.distinct('submittedBy.department', { 'submittedBy.department': PRODUCTION_PREFIX_RX, deletedAt: null })
        : Promise.resolve(null),
      assigneesPromise,
    ]);
    const statusCounts = Object.fromEntries(statusCountRows.map((row) => [row._id, row.count]));
    const submitterDepartments = productionDepartmentRows
      ? [...new Set(productionDepartmentRows.map(productionLineLabel).filter(Boolean))]
        .sort((a, b) => a.localeCompare(b, 'th', { numeric: true }))
      : undefined;
    // Lazy phase advance for petitions whose phase2DueAt has elapsed
    const now = new Date();
    const items = [];
    for (const doc of docs) {
      if (doc.currentPhase === 1 && doc.phase2DueAt && doc.phase2DueAt <= now) {
        await maybeAdvancePhase(doc);
      }
      items.push(doc.toObject());
    }
    if (req.query.awaitingLabApproval === 'true') await annotateLabHeadTesters(items);
    res.json({ items, total, page, limit, summaryTotal, statusCounts, submitterDepartments, ...(assignees ? { assignees } : {}) });
  } catch (err) {
    res.status(500).json({ error: { message: err.message } });
  }
});

const { buildLiveSection, buildStatsSection } = require('../lib/execSummary');
const { buildQcParamBaseline } = require('../lib/qcParamBaseline');
const { computeAbnormalFlags } = require('../lib/abnormalFlags');

const EXEC_DAYS_ALLOWED = [1, 7, 30];
const EXEC_CACHE_MS = 60 * 1000;
const QC_BASELINE_CACHE_MS = 10 * 60 * 1000;
const QC_BASELINE_LOOKBACK_DAYS = 180;
const execCache = new Map();   // days → { at, payload }
let qcBaselineCache = null;    // { at, value } — ค่าเฉลี่ยย้อนหลัง 180 วัน ไม่ต้อง real-time

// ค่าเฉลี่ยเวลา QC ต่อ parameter สแกนงานย้อนหลัง 180 วัน จึงแพงเกินกว่าจะคิดใหม่ทุกนาที
async function loadQcBaseline(now) {
  if (qcBaselineCache && now - qcBaselineCache.at < QC_BASELINE_CACHE_MS) return qcBaselineCache.value;

  const baselineStart = new Date(now - QC_BASELINE_LOOKBACK_DAYS * 86400000);
  const baselineDocs = await Petition.find({ qcCompletedAt: { $gte: baselineStart } }, {
    items: 1, qcReceivedAt: 1, qcCompletedAt: 1, receivedAt: 1, labReceivedAt: 1,
  }).lean();

  const baselineIds = baselineDocs.map((p) => String(p._id));
  const baselineResults = baselineIds.length
    ? await QCTestResult.find(
      { petitionId: { $in: baselineIds } },
      { petitionId: 1, parameterId: 1, parameterName: 1, commonName: 1 },
    ).lean()
    : [];

  const value = buildQcParamBaseline(baselineDocs, baselineResults);
  qcBaselineCache = { at: now, value };
  return value;
}

// GET /api/petitions/exec-summary?days=1|7|30 — ตัวเลขสำหรับแดชบอร์ดผู้บริหาร
router.get('/exec-summary', async (req, res) => {
  try {
    const requested = Number(req.query.days);
    const days = EXEC_DAYS_ALLOWED.includes(requested) ? requested : 30;

    const cached = execCache.get(days);
    const now = Date.now();
    if (cached && now - cached.at < EXEC_CACHE_MS) return res.json(cached.payload);

    const windowStart = new Date(now - days * 86400000);

    const [openDocs, closedDocs, createdDocs, qcBaseline] = await Promise.all([
      // งานที่ยังไม่ปิด — query ไม่จำกัดช่วงเวลา เพราะงานค้างเก่าคือสิ่งที่หัวหน้าต้องเห็นที่สุด
      // (ตัวเลขสรุป/แถบด่านถูกย่อให้เหลือเฉพาะใบที่ยื่นในช่วงโดย buildLiveSection · คิว
      // "งานที่ต้องจัดการ" ยังกินทั้งหมด)
      Petition.find({ approvedAt: null, status: { $nin: ['approved', 'rejected'] }, ...NOT_ADMIN_ONLY }).lean(),
      Petition.find({ approvedAt: { $gte: windowStart }, ...NOT_ADMIN_ONLY }).lean(),
      // "created" series for throughput: a dedicated, provably-complete query on
      // sampleSentAt alone — งานเข้ามาตอนตัวอย่างถูกนำส่ง ไม่ใช่ตอนกรอกฟอร์ม. Rejected
      // petitions (status 'rejected', approvedAt null) sit in neither openDocs
      // (excluded by status) nor closedDocs (approvedAt never set) — they arrived and
      // were later sent back, but they DID arrive, and the inflow line must show that.
      // Project only sampleSentAt, the one field the throughput bucketing reads
      // (see buildStatsSection).
      Petition.find({ sampleSentAt: { $gte: windowStart }, ...NOT_ADMIN_ONLY }, { sampleSentAt: 1 }).lean(),
      loadQcBaseline(now),
    ]);

    // abnormal flags ใช้สูตรเดียวกับ badge ในหน้ารายการ (lib เดียวกัน)
    // ดึง QCTestResult ครั้งเดียวสำหรับทั้ง flagIds — projection พก enteredBy/updatedBy
    // มาด้วยเพื่อสร้าง qcTesterNames จากผลชุดเดียวกัน ไม่ query ซ้ำ
    const flagIds = [...openDocs, ...closedDocs].map((p) => String(p._id));
    const flagResults = flagIds.length
      ? await QCTestResult.find(
        { petitionId: { $in: flagIds } },
        {
          petitionId: 1, parameterId: 1, itemSeq: 1, commonName: 1, values: 1, entries: 1,
          enteredBy: 1, updatedBy: 1,
        },
      ).lean()
      : [];
    const paramIds = Array.from(new Set(flagResults.map((d) => String(d.parameterId))));
    const params = paramIds.length
      ? await Parameter.find({ _id: { $in: paramIds } }, { valueFields: 1, multiEntry: 1 }).lean()
      : [];
    const abnormalFlags = computeAbnormalFlags({
      docs: flagResults,
      params,
      petitions: [...openDocs, ...closedDocs],
    });

    // ผู้บันทึกผล QC ต่อใบ — ตรรกะเดียวกับ /qc-results/testers (ผู้แก้ล่าสุดคือเจ้าของ)
    // credit เฉพาะใบในช่วงปิด (closedDocs) — ไม่รวมงานค้างที่ยังเปิดอยู่
    const qcTesterNames = {};
    const closedIdSet = new Set(closedDocs.map((p) => String(p._id)));
    for (const row of flagResults) {
      if (!closedIdSet.has(row.petitionId)) continue;
      qcTesterNames[row.petitionId] ??= [];
      const name = row.updatedBy?.name || row.enteredBy?.name;
      if (!name) continue;
      if (!qcTesterNames[row.petitionId].includes(name)) qcTesterNames[row.petitionId].push(name);
    }

    const payload = {
      generatedAt: new Date(now).toISOString(),
      days,
      live: buildLiveSection(openDocs, {
        now, qcBaseline, abnormalFlags, windowStart: windowStart.getTime(),
      }),
      // createdDocs is its own query (createdAt >= windowStart), independent of
      // open/closed status — see buildStatsSection's throughput "created" bucket.
      stats: buildStatsSection(closedDocs, createdDocs, { now, days, abnormalFlags, qcTesterNames }),
    };

    execCache.set(days, { at: now, payload });
    res.json(payload);
  } catch (err) {
    res.status(500).json({ error: { message: err.message } });
  }
});

// GET /api/petitions/submitted-orders → list of prod_order_no values already submitted
router.get('/submitted-orders', async (_req, res) => {
  try {
    const docs = await Petition.find({ prodOrderNos: { $exists: true, $ne: [] } })
      .select('prodOrderNos')
      .lean();
    const set = new Set();
    for (const d of docs) for (const n of d.prodOrderNos || []) set.add(n);
    res.json(Array.from(set));
  } catch (err) {
    res.status(500).json({ error: { message: err.message } });
  }
});

// GET /api/petitions/audit-logs?page=1&limit=20&search=&event=&status=&from=&to=
router.get('/audit-logs', async (req, res) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
    const search = String(req.query.search || '').trim();
    const event = String(req.query.event || '').trim();
    const status = String(req.query.status || '').trim();
    const from = String(req.query.from || '').trim();
    const to = String(req.query.to || '').trim();

    const q = {};
    if (event) q.event = event;
    if (status) q.toStatus = status;
    if (search) {
      const rx = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      q.$or = [
        { petitionNo: rx },
        { actor: rx },
        { note: rx },
      ];
    }
    if (from || to) {
      q.createdAt = {};
      if (from) {
        const start = new Date(from);
        if (!Number.isNaN(start.getTime())) q.createdAt.$gte = start;
      }
      if (to) {
        const end = new Date(to);
        if (!Number.isNaN(end.getTime())) {
          end.setHours(23, 59, 59, 999);
          q.createdAt.$lte = end;
        }
      }
      if (Object.keys(q.createdAt).length === 0) delete q.createdAt;
    }

    const [items, total] = await Promise.all([
      search
        ? PetitionAuditLog.aggregate([
          { $match: q },
          ...buildSearchRankingStages(search, {
            primary: ['petitionNo'], secondary: ['actor', 'note'],
          }, { createdAt: -1 }),
          { $skip: (page - 1) * limit },
          { $limit: limit },
        ])
        : PetitionAuditLog.find(q).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      PetitionAuditLog.countDocuments(q),
    ]);
    res.json({ items, total, page, limit });
  } catch (err) {
    res.status(500).json({ error: { message: err.message } });
  }
});

// GET /api/petitions/notifications — ชื่อเดิมของฟีดกระดิ่ง (ใช้ routes/notifications.js ตัวเดียวกัน)
router.get('/notifications', (req, res) => require('./notifications').feedHandler(req, res));

// GET /api/petitions/returned-flags?petitionIds=id1,id2,...
// Returns map of petitionId → boolean (true if petition is a revision of another
// petition, i.e. its predecessor was sent back from QC for re-submission).
router.get('/returned-flags', async (req, res) => {
  try {
    const raw = String(req.query.petitionIds || '').trim();
    if (!raw) return res.json({});
    const ids = raw.split(',').map((s) => s.trim()).filter(Boolean);
    if (ids.length === 0) return res.json({});

    const objectIds = ids
      .filter((id) => mongoose.Types.ObjectId.isValid(id))
      .map((id) => new mongoose.Types.ObjectId(id));

    const withRevision = await Petition.find({
      _id: { $in: objectIds },
      revisionOf: { $ne: null },
    }).select('_id').lean();
    const set = new Set(withRevision.map((d) => String(d._id)));

    const map = {};
    for (const id of ids) map[id] = set.has(id);
    res.json(map);
  } catch (err) {
    res.status(500).json({ error: { message: err.message } });
  }
});

// GET /api/petitions/rejected-by-batch?batchNo=X&employeeId=Y
// Returns rejected petitions whose items contain the given batchNo AND whose
// submittedBy.employeeId matches the requester. Used to suggest "this looks
// like a revision of an earlier rejected petition" on the new-petition form.
// Without employeeId we return nothing — preventing cross-user batch lookup.
router.get('/rejected-by-batch', async (req, res) => {
  try {
    const batchNo = String(req.query.batchNo || '').trim();
    const employeeId = String(req.query.employeeId || '').trim();
    if (!batchNo || !employeeId) return res.json([]);

    const docs = await Petition.find({
      status: 'rejected',
      'submittedBy.employeeId': employeeId,
      'items.batchNo': batchNo,
    })
      .select('_id petitionNo submittedBy items reviewHistory rejectedAt dept')
      .sort({ rejectedAt: -1 })
      .limit(10)
      .lean();
    res.json(docs);
  } catch (err) {
    res.status(500).json({ error: { message: err.message } });
  }
});

// GET /api/petitions/batch-exists?batchNo=X
router.get('/batch-exists', async (req, res) => {
  try {
    const batchNo = String(req.query.batchNo || '').trim();
    const sampleName = String(req.query.sampleName || '').trim();
    if (!batchNo) return res.json({ exists: false });
    // Batch ซ้ำนับเฉพาะสารเดียวกัน: สารต่างชนิดใช้เลข batch ชนกันได้
    const itemMatch = { batchNo };
    if (sampleName) itemMatch.sampleName = sampleName;
    const exists = await Petition.exists({ items: { $elemMatch: itemMatch }, status: { $ne: 'deleted' } });
    res.json({ exists: Boolean(exists) });
  } catch (err) {
    res.status(500).json({ error: { message: err.message } });
  }
});

// GET /api/petitions/scan/:code
// GET /api/petitions/by-batch?batchNo=X&exclude=id → คำร้องอื่นที่มี batch เดียวกัน
// หน้า Lab ใช้หาค่า ถพ. จากรายการส่ง QC ที่ถูกแยกไปอยู่อีกคำร้อง
router.get('/by-batch', async (req, res) => {
  try {
    const batchNo = String(req.query.batchNo || '').trim();
    if (!batchNo) return res.json([]);
    const exclude = String(req.query.exclude || '').trim();
    const rx = new RegExp('^\\s*' + batchNo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*$', 'i');
    const filter = { 'items.batchNo': rx, status: { $ne: 'deleted' } };
    if (!(await viewerIsAdmin(req))) Object.assign(filter, NOT_ADMIN_ONLY);
    if (exclude && /^[a-f0-9]{24}$/i.test(exclude)) filter._id = { $ne: exclude };
    const rows = await Petition.find(filter)
      .select('_id petitionNo status createdAt items.seq items.batchNo items.commonName items.sampleName items.sendToQc items.sendToLab')
      .sort({ createdAt: -1 })
      .limit(20)
      .lean();
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: { message: err.message } });
  }
});

// GET /api/petitions/lab-free-assign → สถานะโหมดมอบหมายอิสระ (หมดเวลาแล้วถือว่าปิด)
// ต้องอยู่ก่อน GET /:id ไม่งั้น "lab-free-assign" จะถูกตีความเป็นเลขคำร้อง
router.get('/lab-free-assign', async (_req, res) => {
  try {
    res.json(await readLabFreeAssign());
  } catch (err) {
    res.status(500).json({ error: { message: err.message } });
  }
});

// รับรหัสทาง query (?code=) ได้ด้วย เพราะเลขนำส่งมี "/" (P122/69) และเว็บเซิร์ฟเวอร์หน้าบ้านตอบ 404 กับ %2F ใน path
const scanPetitionHandler = async (req, res) => {
  try {
    const code = (req.params.code !== undefined ? decodeURIComponent(req.params.code) : String(req.query.code || '')).trim();
    if (!code) return badRequest(res, 'ไม่พบรหัสจาก QR Code');
    if (code.startsWith('LIS-EXTRA-')) {
      const doc = await Petition.findOne({ 'additionalSampleRequests.qrCode': code }).lean();
      const round = doc?.additionalSampleRequests?.find(entry => entry.qrCode === code);
      if (!round) return res.status(404).json({ error: { message: 'ไม่พบรอบตัวอย่างเพิ่มจาก QR นี้' } });
      return res.json({ ...doc, scannedAdditionalSampleId: String(round._id), scannedAdditionalSampleCode: round.qrCode });
    }

    // เลขนำส่งตัวอย่าง เช่น P04/69, L3/69, P04 (ไม่ใส่ปี = ปี พ.ศ. ปัจจุบัน)
    const label = code.match(/^([PL])\s*0*(\d{1,4})(?:\s*\/\s*(\d{2}))?$/i);
    if (label) {
      const side = label[1].toUpperCase() === 'P' ? 'qc' : 'lab';
      const num = Number(label[2]);
      const thisYear = new Date().getFullYear() + 543;
      const year = label[3] ? Math.floor(thisYear / 100) * 100 + Number(label[3]) : null;
      const letter = label[1].toUpperCase();
      const variants = [...new Set([letter + num, letter + String(num).padStart(2, '0'), letter + String(num).padStart(3, '0')])];
      const filter = {
        status: { $ne: 'deleted' },
        $or: [
          { ['sampleLabelNumbers.' + side]: { $in: variants } },
          { ['sampleLabelNumbers.groups.' + side]: { $in: variants } },
        ],
      };
      if (year) filter['sampleLabelNumbers.year'] = year;
      const found = await Petition.find(filter).sort({ createdAt: -1 }).limit(6).lean();
      const visible = [];
      for (const candidate of found) {
        if (await hiddenFromViewer(req, candidate)) continue;
        visible.push(candidate);
      }
      if (visible.length > 1) return res.status(409).json({ error: { message: 'พบเลขนำส่ง ' + code + ' มากกว่า 1 รายการ กรุณาระบุปี เช่น ' + letter + num + '/' + String(thisYear).slice(-2) } });
      if (visible.length === 1) return res.json(await latestDeliverableRevision(visible[0]));
      return res.status(404).json({ error: { message: 'ไม่พบคำร้องจากเลขนำส่ง ' + code } });
    }

    // QR ล่างบนป้ายเก็บ Batch No. เท่านั้น: รับได้เมื่อชี้ไปยังรายการเดียวแบบ exact
    const batchRx = new RegExp('^\\s*' + code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*$', 'i');
    const byBatch = await Petition.find({ 'items.batchNo': batchRx, status: { $ne: 'deleted' } })
      .sort({ createdAt: -1 }).limit(3).lean();
    const batchMatches = [];
    for (const candidate of byBatch) {
      if (await hiddenFromViewer(req, candidate)) continue;
      for (const item of candidate.items || []) {
        if (batchRx.test(String(item.batchNo || ''))) batchMatches.push({ candidate, item });
      }
    }
    if (batchMatches.length === 1) {
      const { candidate, item } = batchMatches[0];
      return res.json({ ...await latestDeliverableRevision(candidate), scannedItemSeq: item.seq });
    }
    if (batchMatches.length > 1) return res.status(409).json({ error: { message: 'พบ Batch No. ซ้ำ กรุณาสแกน QR บนของป้ายแทน' } });

    const query = [
      { petitionNo: code },
      { 'items.sampleId': code },
    ];
    if (mongoose.Types.ObjectId.isValid(code)) {
      query.unshift({ _id: code });
    }

    const fallbackPetitionNo = code.match(/^(PA?-\d{4}-\d{4})-\d+$/i)?.[1];
    if (fallbackPetitionNo) query.push({ petitionNo: fallbackPetitionNo });

    let doc = await Petition.findOne({ $or: query }).lean();
    if (!doc || await hiddenFromViewer(req, doc)) return res.status(404).json({ error: { message: 'ไม่พบคำร้องจาก QR Code นี้' } });
    doc = await latestDeliverableRevision(doc);
    res.json(doc);
  } catch (err) {
    res.status(400).json({ error: { message: err.message } });
  }
};
router.get('/scan', scanPetitionHandler);
router.get('/scan/:code', scanPetitionHandler);

// GET /api/petitions/:id/audit-logs → chronological status/event trail for a petition
router.get('/:id/audit-logs', async (req, res) => {
  try {
    const id = req.params.id;
    const petition = mongoose.Types.ObjectId.isValid(id)
      ? await Petition.findById(id).select('_id petitionNo').lean()
      : await Petition.findOne({ petitionNo: id }).select('_id petitionNo').lean();
    if (!petition) return res.status(404).json({ error: { message: 'ไม่พบคำร้อง' } });
    const logs = await PetitionAuditLog.find({ petitionId: petition._id })
      .sort({ createdAt: 1 })
      .lean();
    res.json({ items: logs });
  } catch (err) {
    res.status(400).json({ error: { message: err.message } });
  }
});

// GET /api/petitions/status-log/:id → derived human-readable status + timeline
router.get('/status-log/:id', async (req, res) => {
  try {
    const id = req.params.id;
    const petition = mongoose.Types.ObjectId.isValid(id)
      ? await Petition.findById(id).lean()
      : await Petition.findOne({ petitionNo: id }).lean();
    if (!petition) return res.status(404).json({ error: { message: 'ไม่พบคำร้อง' } });

    const [auditLogs, qcResults, parameters] = await Promise.all([
      PetitionAuditLog.find({ petitionId: petition._id }).sort({ createdAt: 1 }).lean(),
      // QCTestResult.petitionId is stored as a String of _id (not ObjectId) — keep the cast
      QCTestResult.find({ petitionId: String(petition._id) }).lean(),
      Parameter.find().lean(),
    ]);

    // labDone: Lab track finished — explicit completion flag, or (legacy) every lab
    // sampleId has a completed PhysicalResult.
    const isResearchRequest = isResearchAndDevelopmentDepartment(petition.submittedBy?.department);
    const labSampleIds = (petition.items || [])
      .filter((it) => isResearchRequest || shouldSendItemToLab(it))
      .map((it) => it.sampleId || `${petition.petitionNo}-${it.seq}`)
      .filter(Boolean);
    let labDone = !hasLabTrack(petition);
    if (labSampleIds.length > 0) {
      if (petition.labCompletedAt) {
        labDone = true;
      } else {
        const physResults = await PhysicalResult.find({ sampleId: { $in: labSampleIds } }).lean();
        labDone = labSampleIds.every(
          (sid) => physResults.find((p) => p.sampleId === sid)?.status === 'completed',
        );
      }
    }

    res.json(buildStatusLog(petition, auditLogs, qcResults, parameters, labDone));
  } catch (err) {
    res.status(400).json({ error: { message: err.message } });
  }
});

// POST /api/petitions/status-petition-log -> แจ้งขอตรวจสอบซ้ำ
router.post('/status-petition-log', serializePetitionWrite(async (req, res) => {
  try {
    const petitionId = req.body?.petitionId || req.body?.id;
    if (!petitionId) return badRequest(res, 'กรุณาระบุคำร้อง');
    const q = mongoose.Types.ObjectId.isValid(petitionId) ? { _id: petitionId } : { petitionNo: petitionId };
    const petition = await Petition.findOne(q);
    if (!petition) return res.status(404).json({ error: { message: 'ไม่พบคำร้อง' } });
    // re-check เปลี่ยน state (ดึงงานกลับขึ้นบอร์ด Assign) — ใช้ผู้เรียกจริง + สิทธิ์ทดสอบ Lab
    // แบบเดียวกับ /:id/complete ไม่เชื่อ actor จาก body
    const user = await currentUser(req);
    if (!user) return res.status(401).json({ error: { message: 'กรุณาเข้าสู่ระบบ' } });
    if (!canTestSide(user, petition, 'lab')) {
      return res.status(403).json({ error: { message: 'ไม่มีสิทธิ์ขอตรวจสอบซ้ำงาน Lab นี้' } });
    }
    if (!hasLabTrack(petition) || ['approved', 'rejected'].includes(petition.status)) {
      return res.status(409).json({ error: { message: 'คำร้องนี้ขอตรวจสอบซ้ำฝั่ง Lab ไม่ได้' } });
    }
    // เงื่อนไขเดียวกับ /:id/lab-recheck: ต้องบันทึกผลแล้วและยังไม่ออกผล — ไม่ให้ตั้งธง Re-check บนงานที่ยังไม่มีผล
    // (ธงนี้ทำให้บอร์ด assign ย้ายงานที่เริ่มแล้วได้และรีเซ็ตเวลาเป้า) และไม่ตั้งซ้ำเมื่อมีธงค้างอยู่แล้ว
    if (!petition.labCompletedAt || petition.labApprovedAt || petition.status === 'success') {
      return res.status(409).json({ error: { message: 'ขอตรวจสอบซ้ำได้เฉพาะงาน Lab ที่บันทึกผลแล้วและยังไม่ออกผล' } });
    }
    if (isLabRecheckPending(petition)) {
      return res.status(409).json({ error: { message: 'งานนี้อยู่ระหว่างตรวจสอบซ้ำแล้ว' } });
    }
    const actor = user.name || user.email;
    petition.labRecheckRequestedAt = new Date();
    petition.labRecheckRequestedBy = actor;
    refreshLabExpected(petition);
    await Petition.updateOne(
      { _id: petition._id },
      { $set: {
        labRecheckRequestedAt: petition.labRecheckRequestedAt,
        labRecheckRequestedBy: actor,
        ...(petition.labExpected ? { labExpected: petition.labExpected } : {}),
      } },
    );
    const payload = {
      event: 'recheck',
      fromStatus: petition.status,
      toStatus: petition.status,
      actor,
      note: 'แจ้งขอตรวจสอบซ้ำ',
      metadata: {
        recipients: ['qc-head', 'requester'],
        recipientEmployeeIds: petition.submittedBy?.employeeId ? [String(petition.submittedBy.employeeId)] : [],
      },
    };
    logAudit(petition, payload);
    res.status(201).json({ petitionId: petition._id, ...payload });
  } catch (err) {
    res.status(400).json({ error: { message: err.message } });
  }
}));

// POST /api/petitions/:id/complete  → one track records "บันทึกผล" (Lab or QC).
// Petition flips to `success` ONLY when every required track is complete
// (QC always; Lab when the petition has a lab-batch item). Until then it stays
// inProgress, waiting for the other side.
router.post('/:id/complete', serializePetitionWrite(async (req, res) => {
  try {
    const side = String(req.body?.side || '').trim();
    if (!['lab', 'qc'].includes(side)) return badRequest(res, 'side ต้องเป็น "lab" หรือ "qc"');

    const doc = await Petition.findById(req.params.id);
    if (!doc) return res.status(404).json({ error: { message: 'ไม่พบคำร้อง' } });
    const actor = await additionalActor(req, res, doc, side);
    if (!actor) return;
    if (doc.status === 'approved' || doc.status === 'rejected') {
      return res.status(409).json({ error: { message: 'คำร้องนี้ปิดแล้ว ไม่สามารถบันทึกผลได้' } });
    }

    const now = new Date();
    const redoExplanation = String(req.body?.redoExplanation || '').trim();
    const additionalError = await additionalCompletionError(doc, [side]);
    if (additionalError) return res.status(409).json({ error: { message: additionalError } });
    const pendingLabels = pendingSideLabels(doc, side);
    let overriddenNames = [];
    if (pendingLabels.length) {
      return res.status(409).json({ error: { message: `ยังไม่ได้รับป้าย ${pendingLabels.map((g) => g.label).join(', ')} ฝั่ง ${side === 'qc' ? 'QC' : 'Lab'} กรุณาสแกนรับให้ครบก่อนบันทึกผล` } });
    }
    if (side === 'qc') {
      if (!requiresQcTrack(doc)) return badRequest(res, 'คำขอ R&D ไม่ต้องส่ง QC');
      if (doc.qcReturnNote && !redoExplanation) {
        return badRequest(res, 'กรุณาอธิบายว่าทำใหม่อย่างไร (ถูกส่งกลับให้แก้)');
      }
      // หลายใบนำส่ง: ปิด track ได้เมื่อทุกใบบันทึกผลรายใบแล้ว (UI ยิง /qc-slip-complete ใบสุดท้ายก่อน /complete)
      const qcGroups = sideLabelGroups(doc, 'qc');
      if (qcGroups.length > 1 && !doc.qcReturnNote) {
        const saved = new Set((doc.qcCompletedSlips || []).map((s) => s.key));
        const unsaved = qcGroups.filter((g) => !saved.has(g.key));
        if (unsaved.length) {
          return res.status(409).json({ error: { message: `ยังไม่ได้บันทึกผลใบนำส่ง ${unsaved.map((g) => g.label).join(', ')}` } });
        }
      }
      doc.qcCompletedAt = now;
      doc.qcCompletedBy = actor;
      if (doc.qcReturnNote) { doc.qcRedoExplanation = redoExplanation; doc.qcReturnNote = undefined; }
    } else {
      const sgPending = labSgPendingItems(doc, labItems(doc).map((item) => Number(item.seq)));
      if (sgPending.length) return res.status(409).json({ error: { message: `${labSgPendingMessage(sgPending)} — QC ต้องยืนยันค่า ถพ. ก่อนบันทึกผล Lab`, code: 'SG_PENDING' } });
      if (doc.labReturnNote && !redoExplanation) {
        return badRequest(res, 'กรุณาอธิบายว่าทำใหม่อย่างไร (ถูกส่งกลับให้แก้)');
      }
      const assignments = doc.substanceAssignments || [];
      if (assignments.length) {
        const user = await currentUser(req);
        const headOverride = isLabAssignHead(user);
        const requested = [...new Set((req.body?.groupKeys || []).map((key) => String(key).trim()).filter(Boolean))];
        const mine = assignments.filter((entry) =>
          (user?.employeeId && entry.employeeId === user.employeeId) || (!user?.employeeId && user?.name && entry.name === user.name));
        const allowed = headOverride ? assignments : mine;
        if (!requested.length || requested.some((key) => !allowed.some((entry) => entry.groupKey === key))) {
          return res.status(403).json({ error: { message: 'บันทึกได้เฉพาะสารที่รับผิดชอบ' } });
        }
        overriddenNames = headOverride
          ? [...new Set(assignments.filter((entry) => requested.includes(entry.groupKey) && entry.name !== actor).map((entry) => entry.name).filter(Boolean))]
          : [];
        assignments.forEach((entry) => {
          if (requested.includes(entry.groupKey)) { entry.completedAt = now; entry.completedBy = actor; }
        });
        // งานของใบนำส่งที่บันทึกผลรายใบแล้ว (lab-slip-complete) นับว่าบันทึกแล้ว — ใบที่บันทึกก่อนมีการปิดงานรายใบยังค้าง
        (doc.labCompletedSlips || []).forEach((slip) => {
          const slipItems = (doc.items || []).filter((it) => (slip.itemSeqs || []).map(Number).includes(Number(it.seq)));
          slipAssignmentEntries(doc, slipItems, slip.slip).forEach((entry) => {
            if (!entry.completedAt) { entry.completedAt = slip.completedAt || now; entry.completedBy = slip.completedBy || actor; }
          });
        });
        doc.markModified('substanceAssignments');
        if (assignments.every((entry) => entry.completedAt)) {
          doc.labCompletedAt = now;
          doc.labCompletedBy = actor;
        }
      } else {
        const user = await currentUser(req);
        if (isLabAssignHead(user) && doc.assignedTo?.name && doc.assignedTo.name !== actor) overriddenNames = [doc.assignedTo.name];
        doc.labCompletedAt = now;
        doc.labCompletedBy = actor;
      }
      if (doc.labReturnNote) { doc.labRedoExplanation = redoExplanation; doc.labReturnNote = undefined; }
    }

    const prevStatus = doc.status;
    const sideLabel = side === 'qc' ? 'QC' : 'Lab';
    const finalWaitNote = requiresQcTrack(doc) ? 'รอหัวหน้า QC ยืนยัน' : 'รอ Final Result';
    if (isPetitionComplete(doc)) {
      if (doc.status !== 'success') doc.status = 'success';
      if (!doc.completedAt) doc.completedAt = now;
      await doc.save();
      logAudit(doc, {
        event: 'statusChanged',
        fromStatus: prevStatus,
        toStatus: 'success',
        actor,
        note: side === 'lab' && overriddenNames?.length
          ? `หัวหน้า Lab บันทึกผลแทน ${overriddenNames.join(', ')} — ครบทุกส่วน ${finalWaitNote}`
          : `${sideLabel} บันทึกผลเสร็จ — ครบทุกส่วน ${finalWaitNote}`,
        metadata: { side, kind: 'trackCompleted' },
      });
    } else {
      await doc.save();
      logAudit(doc, {
        event: 'updated',
        toStatus: doc.status,
        actor,
        note: side === 'lab' && overriddenNames?.length
          ? `หัวหน้า Lab บันทึกผลแทน ${overriddenNames.join(', ')} — รออีกฝั่งตรวจให้ครบ`
          : `${sideLabel} บันทึกผลเสร็จ — รออีกฝั่งตรวจให้ครบ`,
        metadata: { side, kind: 'trackCompleted' },
      });
    }
    if (side === 'qc') recordQcHandlerFromRequest(req, doc._id, actor);
    res.json(doc);
  } catch (err) {
    res.status(400).json({ error: { message: err.message } });
  }
}));

// POST /api/petitions/:id/qc-slip-complete { key } → QC บันทึกผลเฉพาะใบนำส่ง P ที่รับแล้ว (ใบอื่นยังไม่ส่ง/ยังไม่รับ)
// ใบสุดท้ายรับครบแล้วใช้ /complete side=qc ตามเดิม
router.post('/:id/qc-slip-complete', serializePetitionWrite(async (req, res) => {
  try {
    const key = String(req.body?.key ?? '');
    const doc = await Petition.findById(req.params.id);
    if (!doc) return res.status(404).json({ error: { message: 'ไม่พบคำร้อง' } });
    const actor = await additionalActor(req, res, doc, 'qc');
    if (!actor) return;
    if (['approved', 'rejected'].includes(doc.status) || doc.qcCompletedAt) {
      return res.status(409).json({ error: { message: 'บันทึกผล QC ของคำร้องนี้แล้ว' } });
    }
    if (!requiresQcTrack(doc)) return badRequest(res, 'คำขอ R&D ไม่ต้องส่ง QC');
    const group = sideLabelGroups(doc, 'qc').find((g) => g.key === key);
    if (!group) return badRequest(res, 'ไม่พบใบนำส่งฝั่ง QC นี้');
    if (!doc.qcReceivedAt && !(doc.labelReceipts || []).some((r) => r.side === 'qc' && r.key === key)) {
      return res.status(409).json({ error: { message: `ยังไม่ได้รับป้าย ${group.label} ฝั่ง QC` } });
    }
    if (doc.qcReturnNote) return badRequest(res, 'งานถูกส่งกลับให้แก้ กรุณาบันทึกผลทั้งคำร้อง');
    const additionalError = await additionalCompletionError(doc, ['qc']);
    if (additionalError) return res.status(409).json({ error: { message: additionalError } });
    const itemSeqs = (doc.items || []).filter((it) => sampleLabelGroupKey(it) === key).map((it) => Number(it.seq));
    const slips = (doc.qcCompletedSlips || []).filter((s) => s.key !== key);
    slips.push({ key, slip: group.label, itemSeqs, completedAt: new Date(), completedBy: actor });
    doc.qcCompletedSlips = slips;
    await doc.save();
    logAudit(doc, {
      event: 'updated', toStatus: doc.status, actor,
      note: `QC บันทึกผลใบนำส่ง ${group.label}`, metadata: { side: 'qc', kind: 'qcSlipCompleted', slip: group.label, key, itemSeqs },
    });
    recordQcHandlerFromRequest(req, doc._id, actor);
    res.json(doc);
  } catch (err) {
    res.status(400).json({ error: { message: err.message } });
  }
}));

// POST /api/petitions/:id/lab-approve  → หัวหน้า Lab ออกผล Lab. success เกิดเมื่อครบทุก track.
// POST /api/petitions/:id/lab-slip-complete → บันทึกผล Lab เฉพาะใบนำส่งเดียว (ใบอื่นยังกรอกต่อได้)
router.post('/:id/lab-slip-complete', serializePetitionWrite(async (req, res) => {
  try {
    const slip = String(req.body?.slip || '').trim();
    const itemSeqs = (Array.isArray(req.body?.itemSeqs) ? req.body.itemSeqs : []).map(Number).filter(Number.isFinite);
    if (!slip || !itemSeqs.length) return badRequest(res, 'ต้องระบุใบนำส่งและรายการ');
    const doc = await Petition.findById(req.params.id);
    if (!doc) return res.status(404).json({ error: { message: 'ไม่พบคำร้อง' } });
    const actor = await additionalActor(req, res, doc, 'lab');
    if (!actor) return;
    if (['approved', 'rejected'].includes(doc.status) || doc.labCompletedAt) {
      return res.status(409).json({ error: { message: 'บันทึกผล Lab ของคำร้องนี้แล้ว' } });
    }
    const sgPending = labSgPendingItems(doc, itemSeqs);
    if (sgPending.length) return res.status(409).json({ error: { message: `${labSgPendingMessage(sgPending)} — QC ต้องยืนยันค่า ถพ. ก่อนบันทึกผล Lab`, code: 'SG_PENDING' } });
    if ((doc.labCompletedSlips || []).some((s) => s.slip === slip && s.approvedAt)) {
      return res.status(409).json({ error: { message: `หัวหน้า Lab ออกผลใบนำส่ง ${slip} แล้ว` } });
    }
    // สารผสมคนละ method = คนละงาน assign: ใบนำส่งส่งอนุมัติได้เมื่อทุกงานของใบบันทึกครบ
    const slipItems = (doc.items || []).filter((it) => itemSeqs.includes(Number(it.seq)));
    const slipEntries = slipAssignmentEntries(doc, slipItems, slip);
    const now = new Date();
    let overriddenNames = [];
    if (slipEntries.length) {
      const user = await currentUser(req);
      const headOverride = isLabAssignHead(user);
      const mine = slipEntries.filter((entry) => (user?.employeeId && entry.employeeId === user.employeeId) || (!user?.employeeId && user?.name && entry.name === user.name));
      if (!mine.length && !headOverride) return res.status(403).json({ error: { message: 'บันทึกได้เฉพาะสารที่รับผิดชอบ' } });
      const completedEntries = headOverride ? slipEntries : mine;
      overriddenNames = headOverride
        ? [...new Set(completedEntries.filter((entry) => !entry.completedAt && entry.name !== actor).map((entry) => entry.name).filter(Boolean))]
        : [];
      completedEntries.forEach((entry) => { if (!entry.completedAt) { entry.completedAt = now; entry.completedBy = actor; } });
      doc.markModified('substanceAssignments');
      const waiting = slipEntries.filter((entry) => !entry.completedAt);
      if (waiting.length) {
        await doc.save();
        logAudit(doc, {
          event: 'updated', toStatus: doc.status, actor,
          note: `Lab บันทึกสารที่รับผิดชอบในใบนำส่ง ${slip} — รอ ${[...new Set(waiting.map((e) => e.name))].join(', ')}`,
          metadata: { side: 'lab', kind: 'labSlipPartial', slip, itemSeqs, waiting: waiting.map((e) => e.groupKey) },
        });
        return res.json(doc);
      }
    }
    const slips = (doc.labCompletedSlips || []).filter((s) => s.slip !== slip);
    slips.push({ slip, itemSeqs, completedAt: now, completedBy: actor });
    doc.labCompletedSlips = slips;
    await doc.save();
    logAudit(doc, {
      event: 'updated', toStatus: doc.status, actor,
      note: overriddenNames?.length
        ? `หัวหน้า Lab บันทึกผลแทน ${overriddenNames.join(', ')} ในใบนำส่ง ${slip}`
        : `Lab บันทึกผลใบนำส่ง ${slip}`,
      metadata: { side: 'lab', kind: 'labSlipCompleted', slip, itemSeqs },
    });
    res.json(doc);
  } catch (err) {
    res.status(400).json({ error: { message: err.message } });
  }
}));

// POST /api/petitions/:id/lab-slip-approve { slip } → หัวหน้า Lab ออกผลเฉพาะใบนำส่งที่บันทึกแล้ว (เช่น L153 ก่อน L154)
router.post('/:id/lab-slip-approve', serializePetitionWrite(async (req, res) => {
  try {
    const slip = String(req.body?.slip || '').trim();
    if (!slip) return badRequest(res, 'ต้องระบุใบนำส่ง');
    const doc = await Petition.findById(req.params.id);
    if (!doc) return res.status(404).json({ error: { message: 'ไม่พบคำร้อง' } });
    const user = await currentUser(req);
    if (!user) return res.status(401).json({ error: { message: 'กรุณาเข้าสู่ระบบ' } });
    if (!isLabAssignHead(user) && !normalizeRoles(user).includes(LAB_APPROVER_ROLE)) return res.status(403).json({ error: { message: 'เฉพาะหัวหน้า Lab หรือ Lab Approver ที่ออกผลได้' } });
    if (['success', 'approved', 'rejected'].includes(doc.status) || doc.labApprovedAt) {
      return res.status(409).json({ error: { message: 'คำร้องนี้ผ่านขั้นออกผล Lab แล้ว' } });
    }
    const entry = (doc.labCompletedSlips || []).find((s) => s.slip === slip);
    if (!entry) return badRequest(res, `ผู้ทดสอบ Lab ยังไม่ได้บันทึกผลใบนำส่ง ${slip}`);
    if (entry.approvedAt) return badRequest(res, `ออกผลใบนำส่ง ${slip} ไปแล้ว`);
    const slipGate = labApproverGateError(user, await isLabHeadTester(entry.completedBy));
    if (slipGate) return res.status(403).json({ error: { message: slipGate } });
    const actor = user.name || user.email;
    const decision = req.body?.decision == null ? 'approve' : String(req.body.decision);
    if (!['approve', 'recheck'].includes(decision)) return badRequest(res, 'decision ต้องเป็น "approve" หรือ "recheck"');
    const note = String(req.body?.note || '').trim();
    if (note.length > 2000) return badRequest(res, 'เหตุผลยาวเกินไป');
    const now = new Date();

    // ตรวจซ้ำรายใบ: ส่งกลับผู้วิเคราะห์ (คงค่าผลไว้ให้แก้) — ใบอื่นไม่กระทบ
    if (decision === 'recheck') {
      if (!note) return badRequest(res, 'กรุณาระบุเหตุผลการตรวจซ้ำ');
      doc.labCompletedSlips = (doc.labCompletedSlips || []).filter((s) => s.slip !== slip);
      const slipItems = (doc.items || []).filter((it) => (entry.itemSeqs || []).map(Number).includes(Number(it.seq)));
      slipAssignmentEntries(doc, slipItems, slip).forEach((a) => { a.completedAt = undefined; a.completedBy = undefined; });
      doc.markModified('substanceAssignments');
      doc.markModified('labCompletedSlips');
      // บันทึก Re-check ลงชุดใบนำส่ง (batch+part) ของใบนี้ — ผู้รับงานเดิมของชุดแก้ต่อ
      const seqs = new Set((entry.itemSeqs || []).map(Number));
      const set = approvalSlipSets(doc).find((s) => s.key && s.itemSeqs.some((q) => seqs.has(Number(q))));
      if (set) {
        Object.assign(ensureSlipEntry(doc, set.key), { recheckRequestedAt: now, recheckRequestedBy: actor, recheckReason: note });
        doc.markModified('slipStates');
      }
      doc.reviewHistory.push({ action: 'lab-recheck', reviewedBy: actor, reviewedAt: now, note: `ใบนำส่ง ${slip}: ${note}` });
      await doc.save();
      logAudit(doc, {
        event: 'recheck', toStatus: doc.status, actor,
        note: `หัวหน้า Lab สั่งตรวจซ้ำใบนำส่ง ${slip}: ${note}`,
        metadata: { side: 'lab', kind: 'labSlipRecheck', slip, itemSeqs: entry.itemSeqs, reason: note, previousCompletedBy: entry.completedBy },
      });
      return res.json(doc);
    }

    if (isSameActor([actor, user.name, user.email], entry.completedBy)) {
      return res.status(409).json({ error: { message: 'ผู้วิเคราะห์ไม่สามารถออกผล Lab ของงานตัวเองได้ กรุณาให้หัวหน้า Lab ท่านอื่นออกผล' } });
    }
    // ผลผิดปกติ/นอกเกณฑ์: ต้องเลือกเองว่าอนุมัติตามค่า (confirmAbnormal) หรือตรวจซ้ำ — บังคับที่ server
    const abnormal = await labSlipAbnormal.isLabSlipAbnormal(doc, entry.itemSeqs);
    if (abnormal && req.body?.confirmAbnormal !== true) {
      return res.status(409).json({ error: { message: `ผล Lab ใบนำส่ง ${slip} ผิดปกติ/นอกเกณฑ์ — กรุณาเลือก "ตรวจซ้ำ" หรือ "อนุมัติตามค่าที่ได้"`, code: 'LAB_ABNORMAL_DECISION_REQUIRED' } });
    }
    entry.approvedAt = now;
    entry.approvedBy = actor;
    entry.abnormal = abnormal || undefined;
    entry.abnormalNote = abnormal && note ? note : undefined;
    doc.markModified('labCompletedSlips');
    const slipSeqs = new Set((entry.itemSeqs || []).map(Number));
    const unnumbered = (doc.items || []).filter((item) => slipSeqs.has(Number(item.seq)) && shouldSendItemToLab(item) && !item.labReportNo);
    if (unnumbered.length) {
      const nos = await nextLabReportNos(unnumbered.length, now);
      unnumbered.forEach((item, i) => { item.labReportNo = nos[i]; });
    }
    // ทุกใบ L อนุมัติครบ = งาน Lab ของคำขอจบ (ตัวรวม)
    const approvedSeqs = new Set((doc.labCompletedSlips || []).filter((s) => s.approvedAt).flatMap((s) => s.itemSeqs || []).map(Number));
    const labItems = (doc.items || []).filter((item) => itemRequiresSide(doc, item, 'lab'));
    const prevStatus = doc.status;
    if (labItems.length && labItems.every((item) => approvedSeqs.has(Number(item.seq)))) {
      if (!doc.labCompletedAt) { doc.labCompletedAt = now; doc.labCompletedBy = entry.completedBy; }
      doc.labApprovedAt = now;
      doc.labApprovedBy = actor;
      if (isPetitionComplete(doc)) {
        doc.status = 'success';
        if (!doc.completedAt) doc.completedAt = now;
      }
    }
    doc.reviewHistory.push({ action: 'lab-approve', reviewedBy: actor, reviewedAt: now, note: `ใบนำส่ง ${slip}${abnormal ? ' (อนุมัติตามค่า — ผลผิดปกติ)' : ''}` });
    await doc.save();
    logAudit(doc, {
      event: prevStatus !== doc.status ? 'statusChanged' : 'updated', fromStatus: prevStatus, toStatus: doc.status, actor,
      note: `หัวหน้า Lab ออกผลใบนำส่ง ${slip}${abnormal ? ' — อนุมัติตามค่าที่ได้ (ผลผิดปกติ ให้ QC ตัดสิน)' : ''}`,
      metadata: { side: 'lab', kind: 'labSlipApproved', slip, itemSeqs: entry.itemSeqs, abnormal: abnormal || undefined },
    });
    notifyProductionOnEvent(doc);
    res.json(doc);
  } catch (err) {
    res.status(400).json({ error: { message: err.message } });
  }
}));

router.post('/:id/lab-approve', serializePetitionWrite(async (req, res) => {
  try {
    const doc = await Petition.findById(req.params.id);
    if (!doc) return res.status(404).json({ error: { message: 'ไม่พบคำร้อง' } });
    const actor = await additionalActor(req, res, doc, 'lab', true);
    if (!actor) return;
    if (['success', 'approved', 'rejected'].includes(doc.status)) {
      return res.status(409).json({ error: { message: 'คำร้องนี้ผ่านขั้นออกผล Lab แล้ว' } });
    }
    if (!doc.labCompletedAt) return badRequest(res, 'ผู้ทดสอบ Lab ยังไม่ได้บันทึกผล');
    if (doc.labApprovedAt) return badRequest(res, 'ออกผล Lab ไปแล้ว');
    const approver = await currentUser(req).catch(() => null);
    if (approver) {
      const gate = labApproverGateError(approver, await isLabHeadTester(doc.labCompletedBy));
      if (gate) return res.status(403).json({ error: { message: gate } });
    }
    if (isSameActor([actor, approver?.name, approver?.email], doc.labCompletedBy)) {
      return res.status(409).json({ error: { message: 'ผู้วิเคราะห์ไม่สามารถออกผล Lab ของงานตัวเองได้ กรุณาให้หัวหน้า Lab ท่านอื่นออกผล' } });
    }
    const additionalError = await additionalCompletionError(doc, ['lab']);
    if (additionalError) return res.status(409).json({ error: { message: additionalError } });
    const labSeqs = (doc.items || []).filter((item) => itemRequiresSide(doc, item, 'lab')).map((item) => Number(item.seq));
    const abnormal = await labSlipAbnormal.isLabSlipAbnormal(doc, labSeqs);
    if (abnormal && req.body?.confirmAbnormal !== true) {
      return res.status(409).json({ error: { message: 'ผล Lab ผิดปกติ/นอกเกณฑ์ — กรุณาเลือก "ตรวจซ้ำ" หรือ "อนุมัติตามค่าที่ได้"', code: 'LAB_ABNORMAL_DECISION_REQUIRED' } });
    }

    const now = new Date();
    doc.labApprovedAt = now;
    doc.labApprovedBy = actor;
    doc.labApprovedAbnormal = abnormal || undefined;
    const unnumbered = (doc.items || []).filter((item) => shouldSendItemToLab(item) && !item.labReportNo);
    if (unnumbered.length) {
      const nos = await nextLabReportNos(unnumbered.length, now);
      unnumbered.forEach((item, i) => { item.labReportNo = nos[i]; });
    }
    doc.reviewHistory.push({ action: 'lab-approve', reviewedBy: actor, reviewedAt: now });
    const aiResults = await labAiResults(doc);

    const prevStatus = doc.status;
    const finalWaitNote = requiresQcTrack(doc) ? 'รอหัวหน้า QC ออก Final Result' : 'รอ Final Result';
    if (isPetitionComplete(doc)) {
      if (doc.status !== 'success') doc.status = 'success';
      if (!doc.completedAt) doc.completedAt = now;
      await doc.save();
      logAudit(doc, {
        event: 'statusChanged', fromStatus: prevStatus, toStatus: 'success', actor,
        note: `หัวหน้า Lab ออกผล — ครบทุกส่วน ${finalWaitNote}`, metadata: { side: 'lab', kind: 'labApproved', aiResults },
      });
    } else {
      await doc.save();
      logAudit(doc, {
        event: 'updated', toStatus: doc.status, actor,
        note: 'หัวหน้า Lab ออกผล — รอ QC ตรวจให้ครบ', metadata: { side: 'lab', kind: 'labApproved', aiResults },
      });
    }
    res.json(doc);
  } catch (err) {
    res.status(400).json({ error: { message: err.message } });
  }
}));

// ———————————————————————————————————————————————————————————————
// แก้ไข / ล้างค่า ผล Lab หลังบันทึก (ก่อนหัวหน้า Lab ออกผล) — ต้องระบุเหตุผลและเก็บ log ทุกครั้ง
// POST /api/petitions/:id/lab-result-action  { action: 'edit-start' | 'edit-save' | 'edit-cancel' | 'clear', reason? }
// ———————————————————————————————————————————————————————————————
router.post('/:id/lab-result-action', serializePetitionWrite(async (req, res) => {
  try {
    const action = String(req.body?.action || '').trim();
    if (!['edit-start', 'edit-save', 'edit-cancel', 'clear'].includes(action)) return badRequest(res, 'action ไม่ถูกต้อง');
    const reason = String(req.body?.reason || '').trim();
    const requestedSeqs = [...new Set((Array.isArray(req.body?.itemSeqs) ? req.body.itemSeqs : []).map(Number).filter(Number.isFinite))];
    const requestedSlip = String(req.body?.slip || '').trim();
    if (['edit-start', 'clear'].includes(action) && !reason) return badRequest(res, 'กรุณาระบุเหตุผล');
    if (reason.length > 2000) return badRequest(res, 'เหตุผลยาวเกินไป');

    const doc = await Petition.findById(req.params.id);
    if (!doc) return res.status(404).json({ error: { message: 'ไม่พบคำร้อง' } });
    const user = await currentUser(req);
    if (!user) return res.status(401).json({ error: { message: 'กรุณาเข้าสู่ระบบ' } });
    if (!canTestSide(user, doc, 'lab')) return res.status(403).json({ error: { message: 'ไม่มีสิทธิ์แก้ไขผล Lab นี้' } });
    // หัวหน้า Lab แก้ไขผลได้ทุกช่วง (หลังออกผล/หลัง Final Result) — ต้องมีเหตุผลและเก็บ log; ล้างค่ายังทำได้เฉพาะก่อนออกผล
    const isLabHeadUser = normalizeRoles(user).some((role) => role === 'admin' || role === 'lab-head');
    if (['success', 'approved', 'rejected'].includes(doc.status) || doc.labApprovedAt) {
      const headOverride = isLabHeadUser && doc.status !== 'rejected' && action !== 'clear';
      if (!isLabHeadUser) return res.status(403).json({ error: { message: 'เฉพาะหัวหน้า Lab หรือ Admin ที่แก้ไขผล Lab ได้' } });
      if (!headOverride) return res.status(409).json({ error: { message: 'ผล Lab ออกผลแล้ว ไม่สามารถแก้ไขหรือล้างค่าได้' } });
    }
    const session = doc.labEditSession || null;
    const closesSession = action === 'edit-save' || action === 'edit-cancel';
    if (closesSession && !session) return res.status(409).json({ error: { message: 'ไม่มีการแก้ไขผลที่เปิดอยู่' } });
    if (closesSession && requestedSlip && requestedSlip !== String(session.slip || '')) return res.status(409).json({ error: { message: 'ใบนำส่งไม่ตรงกับการแก้ไขที่เปิดอยู่' } });
    if (closesSession && requestedSeqs.length) {
      const sessionSeqs = (session.itemSeqs || []).map(Number);
      if (requestedSeqs.length !== sessionSeqs.length || requestedSeqs.some((seq) => !sessionSeqs.includes(seq))) {
        return res.status(409).json({ error: { message: 'รายการตัวอย่างไม่ตรงกับการแก้ไขที่เปิดอยู่' } });
      }
    }
    const completedSlip = requestedSlip
      ? (doc.labCompletedSlips || []).find((entry) => entry.slip === requestedSlip)
      : null;
    const itemSeqs = requestedSeqs.length ? requestedSeqs : (completedSlip?.itemSeqs || []).map(Number);
    const exactSlip = itemSeqs.length
      ? (doc.labCompletedSlips || []).find((entry) => {
        const seqs = (entry.itemSeqs || []).map(Number);
        return seqs.length === itemSeqs.length && seqs.every((seq) => itemSeqs.includes(seq)) && (!requestedSlip || entry.slip === requestedSlip);
      })
      : null;
    if (!closesSession && (requestedSlip || requestedSeqs.length) && !exactSlip) return res.status(409).json({ error: { message: 'ใบนำส่งหรือรายการยังไม่ได้บันทึกผล Lab' } });
    if (!closesSession && !doc.labCompletedAt && !exactSlip) return res.status(409).json({ error: { message: 'ยังไม่ได้บันทึกผล Lab ของใบนำส่งนี้' } });
    if (!closesSession && itemSeqs.length && itemSeqs.some((seq) => !(doc.items || []).some((item) => Number(item.seq) === seq))) return badRequest(res, 'รายการตัวอย่างไม่ตรงกับคำร้อง');

    const actor = user.name || user.email;
    const now = new Date();
    const batchesBefore = approvedBatchNos(doc);
    const statusBeforeAction = doc.status;
    let headApprovedSeqs = [];
    let note;
    let metadata;

    if (action === 'edit-start') {
      if (session) return res.status(409).json({ error: { message: 'มีการแก้ไขผลค้างอยู่ กรุณาบันทึกหรือยกเลิกก่อน' } });
      const before = snapshotOf(await labResultDocs(doc._id, itemSeqs.length ? itemSeqs : undefined));
      doc.labEditSession = { startedAt: now, startedBy: actor, reason, slip: exactSlip?.slip, itemSeqs, snapshot: before };
      note = `เริ่มแก้ไขผล Lab${exactSlip?.slip ? ` ใบนำส่ง ${exactSlip.slip}` : ''}: ${reason}`;
      metadata = { side: 'lab', action, reason, slip: exactSlip?.slip, itemSeqs };
    } else if (action === 'edit-save' || action === 'edit-cancel') {
      if (action === 'edit-cancel') await restoreLabResults(doc._id, session.snapshot, session.itemSeqs?.length ? session.itemSeqs : undefined);
      const after = action === 'edit-save' ? snapshotOf(await labResultDocs(doc._id, session.itemSeqs?.length ? session.itemSeqs : undefined)) : session.snapshot;
      doc.labEditSession = null;
      note = action === 'edit-save' ? `บันทึกการแก้ไขผล Lab: ${session.reason}` : `ยกเลิกการแก้ไขผล Lab: ${session.reason}`;
      metadata = { side: 'lab', action, reason: session.reason, slip: session.slip, itemSeqs: session.itemSeqs, startedAt: session.startedAt, startedBy: session.startedBy, before: session.snapshot, after };
      // หัวหน้า Lab แก้ไข = อนุมัติรายการที่แก้ทันที (ไม่ย้อนกลับไปรออนุมัติ)
      if (action === 'edit-save' && isLabHeadUser) {
        headApprovedSeqs = changedLabResultSeqs(session.snapshot, after)
          .filter((seq) => itemRequiresSide(doc, (doc.items || []).find((it) => it.seq === seq), 'lab'));
        for (const seq of headApprovedSeqs) {
          const prev = findItemApproval(doc, seq, 'lab');
          upsertItemApproval(doc, {
            seq, side: 'lab', status: 'approved',
            conclusion: prev?.status === 'approved' && prev.conclusion ? prev.conclusion : 'pass',
            note: session.reason, by: actor, at: now, source: 'lab-head-edit',
          });
        }
        if (headApprovedSeqs.length) {
          note += ` — หัวหน้า Lab แก้ไข ถือว่าอนุมัติรายการที่ ${headApprovedSeqs.join(', ')}`;
          metadata.headApprovedSeqs = headApprovedSeqs;
        }
      }
    } else {
      // ห้าม clear ซ้อนระหว่าง edit session: restore + clear เป็นคนละ DB writes และอาจแตะผล sibling
      if (session) return res.status(409).json({ error: { message: 'มีการแก้ไขผลค้างอยู่ กรุณาบันทึกหรือยกเลิกก่อนล้างค่า' } });
      const before = await clearLabResults(doc._id, itemSeqs.length ? itemSeqs : undefined);
      doc.labEditSession = null;
      if (exactSlip) {
        doc.labCompletedSlips = (doc.labCompletedSlips || []).filter((entry) => entry !== exactSlip);
        const seqs = new Set(itemSeqs);
        slipAssignmentEntries(doc, (doc.items || []).filter((item) => seqs.has(Number(item.seq))), exactSlip.slip)
          .forEach((entry) => { entry.completedAt = undefined; entry.completedBy = undefined; });
        doc.markModified('labCompletedSlips');
        doc.markModified('substanceAssignments');
      } else {
        doc.labCompletedAt = null;
        doc.labCompletedBy = undefined;
      }
      note = `ล้างค่าผล Lab: ${reason}`;
      metadata = { side: 'lab', action, reason, before, after: [], assignedTo: doc.assignedTo || null };
    }
    doc.markModified('labEditSession');
    const approvalFlow = headApprovedSeqs.length ? require('./approvals') : null;
    const finalPayload = approvalFlow ? await approvalFlow.finalizeIfComplete(doc, actor) : null;
    await doc.save();
    await PetitionAuditLog.create({
      petitionId: doc._id, petitionNo: doc.petitionNo,
      event: action === 'clear' ? 'labResultCleared' : 'labResultEdited',
      fromStatus: statusBeforeAction, toStatus: statusBeforeAction, actor, note, metadata,
    });
    if (approvalFlow) {
      if (finalPayload) approvalFlow.writeAudit(doc, finalPayload, true);
      const batches = approvalFlow.newlyApprovedBatches(doc, batchesBefore);
      if (batches.length) require('../lib/productionCallback').notifyProductionBatches(doc, batches);
    }
    res.json(doc);
  } catch (err) {
    res.status(400).json({ error: { message: err.message } });
  }
}));

// POST /api/petitions/:id/lab-recheck  { reason } → หัวหน้า Lab สั่ง Re-check:
// ล้างผล Lab (เก็บ snapshot ใน log), ยกเลิกผู้รับงาน แล้วส่งกลับเข้าคิวรอมอบหมายใหม่
router.post('/:id/lab-recheck', serializePetitionWrite(async (req, res) => {
  try {
    const reason = String(req.body?.reason || '').trim();
    if (!reason) return badRequest(res, 'กรุณาระบุเหตุผลการ Re-check');
    if (reason.length > 2000) return badRequest(res, 'เหตุผลยาวเกินไป');
    const doc = await Petition.findById(req.params.id);
    if (!doc) return res.status(404).json({ error: { message: 'ไม่พบคำร้อง' } });
    const user = await currentUser(req);
    if (!user) return res.status(401).json({ error: { message: 'กรุณาเข้าสู่ระบบ' } });
    const recheckByApprover = normalizeRoles(user).includes(LAB_APPROVER_ROLE) && await isLabHeadTester(doc.labCompletedBy);
    if (!recheckByApprover && !normalizeRoles(user).some((role) => role === 'admin' || role === 'lab-head')) {
      return res.status(403).json({ error: { message: 'ไม่มีสิทธิ์สั่ง Re-check งาน Lab' } });
    }
    if (!hasLabTrack(doc) || ['success', 'approved', 'rejected'].includes(doc.status) || doc.labApprovedAt) {
      return res.status(409).json({ error: { message: 'คำร้องนี้ Re-check ฝั่ง Lab ไม่ได้' } });
    }
    if (!doc.labCompletedAt) return res.status(409).json({ error: { message: 'ผู้ทดสอบ Lab ยังไม่ได้บันทึกผล' } });

    const actor = user.name || user.email;
    const now = new Date();
    const fromStatus = doc.status;
    if (doc.labEditSession) await restoreLabResults(doc._id, doc.labEditSession.snapshot);
    const before = await clearLabResults(doc._id);
    const previousAssignee = doc.assignedTo ? { ...doc.assignedTo.toObject?.() ?? doc.assignedTo } : null;
    const previousMachines = (doc.assignedMachines || []).map((m) => m.toObject?.() ?? m);
    const previousSubstanceAssignments = (doc.substanceAssignments || []).map((e) => e.toObject?.() ?? e);
    const round = (doc.labRecheckCount || 0) + 1;

    doc.labEditSession = null;
    doc.markModified('labEditSession');
    doc.labCompletedAt = null;
    doc.labCompletedBy = undefined;
    doc.labApprovedAt = null;
    doc.labApprovedBy = undefined;
    doc.labApprovedAbnormal = undefined;
    doc.assignedTo = undefined;
    // กลับเข้าคิวรอมอบหมายทั้งใบ: ล้างผู้รับรายกลุ่มด้วย (ไม่ให้การ์ดค้างคอลัมน์คนเดิม/ผู้รับเดิม accept-claim 409)
    doc.substanceAssignments = [];
    doc.assignedMachines = [];
    doc.labRecheckRequestedAt = now;
    doc.labRecheckRequestedBy = actor;
    doc.labRecheckReason = reason;
    doc.labRecheckCount = round;
    // ผลถูกล้างทั้งใบ → ทุกชุดใบนำส่งต้องกลับคิว (ไม่งั้นผู้รับรายชุดค้างบน Board); ระบุ slipKey = บันทึกเฉพาะชุดนั้น
    const recheckKeys = approvalSlipSets(doc).map((s) => s.key).filter(Boolean)
      .filter((k) => typeof req.body?.slipKey !== 'string' || k === req.body.slipKey);
    for (const k of recheckKeys) {
      Object.assign(ensureSlipEntry(doc, k), { recheckRequestedAt: now, recheckRequestedBy: actor, recheckReason: reason, assignee: undefined });
    }
    if (recheckKeys.length) doc.markModified('slipStates');
    clearSideApprovals(doc, 'lab');
    refreshLabExpected(doc);
    doc.status = 'pendingReview';
    doc.reviewHistory.push({ action: 'lab-recheck', reviewedBy: actor, reviewedAt: now, note: reason });
    await doc.save();
    const payload = {
      event: 'recheck', fromStatus, toStatus: doc.status, actor,
      note: `หัวหน้า Lab สั่ง Re-check รอบที่ ${round}: ${reason}`,
      metadata: {
        side: 'lab', reason, round, before, after: [],
        previousAssignee, previousMachines, previousSubstanceAssignments,
        recipients: ['qc-head', 'requester'],
        recipientEmployeeIds: doc.submittedBy?.employeeId ? [String(doc.submittedBy.employeeId)] : [],
      },
    };
    await PetitionAuditLog.create({ petitionId: doc._id, petitionNo: doc.petitionNo, ...payload });
    notifyPetitionEvent(doc, payload);
    res.json(doc);
  } catch (err) {
    res.status(400).json({ error: { message: err.message } });
  }
}));

// POST /api/petitions/:id/lab-reject  → หัวหน้า Lab ส่งผล Lab กลับให้ผู้ทดสอบแก้ (ไม่ใช่ reject ทั้งใบ).
router.post('/:id/lab-reject', serializePetitionWrite(async (req, res) => {
  try {
    const note = String(req.body?.note || '').trim();
    if (!note) return badRequest(res, 'กรุณาระบุเหตุผลที่ส่งกลับ');
    const doc = await Petition.findById(req.params.id);
    if (!doc) return res.status(404).json({ error: { message: 'ไม่พบคำร้อง' } });
    const actor = await additionalActor(req, res, doc, 'lab', true);
    if (!actor) return;
    if (['approved', 'rejected'].includes(doc.status)) {
      return res.status(409).json({ error: { message: 'คำร้องนี้ปิดแล้ว' } });
    }
    if (!doc.labCompletedAt) return badRequest(res, 'ยังไม่มีผล Lab ให้ส่งกลับ');
    if (doc.labApprovedAt) return res.status(409).json({ error: { message: 'หัวหน้า Lab ออกผลแล้ว ส่งกลับให้ Lab แก้ไม่ได้' } });

    doc.labCompletedAt = null;
    doc.labCompletedBy = undefined;
    doc.labApprovedAt = null;
    doc.labApprovedBy = undefined;
    doc.labReturnNote = note;
    if (typeof req.body?.slipKey === 'string' && approvalSlipSets(doc).some((s) => s.key === req.body.slipKey)) {
      ensureSlipEntry(doc, req.body.slipKey).labReturnNote = note;
      doc.markModified('slipStates');
    }
    clearSideApprovals(doc, 'lab');
    doc.reviewHistory.push({ action: 'lab-reject', reviewedBy: actor, reviewedAt: new Date(), note });
    await doc.save();
    logAudit(doc, {
      event: 'updated', toStatus: doc.status, actor,
      note: `หัวหน้า Lab ส่งกลับให้แก้: ${note}`, metadata: { side: 'lab', returnTo: 'lab' },
    });
    res.json(doc);
  } catch (err) {
    res.status(400).json({ error: { message: err.message } });
  }
}));

// POST /api/petitions/:id/lab-agreement-review
// บันทึก "สำหรับหัวหน้าห้องปฏิบัติการ" ครั้งเดียว → เขียนลงทุก LabRequest ของคำร้อง (fan-out)
router.post('/:id/lab-agreement-review', async (req, res) => {
  try {
    const actor = req.body?.actor || 'system';
    const review = { ...(req.body?.review || {}) };
    delete review.reviewedAt;
    delete review.reviewedBy;
    review.reviewedBy = actor;
    review.reviewedAt = new Date();

    const petition = await Petition.findById(req.params.id).lean();
    if (!petition) return res.status(404).json({ error: { message: 'ไม่พบคำร้อง' } });

    const result = await LabRequest.updateMany(
      { petitionId: petition._id },
      { $set: { labAgreementReview: review } },
    );
    // เก็บที่คำร้องด้วย เพื่อให้ตัวอย่างที่ไม่มีใบ L ต้องทบทวนก่อนรับงานเหมือนกัน
    await Petition.updateOne({ _id: petition._id }, { $set: { labAgreementReview: review } });
    const updated = result.modifiedCount ?? result.nModified ?? 0;
    res.json({ updated, review });
  } catch (err) {
    res.status(400).json({ error: { message: err.message } });
  }
});

router.get('/lab-sample-number-options', async (req, res) => {
  try {
    const user = await currentUser(req);
    if (!canClaimLabWork(user)) return res.status(403).json({ error: { message: 'ไม่มีสิทธิ์เลือกเลขตัวอย่าง Lab' } });
    // คำร้องเฉพาะ Admin ใช้เลขชุด A1, A2, ... แยกจากเลขปกติ
    const adminOnly = ['1', 'true'].includes(String(req.query.adminOnly || ''));
    const prefix = adminOnly ? ADMIN_SAMPLE_NUMBER_PREFIX : '';
    const start = adminOnly ? 1 : LAB_SAMPLE_NUMBER_START;
    const rows = await Petition.find({ deletedAt: null, 'items.sampleId': { $regex: `^${prefix}[0-9]+$` } }, { 'items.sampleId': 1 }).lean();
    const used = new Set(rows.flatMap((row) => row.items || [])
      .filter((item) => new RegExp(`^${prefix}\\d+$`).test(String(item.sampleId || '')))
      .map((item) => Number(String(item.sampleId).slice(prefix.length))));
    const options = [];
    for (let value = start; options.length < 100; value += 1) if (!used.has(value)) options.push(`${prefix}${value}`);
    res.json(options);
  } catch (err) {
    res.status(400).json({ error: { message: err.message } });
  }
});

// GET /api/petitions/:id
router.get('/:id', async (req, res) => {
  try {
    const id = req.params.id;
    let doc = mongoose.Types.ObjectId.isValid(id)
      ? await Petition.findById(id)
      : await Petition.findOne({ petitionNo: id });
    if (!doc || await hiddenFromViewer(req, doc)) return res.status(404).json({ error: { message: 'ไม่พบคำร้อง' } });
    // Lazy phase advance: if phase2DueAt has elapsed, transition to Phase 2 on read
    doc = await maybeAdvancePhase(doc);
    const obj = doc.toObject();
    if (obj.labCompletedAt || obj.labCompletedSlips?.length) await annotateLabHeadTesters(obj);
    res.json(obj);
  } catch (err) {
    res.status(400).json({ error: { message: err.message } });
  }
});

// PATCH /api/petitions/:id/advance-phase — manual phase advance (admin override)
router.patch('/:id/advance-phase', serializePetitionWrite(async (req, res) => {
  try {
    const id = req.params.id;
    const q = mongoose.Types.ObjectId.isValid(id) ? { _id: id } : { petitionNo: id };
    const doc = await Petition.findOne(q);
    if (!doc) return res.status(404).json({ error: { message: 'ไม่พบคำร้อง' } });
    if (doc.additionalSampleRequests?.length) {
      const round = doc.additionalSampleRequests.find(entry => String(entry._id) === String(req.body?.additionalSampleId || ''));
      if (!round || round.status !== 'received' || round.side !== req.body?.side) return res.status(409).json({ error: { message: 'กรุณาระบุรอบตัวอย่างที่รับแล้วและฝ่ายที่ต้องการเปิด Phase 2' } });
      const actor = await additionalActor(req, res, doc, round.side, true);
      if (!actor) return;
      if (round.currentPhase === 2) return badRequest(res, 'ตัวอย่างรอบนี้อยู่ใน Phase 2 แล้ว');
      if (['approved', 'rejected'].includes(doc.status)) return res.status(409).json({ error: { message: 'คำขอนี้ปิดแล้ว' } });
      round.phase2DueAt = new Date();
      const advanced = await maybeAdvancePhase(doc, actor);
      return res.json(advanced.toObject());
    }
    if (doc.currentPhase === 2) {
      return badRequest(res, 'คำร้องนี้อยู่ใน Phase 2 แล้ว');
    }
    // Force unlock: set due to now and let maybeAdvancePhase run
    doc.phase2DueAt = new Date();
    const actor = req.body?.actor || 'system';
    const advanced = await maybeAdvancePhase(doc, actor);
    res.json(advanced.toObject());
  } catch (err) {
    res.status(400).json({ error: { message: err.message } });
  }
}));

// POST /api/petitions
router.post('/', async (req, res) => {
  try {
    const body = req.body || {};
    if (Object.keys(body).some(key => key.startsWith('additionalSampleRequests') || key.startsWith('$'))) return badRequest(res, 'รอบตัวอย่างเพิ่มต้องสร้างหลังรับและบันทึกผลตรวจเท่านั้น');
    const submissionError = validatePetitionSubmission(body);
    if (submissionError) return badRequest(res, submissionError);
    const adminOnly = body.adminOnly === true;
    delete body.adminOnly;
    let adminCreator = null;
    if (adminOnly) {
      if (!(await viewerIsAdmin(req))) return res.status(403).json({ error: { message: 'เฉพาะ Admin ที่สร้างคำร้องเฉพาะ Admin ได้' } });
      adminCreator = await currentUser(req).catch(() => null);
    }
    if (body.replacePetitionNo) return await replaceProductionPetition(body, res);
    // กันคำขอผลิตเดียวกันถูกส่งเข้า LIS ซ้ำ (เปิดลิงก์เดิม/กดย้อนกลับแล้วบันทึกอีกครั้ง) จนได้เลขคำร้องใหม่ซ้อน
    const productionRequestNo = String(body.productionWorkflow?.requestNo || '').trim();
    if (productionRequestNo) {
      const duplicate = await Petition.findOne({
        'productionWorkflow.requestNo': productionRequestNo,
        deletedAt: null,
        status: { $ne: 'rejected' },
      }).select('_id petitionNo').lean();
      if (duplicate) {
        return res.status(409).json({
          error: { message: `คำขอผลิต ${productionRequestNo} ส่งเข้า LIS แล้วเป็นคำร้อง ${duplicate.petitionNo} ไม่สร้างคำร้องซ้ำ` },
          existingPetitionId: String(duplicate._id),
          existingPetitionNo: duplicate.petitionNo,
        });
      }
    }
    let revisionOf = null;
    if (body.revisionOf) {
      if (!mongoose.Types.ObjectId.isValid(body.revisionOf)) {
        return badRequest(res, 'revisionOf ไม่ใช่รหัสคำร้องที่ถูกต้อง');
      }
      const predecessor = await Petition.findById(body.revisionOf).lean();
      if (!predecessor) {
        return badRequest(res, 'ไม่พบคำร้องต้นทาง');
      }
      if (predecessor.status !== 'rejected') {
        return badRequest(res, 'คำร้องต้นทางไม่ได้ถูกส่งกลับให้แก้ไข');
      }
      const submitterId = body.submittedBy?.employeeId?.trim();
      const predecessorId = predecessor.submittedBy?.employeeId?.trim();
      if (!submitterId || !predecessorId) {
        return res.status(403).json({ error: { message: 'การยื่นคำร้องแก้ไขต้องระบุรหัสพนักงาน' } });
      }
      if (submitterId !== predecessorId) {
        return res.status(403).json({ error: { message: 'เฉพาะผู้ยื่นคำร้องเดิมเท่านั้นที่สามารถยื่นแก้ไขได้' } });
      }
      revisionOf = predecessor._id;
    }
    const petitionNo = adminOnly ? await nextAdminPetitionNo() : await nextPetitionNo();
    // เลขที่ใบนำส่ง: ใช้ค่าที่กรอก ถ้าเว้นว่าง default = เลขคำขอ
    const items = withSampleLabelGroups(normalizePetitionItems(withServerSgConfirmation(body.items), {
      department: body.submittedBy?.department,
      petitionNo,
    }));
    const submittedBy = await resolveEmployeeActor(body.submittedBy);
    const deliveredBy = body.deliveredBy?.name ? await resolveEmployeeActor(body.deliveredBy) : body.deliveredBy;
    const sampledBy = normalizeSampledBy(body.sampledBy);
    const routeTargets = routeTargetsForSubmission(body, items);
    const sampleLabelNumbers = await assignMissingSampleLabelNumbers({ submittedBy, items, routeTargets, adminOnly });
    // คำร้องเฉพาะ Admin ข้ามขั้นส่ง/รับตัวอย่าง เข้าสถานะกำลังทดสอบทันที
    const adminStart = adminOnly ? (() => {
      const now = new Date();
      const actorName = body.actor || submittedBy?.name || 'system';
      const start = { sampleSentAt: now, receivedAt: now, receivedBy: actorName };
      // ฝั่ง Lab: assign ให้ admin ผู้สร้างทันที
      const creatorId = String(adminCreator?.employeeId || submittedBy?.employeeId || '').trim();
      if (creatorId) {
        start.assignedTo = {
          employeeId: creatorId,
          name: String(adminCreator?.name || submittedBy?.name || actorName).trim(),
          department: adminCreator?.department || submittedBy?.department || undefined,
          position: adminCreator?.position || submittedBy?.position || undefined,
          assignedAt: now,
          assignedBy: actorName,
        };
      }
      for (const side of routeTargets || []) {
        if (side === 'qc' || side === 'lab') {
          start[`${side}ReceivedAt`] = now;
          start[`${side}ReceivedBy`] = actorName;
        }
      }
      return start;
    })() : {};
    const doc = await Petition.create({
      ...withoutSystemManagedFields(body),
      ...adminStart,
      submittedBy,
      deliveredBy,
      items,
      sampledBy,
      routeTargets,
      sampleLabelNumbers: sampleLabelNumbers ?? undefined,
      petitionNo,
      status: adminOnly ? 'inProgress' : 'deliveringQC',
      revisionOf,
      adminOnly,
      productionWorkflow: buildProductionWorkflow(body.productionWorkflow, petitionNo),
    });
    logAudit(doc, {
      event: 'created',
      toStatus: doc.status,
      actor: body.actor || submittedBy?.name || 'system',
      note: revisionOf ? `สร้างคำร้องใหม่ (แก้ไขจาก ${body.revisionOf})` : 'สร้างคำร้องใหม่',
      metadata: revisionOf ? { revisionOf: String(revisionOf) } : undefined,
    });
    res.status(201).json(doc);
  } catch (err) {
    res.status(400).json({ error: { message: err.message } });
  }
});

// PATCH /api/petitions/:id/deliver  → mark sample as sent (scan ส่ง)
router.patch('/:id/deliver', serializePetitionWrite(async (req, res) => {
  try {
    const id = req.params.id;
    const q = mongoose.Types.ObjectId.isValid(id) ? { _id: id } : { petitionNo: id };
    const before = await Petition.findOne(q).lean();
    if (!before) return res.status(404).json({ error: { message: 'ไม่พบคำร้อง' } });
    if (req.body?.additionalSampleId || req.body?.additionalSampleCode) return await changeAdditionalSampleState(req, res, before, 'deliver');
    if (pendingAdditionalSamples(before).length) return res.status(409).json({ error: { message: 'กรุณาสแกน QR ใบนำส่งตัวอย่างเพิ่มของรอบนี้' } });
    if (before.additionalSampleRequests?.length) return res.status(409).json({ error: { message: 'คำขอนี้นำส่งแล้ว กรุณาใช้ QR รอบตัวอย่างเพิ่ม' } });
    const actor = req.body?.actor || 'system';
    const deliveredBy = req.body?.deliveredBy?.name ? await resolveEmployeeActor(req.body.deliveredBy) : undefined;
    const versionGuard = { ...q, status: before.status, __v: before.__v == null ? { $exists: false } : before.__v };
    // คำขอที่มีหลายใบนำส่ง: ส่งทีละใบ (ใบ P + L ของ batch เดียวกันส่งพร้อมกัน) ครบทุกใบจึงนับว่าคำขอส่งแล้ว
    const deliveryPlan = planLabelDelivery(before, req.body || {});
    if (deliveryPlan?.error) return res.status(409).json({ error: { message: deliveryPlan.error, code: deliveryPlan.code } });
    if (deliveryPlan) {
      const now = new Date();
      const push = { $push: { labelDeliveries: { $each: deliveryPlan.keys.map((key) => ({ key, sentAt: now, sentBy: actor, deliveredBy: deliveredBy?.name })) } } };
      const set = {};
      if (deliveredBy) set.deliveredBy = deliveredBy;
      if (deliveryPlan.complete && ['deliveringQC', 'sampleSent'].includes(before.status)) { set.status = 'sampleSent'; if (!before.sampleSentAt) set.sampleSentAt = now; }
      const doc = await Petition.findOneAndUpdate(versionGuard, { ...(Object.keys(set).length ? { $set: set } : {}), ...push, $inc: { __v: 1 } }, { new: true });
      if (!doc) return res.status(409).json({ error: { message: 'คำขอเปลี่ยนแปลงแล้ว กรุณาโหลดใหม่' } });
      logAudit(doc, {
        event: deliveryPlan.complete && before.status !== doc.status ? 'statusChanged' : 'updated',
        fromStatus: before.status,
        toStatus: doc.status,
        actor,
        note: `สแกนส่งตัวอย่าง ใบนำส่ง ${deliveryPlan.labels.join(', ')} (${deliveryPlan.sentCount}/${deliveryPlan.total})`,
        metadata: { labelKeys: deliveryPlan.keys, labels: deliveryPlan.labels, partial: !deliveryPlan.complete },
      });
      return res.json(doc);
    }
    // คำขอเก่า/ป้ายเดียวไม่มี identity รายป้าย: ห้ามสแกนส่งซ้ำหลังรับแล้ว เพราะจะถอยสถานะงาน
    if (!['deliveringQC', 'sampleSent'].includes(before.status)) {
      return res.status(409).json({ error: { message: 'คำขอนี้รับตัวอย่างแล้ว ไม่ต้องสแกนส่งซ้ำ', code: 'ALREADY_RECEIVED' } });
    }
    if (before.sampleSentAt && before.status === 'sampleSent' && (before.labelDeliveries ?? []).length) {
      return res.status(409).json({ error: { message: 'ส่งตัวอย่างครบทุกใบนำส่งแล้ว', code: 'ALREADY_SENT' } });
    }
    const update = { status: 'sampleSent' };
    if (deliveredBy) update.deliveredBy = deliveredBy;
    if (!before.sampleSentAt) update.sampleSentAt = new Date();
    const doc = await Petition.findOneAndUpdate(versionGuard, { $set: update, $inc: { __v: 1 } }, { new: true });
    if (!doc) return res.status(409).json({ error: { message: 'คำขอเปลี่ยนแปลงแล้ว กรุณาโหลดใหม่' } });
    if (before.status !== doc.status) {
      logAudit(doc, {
        event: 'statusChanged',
        fromStatus: before.status,
        toStatus: doc.status,
        actor,
        note: 'สแกนส่งตัวอย่าง',
      });
    }
    res.json(doc);
  } catch (err) {
    res.status(400).json({ error: { message: err.message } });
  }
}));

// ใช้ร่วมกันทั้งรับทีละใบและ batch เพื่อไม่ให้ validation/status/audit drift
async function receivePetition(req, res) {
  try {
    const id = req.params.id;
    const q = mongoose.Types.ObjectId.isValid(id) ? { _id: id } : { petitionNo: id };
    let before = await Petition.findOne(q).lean();
    if (!before) return res.status(404).json({ error: { message: 'ไม่พบคำร้อง' } });
    const batchUser = req.receiveBatchUser;
    const requestedSide = req.body?.side === 'lab' ? 'lab' : 'qc';
    // batch: ปิด existence/status oracle โดยตอบเหมือนไม่พบก่อนตรวจสถานะหรือรายละเอียดใด ๆ
    if (batchUser && !canTestSide(batchUser, before, requestedSide)) return res.status(404).json({ error: { message: 'ไม่พบคำร้อง' } });
    if (req.body?.additionalSampleId || req.body?.additionalSampleCode) return await changeAdditionalSampleState(req, res, before, 'receive');
    // บล็อกเฉพาะสถานะที่ปิดงานแล้ว — ฝั่งที่สอง (Lab/QC) ยังรับได้แม้ status เป็น pendingReview/inProgress
    if (['success', 'approved', 'rejected'].includes(before.status)) {
      return badRequest(res, `ไม่สามารถรับได้: สถานะปัจจุบันคือ ${before.status}`);
    }
    const loggedIn = batchUser || await currentUser(req).catch(() => null);
    const actor = loggedIn?.name || loggedIn?.email || req.body?.actor || 'system';
    const side = requestedSide;
    // retry batch เดิมหลังรับครบแล้วต้องปลอดภัยและไม่สร้าง audit/receipt ซ้ำ
    if (before[`${side}ReceivedAt`]) return res.json(before);
    // รับตัวอย่าง Lab (รอบปกติ): ต้อง login; คนที่ไม่ใช่หัวหน้ารับได้เฉพาะช่วงมอบหมายอิสระ
    if (side === 'lab') {
      const user = await currentUser(req);
      if (!user) return res.status(401).json({ error: { message: 'กรุณาเข้าสู่ระบบ' } });
      if (!isLabAssignHead(user)) {
        if (!canClaimLabWork(user)) return res.status(403).json({ error: { message: 'คุณไม่มีสิทธิ์รับตัวอย่างฝั่ง LAB' } });
        if (!(await readLabFreeAssign()).active) return res.status(403).json({ error: { message: 'หัวหน้า Lab ยังไม่ได้เปิดมอบหมายอิสระ หรือหมดเวลาแล้ว' } });
      }
    }
    if (pendingAdditionalSamples(before, side).length) return res.status(409).json({ error: { message: 'กรุณาสแกน QR ใบนำส่งตัวอย่างเพิ่มของรอบนี้' } });
    if (before.additionalSampleRequests?.some(round => round.side === side)) return res.status(409).json({ error: { message: 'รับตัวอย่างเดิมแล้ว กรุณาใช้ QR รอบตัวอย่างเพิ่ม' } });
    if (side === 'qc' && !requiresQcTrack(before)) return badRequest(res, 'คำขอ R&D ไม่ต้องส่ง QC');
    if (side === 'lab') {
      const reviewError = await labAgreementReviewError(before);
      if (reviewError) return res.status(409).json({ error: { message: reviewError, code: 'LAB_AGREEMENT_REVIEW_REQUIRED' } });
    }
    // ทุกคนที่รับฝั่ง Lab ต้องมีเลขตัวอย่างครบทุกรายการที่กำลังรับ (ส่งมาพร้อม body ได้)
    if (side === 'lab') {
      const plan = planLabelReceipt(before, side, req.body || {});
      const receiving = labItems(before).filter((item) => !plan?.keys || plan.keys.includes(sampleLabelGroupKey(item)));
      const provided = new Map((Array.isArray(req.body?.sampleNumbers) ? req.body.sampleNumbers : []).map((row) => [Number(row?.itemSeq), normalizeLabSampleNumber(row?.sampleId)]));
      if (receiving.some((item) => !provided.get(Number(item.seq)) && !String(item.sampleId || '').trim())) {
        return res.status(409).json({ error: { message: 'กรุณาเลือกเลขตัวอย่างให้ครบก่อนรับ', code: 'LAB_SAMPLE_NUMBER_REQUIRED' } });
      }
      // รับพร้อมเลข: บันทึกเฉพาะรายการที่ยังไม่มีเลข (แก้เลขเดิมต้องให้หัวหน้าทำผ่าน /lab-sample-numbers)
      const fresh = receiving.filter((item) => provided.get(Number(item.seq)) && !String(item.sampleId || '').trim())
        .map((item) => ({ itemSeq: item.seq, sampleId: provided.get(Number(item.seq)) }));
      if (fresh.length && !plan?.error) {
        const numbered = await Petition.findOne(q);
        await setLabSampleNumbers(numbered, fresh, { receiving: true });
        await numbered.save();
        before = await Petition.findOne(q).lean();
      }
    }
    const now = new Date();
    const sideLabel = side === 'lab' ? 'Lab' : 'QC';
    const versionGuard = { ...q, status: before.status, __v: before.__v == null ? { $exists: false } : before.__v };
    // คำขอที่มีหลายเลขป้ายต่อฝั่ง: รับทีละป้าย และนับว่าฝั่งนี้รับแล้วเมื่อครบทุกป้าย
    const labelPlan = planLabelReceipt(before, side, req.body || {});
    if (labelPlan?.error) return res.status(409).json({ error: { message: labelPlan.error } });
    // ส่งทีละใบนำส่ง: รับได้เฉพาะใบที่สแกนส่งแล้ว
    const receiveGroups = labelPlan ? labelPlan.keys.map((key, i) => ({ key, label: labelPlan.labels[i] })) : sideLabelGroups(before, side);
    const notSent = undeliveredLabelKeys(before, receiveGroups.map((group) => group.key));
    if (notSent.length) return res.status(409).json({ error: { message: `ป้าย ${receiveGroups.filter((group) => notSent.includes(group.key)).map((group) => group.label).join(', ')} ยังไม่ได้สแกนส่ง กรุณาส่งตัวอย่างก่อนรับ`, code: 'LABEL_NOT_SENT' } });
    const labelNote = labelPlan ? ` ป้าย ${labelPlan.labels.join(', ')} (${labelPlan.receivedCount}/${labelPlan.total})` : '';
    // เลขรันมุมขวาตามวันที่ Lab กดรับ: รับทีละป้าย L — ป้ายที่รับวันเดียวกันใช้เลขเดียวกัน คนละวันออกเลขใหม่ (ไม่ใช้เลขของวันก่อน)
    // ponytail: ถ้าบันทึกชนกัน (409) เลขที่จองไว้จะข้าม — ยอมรับได้ ถ้าต้องไม่ข้ามเลยค่อยย้ายไปจองหลังบันทึกสำเร็จ
    const today = bangkokDateKey(now);
    const sameDayRunNo = (before.labelReceipts || []).find((r) => r.side === 'lab' && r.runNo && r.receivedAt && bangkokDateKey(new Date(r.receivedAt)) === today)?.runNo;
    const labelRunNo = side === 'lab' && labelPlan ? sameDayRunNo || await nextLabDailyRunNo(now) : null;
    const runNo = side === 'lab' && !before.labDailyRunNo ? labelRunNo || await nextLabDailyRunNo(now) : null;
    const labelPush = labelPlan ? { $push: { labelReceipts: { $each: labelPlan.keys.map((key) => ({ key, side, receivedAt: now, receivedBy: actor, ...(labelRunNo ? { runNo: labelRunNo } : {}) })) } } } : {};
    if (labelPlan && !labelPlan.complete) {
      const doc = await Petition.findOneAndUpdate(versionGuard, { ...labelPush, ...(runNo ? { $set: { labDailyRunNo: runNo } } : {}), $inc: { __v: 1 } }, { new: true });
      if (!doc) return res.status(409).json({ error: { message: 'คำขอเปลี่ยนแปลงแล้ว กรุณาโหลดใหม่' } });
      logAudit(doc, {
        event: 'received',
        fromStatus: before.status,
        toStatus: doc.status,
        actor,
        note: `${sideLabel} รับตัวอย่าง${labelNote}`,
        metadata: { side, labelKeys: labelPlan.keys, partial: true },
      });
      notifyProductionOnEvent(doc);
      if (side === 'qc') recordQcHandlerFromRequest(req, doc._id, actor);
      return res.json(doc);
    }
    const update = {
      [`${side}ReceivedBy`]: actor,
      [`${side}ReceivedAt`]: now,
    };
    if (runNo) update.labDailyRunNo = runNo;
    if (before.status === 'sampleSent' || before.status === 'deliveringQC') {
      // Lab assign ได้ก่อนตัวอย่างมาถึง — ใบที่มีผู้รับงานแล้วถือว่ากำลังดำเนินการทันทีที่รับตัวอย่าง
      update.status = before.assignedTo?.employeeId ? 'inProgress' : 'pendingReview';
    }
    if (!before.sampleSentAt && (before.status === 'sampleSent' || before.status === 'deliveringQC')) {
      update.sampleSentAt = now;
    }
    // legacy receivedBy/At = ฝั่งแรกที่รับ (ไม่ทับถ้ามีแล้ว) เพื่อให้ print/HomeQC ทำงานต่อ
    if (!before.receivedAt) {
      update.receivedBy = actor;
      update.receivedAt = now;
    }
    const doc = await Petition.findOneAndUpdate(versionGuard, { $set: update, ...labelPush, $inc: { __v: 1 } }, { new: true });
    if (!doc) return res.status(409).json({ error: { message: 'คำขอเปลี่ยนแปลงแล้ว กรุณาโหลดใหม่' } });
    logAudit(doc, {
      event: 'received',
      fromStatus: before.status,
      toStatus: doc.status,
      actor,
      note: `${sideLabel} รับตัวอย่าง${labelNote}`,
      metadata: labelPlan ? { side, labelKeys: labelPlan.keys } : { side },
    });
    notifyProductionOnEvent(doc);
    if (side === 'qc') recordQcHandlerFromRequest(req, doc._id, actor);
    res.json(doc);
  } catch (err) {
    res.status(400).json({ error: { message: err.message } });
  }
}

const queuedReceivePetition = serializePetitionWrite(receivePetition);

// PATCH /api/petitions/:id/receive  → QC/Lab รับตัวอย่าง (scan รับ)
router.patch('/:id/receive', queuedReceivePetition);

// PATCH /api/petitions/:id/lab-run-no { key?, runNo } → Lab แก้เลขลำดับรายวันเอง (จำไว้ใช้ออกใบรายงาน/COA)
// key = ป้าย L ที่รับแยก (labelReceipts); ไม่ส่ง key = เลขระดับคำร้อง (labDailyRunNo)
router.patch('/:id/lab-run-no', serializePetitionWrite(async (req, res) => {
  try {
    const user = await currentUser(req);
    if (!user) return res.status(401).json({ error: { message: 'กรุณาเข้าสู่ระบบ' } });
    if (!canClaimLabWork(user)) return res.status(403).json({ error: { message: 'เฉพาะเจ้าหน้าที่ Lab ที่แก้เลขลำดับได้' } });
    const raw = String(req.body?.runNo ?? '').trim();
    if (!/^\d{1,3}$/.test(raw) || Number(raw) < 1) return res.status(400).json({ error: { message: 'เลขลำดับต้องเป็นตัวเลข 1-999' } });
    const runNo = raw.padStart(2, '0');
    const key = req.body?.key ? String(req.body.key) : '';
    const doc = await Petition.findOne(petitionQuery(req.params.id));
    if (!doc || (doc.adminOnly && !isLabAssignHead(user))) return res.status(404).json({ error: { message: 'ไม่พบคำร้อง' } });
    let before = doc.labDailyRunNo || '';
    if (key) {
      const receipts = (doc.labelReceipts || []).filter((r) => r.side === 'lab' && r.key === key);
      if (!receipts.length) return res.status(404).json({ error: { message: 'ไม่พบป้ายที่ Lab รับ' } });
      before = receipts[0].runNo || before;
      receipts.forEach((r) => { r.runNo = runNo; });
      doc.markModified('labelReceipts');
    } else {
      doc.labDailyRunNo = runNo;
    }
    await doc.save();
    logAudit(doc, { event: 'updated', toStatus: doc.status, actor: user.name || user.employeeId || '', note: `แก้เลขลำดับ ${before || '-'} → ${runNo}`, metadata: { type: 'labRunNo', key, runNo } });
    res.json(doc);
  } catch (err) {
    res.status(400).json({ error: { message: err.message } });
  }
}));

const RECEIVE_BATCH_MAX = 50;

function receiveBatchEntryKey(entry) {
  return JSON.stringify([
    String(entry.petitionId || '').trim(),
    String(entry.additionalSampleCode || '').trim(),
    Number(entry.itemSeq) || null,
    [...(entry.labelKeys || [])].map(String).sort(),
  ]);
}

function validateReceiveBatch(body) {
  if (!body || !['qc', 'lab'].includes(body.side)) return 'side ต้องเป็น qc หรือ lab';
  if (!Array.isArray(body.entries) || body.entries.length === 0) return 'entries ต้องมีอย่างน้อย 1 รายการ';
  if (body.entries.length > RECEIVE_BATCH_MAX) return `entries ต้องไม่เกิน ${RECEIVE_BATCH_MAX} รายการ`;
  const seen = new Set();
  for (const entry of body.entries) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return 'entry ไม่ถูกต้อง';
    if (!String(entry.petitionId || '').trim()) return 'ทุก entry ต้องมี petitionId';
    if (entry.labelKeys !== undefined && (!Array.isArray(entry.labelKeys) || entry.labelKeys.some((key) => typeof key !== 'string' || !key.trim()))) return 'labelKeys ไม่ถูกต้อง';
    if (entry.sampleNumbers !== undefined && (!Array.isArray(entry.sampleNumbers) || entry.sampleNumbers.some((row) => !row || !Number.isInteger(Number(row.itemSeq)) || !String(row.sampleId || '').trim()))) return 'sampleNumbers ไม่ถูกต้อง';
    const key = receiveBatchEntryKey(entry);
    if (seen.has(key)) return 'พบ entry ซ้ำใน batch เดียวกัน';
    seen.add(key);
  }
  return '';
}

function invokeQueuedReceive(req, entry, actor, user) {
  return new Promise((resolve) => {
    const result = { statusCode: 200, body: undefined };
    const res = {
      status(code) { result.statusCode = code; return this; },
      json(body) { result.body = body; resolve(result); return this; },
    };
    const body = { ...entry, side: req.body.side, actor };
    delete body.petitionId;
    queuedReceivePetition({ ...req, params: { ...req.params, id: entry.petitionId }, body, receiveBatchUser: user }, res, (err) => {
      if (err) resolve({ statusCode: 500, body: { error: { message: err.message } } });
    });
  });
}

// POST /api/petitions/receive-batch → แต่ละใบ atomic แยกกัน; ใบล้มไม่ rollback ใบสำเร็จ
router.post('/receive-batch', async (req, res) => {
  const error = validateReceiveBatch(req.body);
  if (error) return res.status(400).json({ error: { message: error } });
  // actor จาก body ไม่ได้รับความเชื่อถือ; ใช้ session/header ที่ currentUser ตรวจแล้วเท่านั้น
  const user = await authenticatedSessionUser(req).catch(() => null);
  if (!user) return res.status(401).json({ error: { message: 'กรุณาเข้าสู่ระบบ' } });
  const actor = user.name || user.email;
  const results = await Promise.all(req.body.entries.map(async (entry) => {
    const outcome = await invokeQueuedReceive(req, entry, actor, user);
    if (outcome.statusCode >= 200 && outcome.statusCode < 300) return { petitionId: entry.petitionId, ok: true, petition: outcome.body };
    return {
      petitionId: entry.petitionId,
      ok: false,
      ...(outcome.body?.error?.code ? { code: outcome.body.error.code } : {}),
      error: outcome.body?.error?.message || 'รับตัวอย่างไม่สำเร็จ',
    };
  }));
  return res.json({ results });
});

// ===== มอบหมายงาน Lab =====
// หัวหน้า Lab (หรือ admin) เท่านั้นที่มอบหมาย/เปลี่ยนผู้รับงานได้ ส่วนเจ้าหน้าที่ Lab (lab-analyze)
// กดรับงานเองได้เฉพาะช่วงที่หัวหน้าเปิด "มอบหมายอิสระ" ไว้ และเฉพาะงานที่ยังไม่มีผู้รับ
const FREE_ASSIGN_MAX_MS = 7 * 24 * 60 * 60 * 1000;

function canClaimLabWork(user) {
  return isLabAssignHead(user) || normalizeRoles(user).includes('lab-analyze');
}

async function readLabFreeAssign() {
  const doc = await LabFreeAssign.findOne({ key: 'lab' }).lean();
  const until = doc?.freeUntil && new Date(doc.freeUntil).getTime() > Date.now() ? new Date(doc.freeUntil) : null;
  return { active: Boolean(until), freeUntil: until ? until.toISOString() : null, setBy: until ? doc.setBy || '' : '' };
}

function petitionQuery(id) {
  return mongoose.Types.ObjectId.isValid(id) ? { _id: id } : { petitionNo: id };
}

function labNotReceived(doc) {
  // รับทีละป้าย: รับไปแล้วบางป้ายก็เริ่มงานกรอกผลของป้ายนั้นได้
  if ((doc.labelReceipts ?? []).some((receipt) => receipt.side === 'lab')) return false;
  return !doc.labReceivedAt && (doc.qcReceivedAt || !doc.receivedAt);
}

const LAB_SAMPLE_NUMBER_START = 3450;
const ADMIN_SAMPLE_NUMBER_PREFIX = 'A';

// ผู้ใช้มักพิมพ์ตามที่การ์ดแสดง (3701/69) หรือมีช่องว่าง — เก็บเฉพาะเลขตัวอย่าง
function normalizeLabSampleNumber(value) {
  const text = String(value || '').trim().replace(/\s+/g, '');
  const match = text.match(/^(\d+)\/\d{2}$/);
  return match ? match[1] : text.toUpperCase();
}

function isValidLabSampleNumber(sampleId, adminOnly) {
  if (adminOnly) return /^A[1-9]\d*$/.test(sampleId);
  return /^\d+$/.test(sampleId) && Number(sampleId) >= LAB_SAMPLE_NUMBER_START;
}

function labItems(doc) {
  return (doc.items || []).filter((item) => shouldSendItemToLab(item));
}

async function setLabSampleNumbers(doc, mappings, { receiving = false } = {}) {
  // ตอนรับตัวอย่าง: ตัวอย่างอยู่ในมือ Lab แล้ว ไม่ต้องรอสถานะส่ง
  if (!receiving && !doc.sampleSentAt && !(doc.labelDeliveries ?? []).length) throw new Error('ต้องส่งตัวอย่างก่อนเลือกเลขตัวอย่างและ Assign งาน');
  const bySeq = new Map((Array.isArray(mappings) ? mappings : []).map((row) => [Number(row.itemSeq), normalizeLabSampleNumber(row.sampleId)]));
  const items = labItems(doc);
  if (!items.length) throw new Error('คำร้องนี้ไม่มีตัวอย่าง Lab');
  // รับทีละป้าย/ทีละวัน: ตรวจเฉพาะรายการที่ส่งเลขมาหรือมีเลขแล้ว รายการวันอื่นใส่ตอนรับรอบนั้น
  const picked = items
    .map((item) => ({ item, sampleId: bySeq.get(Number(item.seq)) || String(item.sampleId || '').trim() }))
    .filter(({ item, sampleId }) => bySeq.has(Number(item.seq)) || sampleId);
  if (!picked.length) throw new Error('กรุณาเลือกเลขตัวอย่าง');
  const invalid = picked.find(({ sampleId }) => !isValidLabSampleNumber(sampleId, doc.adminOnly));
  if (invalid) {
    throw new Error(doc.adminOnly
      ? 'กรุณาเลือกเลขตัวอย่าง Admin (A1, A2, ...) ให้ครบทุกตัวอย่าง'
      : `เลขตัวอย่าง "${invalid.sampleId}" ไม่ถูกต้อง กรุณาเลือกเลขตัวอย่างตั้งแต่ ${LAB_SAMPLE_NUMBER_START} ให้ครบทุกตัวอย่าง`);
  }
  if (new Set(picked.map(({ sampleId }) => sampleId)).size !== picked.length) throw new Error('เลขตัวอย่างต้องไม่ซ้ำกัน');
  const duplicate = await Petition.findOne({ _id: { $ne: doc._id }, deletedAt: null, 'items.sampleId': { $in: picked.map(({ sampleId }) => sampleId) } }).lean();
  if (duplicate) throw new Error('เลขตัวอย่างถูกใช้แล้ว กรุณาเลือกเลขใหม่');
  picked.forEach(({ item, sampleId }) => {
    if (item.sampleId !== sampleId || !item.sampleIdAt) item.sampleIdAt = new Date();
    item.sampleId = sampleId;
  });
  doc.markModified('items');
}

router.patch('/:id/lab-sample-numbers', serializePetitionWrite(async (req, res) => {
  try {
    const user = await currentUser(req);
    if (!user) return res.status(401).json({ error: { message: 'กรุณาเข้าสู่ระบบ' } });
    if (!canClaimLabWork(user)) return res.status(403).json({ error: { message: 'เฉพาะหัวหน้า Lab ที่เลือกเลขตัวอย่างได้' } });
    const doc = await Petition.findOne(petitionQuery(req.params.id));
    if (!doc) return res.status(404).json({ error: { message: 'ไม่พบคำร้อง' } });
    if (!isLabAssignHead(user)) {
      if (doc.adminOnly) return res.status(404).json({ error: { message: 'ไม่พบคำร้อง' } });
      // เจ้าหน้าที่ Lab: ตั้งเลขได้เฉพาะงานที่ตนรับ/ถูก assign (หรือยังไม่มีผู้รับ) และเฉพาะรายการที่ยังไม่มีเลข — แก้เลขเดิมเป็นสิทธิ์หัวหน้า
      const holders = [doc.assignedTo, ...(doc.substanceAssignments || [])].filter((row) => row?.employeeId);
      if (holders.length && !holders.some((row) => String(row.employeeId) === String(user.employeeId || ''))) {
        return res.status(403).json({ error: { message: 'เฉพาะหัวหน้า Lab ที่เลือกเลขตัวอย่างได้' } });
      }
      const existing = new Map(labItems(doc).map((item) => [Number(item.seq), String(item.sampleId || '').trim()]));
      const rows = Array.isArray(req.body?.sampleNumbers) ? req.body.sampleNumbers : [];
      if (rows.some((row) => { const old = existing.get(Number(row?.itemSeq)); return old && old !== normalizeLabSampleNumber(row?.sampleId); })) {
        return res.status(403).json({ error: { message: 'เฉพาะหัวหน้า Lab ที่เลือกเลขตัวอย่างได้' } });
      }
    }
    await setLabSampleNumbers(doc, req.body?.sampleNumbers);
    await doc.save();
    res.json(doc);
  } catch (err) {
    res.status(400).json({ error: { message: err.message } });
  }
}));

// ISO 17025 ข้อ 7.1: Lab ต้องทบทวนคำขอ (ใบ L) และสรุปว่า "พร้อมรับงาน" ก่อนรับตัวอย่าง
// คำร้องที่ไม่มีใบ L (เช่น QC อย่างเดียว / ข้อมูลเก่า) ไม่ต้องทบทวน
async function labAgreementReviewError(petition) {
  const requests = await LabRequest.find({ petitionId: petition._id, deletedAt: null }, { labAgreementReview: 1 }).lean();
  if (!requests?.length) {
    // ไม่มีใบ L ก็ต้องทบทวนคำขอก่อนรับงาน — ใช้ผลทบทวนที่เก็บไว้ที่คำร้อง
    if (!petition.labAgreementReview?.reviewedAt) return 'กรุณาทบทวนคำขอก่อนรับงาน Lab';
    if (petition.labAgreementReview.acceptable === false) return 'ผลทบทวนคำขอคือ "ไม่พร้อมรับงาน" จึงรับตัวอย่างไม่ได้';
    return null;
  }
  if (requests.some((request) => !request.labAgreementReview?.reviewedAt)) return 'กรุณาทบทวนคำขอก่อนรับงาน Lab';
  if (requests.some((request) => request.labAgreementReview.acceptable === false)) {
    return 'ผลทบทวนคำขอคือ "ไม่พร้อมรับงาน" จึงรับตัวอย่างไม่ได้';
  }
  return null;
}

// ทำความสะอาดรายการเครื่องจาก client แล้วผูก Standard Time ของแต่ละเครื่อง
async function normalizeAssignedMachines(machines) {
  const cleaned = machines
    .filter((m) => m && m.machineId && m.code && m.name)
    .map((m) => ({
      machineId: String(m.machineId).trim(),
      code: String(m.code).trim(),
      name: String(m.name).trim(),
      location: m.location ? String(m.location).trim() : undefined,
      sampleName: m.sampleName ? String(m.sampleName).trim() : undefined,
      commonName: m.commonName ? String(m.commonName).trim() : undefined,
    }));
  for (const machine of cleaned) {
    const standard = await matchStandardTime(machine);
    if (!standard) continue;
    machine.standardTimeId = String(standard._id);
    machine.estimatedMinutes = standard.standardTimeMin;
    machine.estimatedSource = `${standard.instrument} / ${standard.analysisName}`;
  }
  return cleaned;
}

// ตั้ง assignedTo แล้วบันทึก audit — ใช้ร่วมกันทั้งหัวหน้ามอบหมายและเจ้าหน้าที่รับงานเอง
// assign ได้ก่อน Lab รับตัวอย่าง; ผู้รับงานเลือกเครื่องตอนกด "เริ่มงาน" (POST /:id/accept)
async function applyLabAssignment(doc, assignee, machines, { actor, note, claimed = false }) {
  const prevStatus = doc.status;
  doc.substanceAssignments = [];
  const now = new Date();
  const current = doc.assignedTo?.employeeId ? doc.assignedTo : null;
  const { recheckRound, recheckPreviousAssignee } = await recheckAssignmentContext(doc);
  const previousSource = current || recheckPreviousAssignee;
  const previousAssignee = previousSource
    ? { employeeId: previousSource.employeeId, name: previousSource.name, department: previousSource.department, position: previousSource.position }
    : null;
  doc.assignedTo = {
    employeeId: String(assignee.employeeId).trim(),
    name: String(assignee.name).trim(),
    department: assignee.department ? String(assignee.department).trim() : undefined,
    position: assignee.position ? String(assignee.position).trim() : undefined,
    assignedAt: now,
    assignedBy: actor ? String(actor).trim() : undefined,
  };

  if (Array.isArray(machines)) {
    doc.assignedMachines = await normalizeAssignedMachines(machines);
  }
  refreshLabExpected(doc);

  if (doc.status === 'pendingReview') doc.status = 'inProgress';

  await doc.save();
  const machineNote = doc.assignedMachines?.length ? ` (เครื่อง: ${doc.assignedMachines.map((m) => m.code).join(', ')})` : '';
  logAudit(doc, {
    event: 'assigned',
    fromStatus: prevStatus,
    toStatus: doc.status,
    actor: actor || 'system',
    note: `${note}${machineNote}`,
    metadata: { assignee: doc.assignedTo, machines: doc.assignedMachines, claimed, previousAssignee: previousAssignee || undefined, recheckRound: recheckRound || undefined },
  });
  return doc;
}

// ผู้ใช้เป็นผู้รับงานหลัก หรือรับสารบางตัวของคำร้องนี้
function isPetitionAssignee(doc, employeeId, name) {
  const match = (a) => a && ((employeeId && employeeId === a.employeeId) || (name && String(name).trim() === a.name));
  return Boolean(match(doc.assignedTo) || (doc.substanceAssignments || []).some(match));
}

// มอบหมายสารบางตัว (groupKeys) ให้ผู้รับงานคนหนึ่ง — คนอื่นยังถือสารที่เหลือของตัวเอง
// ข้อมูลผู้รับงานจาก body: ตรวจรูปแบบ/ความยาว (รายชื่อมาจาก HR API ภายนอก จึงไม่บังคับตรวจว่ามีจริงใน DB —
// HR ล่มแล้วจะ assign ไม่ได้ทั้งแผนก; คำร้อง adminOnly ตรวจ User จริงอยู่แล้ว)
function isValidAssigneeInput(employeeId, name) {
  const id = String(employeeId ?? '').trim();
  const n = String(name ?? '').trim();
  return id.length > 0 && id.length <= 64 && /^[\w.\-@ ]+$/u.test(id) && n.length > 0 && n.length <= 200;
}

// groupKey ต้องเป็นของรายการ Lab จริงในคำร้อง: base = `${sampleName}||${commonName}` (lower) และวันส่ง (@@) ถ้ามีต้องเป็นรูปแบบวันที่
// (ไม่ตรวจเลข L/สาร ละเอียด เพราะสร้างจาก method config ฝั่ง FE)
function invalidGroupKeys(doc, keys) {
  const bases = new Set(labItems(doc).map((item) => `${String(item.sampleName || '').trim().toLowerCase()}||${String(item.commonName || '').trim().toLowerCase()}`));
  return [...new Set(keys)].filter((key) => {
    if (key.length > 500) return true;
    const { base, day } = parseGroupKey(key);
    if (!bases.has(base)) return true;
    return day !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(day);
  });
}

async function applySubstanceAssignment(doc, assignee, groupKeys, allGroupKeys, { actor, force = false, note, clearStartOnMove = false }) {
  const keys = [...new Set(groupKeys.map((k) => String(k)))];
  const all = [...new Set([...allGroupKeys, ...keys].map((k) => String(k)))];
  const now = new Date();
  const toEntry = (a, groupKey, assignedAt, assignedBy) => ({
    groupKey,
    employeeId: String(a.employeeId).trim(),
    name: String(a.name).trim(),
    department: a.department ? String(a.department).trim() : undefined,
    position: a.position ? String(a.position).trim() : undefined,
    assignedAt,
    assignedBy,
  });
  let entries = (doc.substanceAssignments || []).map((e) => ({ ...(e.toObject?.() ?? e) }));
  // งานที่เคยมอบหมายทั้งใบ = ผู้รับหลักถือทุกสาร
  if (entries.length === 0 && doc.assignedTo?.employeeId) {
    const cur = doc.assignedTo;
    entries = all.map((k) => toEntry(cur, k, cur.assignedAt || now, cur.assignedBy));
  }
  const targetId = String(assignee.employeeId).trim();
  // entry ที่ถูกแทนที่ = key ตรงกัน หรือ key เก่าที่ครอบกลุ่มที่ส่งมา (กติกาเดียวกับแอป assignmentKeyCovers)
  // key เก่าที่ครอบ = key ที่ไม่ใช่กลุ่มจริงในชุดปัจจุบัน (ไม่อยู่ใน allGroupKeys) เท่านั้น — key กลุ่มจริงอื่น (เช่น `k$$1`) ไม่ถือว่าถูกแทน
  const replaced = entries.filter((e) => keys.some((k) => e.groupKey === k || (!all.includes(e.groupKey) && assignmentKeyCovers(e.groupKey, k))));
  const moved = replaced.filter((e) => e.employeeId !== targetId);
  // ห้ามย้ายกลุ่ม/ใบนำส่งที่ผู้รับกดเริ่มงานแล้ว (ตรวจรายกลุ่ม: งานวันอื่นที่ยังไม่เริ่มย้ายได้) — /reassign ใช้ force
  const startedMoved = force ? [] : [
    ...moved.filter((e) => keys.some((k) => (e.groupKey === k || (!all.includes(e.groupKey) && assignmentKeyCovers(e.groupKey, k))) && isGroupStarted(doc, k))),
  ];
  if (startedMoved.length) {
    const err = new Error(`${startedMoved[0].name} เริ่มงานแล้ว จึงย้ายไปให้คนอื่นไม่ได้`);
    err.status = 409;
    err.code = 'ASSIGNMENT_STARTED';
    err.groupKeys = startedMoved.map((e) => e.groupKey);
    throw err;
  }
  // คนเดิมได้กลุ่มเดิมซ้ำ: คง acceptedAt/assignedAt เดิมไว้ (ไม่ล้างสถานะเริ่มงาน)
  // คนเดิมได้กลุ่มเดิมซ้ำ (key ตรงหรือ key เก่าที่ครอบ): คง acceptedAt/assignedAt เดิมไว้ใน entry ใหม่ (ไม่ล้างสถานะเริ่มงาน)
  const keepStartedFor = (k) => replaced.find((e) => e.employeeId === targetId && e.acceptedAt && (e.groupKey === k || (!all.includes(e.groupKey) && assignmentKeyCovers(e.groupKey, k))));
  const nextFor = new Map(keys.map((k) => {
    const prev = keepStartedFor(k);
    return [k, prev ? { ...prev, groupKey: k } : toEntry(assignee, k, now, actor ? String(actor).trim() : undefined)];
  }));
  // ตัด entry ที่ key ตรง และ key เก่าที่ครอบกลุ่มที่ถูกแทน เฉพาะเมื่อ key เก่านั้นไม่ครอบกลุ่มอื่นที่ยังไม่ถูกแทน
  const untouched = all.filter((k) => !keys.includes(k));
  const legacyKept = [];
  entries = entries.filter((e) => {
    if (keys.includes(e.groupKey)) return false;
    // key ที่เป็นกลุ่มจริงในชุดปัจจุบัน (อยู่ใน allGroupKeys) ไม่ใช่ key เก่า — คงไว้
    if (all.includes(e.groupKey)) return true;
    const coversReplaced = keys.some((k) => assignmentKeyCovers(e.groupKey, k));
    if (!coversReplaced) return true;
    const stillCovers = untouched.filter((k) => assignmentKeyCovers(e.groupKey, k) && !entries.some((x) => x.groupKey === k));
    // key เก่ายังครอบกลุ่มอื่นอยู่ → แตกเป็น entry exact ของกลุ่มที่เหลือ (คงผู้รับ/สถานะเดิม)
    stillCovers.forEach((k) => legacyKept.push({ ...e, groupKey: k }));
    return false;
  });
  entries.push(...legacyKept, ...nextFor.values());
  const holders = new Set(entries.map((e) => e.employeeId));
  const prevStatus = doc.status;
  const primaryId = doc.assignedTo?.employeeId;
  // รวมกลับเป็นผู้รับทั้งใบได้เฉพาะเมื่อไม่ทิ้งสถานะเริ่มงาน: entry ไหนมี acceptedAt แต่ผู้รับหลักยังไม่เริ่ม (หรือคนละคน) ห้ามรวม
  const wouldDropStart = entries.some((e) => e.acceptedAt) && !(doc.assignedTo?.acceptedAt && primaryId === [...holders][0]);
  // ผู้รับหลักเดิมเริ่มงานแล้ว (ทั้งใบ) แต่กำลังถูกแทนด้วยคนอื่นทั้งหมด
  if (!force && holders.size === 1 && primaryId && primaryId !== [...holders][0] && doc.assignedTo?.acceptedAt) {
    const err = new Error(`${doc.assignedTo.name} เริ่มงานแล้ว จึงย้ายไปให้คนอื่นไม่ได้`);
    err.code = 'ASSIGNMENT_STARTED';
    err.groupKeys = keys;
    throw err;
  }
  if (holders.size === 1 && !wouldDropStart && all.every((k) => entries.some((e) => e.groupKey === k))) {
    doc.substanceAssignments = [];
    if (primaryId !== [...holders][0]) {
      doc.assignedTo = { ...toEntry(assignee, '', now, actor ? String(actor).trim() : undefined) };
      delete doc.assignedTo.groupKey;
    }
  } else {
    doc.substanceAssignments = entries;
    if (!primaryId || !holders.has(primaryId)) {
      const first = entries[0];
      doc.assignedTo = { employeeId: first.employeeId, name: first.name, department: first.department, position: first.position, assignedAt: now, assignedBy: first.assignedBy };
    }
  }
  doc.markModified('assignedTo');
  refreshLabExpected(doc);
  if (doc.status === 'pendingReview') doc.status = 'inProgress';
  await doc.save();
  logAudit(doc, {
    event: 'assigned',
    fromStatus: prevStatus,
    toStatus: doc.status,
    actor: actor || 'system',
    note: note || `มอบหมายสารบางส่วนให้ ${String(assignee.name).trim()} (${keys.length} สาร)`,
    metadata: { assignee: { employeeId: assignee.employeeId, name: assignee.name }, groupKeys: keys, substanceAssignments: doc.substanceAssignments },
  });
  return doc;
}

// PUT /api/petitions/lab-free-assign { until: ISO | null } → หัวหน้า Lab เปิด/ปิดมอบหมายอิสระ
router.put('/lab-free-assign', async (req, res) => {
  try {
    const user = await currentUser(req);
    if (!user) return res.status(401).json({ error: { message: 'กรุณาเข้าสู่ระบบ' } });
    if (!isLabAssignHead(user)) return res.status(403).json({ error: { message: 'เฉพาะหัวหน้า Lab ที่เปิดมอบหมายอิสระได้' } });
    const raw = req.body?.until;
    let freeUntil = null;
    if (raw) {
      freeUntil = new Date(raw);
      const ms = freeUntil.getTime() - Date.now();
      if (Number.isNaN(ms) || ms <= 0) return badRequest(res, 'เวลาสิ้นสุดต้องอยู่ในอนาคต');
      if (ms > FREE_ASSIGN_MAX_MS) return badRequest(res, 'เปิดมอบหมายอิสระได้ไม่เกิน 7 วัน');
    }
    const actor = user.name || user.email;
    await LabFreeAssign.findOneAndUpdate(
      { key: 'lab' },
      { freeUntil, setBy: freeUntil ? actor : '' },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
    res.json(await readLabFreeAssign());
  } catch (err) {
    res.status(400).json({ error: { message: err.message } });
  }
});

// PATCH /api/petitions/:id/assign → หัวหน้า Lab มอบหมาย/เปลี่ยนผู้รับงาน
router.patch('/:id/assign', serializePetitionWrite(async (req, res) => {
  try {
    const { employeeId, name, department, position, machines } = req.body || {};
    if (!employeeId || !name) return badRequest(res, 'กรุณาเลือกเจ้าหน้าที่');
    const user = await currentUser(req);
    if (!user) return res.status(401).json({ error: { message: 'กรุณาเข้าสู่ระบบ' } });
    if (!isLabAssignHead(user)) return res.status(403).json({ error: { message: 'เฉพาะหัวหน้า Lab ที่มอบหมายงานได้' } });

    const doc = await Petition.findOne(petitionQuery(req.params.id));
    if (!doc) return res.status(404).json({ error: { message: 'ไม่พบคำร้อง' } });
    if (doc.adminOnly) {
      if (!normalizeRoles(user).includes('admin')) return res.status(404).json({ error: { message: 'ไม่พบคำร้อง' } });
      const assigneeUser = await User.findOne({ employeeId: String(employeeId).trim(), status: { $ne: 'inactive' } }).lean();
      if (!assigneeUser || !normalizeRoles(assigneeUser).includes('admin')) {
        return res.status(403).json({ error: { message: 'คำร้องเฉพาะ Admin มอบหมายได้เฉพาะผู้ใช้ที่เป็น Admin' } });
      }
    }

    // เลขตัวอย่างเลือกตอนสแกนรับ — assign ก่อนได้
    if (req.body?.sampleNumbers) await setLabSampleNumbers(doc, req.body.sampleNumbers);

    if (!isValidAssigneeInput(employeeId, name)) return badRequest(res, 'ข้อมูลเจ้าหน้าที่ไม่ถูกต้อง');
    // มอบหมายรายชุดใบนำส่ง (งานพ่วง): เขียนเฉพาะชุดนั้น ไม่แตะผู้รับหลักเดิม
    const slipKey = typeof req.body?.slipKey === 'string' ? req.body.slipKey : null;
    if (slipKey !== null) {
      if (!approvalSlipSets(doc).some((s) => s.key === slipKey)) return badRequest(res, 'ไม่พบชุดใบนำส่งนี้');
      const entry = ensureSlipEntry(doc, slipKey);
      if (entry.assignee?.acceptedAt && entry.assignee.employeeId !== String(employeeId).trim()) {
        return res.status(409).json({ error: { message: `${entry.assignee.name} เริ่มงานชุดนี้แล้ว`, code: 'ASSIGNMENT_STARTED' } });
      }
      entry.assignee = { employeeId: String(employeeId).trim(), name: String(name).trim(), department, position, assignedAt: new Date(), assignedBy: user.name || user.email };
      doc.markModified('slipStates');
      await doc.save();
      return res.json(doc);
    }
    // Re-check จริง = สั่งผ่าน /lab-recheck (นับรอบ labRecheckCount) — เหมือน recheckAssignmentContext
    const recheck = isLabRecheckOpenForReassign(doc);
    const groupKeys = Array.isArray(req.body?.groupKeys) ? req.body.groupKeys.filter((k) => typeof k === 'string' && k) : [];
    if (groupKeys.length > 0) {
      const allGroupKeys = Array.isArray(req.body?.allGroupKeys) ? req.body.allGroupKeys.filter((k) => typeof k === 'string' && k) : [];
      const invalidKey = invalidGroupKeys(doc, [...groupKeys, ...allGroupKeys]);
      if (invalidKey.length) return badRequest(res, `ไม่พบรายการ ${invalidKey[0]} ในคำร้องนี้`);
      // Re-check ที่ยังไม่ออกผล: หัวหน้าเปลี่ยนผู้รับได้แม้เริ่มงานแล้ว (ผู้ใช้ยืนยัน) — ผู้รับใหม่ต้องกดเริ่มงานเอง
      await applySubstanceAssignment(doc, { employeeId, name, department, position }, groupKeys, allGroupKeys, {
        actor: user.name || user.email,
        force: recheck,
        // มอบคนเดิมไม่ล้าง acceptedAt; ย้ายไปคนอื่นจึงล้าง (ผู้รับใหม่ต้องกดเริ่มเอง)
        clearStartOnMove: recheck,
      });
    } else {
      // มอบหมายทั้งใบ: ห้ามเปลี่ยนคนเมื่อผู้รับเดิมเริ่มงานแล้ว
      const target = String(employeeId).trim();
      const startedOther = (doc.assignedTo?.acceptedAt && doc.assignedTo.employeeId && doc.assignedTo.employeeId !== target)
        || (doc.substanceAssignments || []).some((e) => e.acceptedAt && e.employeeId !== target);
      // ผู้รับหลักคนเดิมเริ่มแล้ว (ไม่มี entries) → ไม่ทับ assignedTo (กันล้าง acceptedAt)
      const startedSelf = !startedOther && doc.assignedTo?.acceptedAt && doc.assignedTo.employeeId === target;
      // ไม่ใช่ Re-check และมีกลุ่มที่เริ่มงานแล้ว (ทั้งหมดเป็นของคนนี้อยู่แล้ว) → ไม่ทับ/ไม่ล้าง substanceAssignments
      // (applyLabAssignment จะเขียน assignedTo ใหม่ไม่มี acceptedAt และล้าง entry ที่เริ่มแล้ว) — คืนเอกสารเดิม
      // มอบคนเดิม (ทุกกลุ่มที่เริ่มแล้วเป็นของคนนี้) → ไม่ทับ/ไม่ล้าง acceptedAt — รวมกรณี Re-check ด้วย
      if (!startedOther && (startedSelf || (doc.substanceAssignments || []).some((e) => e.acceptedAt))) {
        if (Array.isArray(machines) && machines.length) {
          return res.status(409).json({ error: { message: 'งานนี้เริ่มแล้ว เปลี่ยนเครื่องผ่านหน้าการทดสอบ Lab', code: 'ASSIGNMENT_STARTED' } });
        }
        return res.json(doc);
      }
      if (startedOther && !recheck) {
        const who = (doc.assignedTo?.acceptedAt && doc.assignedTo.name) || (doc.substanceAssignments || []).find((e) => e.acceptedAt)?.name || 'ผู้รับงาน';
        return res.status(409).json({ error: { message: `${who} เริ่มงานแล้ว จึงย้ายไปให้คนอื่นไม่ได้`, code: 'ASSIGNMENT_STARTED' } });
      }
      await applyLabAssignment(doc, { employeeId, name, department, position }, machines, {
        actor: user.name || user.email,
        note: `มอบหมายให้ ${String(name).trim()}`,
      });
    }
    res.json(doc);
  } catch (err) {
    if (err.code === 'ASSIGNMENT_STARTED') {
      return res.status(409).json({ error: { message: err.message, code: err.code, groupKeys: err.groupKeys } });
    }
    res.status(400).json({ error: { message: err.message } });
  }
}));

// PATCH /api/petitions/:id/reassign → หัวหน้า Lab/admin เปลี่ยนผู้รับงาน (แม้เริ่มงานแล้ว) กรณีมอบหมายผิดคน
// ยังไม่บันทึกผลเท่านั้น; คนใหม่ต้องกดเริ่มงานเอง
router.patch('/:id/reassign', serializePetitionWrite(async (req, res) => {
  try {
    const { employeeId, name, department, position } = req.body || {};
    if (!employeeId || !name) return badRequest(res, 'กรุณาเลือกเจ้าหน้าที่');
    const user = await currentUser(req);
    if (!user) return res.status(401).json({ error: { message: 'กรุณาเข้าสู่ระบบ' } });
    if (!isLabAssignHead(user)) return res.status(403).json({ error: { message: 'เฉพาะหัวหน้า Lab หรือ Admin ที่เปลี่ยนผู้รับงานได้' } });
    const doc = await Petition.findOne(petitionQuery(req.params.id));
    if (!doc) return res.status(404).json({ error: { message: 'ไม่พบคำร้อง' } });
    if (doc.adminOnly && !normalizeRoles(user).includes('admin')) return res.status(404).json({ error: { message: 'ไม่พบคำร้อง' } });
    if (doc.labCompletedAt) return res.status(409).json({ error: { message: 'บันทึกผล Lab แล้ว จึงเปลี่ยนผู้รับงานไม่ได้' } });
    const groupKeys = Array.isArray(req.body?.groupKeys) ? req.body.groupKeys.filter((k) => typeof k === 'string' && k) : [];
    const allGroupKeys = Array.isArray(req.body?.allGroupKeys) ? req.body.allGroupKeys.filter((k) => typeof k === 'string' && k) : [];
    if (groupKeys.length === 0) return badRequest(res, 'ไม่พบรายการที่จะเปลี่ยนผู้รับงาน');
    if (!isValidAssigneeInput(employeeId, name)) return badRequest(res, 'ข้อมูลเจ้าหน้าที่ไม่ถูกต้อง');
    const invalidKey = invalidGroupKeys(doc, [...groupKeys, ...allGroupKeys]);
    if (invalidKey.length) return badRequest(res, `ไม่พบรายการ ${invalidKey[0]} ในคำร้องนี้`);
    await applySubstanceAssignment(doc, { employeeId, name, department, position }, groupKeys, allGroupKeys, {
      actor: user.name || user.email,
      force: true,
      note: `เปลี่ยนผู้รับงานเป็น ${String(name).trim()} (${groupKeys.length} รายการ)`,
    });
    // ชุดที่มีผู้รับรายชุด (งานพ่วง): เปลี่ยนที่ชุดนั้นด้วย ไม่งั้นยังแสดงคนเดิม — คนใหม่ต้องกดเริ่มงานเอง
    const slipEntry = typeof req.body?.slipKey === 'string' ? (doc.slipStates || []).find((e) => e.key === req.body.slipKey) : null;
    if (slipEntry?.assignee) {
      slipEntry.assignee = { employeeId, name: String(name).trim(), department, position, assignedAt: new Date(), assignedBy: user.name || user.email };
      doc.markModified('slipStates');
      await doc.save();
    }
    res.json(doc);
  } catch (err) {
    res.status(400).json({ error: { message: err.message } });
  }
}));

// POST /api/petitions/:id/claim { machines } → เจ้าหน้าที่ Lab รับงานเองช่วงมอบหมายอิสระ
// DELETE /api/petitions/:id/assign → หัวหน้า Lab ดึงงานที่เจ้าหน้าที่ยังไม่เริ่มกลับไปรอมอบหมาย
router.delete('/:id/assign', serializePetitionWrite(async (req, res) => {
  try {
    const user = await currentUser(req);
    if (!user) return res.status(401).json({ error: { message: 'กรุณาเข้าสู่ระบบ' } });
    if (!isLabAssignHead(user)) return res.status(403).json({ error: { message: 'เฉพาะหัวหน้า Lab ที่ยกเลิกการมอบหมายได้' } });
    const doc = await Petition.findOne(petitionQuery(req.params.id));
    if (!doc) return res.status(404).json({ error: { message: 'ไม่พบคำร้อง' } });
    // ยกเลิกผู้รับรายชุดใบนำส่ง (งานพ่วง) — ไม่แตะผู้รับหลัก
    if (typeof req.query.slipKey === 'string') {
      const entry = (doc.slipStates || []).find((e) => e.key === req.query.slipKey);
      if (!entry?.assignee) return res.json(doc);
      if (entry.assignee.acceptedAt) {
        return res.status(409).json({ error: { message: `${entry.assignee.name} เริ่มงานชุดนี้แล้ว จึงย้ายกลับไปรอมอบหมายไม่ได้`, code: 'ASSIGNMENT_STARTED' } });
      }
      entry.assignee = undefined;
      doc.markModified('slipStates');
      await doc.save();
      return res.json(doc);
    }
    const assignee = doc.assignedTo;
    if (!assignee?.employeeId) return res.json(doc);
    if (doc.labCompletedAt) {
      return res.status(409).json({ error: { message: `${assignee.name} เริ่มงานแล้ว จึงย้ายกลับไปรอมอบหมายไม่ได้` } });
    }
    const actor = user.name || user.email;
    // ระบุ employeeId = คืนเฉพาะสารของคนนั้น (คนอื่นที่เหลือยังถือสารของตัวเอง)
    const onlyEmployeeId = String(req.query.employeeId || '').trim();
    // ห้ามดึงกลับเมื่อมีกลุ่มที่ถูกคืนเริ่มงานแล้ว (ตรวจรายกลุ่ม ทั้งผู้รับหลักและผู้รับรอง)
    const returning = onlyEmployeeId && (doc.substanceAssignments || []).length
      ? (doc.substanceAssignments || []).filter((e) => e.employeeId === onlyEmployeeId)
      : (doc.substanceAssignments || []);
    const startedHolder = returning.find((e) => isGroupStarted(doc, e.groupKey))
      || ((!onlyEmployeeId || onlyEmployeeId === assignee.employeeId) && assignee.acceptedAt && !(doc.substanceAssignments || []).length ? assignee : null)
      || ((!onlyEmployeeId || onlyEmployeeId === assignee.employeeId) && assignee.acceptedAt && !returning.length ? assignee : null);
    if (startedHolder) {
      return res.status(409).json({ error: { message: `${startedHolder.name} เริ่มงานแล้ว จึงย้ายกลับไปรอมอบหมายไม่ได้`, code: 'ASSIGNMENT_STARTED' } });
    }
    const remaining = onlyEmployeeId
      ? (doc.substanceAssignments || []).filter((e) => e.employeeId !== onlyEmployeeId)
      : [];
    if (onlyEmployeeId && remaining.length > 0) {
      doc.substanceAssignments = remaining;
      if (assignee.employeeId === onlyEmployeeId) {
        const first = remaining[0];
        doc.assignedTo = { employeeId: first.employeeId, name: first.name, department: first.department, position: first.position, assignedAt: new Date(), assignedBy: actor };
        doc.markModified('assignedTo');
      }
      await doc.save();
      logAudit(doc, {
        event: 'unassigned',
        fromStatus: doc.status,
        toStatus: doc.status,
        actor,
        note: `คืนสารของ ${onlyEmployeeId} กลับไปรอมอบหมาย`,
        metadata: { side: 'lab', employeeId: onlyEmployeeId },
      });
      return res.json(doc);
    }
    doc.assignedTo = undefined;
    doc.substanceAssignments = [];
    doc.assignedMachines = [];
    await doc.save();
    logAudit(doc, {
      event: 'unassigned',
      fromStatus: doc.status,
      toStatus: doc.status,
      actor,
      note: `ยกเลิกการมอบหมาย ${assignee.name} (ย้ายกลับไปรอมอบหมาย)`,
      metadata: { side: 'lab', previousAssignee: assignee },
    });
    res.json(doc);
  } catch (err) {
    res.status(400).json({ error: { message: err.message } });
  }
}));

// POST /api/petitions/:id/lab-receive/reset → หัวหน้า Lab ย้ายงานที่รับผิดกลับเป็นยังไม่รับ/ไม่ assign (ยังไม่ส่งผล)
router.post('/:id/lab-receive/reset', serializePetitionWrite(async (req, res) => {
  try {
    const user = await currentUser(req);
    if (!user) return res.status(401).json({ error: { message: 'กรุณาเข้าสู่ระบบ' } });
    if (!isLabAssignHead(user)) return res.status(403).json({ error: { message: 'เฉพาะหัวหน้า Lab ที่ยกเลิกการรับได้' } });
    const doc = await Petition.findOne(petitionQuery(req.params.id));
    if (!doc) return res.status(404).json({ error: { message: 'ไม่พบคำร้อง' } });
    if (doc.labCompletedAt || doc.labApprovedAt || ['success', 'approved', 'rejected'].includes(doc.status)) {
      return res.status(409).json({ error: { message: 'ส่งผลวิเคราะห์แล้ว ย้ายกลับไปยังไม่รับไม่ได้' } });
    }
    const previousAssignee = doc.assignedTo;
    const previousSubstanceAssignments = (doc.substanceAssignments || []).map((e) => e.toObject?.() ?? e);
    doc.set('assignedTo', undefined);
    doc.markModified('assignedTo');
    // reset = เริ่มรับใหม่ทั้งหมด: ล้างผู้รับรายกลุ่ม (รวม acceptedAt) ด้วย ไม่ให้ค้างบนบอร์ด
    doc.substanceAssignments = [];
    doc.assignedMachines = [];
    doc.labReceivedAt = undefined;
    doc.labReceivedBy = undefined;
    doc.labExpected = null;
    // ถ้า Lab เป็นฝ่ายแรกที่รับ ให้ถอยสถานะกลับเป็นยังไม่รับด้วย
    if (!doc.qcReceivedAt) {
      doc.receivedAt = undefined;
      doc.receivedBy = undefined;
      if (['inProgress', 'pendingReview'].includes(doc.status) && doc.sampleSentAt) doc.status = 'sampleSent';
    }
    if (Array.isArray(doc.labelReceipts)) doc.labelReceipts = doc.labelReceipts.filter((receipt) => receipt.side !== 'lab');
    for (const item of labItems(doc)) { item.sampleId = undefined; item.sampleIdAt = undefined; }
    doc.markModified('items');
    refreshLabExpected(doc);
    await doc.save();
    logAudit(doc, {
      event: 'labReceiveReset',
      fromStatus: doc.status,
      toStatus: doc.status,
      actor: user.name || user.email,
      note: 'ยกเลิกการรับตัวอย่าง Lab (ย้ายกลับไปยังไม่รับ/ไม่ assign)',
      metadata: { side: 'lab', previousAssignee, previousSubstanceAssignments },
    });
    res.json(doc);
  } catch (err) {
    res.status(400).json({ error: { message: err.message } });
  }
}));

// POST /api/petitions/:id/accept { machines } → เจ้าหน้าที่ที่ถูก assign กดเริ่มงาน + เลือกเครื่อง (เริ่มนับเวลาวิเคราะห์)
router.post('/:id/accept', serializePetitionWrite(async (req, res) => {
  try {
    const user = await currentUser(req);
    if (!user) return res.status(401).json({ error: { message: 'กรุณาเข้าสู่ระบบ' } });
    const doc = await Petition.findOne(petitionQuery(req.params.id));
    if (!doc) return res.status(404).json({ error: { message: 'ไม่พบคำร้อง' } });
    const isAdminUser = normalizeRoles(user).includes('admin');
    if (doc.adminOnly && !isAdminUser) return res.status(404).json({ error: { message: 'ไม่พบคำร้อง' } });
    // คำร้องเฉพาะ Admin: ไม่ต้อง assign — admin ที่กดเริ่มงานเป็นผู้รับงานเอง
    if (doc.adminOnly && !doc.assignedTo?.employeeId && !doc.assignedTo?.name) {
      doc.assignedTo = {
        employeeId: String(user.employeeId || '').trim() || undefined,
        name: user.name || user.email,
        department: user.department || undefined,
        position: user.position || undefined,
        assignedAt: new Date(),
        assignedBy: user.name || user.email,
      };
      doc.markModified('assignedTo');
    }
    // เริ่มงานรายชุด: หาชุดก่อน — งานพ่วงอาจมีผู้รับเฉพาะใน slipStates (ไม่มี assignedTo ระดับคำร้อง)
    const slipKey = typeof req.body?.slipKey === 'string' ? req.body.slipKey : null;
    const slipSet = slipKey !== null ? approvalSlipSets(doc).find((s) => s.key === slipKey) : null;
    if (slipKey !== null && !slipSet) return badRequest(res, 'ไม่พบชุดใบนำส่งนี้');
    const slipOwn = slipSet ? (doc.slipStates || []).find((e) => e.key === slipKey)?.assignee : null;
    const assignee = doc.assignedTo;
    if (!slipOwn?.name && !assignee?.employeeId && !(doc.adminOnly && assignee?.name)) return res.status(409).json({ error: { message: 'งานนี้ยังไม่ได้มอบหมาย' } });
    if (['success', 'approved', 'rejected'].includes(doc.status)) return badRequest(res, 'งานนี้ปิดแล้ว');
    if (labNotReceived(doc)) {
      return res.status(409).json({ error: { message: 'Lab ต้องรับตัวอย่างก่อนจึงจะเริ่มงานได้' } });
    }
    // คำร้องเฉพาะ Admin ไม่ต้องเลือกเลขตัวอย่าง
    // รับทีละป้าย/ทีละวัน: ต้องมีเลขอย่างน้อยหนึ่งรายการ รายการวันอื่นที่ยังไม่รับยังไม่มีเลขได้ (ตรงกับ setLabSampleNumbers)
    // ชุดที่เลือก: ตรวจเลขเฉพาะรายการของชุดนั้น
    const numberedLabIds = labItems(doc).filter((item) => !slipSet || slipSet.itemSeqs.includes(Number(item.seq))).map((item) => String(item.sampleId || '').trim()).filter(Boolean);
    if (!doc.adminOnly && (!numberedLabIds.length || numberedLabIds.some((sampleId) => !isValidLabSampleNumber(sampleId, doc.adminOnly)))) {
      return res.status(409).json({ error: { message: 'กรุณาสแกนรับตัวอย่างและเลือกเลขตัวอย่างก่อนเริ่มงาน' } });
    }
    const name = user.name || user.email;
    const employeeId = user.employeeId || (!user._id ? String(req.body?.employeeId || '').trim() : '');
    if (slipOwn?.name) {
      // เริ่มงานรายชุด: เฉพาะผู้รับของชุดหรือหัวหน้า
      if (slipOwn.employeeId !== employeeId && slipOwn.name !== name && !isLabAssignHead(user)) {
        return res.status(403).json({ error: { message: `ชุดนี้มอบหมายให้ ${slipOwn.name}` } });
      }
      if (!slipOwn.acceptedAt) { slipOwn.acceptedAt = new Date(); slipOwn.acceptedBy = name; doc.markModified('slipStates'); await doc.save(); }
      return res.json(doc);
    }
    const isAssignee = isPetitionAssignee(doc, employeeId, name);
    if (!isAssignee && !isLabAssignHead(user) && !(doc.adminOnly && isAdminUser)) {
      return res.status(403).json({ error: { message: `งานนี้มอบหมายให้ ${assignee.name}` } });
    }
    const mine = (doc.substanceAssignments || []).filter((e) => (employeeId && e.employeeId === employeeId) || e.name === name);
    const isSecondary = isAssignee && assignee.employeeId !== employeeId && assignee.name !== name && mine.length > 0;
    if (isSecondary) {
      // ผู้รับรายสารคนที่สอง: บันทึกเวลาเริ่มงานของตัวเอง ไม่แตะผู้รับหลัก
      if (mine.every((e) => e.acceptedAt)) return res.json(doc);
      const now = new Date();
      mine.forEach((e) => { if (!e.acceptedAt) e.acceptedAt = now; });
      doc.markModified('substanceAssignments');
      if (Array.isArray(req.body?.machines)) {
        const extra = await normalizeAssignedMachines(req.body.machines);
        const have = new Set((doc.assignedMachines || []).map((m) => String(m.code)));
        doc.assignedMachines = [...(doc.assignedMachines || []), ...extra.filter((m) => !have.has(String(m.code)))];
      }
    } else {
      if (assignee.acceptedAt) return res.json(doc);
      doc.assignedTo.acceptedAt = new Date();
      doc.assignedTo.acceptedBy = name;
      doc.markModified('assignedTo');
      if (Array.isArray(req.body?.machines)) {
        doc.assignedMachines = await normalizeAssignedMachines(req.body.machines);
      }
    }
    refreshLabExpected(doc);
    await doc.save();
    const machineNote = doc.assignedMachines?.length ? ` (เครื่อง: ${doc.assignedMachines.map((m) => m.code).join(', ')})` : '';
    logAudit(doc, {
      event: 'accepted',
      fromStatus: doc.status,
      toStatus: doc.status,
      actor: name,
      note: `${assignee.name} เริ่มงาน${machineNote}`,
      metadata: { side: 'lab', assignee: doc.assignedTo, machines: doc.assignedMachines },
    });
    res.json(doc);
  } catch (err) {
    res.status(400).json({ error: { message: err.message } });
  }
}));

// PUT /api/petitions/:id/machines { machines } → เปลี่ยนเครื่องระหว่างวิเคราะห์ (เริ่มงานแล้ว ยังไม่ส่งผล)
router.put('/:id/machines', serializePetitionWrite(async (req, res) => {
  try {
    const user = await currentUser(req);
    if (!user) return res.status(401).json({ error: { message: 'กรุณาเข้าสู่ระบบ' } });
    const doc = await Petition.findOne(petitionQuery(req.params.id));
    if (!doc) return res.status(404).json({ error: { message: 'ไม่พบคำร้อง' } });
    const assignee = doc.assignedTo;
    if (!assignee?.acceptedAt) return res.status(409).json({ error: { message: 'งานนี้ยังไม่ได้เริ่ม' } });
    if (['success', 'approved', 'rejected'].includes(doc.status) || doc.labCompletedAt) {
      return badRequest(res, 'ส่งผลวิเคราะห์แล้ว เปลี่ยนเครื่องไม่ได้');
    }
    if (!Array.isArray(req.body?.machines) || req.body.machines.length === 0) return badRequest(res, 'กรุณาเลือกเครื่อง');
    const name = user.name || user.email;
    const employeeId = user.employeeId || (!user._id ? String(req.body?.employeeId || '').trim() : '');
    const isAssignee = isPetitionAssignee(doc, employeeId, name);
    if (!isAssignee && !isLabAssignHead(user)) {
      return res.status(403).json({ error: { message: `งานนี้มอบหมายให้ ${assignee.name}` } });
    }
    const previous = (doc.assignedMachines || []).map((m) => m.code).join(', ') || '-';
    doc.assignedMachines = await normalizeAssignedMachines(req.body.machines);
    refreshLabExpected(doc);
    await doc.save();
    const next = doc.assignedMachines.map((m) => m.code).join(', ') || '-';
    logAudit(doc, {
      event: 'machinesChanged',
      fromStatus: doc.status,
      toStatus: doc.status,
      actor: name,
      note: `เปลี่ยนเครื่องจาก ${previous} เป็น ${next}`,
      metadata: { side: 'lab', machines: doc.assignedMachines },
    });
    res.json(doc);
  } catch (err) {
    res.status(400).json({ error: { message: err.message } });
  }
}));

router.post('/:id/claim', serializePetitionWrite(async (req, res) => {
  try {
    const user = await currentUser(req);
    if (!user) return res.status(401).json({ error: { message: 'กรุณาเข้าสู่ระบบ' } });
    if (!canClaimLabWork(user)) return res.status(403).json({ error: { message: 'ไม่มีสิทธิ์รับงาน Lab' } });
    const freeAssign = await readLabFreeAssign();
    if (!freeAssign.active && !isLabAssignHead(user)) {
      return res.status(403).json({ error: { message: 'หัวหน้า Lab ยังไม่ได้เปิดมอบหมายอิสระ หรือหมดเวลาแล้ว' } });
    }
    // dev role จำลองไม่มี record ใน DB จึงไม่มี employeeId — ใช้ค่าที่ส่งมาแทนเฉพาะกรณีนั้น
    const employeeId = user.employeeId || (!user._id ? String(req.body?.employeeId || '').trim() : '');
    if (!employeeId) return badRequest(res, 'บัญชีนี้ยังไม่ได้ผูกรหัสพนักงาน จึงรับงานไม่ได้');

    const doc = await Petition.findOne(petitionQuery(req.params.id));
    if (!doc) return res.status(404).json({ error: { message: 'ไม่พบคำร้อง' } });
    if (doc.adminOnly && !normalizeRoles(user).includes('admin')) return res.status(404).json({ error: { message: 'ไม่พบคำร้อง' } });
    const holder = doc.assignedTo?.employeeId ? doc.assignedTo : (doc.substanceAssignments || [])[0];
    if (holder) {
      return res.status(409).json({ error: { message: `มีผู้รับงานนี้แล้ว (${holder.name})` } });
    }

    if (req.body?.sampleNumbers) await setLabSampleNumbers(doc, req.body.sampleNumbers);

    const name = user.name || user.email;
    await applyLabAssignment(doc, {
      employeeId,
      name,
      department: user.department,
      position: user.position,
    }, req.body?.machines, { actor: name, note: `${name} รับงานเอง (มอบหมายอิสระ)`, claimed: true });
    res.json(doc);
  } catch (err) {
    res.status(400).json({ error: { message: err.message } });
  }
}));

// PATCH /api/petitions/:id  (general update + approve/reject transitions)
router.patch('/:id', serializePetitionWrite(async (req, res) => {
  try {
    const updates = { ...req.body };
    const managedFields = ['adminOnly', 'itemApprovals', 'finalResultSets', 'slipStates', 'additionalSampleRequests', 'assignedTo', 'assignedMachines', 'labExpected', 'qcCompletedAt', 'qcCompletedBy', 'labCompletedAt', 'labCompletedBy', 'labApprovedAt', 'labApprovedBy', 'labEditSession', 'labRecheckRequestedAt', 'labRecheckRequestedBy', 'labRecheckReason', 'labRecheckCount', 'completedAt', 'qcReceivedAt', 'qcReceivedBy', 'labReceivedAt', 'labReceivedBy', 'receivedAt', 'receivedBy', 'sampleSentAt', 'labelDeliveries', 'labelReceipts', 'substanceAssignments', 'labCompletedSlips', 'qcCompletedSlips', '__v'];
    if (Object.keys(updates).some(key => key.startsWith('$') || key.includes('.') || managedFields.includes(key))) return badRequest(res, 'ข้อมูลสถานะและรอบตัวอย่างต้องเปลี่ยนผ่านขั้นตอนที่กำหนด');
    let actor = updates.actor;
    delete updates.actor;
    delete updates.petitionNo;
    delete updates._id;
    delete updates.revisionOf;     // revisionOf is set on create only
    delete updates.target;          // routing hint for reject only
    delete updates.approvedAt;     // server-managed
    delete updates.rejectedAt;     // server-managed
    delete updates.sampleLabelNumbers; // server-managed (ออกเลขตอนสร้าง/แก้รายการ)

    const before = await Petition.findById(req.params.id);
    if (!before) return res.status(404).json({ error: { message: 'ไม่พบคำร้อง' } });

    // Terminal-state guard
    if ((before.status === 'approved' || before.status === 'rejected') && updates.status && updates.status !== before.status) {
      return res.status(409).json({ error: { message: 'คำร้องนี้ปิดแล้ว ไม่สามารถเปลี่ยนสถานะได้' } });
    }

    // `success` is gated: it must be reached via POST /:id/complete (which checks
    // that every required track — QC always, Lab for lab batches — has finished),
    // never forced straight through a generic update.
    if (updates.status === 'success' && before.status !== 'success') {
      return res.status(409).json({ error: { message: 'ต้องบันทึกผลผ่านแต่ละส่วน (Lab/QC) — สถานะ "เสร็จสิ้น" ตั้งตรงไม่ได้' } });
    }

    const hasCompletedTrack = before.status === 'success' || Boolean(before.qcCompletedAt || before.labCompletedAt);

    // Final Result / ส่งกลับทั้งใบจากหน้า /qc-approval — ตรวจสิทธิ์ระดับ tab (QC Approver เห็นแค่ tab QC)
    if (updates.status === 'approved' || updates.status === 'rejected') {
      const approvalUser = await currentUser(req);
      if (!approvalUser) return res.status(401).json({ error: { message: 'กรุณาเข้าสู่ระบบ' } });
      const tabs = await resolveApprovalTabs(approvalUser);
      const target = req.body.target;
      const needed = updates.status === 'approved'
        ? [requiresQcTrack(before) && 'qc', hasLabTrack(before) && 'lab'].filter(Boolean)
        : [['qc', 'both'].includes(target) && 'qc', ['lab', 'both'].includes(target) && 'lab'].filter(Boolean);
      const allowed = tabs.length > 0 && needed.every((side) => tabs.includes(side));
      if (!allowed) return res.status(403).json({ error: { message: 'ไม่มีสิทธิ์ดำเนินการกับผลฝั่งนี้' } });
    }

    // Approve after either QC or Lab has confirmed results.
    if (updates.status === 'approved') {
      actor = await additionalActor(req, res, before, 'qc', 'gated');
      if (!actor) return;
      const additionalError = await additionalCompletionError(before, ['qc', 'lab']);
      if (additionalError) return res.status(409).json({ error: { message: additionalError } });
      if (!hasCompletedTrack) {
        return res.status(409).json({ error: { message: 'ต้องมีผลจาก QC หรือ Lab ก่อนออก Final Result' } });
      }
      const prevStatus = before.status;
      const conclusion = ['pass', 'accepted-oos'].includes(req.body.conclusion)
        ? req.body.conclusion
        : 'pass';
      if (conclusion === 'accepted-oos') {
        const reason = String(req.body.conclusionNote || '').trim();
        if (!reason) return badRequest(res, 'กรุณาระบุเหตุผลที่ยอมรับผลไม่ปกติ');
        before.conclusionNote = reason;
      }
      before.status = 'approved';
      before.conclusion = conclusion;
      before.approvedAt = new Date();
      before.reviewHistory.push({
        action: 'approve',
        reviewedBy: actor || 'system',
        reviewedAt: new Date(),
      });
      await before.save();
      logAudit(before, {
        event: 'statusChanged',
        fromStatus: prevStatus,
        toStatus: 'approved',
        actor: actor || 'system',
        note: conclusion === 'accepted-oos' ? 'ยอมรับผลไม่ปกติ' : 'ออก Final Result (ผลถูกต้อง)',
        metadata: { conclusion },
      });
      return res.json(before);
    }

    // Reject after either QC or Lab has confirmed results.
    if (updates.status === 'rejected') {
      actor = await additionalActor(req, res, before, 'qc', 'gated');
      if (!actor) return;
      if (!hasCompletedTrack) {
        return res.status(409).json({ error: { message: 'ต้องมีผลจาก QC หรือ Lab ก่อนส่งกลับให้แก้ไข' } });
      }
      const prevStatus = before.status;
      const note = String(updates.revisionNote || '').trim();
      if (!note) return badRequest(res, 'กรุณาระบุข้อความที่ต้องการให้แก้ไข');
      const target = ['requester', 'lab', 'qc', 'both'].includes(req.body.target) ? req.body.target : 'requester';

      // ส่งคืนผู้ส่งรายชุดใบนำส่ง: ปิดเฉพาะชุดนั้น ชุดอื่น (เช่นใบที่ Lab กำลังวิเคราะห์) ทำงานต่อ
      const sets = approvalSlipSets(before);
      if (target === 'requester' && sets.length > 1) {
        const set = sets.find((entry) => entry.key === String(req.body.setKey ?? ''));
        if (req.body.setKey == null || !set) return badRequest(res, 'กรุณาเลือกชุดใบนำส่งที่จะส่งคืน');
        if ((before.finalResultSets || []).some((entry) => entry.key === set.key)) {
          return res.status(409).json({ error: { message: `ชุดใบนำส่ง ${set.labels.join(', ')} ปิดแล้ว` } });
        }
        const now = new Date();
        before.finalResultSets = [...(before.finalResultSets || []), {
          key: set.key, labels: set.labels, itemSeqs: set.itemSeqs, at: now, by: actor || 'system', conclusion: 'returned-to-requester',
        }];
        before.markModified('finalResultSets');
        const entry = ensureSlipEntry(before, set.key);
        entry.conclusion = 'returned-to-requester';
        entry.conclusionNote = note;
        before.markModified('slipStates');
        const setText = set.labels.join(', ');
        before.reviewHistory.push({ action: 'reject', reviewedBy: actor || 'system', reviewedAt: now, note: `ใบนำส่ง ${setText}: ${note}` });
        const open = sets.filter((s) => !before.finalResultSets.some((f) => f.key === s.key));
        const allReturned = before.finalResultSets.every((f) => f.conclusion === 'returned-to-requester');
        if (!open.length && allReturned) {
          before.status = 'rejected';
          before.rejectedAt = now;
          before.conclusion = 'returned-to-requester';
          before.conclusionNote = note;
        }
        const { finalizeIfComplete } = require('./approvals');
        const finalPayload = open.length || allReturned ? null : await finalizeIfComplete(before, actor || 'system');
        await before.save();
        logAudit(before, {
          event: before.status === prevStatus ? 'reviewed' : 'statusChanged', fromStatus: prevStatus, toStatus: before.status,
          actor: actor || 'system', note: `ส่งคืนผู้ส่งแก้ product ใบนำส่ง ${setText}: ${note}`,
          metadata: { returnTo: 'requester', conclusion: 'returned-to-requester', setKey: set.key, setLabels: set.labels, seqs: set.itemSeqs },
        });
        if (finalPayload) logAudit(before, finalPayload);
        return res.json(before);
      }

      if (target === 'requester') {
        before.status = 'rejected';
        before.rejectedAt = new Date();
        before.conclusion = 'returned-to-requester';
        before.conclusionNote = note;
        before.reviewHistory.push({ action: 'reject', reviewedBy: actor || 'system', reviewedAt: new Date(), note });
        await before.save();
        logAudit(before, {
          event: 'statusChanged', fromStatus: prevStatus, toStatus: 'rejected',
          actor: actor || 'system', note: `ส่งคืนผู้ส่งแก้ product: ${note}`, metadata: { returnTo: 'requester', conclusion: 'returned-to-requester' },
        });
        return res.json(before);
      }

      // target lab/qc/both — เด้ง track กลับเป็น inProgress (ไม่ปิดงาน ไม่ตั้ง conclusion)
      before.status = 'inProgress';
      before.completedAt = null;
      // Rework starts a fresh review loop; clear terminal decision metadata.
      before.conclusion = null;
      before.conclusionNote = null;
      before.approvedAt = null;
      before.rejectedAt = null;
      if (target === 'lab' || target === 'both') {
        before.labCompletedAt = null;
        before.labCompletedBy = undefined;
        before.labApprovedAt = null;
        before.labApprovedBy = undefined;
        before.labReturnNote = note;
        clearSideApprovals(before, 'lab');
      }
      if (target === 'qc' || target === 'both') {
        before.qcCompletedAt = null;
        before.qcCompletedBy = undefined;
        before.qcReturnNote = note;
        clearSideApprovals(before, 'qc');
      }
      before.reviewHistory.push({ action: 'reject', reviewedBy: actor || 'system', reviewedAt: new Date(), note });
      const targetLabel = target === 'lab' ? 'ฝั่ง Lab' : target === 'qc' ? 'ฝั่ง QC' : 'ทั้ง Lab และ QC';
      await before.save();
      logAudit(before, {
        event: 'statusChanged', fromStatus: prevStatus, toStatus: 'inProgress',
        actor: actor || 'system',
        note: `หัวหน้า QC ส่งกลับ${targetLabel}ทดสอบใหม่: ${note}`,
        metadata: { returnTo: target },
      });
      return res.json(before);
    }

    // Generic update path (no terminal transition)
    if (before.additionalSampleRequests?.length && (updates.items || updates.submittedBy || (updates.status && updates.status !== before.status))) return res.status(409).json({ error: { message: 'คำขอมีรอบตัวอย่างเพิ่ม ต้องใช้ขั้นตอนรับและตรวจผลตามรอบ' } });
    delete updates.revisionNote;
    // เลขที่ใบนำส่ง: ใช้ค่าที่กรอก ถ้าเว้นว่าง default = เลขคำขอ
    if (Array.isArray(updates.items)) {
      updates.items = withSampleLabelGroups(normalizePetitionItems(withServerSgConfirmation(updates.items, before.items), {
        department: updates.submittedBy?.department ?? before.submittedBy?.department,
        petitionNo: before.petitionNo,
      }), before.toObject ? before.toObject() : before);
      const nextBody = { ...(before.toObject ? before.toObject() : before), ...updates };
      const submissionError = validatePetitionSubmission(nextBody);
      if (submissionError) return badRequest(res, submissionError);
    }
    if (Array.isArray(updates.items) || Array.isArray(updates.routeTargets)) {
      const sampleLabelNumbers = await assignMissingSampleLabelNumbers({ ...(before.toObject ? before.toObject() : before), ...updates });
      if (sampleLabelNumbers) updates.sampleLabelNumbers = sampleLabelNumbers;
    }
    const doc = await Petition.findOneAndUpdate({ _id: before._id, status: before.status, __v: before.__v == null ? { $exists: false } : before.__v }, { $set: updates, $inc: { __v: 1 } }, { new: true });
    if (!doc) return res.status(409).json({ error: { message: 'คำขอเปลี่ยนแปลงแล้ว กรุณาโหลดใหม่' } });
    if (before.status !== doc.status) {
      logAudit(doc, {
        event: 'statusChanged',
        fromStatus: before.status,
        toStatus: doc.status,
        actor: actor || 'system',
        note: 'อัปเดตคำร้อง',
      });
    } else {
      logAudit(doc, {
        event: 'updated',
        toStatus: doc.status,
        actor: actor || 'system',
        note: 'อัปเดตคำร้อง',
      });
    }
    res.json(doc);
  } catch (err) {
    res.status(400).json({ error: { message: err.message } });
  }
}));

// POST /api/petitions/:id/review  → append a review entry & update status
router.post('/:id/review', serializePetitionWrite(async (req, res) => {
  try {
    const { action, reviewedBy, note, specificGravities, status, items } = req.body || {};
    if (!action || !reviewedBy) return badRequest(res, 'ข้อมูลรีวิวไม่ครบ');
    const doc = await Petition.findById(req.params.id);
    if (!doc) return res.status(404).json({ error: { message: 'ไม่พบคำร้อง' } });
    if ((doc.status === 'approved' || doc.status === 'rejected') && status && status !== doc.status) {
      return res.status(409).json({ error: { message: 'คำร้องนี้ปิดแล้ว ไม่สามารถเปลี่ยนสถานะได้' } });
    }
    if (doc.additionalSampleRequests?.length && (items || (status && status !== doc.status))) return res.status(409).json({ error: { message: 'คำขอมีรอบตัวอย่างเพิ่ม ต้องยืนยันผ่านขั้นตอนบันทึกผลและ Final Result' } });
    const prevStatus = doc.status;
    doc.reviewHistory.push({
      action,
      reviewedBy,
      reviewedAt: new Date(),
      note,
      specificGravities: specificGravities || [],
    });
    if (status) doc.status = status;
    if (Array.isArray(items)) {
      // merge per-seq
      for (const incoming of items) {
        const target = doc.items.find((it) => it.seq === incoming.seq);
        if (target) Object.assign(target, withServerSgConfirmation([incoming], [target])[0]);
      }
    }
    await doc.save();
    logAudit(doc, {
      event: prevStatus !== doc.status ? 'statusChanged' : 'reviewed',
      fromStatus: prevStatus,
      toStatus: doc.status,
      actor: reviewedBy,
      note: note || `พิจารณา: ${action}`,
      metadata: { action },
    });
    res.json(doc);
  } catch (err) {
    res.status(400).json({ error: { message: err.message } });
  }
}));

// คำขอจาก Production: แจ้ง Production ก่อน ถ้าแจ้งไม่สำเร็จจะไม่ยกเลิก/ลบ เพื่อให้สองระบบตรงกัน
async function notifyProductionCancelled(res, doc, info) {
  if (!doc.productionWorkflow?.requestNo) return true;
  try {
    await sendProductionCancel(doc, info);
    return true;
  } catch (err) {
    res.status(502).json({ error: { message: `แจ้งยกเลิกไปที่ Production ไม่สำเร็จ: ${err.message}` } });
    return false;
  }
}

function canCancelPetition(user, petition) {
  const roles = normalizeRoles(user);
  if (roles.some((role) => ['admin', 'qc-head', 'lab-head'].includes(role))) return true;
  if (petition.status !== 'deliveringQC') return false;
  if (user.employeeId && user.employeeId === petition.submittedBy?.employeeId) return true;
  const email = String(user.email || '').toLowerCase();
  return !!email && email === String(petition.productionWorkflow?.requesterEmail || '').toLowerCase();
}

// POST /api/petitions/:id/cancel  { reason } — LIS ยกเลิกคำขอ แจ้ง Production แล้วนำออกจากคิวงาน
router.post('/:id/cancel', serializePetitionWrite(async (req, res) => {
  try {
    const reason = String(req.body?.reason || '').trim();
    if (!reason) return badRequest(res, 'กรุณาระบุเหตุผลที่ยกเลิกคำขอ');
    const user = await currentUser(req);
    if (!user) return res.status(401).json({ error: { message: 'กรุณาเข้าสู่ระบบ' } });
    const doc = await Petition.findById(req.params.id);
    if (!doc) return res.status(404).json({ error: { message: 'ไม่พบคำร้อง' } });
    if (!canCancelPetition(user, doc)) {
      return res.status(403).json({ error: { message: 'เฉพาะ Admin, หัวหน้า QC หรือหัวหน้า Lab ที่ยกเลิกคำขอได้' } });
    }
    if (doc.status === 'approved') return res.status(409).json({ error: { message: 'คำขอนี้ออกผลแล้ว ยกเลิกไม่ได้' } });
    const actor = user.name || user.email;
    const at = new Date();
    if (!(await notifyProductionCancelled(res, doc, { reason, actor, at }))) return;
    doc.cancellation = { reason, by: actor, at };
    logAudit(doc, {
      event: 'deleted',
      fromStatus: doc.status,
      actor,
      note: `ยกเลิกคำขอ: ${reason}`,
      metadata: { type: 'cancelled', reason, productionRequestNo: doc.productionWorkflow?.requestNo },
    });
    await softDeletePetitionTree(doc, actor);
    res.json({ success: true, petitionNo: doc.petitionNo, cancellation: doc.cancellation });
  } catch (err) {
    res.status(500).json({ error: { message: err.message } });
  }
}));

// DELETE /api/petitions/:id
router.delete('/:id', async (req, res) => {
  try {
    const actor = req.query.actor || (req.body && req.body.actor) || 'system';
    const doc = await Petition.findById(req.params.id);
    if (!doc) return res.status(404).json({ error: { message: 'ไม่พบคำร้อง' } });
    if (!(await notifyProductionCancelled(res, doc, { reason: 'ลบคำร้องใน LIS', actor }))) return;
    logAudit(doc, {
      event: 'deleted',
      fromStatus: doc.status,
      actor,
      note: 'ลบคำร้อง',
    });
    await softDeletePetitionTree(doc, actor);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: { message: err.message } });
  }
});

module.exports = router;
module.exports.latestDeliverableRevision = latestDeliverableRevision;
module.exports.withAssigneeFilter = withAssigneeFilter;
module.exports.assigneeCondition = assigneeCondition;
module.exports.withoutSystemManagedFields = withoutSystemManagedFields;
