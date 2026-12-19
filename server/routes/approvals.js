const express = require('express');
const router = express.Router();
const Approval = require('../models/Approval');
const Petition = require('../models/Petition');
const PetitionAuditLog = require('../models/PetitionAuditLog');
const QCTestResult = require('../models/QCTestResult');
const { notifyPetitionEvent } = require('../lib/lineNotify');
const { serializePetitionWrite } = require('../lib/petitionWriteQueue');
const { additionalSampleCompletionError } = require('../lib/additionalSamples');
const { resolveApprovalTabs, canIssueFinalReport } = require('../lib/qcApprovalAccess');
const { notifyProductionBatches } = require('../lib/productionCallback');
const {
  itemRequiresSide,
  upsertItemApproval,
  allItemsApproved,
  approvedBatchNos,
  overallConclusion,
  batchResultSummary,
} = require('../lib/itemApprovals');
const { currentUser } = require('./additionalSamples');
const { approvalSlipSets, findSlipSet, isItemSideReady, isSetFullyApproved, isSetFinal } = require('../lib/approvalSlipSets');
const { sampleLabelGroupKey } = require('../lib/sampleLabelNumber');
const { ensureSlipEntry } = require('../lib/slipSetState');

const CLOSED = ['approved', 'rejected'];

// ออก Final Result ทั้งใบเมื่อทุกรายการอนุมัติครบทุกฝั่ง (ใช้ร่วมกับการแก้ผลโดยหัวหน้า Lab)
// คืน payload audit เมื่อปิดใบ หรือ null ถ้ายังไม่ครบ/ติดรอบตัวอย่างเพิ่ม
async function finalizeIfComplete(petition, actor) {
  if (CLOSED.includes(petition.status) || !allItemsApproved(petition)) return null;
  if (petition.additionalSampleRequests?.length) {
    const results = await QCTestResult.find({ petitionId: String(petition._id) }).lean();
    for (const side of ['qc', 'lab']) {
      if (additionalSampleCompletionError(petition, side, results)) return null;
    }
  }
  const prevStatus = petition.status;
  const { conclusion, note } = overallConclusion(petition);
  const now = new Date();
  petition.status = 'approved';
  petition.conclusion = conclusion;
  if (conclusion === 'accepted-oos') petition.conclusionNote = note;
  petition.approvedAt = now;
  if (!petition.completedAt) petition.completedAt = now;
  petition.reviewHistory.push({ action: 'approve', reviewedBy: actor, reviewedAt: now });
  return {
    event: 'statusChanged',
    fromStatus: prevStatus,
    toStatus: 'approved',
    actor,
    note: conclusion === 'accepted-oos' ? 'อนุมัติครบทุกรายการ (ยอมรับผลไม่ปกติ)' : 'อนุมัติครบทุกรายการ — ออก Final Result',
    metadata: { conclusion, source: 'item-approval' },
  };
}

function writeAudit(petition, payload, notify) {
  PetitionAuditLog.create({ petitionId: petition._id, petitionNo: petition.petitionNo, ...payload })
    .catch((err) => console.error('[audit-log] failed:', err.message));
  if (notify) notifyPetitionEvent(petition, payload);
}

// ออก Final Result ของชุดใบนำส่ง (ชุดที่อนุมัติครบทุกฝั่งแล้ว) — ชุดสุดท้ายปิดคำร้องผ่าน finalizeIfComplete
function markSetFinal(petition, set, actor, now) {
  if (isSetFinal(petition, set) || !isSetFullyApproved(petition, set)) return false;
  const seqs = new Set(set.itemSeqs.map(Number));
  const oosEntries = (petition.itemApprovals || []).filter((e) => seqs.has(Number(e.seq)) && e.status === 'approved' && e.conclusion === 'accepted-oos');
  const oos = oosEntries.length > 0;
  petition.finalResultSets = [...(petition.finalResultSets || []), {
    key: set.key, labels: set.labels, itemSeqs: set.itemSeqs, at: now, by: actor, conclusion: oos ? 'accepted-oos' : 'pass',
  }];
  if (typeof petition.markModified === 'function') petition.markModified('finalResultSets');
  // สรุปผล/หมายเหตุรายชุด — รายงานของชุดนี้ไม่ดึงหมายเหตุของ batch อื่น
  const entry = ensureSlipEntry(petition, set.key);
  entry.conclusion = oos ? 'accepted-oos' : 'pass';
  entry.conclusionNote = oosEntries.map((e) => `รายการที่ ${e.seq} (${e.side === 'lab' ? 'Lab' : 'QC'}): ${e.note || '-'}`).join('\n');
  if (typeof petition.markModified === 'function') petition.markModified('slipStates');
  return true;
}

function setLabel(set) {
  return set.labels.length ? set.labels.join(', ') : 'ทั้งคำร้อง';
}

function slipLabel(petition, key, side) {
  const group = (petition.sampleLabelNumbers?.groups || []).find((g) => g.key === key);
  if (!group?.[side]) return '';
  const year = Number(petition.sampleLabelNumbers?.year);
  const yy = year ? String(year % 100).padStart(2, '0') : '';
  return yy ? `${group[side]}/${yy}` : String(group[side]);
}

// ส่งชุดใบนำส่งกลับทดสอบใหม่เฉพาะชุดนั้น: ล้างการบันทึกผลของใบในชุด ใบอื่นที่บันทึก/ออกผลแล้วคงไว้
function returnSetToTesting(petition, set, side, note) {
  const seqs = new Set(set.itemSeqs.map(Number));
  const others = approvalSlipSets(petition).filter((entry) => entry.key !== set.key);
  const touches = (slip) => (slip.itemSeqs || []).some((seq) => seqs.has(Number(seq)));
  if (side === 'qc') {
    let slips = (petition.qcCompletedSlips || []).filter((slip) => !touches(slip));
    if (petition.qcCompletedAt) {
      // เคยบันทึกทั้งคำร้อง → แตกเป็นรายใบ ให้ใบอื่นยังอนุมัติต่อได้
      slips = others.flatMap((entry) => {
        const label = slipLabel(petition, entry.key, 'qc');
        if (!label) return [];
        const itemSeqs = (petition.items || []).filter((it) => sampleLabelGroupKey(it) === entry.key).map((it) => Number(it.seq));
        return [{ key: entry.key, slip: label, itemSeqs, completedAt: petition.qcCompletedAt, completedBy: petition.qcCompletedBy }];
      });
      petition.qcCompletedAt = null;
      petition.qcCompletedBy = undefined;
    }
    petition.qcCompletedSlips = slips.length ? slips : undefined;
    if (typeof petition.markModified === 'function') petition.markModified('qcCompletedSlips');
    petition.qcReturnNote = note;
  } else {
    let slips = (petition.labCompletedSlips || []).filter((slip) => !touches(slip));
    if (petition.labCompletedAt) {
      const reconstructed = others.flatMap((entry) => {
        const label = slipLabel(petition, entry.key, 'lab');
        if (!label) return [];
        return [{
          slip: label, itemSeqs: entry.itemSeqs, completedAt: petition.labCompletedAt, completedBy: petition.labCompletedBy,
          ...(petition.labApprovedAt ? { approvedAt: petition.labApprovedAt, approvedBy: petition.labApprovedBy } : {}),
        }];
      });
      const reconstructedLabels = new Set(reconstructed.map((slip) => slip.slip));
      slips = [...slips.filter((slip) => !reconstructedLabels.has(slip.slip)), ...reconstructed];
      petition.labCompletedAt = null;
      petition.labCompletedBy = undefined;
      petition.labApprovedAt = null;
      petition.labApprovedBy = undefined;
    }
    petition.labCompletedSlips = slips.length ? slips : undefined;
    if (typeof petition.markModified === 'function') petition.markModified('labCompletedSlips');
    petition.labReturnNote = note;
  }
}

function newlyApprovedBatches(petition, before) {
  const prev = new Set(before);
  return approvedBatchNos(petition)
    .filter((batchNo) => !prev.has(batchNo))
    .map((batchNo) => ({ batchNo, summary: batchResultSummary(petition, batchNo) }));
}

// POST /api/approvals/petitions/:id/items
// { side: 'qc'|'lab', decision: 'approve'|'reject', items: [{ seq, abnormal? }], note? }
// อนุมัติ/ไม่อนุมัติรายรายการจากหน้า /qc-approval — ตรวจสิทธิ์ระดับ tab (deny:/qc-approval/<side>)
router.post('/petitions/:id/items', serializePetitionWrite(async (req, res) => {
  try {
    const side = req.body?.side === 'lab' ? 'lab' : req.body?.side === 'qc' ? 'qc' : null;
    const decision = ['approve', 'reject'].includes(req.body?.decision) ? req.body.decision : null;
    if (!side || !decision) return res.status(400).json({ error: { message: 'ข้อมูลไม่ถูกต้อง' } });
    const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
    const note = String(req.body?.note || '').trim();
    if (note.length > 2000) return res.status(400).json({ error: { message: 'เหตุผลยาวเกินไป' } });

    const user = await currentUser(req);
    if (!user) return res.status(401).json({ error: { message: 'กรุณาเข้าสู่ระบบ' } });
    const tabs = await resolveApprovalTabs(user);
    if (!tabs.includes(side)) {
      return res.status(403).json({ error: { message: side === 'lab' ? 'ไม่มีสิทธิ์อนุมัติผล Lab' : 'ไม่มีสิทธิ์อนุมัติผล QC' } });
    }

    const petition = await Petition.findById(req.params.id);
    if (!petition) return res.status(404).json({ error: { message: 'ไม่พบคำร้อง' } });
    if (CLOSED.includes(petition.status)) return res.status(409).json({ error: { message: 'คำร้องนี้ปิดแล้ว' } });
    // อนุมัติทีละชุดใบนำส่ง (P + L ที่มาด้วยกัน) — คำร้องที่มีหลายชุดต้องระบุ setKey
    const sets = approvalSlipSets(petition);
    const setKey = req.body?.setKey == null ? null : String(req.body.setKey);
    const set = setKey == null ? (sets.length === 1 ? sets[0] : null) : findSlipSet(petition, setKey);
    if (!set) return res.status(400).json({ error: { message: setKey == null ? 'กรุณาเลือกชุดใบนำส่ง' : 'ไม่พบชุดใบนำส่งนี้' } });
    if (isSetFinal(petition, set)) return res.status(409).json({ error: { message: `ชุดใบนำส่ง ${setLabel(set)} ออก Final Result แล้ว` } });
    const setSeqs = new Set(set.itemSeqs.map(Number));

    const seen = new Set();
    const targets = [];
    for (const raw of rawItems) {
      const seq = Number(raw?.seq);
      if (!Number.isInteger(seq) || seen.has(seq)) continue;
      const item = (petition.items || []).find((it) => it.seq === seq);
      if (!item || !itemRequiresSide(petition, item, side)) {
        return res.status(400).json({ error: { message: `รายการที่ ${seq} ไม่อยู่ในผลฝั่งนี้` } });
      }
      if (!setSeqs.has(seq)) {
        return res.status(400).json({ error: { message: `รายการที่ ${seq} ไม่อยู่ในชุดใบนำส่ง ${setLabel(set)}` } });
      }
      if (!isItemSideReady(petition, seq, side)) {
        return res.status(409).json({ error: { message: side === 'qc' ? `รายการที่ ${seq} QC ยังไม่บันทึกผลใบนำส่ง` : `รายการที่ ${seq} หัวหน้า Lab ยังไม่ออกผล` } });
      }
      seen.add(seq);
      targets.push({ seq, abnormal: raw?.abnormal === true });
    }
    if (!targets.length) return res.status(400).json({ error: { message: 'กรุณาเลือกรายการ' } });
    if (decision === 'reject' && !note) return res.status(400).json({ error: { message: 'กรุณาระบุเหตุผลที่ไม่อนุมัติ' } });
    if (decision === 'approve' && targets.some((t) => t.abnormal) && !note) {
      return res.status(400).json({ error: { message: 'กรุณาระบุเหตุผลที่ยอมรับผลไม่ปกติ' } });
    }

    const actor = user.name || user.email;
    const now = new Date();
    const batchesBefore = approvedBatchNos(petition);
    const prevStatus = petition.status;
    const seqLabel = targets.map((t) => t.seq).join(', ');
    const sideLabel = side === 'lab' ? 'Lab' : 'QC';

    for (const target of targets) {
      upsertItemApproval(petition, decision === 'approve'
        ? {
          seq: target.seq, side, status: 'approved',
          conclusion: target.abnormal ? 'accepted-oos' : 'pass',
          note: note || undefined, by: actor, at: now, source: 'qc-approval',
        }
        : { seq: target.seq, side, status: 'rejected', note, by: actor, at: now, source: 'qc-approval' });
    }

    let finalPayload = null;
    let setFinalIssued = false;
    if (decision === 'reject') {
      // ส่งกลับทดสอบใหม่เฉพาะชุดใบนำส่งนี้ (ชุดอื่นที่อนุมัติ/บันทึกแล้วคงเดิม)
      // ผล Lab ที่หัวหน้า Lab ออกแล้ว = งาน Lab จบ: ไม่ผ่าน = แจ้งผู้ขอว่าค่าไม่ผ่าน ไม่ตีกลับ/ไม่ล้างผล Lab
      if (side === 'qc') {
        returnSetToTesting(petition, set, side, note);
        if (petition.status === 'success') petition.status = 'inProgress';
        petition.completedAt = null;
      }
      petition.reviewHistory.push({ action: 'reject', reviewedBy: actor, reviewedAt: now, note: `ใบนำส่ง ${setLabel(set)} รายการที่ ${seqLabel} (${sideLabel}): ${note}` });
    } else if (canIssueFinalReport(tabs)) {
      // หัวหน้า QC / admin: ชุดอนุมัติครบ = ออก Final Result ของชุด; ชุดสุดท้ายปิดคำร้อง
      setFinalIssued = markSetFinal(petition, set, actor, now);
      finalPayload = await finalizeIfComplete(petition, actor);
    }

    await petition.save();

    // QC Approver อนุมัติครบแต่ออก Final เองไม่ได้ = Pre Result → แจ้งหัวหน้า QC ให้ออก Final Report
    const preResult = decision === 'approve' && !setFinalIssued && isSetFullyApproved(petition, set);
    writeAudit(petition, {
      event: decision === 'reject' && prevStatus !== petition.status ? 'statusChanged' : 'reviewed',
      fromStatus: prevStatus,
      toStatus: decision === 'reject' ? petition.status : prevStatus,
      actor,
      note: decision === 'approve'
        ? `อนุมัติผล ${sideLabel} ใบนำส่ง ${setLabel(set)} รายการที่ ${seqLabel}${setFinalIssued ? ' — ออก Final Result ของชุด' : ''}${note ? `: ${note}` : ''}`
        : side === 'lab'
          ? `ผล Lab ไม่ผ่าน ใบนำส่ง ${setLabel(set)} รายการที่ ${seqLabel} — แจ้งผู้ขอ: ${note}`
          : `ไม่อนุมัติผล ${sideLabel} ใบนำส่ง ${setLabel(set)} รายการที่ ${seqLabel} — ส่งกลับ${sideLabel}ทดสอบใหม่: ${note}`,
      metadata: { type: 'itemApproval', side, decision, setKey: set.key, setLabels: set.labels, seqs: targets.map((t) => t.seq), returnTo: decision === 'reject' && side === 'qc' ? side : undefined, preResult: preResult || undefined, setFinal: setFinalIssued || undefined },
    }, decision === 'reject');
    if (finalPayload) writeAudit(petition, finalPayload, true);

    const batches = decision === 'approve' ? newlyApprovedBatches(petition, batchesBefore) : [];
    if (batches.length || (decision === 'reject' && side === 'lab')) notifyProductionBatches(petition, batches);

    res.json(petition.toObject());
  } catch (err) {
    res.status(400).json({ error: { message: err.message } });
  }
}));

// POST /api/approvals/petitions/:id/final
// ออก Final Report ของคำร้องที่อนุมัติครบทุกรายการแล้ว (Pre Result) — เฉพาะหัวหน้า QC / admin
router.post('/petitions/:id/final', serializePetitionWrite(async (req, res) => {
  try {
    const user = await currentUser(req);
    if (!user) return res.status(401).json({ error: { message: 'กรุณาเข้าสู่ระบบ' } });
    const tabs = await resolveApprovalTabs(user);
    if (!canIssueFinalReport(tabs)) {
      return res.status(403).json({ error: { message: 'ไม่มีสิทธิ์ออก Final Report' } });
    }
    const petition = await Petition.findById(req.params.id);
    if (!petition) return res.status(404).json({ error: { message: 'ไม่พบคำร้อง' } });
    if (CLOSED.includes(petition.status)) return res.status(409).json({ error: { message: 'คำร้องนี้ปิดแล้ว' } });
    const sets = approvalSlipSets(petition);
    const setKey = req.body?.setKey == null ? null : String(req.body.setKey);
    const set = setKey == null ? (sets.length === 1 ? sets[0] : null) : findSlipSet(petition, setKey);
    if (!set) return res.status(400).json({ error: { message: setKey == null ? 'กรุณาเลือกชุดใบนำส่ง' : 'ไม่พบชุดใบนำส่งนี้' } });
    if (isSetFinal(petition, set)) return res.status(409).json({ error: { message: `ชุดใบนำส่ง ${setLabel(set)} ออก Final Result แล้ว` } });
    if (!isSetFullyApproved(petition, set)) {
      return res.status(409).json({ error: { message: 'ยังมีรายการที่รออนุมัติ' } });
    }
    const actor = user.name || user.email;
    // บันทึกชุดลง finalResultSets ก่อนปิดคำร้อง (ชุดสุดท้ายต้องมีใน finalResultSets ด้วย)
    markSetFinal(petition, set, actor, new Date());
    const lastSet = allItemsApproved(petition);
    const finalPayload = lastSet ? await finalizeIfComplete(petition, actor) : null;
    if (lastSet && !finalPayload) {
      return res.status(409).json({ error: { message: 'ยังออก Final Report ไม่ได้ — ตัวอย่างเพิ่มยังบันทึกผลไม่ครบ' } });
    }
    await petition.save();
    writeAudit(petition, {
      event: 'reviewed', fromStatus: petition.status, toStatus: petition.status, actor,
      note: `ออก Final Result ใบนำส่ง ${setLabel(set)}`,
      metadata: { type: 'setFinal', setKey: set.key, setLabels: set.labels, seqs: set.itemSeqs },
    }, false);
    if (finalPayload) writeAudit(petition, finalPayload, true);
    res.json(petition.toObject());
  } catch (err) {
    res.status(400).json({ error: { message: err.message } });
  }
}));

router.get('/', async (req, res) => {
  try {
    const approvals = await Approval.find();
    const map = {};
    approvals.forEach(a => {
      map[a.sampleId] = {
        labApproved: a.labApproved,
        labApprovedAt: a.labApprovedAt,
        qcStatus: a.qcStatus,
        qcNote: a.qcNote,
      };
    });
    res.json(map);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/:sampleId/lab', async (req, res) => {
  try {
    const approval = await Approval.findOneAndUpdate(
      { sampleId: req.params.sampleId },
      { labApproved: true, labApprovedAt: new Date() },
      { new: true, upsert: true }
    );
    res.json(approval);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/:sampleId/qc', async (req, res) => {
  try {
    const { status, note, actor } = req.body;
    if (!['approved', 'rejected', 'pending'].includes(status)) {
      return res.status(400).json({ error: 'Invalid status' });
    }
    const approval = await Approval.findOneAndUpdate(
      { sampleId: req.params.sampleId },
      { qcStatus: status, qcNote: note },
      { new: true, upsert: true }
    );

    // Petition → success when all samples have qcStatus === 'approved'
    // ใบที่ปิดแล้ว (approved/rejected) ต้องไม่ถูกเปิดกลับเป็น success จากการอนุมัติรายตัวอย่าง
    const CLOSED_PETITION_STATUSES = ['success', 'approved', 'rejected'];
    if (status === 'approved') {
      const petition = await Petition.findOne({ 'items.sampleId': req.params.sampleId });
      if (petition && !CLOSED_PETITION_STATUSES.includes(petition.status)) {
        const sampleIds = (petition.items || [])
          .map((it) => it.sampleId || `${petition.petitionNo}-${it.seq}`)
          .filter(Boolean);
        const approvals = await Approval.find({ sampleId: { $in: sampleIds } }).lean();
        const allApproved =
          sampleIds.length > 0 &&
          sampleIds.every((sid) => approvals.find((a) => a.sampleId === sid)?.qcStatus === 'approved');
        if (allApproved) {
          const prevStatus = petition.status;
          petition.status = 'success';
          if (!petition.completedAt) petition.completedAt = new Date();
          await petition.save();
          const auditPayload = {
            event: 'statusChanged',
            fromStatus: prevStatus,
            toStatus: petition.status,
            actor: actor || 'system',
            note: 'QC อนุมัติครบทุกตัวอย่าง',
          };
          PetitionAuditLog.create({
            petitionId: petition._id,
            petitionNo: petition.petitionNo,
            ...auditPayload,
          }).catch((err) => console.error('[audit-log] failed:', err.message));
          notifyPetitionEvent(petition, auditPayload);
        }
      }
    }

    res.json(approval);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
module.exports.finalizeIfComplete = finalizeIfComplete;
module.exports.newlyApprovedBatches = newlyApprovedBatches;
module.exports.writeAudit = writeAudit;
