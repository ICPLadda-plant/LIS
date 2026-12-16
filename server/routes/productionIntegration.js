const crypto = require('crypto');
const express = require('express');
const ProductionIntegrationRequest = require('../models/ProductionIntegrationRequest');
const Petition = require('../models/Petition');
const PetitionAuditLog = require('../models/PetitionAuditLog');
const LabRequest = require('../models/LabRequest');
const { notifyPetitionEvent } = require('../lib/lineNotify');
const { resolveEmployeeActor } = require('../lib/employeeResolver');
const petitionSoftDelete = require('../lib/petitionSoftDelete');
const { assignMissingSampleLabelNumbers, withSampleLabelGroups, labelStatuses, sampleLabelGroupKey, formatSampleLabelNo, nextSampleLabelSequence } = require('../lib/sampleLabelNumber');
const productionCallback = require('../lib/productionCallback');
const {
  replaceProductionNote,
  applyItemNotes,
  buildEditedItems,
  canEditWholePetition,
  labSendDatesChanged,
  routeTargetsForItems,
} = require('../lib/productionPetitionEdit');

const router = express.Router();

router.use(express.urlencoded({ extended: true, limit: '10mb' }));

function authorized(req) {
  // apiGuard (mount ก่อนหน้านี้ใน server/index.js) เซ็ต req.apiKey ให้เฉพาะตอน verdict อนุมัติ
  // จริง (allow) เท่านั้น — รับเป็น credential ทางเลือกคู่กับ token เดิม เพื่อไม่ให้ขั้นตอนสุดท้าย
  // ของ rollout (ลบ PRODUCTION_INTEGRATION_TOKEN ออกจาก .env) ทำให้ endpoint นี้ตายสำหรับผู้เรียก
  // ที่ย้ายไปส่ง X-API-Key แล้ว
  if (req.apiKey?.scopes?.includes('integration:write')) return true;
  const secret = process.env.PRODUCTION_INTEGRATION_TOKEN;
  // Missing shared secret must fail closed. API keys remain supported above.
  if (!secret) {
    // Keep local development flow, but never expose an unauthenticated ingest endpoint remotely.
    return process.env.NODE_ENV !== 'production' &&
      ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req?.ip);
  }
  const header = req.get('authorization') || '';
  const bearer = header.match(/^Bearer\s+(.+)$/i)?.[1];
  return req.get('x-integration-token') === secret || bearer === secret;
}

router.post('/petitions', async (req, res) => {
  try {
    if (!authorized(req)) return res.status(401).json({ error: { message: 'Unauthorized' } });
    const payload = req.body || {};
    const token = crypto.randomBytes(18).toString('base64url');
    await ProductionIntegrationRequest.create({ token, payload });
    const prefix = req.originalUrl.startsWith('/LIS/') ? '/LIS' : '';
    res.status(201).json({
      ok: true,
      token,
      redirectUrl: `${prefix}/petitions/ProductionIntegrationPetitionNewPage?integrationToken=${encodeURIComponent(token)}`,
    });
  } catch (err) {
    res.status(400).json({ error: { message: err.message } });
  }
});

router.get('/petitions/:token', async (req, res) => {
  try {
    const token = String(req.params.token || '');
    if (!/^[A-Za-z0-9_-]{16,80}$/.test(token)) {
      return res.status(400).json({ error: { message: 'Invalid token' } });
    }
    const doc = await ProductionIntegrationRequest.findOne({ token }).lean();
    if (!doc) return res.status(404).json({ error: { message: 'Integration request not found' } });
    res.json(doc.payload);
  } catch (err) {
    res.status(400).json({ error: { message: err.message } });
  }
});

// Production กด "ส่งตัวอย่างเพิ่ม" พร้อมปริมาณต่อรายการ → รอบตัวอย่างเพิ่มเป็น sent
// body: { requestNo, sentBy?, items: [{ itemSeq, amount, unit? }] }
router.post('/petitions/:petitionNo/additional-samples/:roundId/send', async (req, res) => {
  try {
    if (!authorized(req)) return res.status(401).json({ error: { message: 'Unauthorized' } });
    const petition = await Petition.findOne({ petitionNo: String(req.params.petitionNo) }).lean();
    if (!petition) return res.status(404).json({ error: { message: 'ไม่พบคำขอ' } });
    const requestNo = String(req.body?.requestNo || '').trim();
    if (!requestNo || petition.productionWorkflow?.requestNo !== requestNo) {
      return res.status(403).json({ error: { message: 'requestNo ไม่ตรงกับคำขอ' } });
    }
    if (['approved', 'rejected'].includes(petition.status)) return res.status(409).json({ error: { message: 'คำขอนี้ปิดแล้ว' } });
    const round = (petition.additionalSampleRequests || []).find((r) => String(r._id) === String(req.params.roundId));
    if (!round) return res.status(404).json({ error: { message: 'ไม่พบรอบตัวอย่างเพิ่ม' } });
    if (round.status !== 'requested') return res.status(409).json({ error: { message: 'ส่งตัวอย่างรอบนี้แล้ว' } });
    const input = Array.isArray(req.body?.items) ? req.body.items : [];
    const items = [];
    for (const it of round.items) {
      const row = input.find((x) => Number(x?.itemSeq) === it.itemSeq);
      const amount = Number(row?.amount);
      if (!row || !Number.isFinite(amount) || amount <= 0) {
        return res.status(400).json({ error: { message: `กรุณากรอกปริมาณรายการที่ ${it.itemSeq}` } });
      }
      items.push({ ...(it.toObject?.() ?? it), sentAmount: amount, sentUnit: String(row.unit || '').trim() || undefined });
    }
    const sentBy = { name: String(req.body?.sentBy?.name || 'Production System').trim(), email: String(req.body?.sentBy?.email || '').trim() };
    const now = new Date();
    const updated = await Petition.findOneAndUpdate(
      { _id: petition._id, status: { $nin: ['approved', 'rejected'] }, additionalSampleRequests: { $elemMatch: { _id: round._id, status: 'requested' } } },
      { $set: {
        'additionalSampleRequests.$.status': 'sent',
        'additionalSampleRequests.$.sentAt': now,
        'additionalSampleRequests.$.sentBy': sentBy,
        'additionalSampleRequests.$.items': items,
      }, $inc: { __v: 1 } },
      { new: true, runValidators: true },
    );
    if (!updated) return res.status(409).json({ error: { message: 'รอบนี้ถูกดำเนินการแล้ว กรุณาโหลดใหม่' } });
    const payload = {
      event: 'updated', toStatus: updated.status, actor: sentBy.name,
      note: 'นำส่งตัวอย่างเพิ่ม (Production): ' + items.map((it) => `#${it.itemSeq} ${it.sentAmount}${it.sentUnit ? ' ' + it.sentUnit : ''}`).join(', '),
      metadata: { type: 'additionalSampleSent', side: round.side, additionalSampleId: String(round._id), reason: round.reason, items },
    };
    await PetitionAuditLog.create({ petitionId: updated._id, petitionNo: updated.petitionNo, ...payload });
    notifyPetitionEvent(updated, payload);
    res.json({ ok: true, petitionNo: updated.petitionNo, roundId: String(round._id), status: 'sent' });
  } catch (err) {
    res.status(400).json({ error: { message: err.message } });
  }
});

// Production แก้ไขคำขอ: ยังไม่รับตัวอย่าง = แทนที่รายการทั้งใบ (mode=full), รับแล้ว = แก้หมายเหตุอย่างเดียว (mode=note)
// body: { requestNo, mode, note, priority?, sampledBy?, updatedBy?, items?: [{ sampleName, commonName, itemNo, mfNo, packsize,
//         batchNo, lotNo, productionDate, qty, labQty, unit, sendToQc, sendToLab }] }
router.put('/petitions/:petitionNo', async (req, res) => {
  try {
    if (!authorized(req)) return res.status(401).json({ error: { message: 'Unauthorized' } });
    const requestNo = String(req.body?.requestNo || '').trim();
    // Production ที่ไม่ได้เลขคำร้องกลับมาจะเก็บ requestNo แทน petitionNo → หาจาก productionWorkflow.requestNo ต่อ
    const petition = await Petition.findOne({ petitionNo: String(req.params.petitionNo) })
      || (requestNo ? await Petition.findOne({ 'productionWorkflow.requestNo': requestNo, deletedAt: null }).sort({ createdAt: -1 }) : null);
    if (!petition) return res.status(404).json({ error: { message: 'ไม่พบคำขอ' } });
    if (!requestNo || petition.productionWorkflow?.requestNo !== requestNo) {
      return res.status(403).json({ error: { message: 'requestNo ไม่ตรงกับคำขอ' } });
    }
    const mode = req.body?.mode === 'full' ? 'full' : 'note';
    const note = String(req.body?.note ?? '').trim();
    // production ส่งชื่อจากบัญชีของตัวเอง (มักเป็นภาษาอังกฤษ) → จับคู่อีเมลกับ HR ให้ได้ชื่อไทย
    const updatedBy = req.body?.updatedBy ? await resolveEmployeeActor(req.body.updatedBy) : null;
    const actor = String(updatedBy?.name || 'Production System').trim();
    const before = { status: petition.status, __v: petition.__v };
    let update;
    let auditNote;
    let unsetAssignee = false;
    if (mode === 'full') {
      if (!canEditWholePetition(petition)) {
        return res.status(409).json({ error: { message: 'รับตัวอย่างแล้ว แก้ไขได้เฉพาะหมายเหตุ' } });
      }
      const rows = Array.isArray(req.body?.items) ? req.body.items : [];
      if (!rows.length) return res.status(400).json({ error: { message: 'ต้องมีตัวอย่างอย่างน้อย 1 รายการ' } });
      const items = withSampleLabelGroups(buildEditedItems(petition.toObject().items, rows, {
        note,
        priority: req.body?.priority,
        department: petition.submittedBy?.department,
        petitionNo: petition.petitionNo,
      }), petition.toObject());
      if (items.some((item) => !item.sampleName || !item.batchNo)) {
        return res.status(400).json({ error: { message: 'กรุณาระบุชื่อตัวอย่างและ Batch ให้ครบ' } });
      }
      if (items.some((item) => item.sendToQc === false && item.sendToLab !== true)) {
        return res.status(400).json({ error: { message: 'ต้องเลือกส่งวิเคราะห์อย่างน้อย 1 ช่อง (QC หรือ Lab)' } });
      }
      update = { items, routeTargets: routeTargetsForItems(items) };
      // เปลี่ยนฝั่ง (เช่น QC → LAB) ต้องออกเลขป้ายของฝั่งใหม่ (L/P) ให้ ไม่ใช้เลขคำร้องเดิม
      const labelNumbers = await assignMissingSampleLabelNumbers({ ...petition.toObject(), ...update });
      if (labelNumbers) update.sampleLabelNumbers = labelNumbers;
      const sampledName = String(req.body?.sampledBy?.name || '').trim();
      if (sampledName) {
        const employeeId = String(req.body?.sampledBy?.employeeId || '').trim();
        update.sampledBy = employeeId ? { employeeId, name: sampledName } : { name: sampledName };
      }
      auditNote = 'Production แก้ไขคำขอก่อนรับตัวอย่าง: ' + items.map((it) => `#${it.seq} ${it.batchNo} ${it.labelQuantity || ''}`.trim()).join(', ');
      // เปลี่ยนวันส่งตัวอย่าง Lab หลัง assign แล้ว = ล้างการ assign ให้กลับไปรอมอบหมายตามวันใหม่
      // (ยังไม่รับตัวอย่าง จึงยังไม่มีใครเริ่มงาน)
      const hadAssignment = Boolean(petition.assignedTo?.employeeId || petition.substanceAssignments?.length);
      if (hadAssignment && labSendDatesChanged(petition.items, items)) {
        update.substanceAssignments = [];
        update.assignedMachines = [];
        unsetAssignee = true;
        auditNote += ` | เปลี่ยนวันส่ง: ยกเลิกการมอบหมาย ${petition.assignedTo?.name || ''} (กลับไปรอมอบหมาย)`.trimEnd();
      }
    } else {
      const itemNotes = Array.isArray(req.body?.itemNotes) ? req.body.itemNotes : [];
      update = { items: applyItemNotes(petition.toObject().items, itemNotes, note) };
      auditNote = 'Production แก้ไขหมายเหตุ: ' + (itemNotes.length
        ? itemNotes.map((n) => `#${n.seq} ${n.batchNo || '-'}: ${String(n.note || '').trim() || '-'}`).join(', ')
        : (note || '-'));
    }
    const saved = await Petition.findOneAndUpdate(
      { _id: petition._id, status: before.status, __v: before.__v == null ? { $exists: false } : before.__v },
      { $set: update, ...(unsetAssignee ? { $unset: { assignedTo: 1 } } : {}), $inc: { __v: 1 } },
      { new: true, runValidators: true },
    );
    if (!saved) return res.status(409).json({ error: { message: 'คำขอเปลี่ยนแปลงแล้ว กรุณาโหลดใหม่' } });
    if (mode === 'full') {
      // ใบคำขอรับบริการ Lab ผูกกับรายการ Lab ตัวแรก — ย้ายตามรายการที่แก้
      const firstLab = saved.items.find((item) => item.sendToLab === true);
      if (firstLab) {
        await LabRequest.updateMany(
          { petitionId: saved._id, deletedAt: null },
          { $set: { batchNo: firstLab.batchNo, sampleSeq: firstLab.seq } },
        );
      }
    }
    const payload = { event: 'updated', toStatus: saved.status, actor, note: auditNote, metadata: { type: 'productionEdit', mode } };
    await PetitionAuditLog.create({ petitionId: saved._id, petitionNo: saved.petitionNo, ...payload });
    res.json({ ok: true, petitionNo: saved.petitionNo, mode });
  } catch (err) {
    res.status(400).json({ error: { message: err.message } });
  }
});

// ยกเลิกทั้งคำขอ (ใช้ร่วมกันระหว่าง POST /cancel และ /labels/cancel เมื่อยกเลิกใบนำส่งใบสุดท้าย)
// คืน { saved, at } หรือ null เมื่อ __v ชนกัน (ผู้เรียกต้องตอบ 409 เอง)
async function cancelPetitionCore(petition, { reason, actor, requestNo }) {
  const at = new Date();
  const fromStatus = petition.status;
  const saved = await Petition.findOneAndUpdate(
    { _id: petition._id, status: fromStatus, __v: petition.__v == null ? { $exists: false } : petition.__v },
    { $set: { cancellation: { reason, by: actor, at } }, $inc: { __v: 1 } },
    { new: true },
  );
  if (!saved) return null;
  await PetitionAuditLog.create({
    petitionId: saved._id,
    petitionNo: saved.petitionNo,
    event: 'deleted',
    fromStatus,
    actor,
    note: `Production ยกเลิกคำขอ: ${reason}`,
    metadata: { type: 'cancelled', source: 'production', reason, productionRequestNo: requestNo },
  });
  await petitionSoftDelete.softDeletePetitionTree(saved, actor);
  return { saved, at };
}

// Production ยกเลิกคำขอเอง: ทำได้เฉพาะก่อน QC/Lab รับตัวอย่าง (รับแล้วต้องให้หัวหน้า QC/Lab ยกเลิกใน LIS)
// ไม่ callback กลับ Production เพราะ Production เป็นฝั่งที่สั่งยกเลิกและบันทึกสถานะเองหลัง LIS ตอบ ok
// body: { requestNo, reason, cancelledBy?: { name, email } }
router.post('/petitions/:petitionNo/cancel', async (req, res) => {
  try {
    if (!authorized(req)) return res.status(401).json({ error: { message: 'Unauthorized' } });
    const requestNo = String(req.body?.requestNo || '').trim();
    const reason = String(req.body?.reason || '').trim();
    if (!reason) return res.status(400).json({ error: { message: 'กรุณาระบุเหตุผลที่ยกเลิกคำขอ' } });
    const petition = await Petition.findOne({ petitionNo: String(req.params.petitionNo) })
      || (requestNo ? await Petition.findOne({ 'productionWorkflow.requestNo': requestNo, deletedAt: null }).sort({ createdAt: -1 }) : null);
    if (!petition) return res.status(404).json({ error: { message: 'ไม่พบคำขอใน LIS', code: 'not_found' } });
    if (!requestNo || petition.productionWorkflow?.requestNo !== requestNo) {
      return res.status(403).json({ error: { message: 'requestNo ไม่ตรงกับคำขอ' } });
    }
    if (!canEditWholePetition(petition)) {
      return res.status(409).json({ error: { message: 'QC/Lab รับตัวอย่างแล้ว ให้หัวหน้า QC หรือหัวหน้า Lab ยกเลิกคำขอใน LIS' } });
    }
    const cancelledBy = req.body?.cancelledBy ? await resolveEmployeeActor(req.body.cancelledBy) : null;
    const actor = String(cancelledBy?.name || 'Production System').trim();
    const result = await cancelPetitionCore(petition, { reason, actor, requestNo });
    if (!result) return res.status(409).json({ error: { message: 'คำขอเปลี่ยนแปลงแล้ว กรุณาโหลดใหม่' } });
    res.json({ ok: true, petitionNo: result.saved.petitionNo, cancelledBy: actor, cancelledAt: result.at.toISOString() });
  } catch (err) {
    res.status(400).json({ error: { message: err.message } });
  }
});

// ===== ใบนำส่งรายใบ (ยังไม่มาส่ง): ยกเลิก / เปลี่ยน QC-Lab (ออกเลขใหม่) / แก้วันส่ง-ปริมาณ-หมายเหตุ =====
const fail = (res, status, code, message) => res.status(status).json({ error: { message, code } });
const sameLabelNo = (a, b) => {
  const norm = (v) => String(v ?? '').trim().toUpperCase().replace(/\s+/g, '').replace(/\/\d{2}$/, '').replace(/^([A-Z]+)0*(\d+)$/, '$1$2');
  return Boolean(norm(a)) && norm(a) === norm(b);
};
const itemSendsTo = (item, side) => (side === 'qc' ? item.sendToQc !== false : item.sendToLab === true);

// โหลดคำร้อง + ตรวจ auth/requestNo/เลขใบ/สถานะใบ — คืน { petition, label, actor } หรือส่ง error แล้วคืน null
async function loadLabel(req, res, actorField) {
  if (!authorized(req)) { fail(res, 401, 'unauthorized', 'Unauthorized'); return null; }
  const requestNo = String(req.body?.requestNo || '').trim();
  const labelNo = String(req.body?.labelNo || '').trim();
  if (!requestNo || !labelNo) { fail(res, 400, 'bad_request', 'กรุณาระบุ requestNo และ labelNo'); return null; }
  const petition = await Petition.findOne({ petitionNo: String(req.params.petitionNo), deletedAt: null }).lean();
  if (!petition) { fail(res, 404, 'not_found', 'ไม่พบคำขอใน LIS'); return null; }
  if (petition.productionWorkflow?.requestNo !== requestNo) { fail(res, 403, 'forbidden', 'requestNo ไม่ตรงกับคำขอ'); return null; }
  if ((petition.cancelledLabels || []).some((entry) => sameLabelNo(entry.labelNo, labelNo))) {
    fail(res, 409, 'label_cancelled', `ใบนำส่ง ${labelNo} ถูกยกเลิกแล้ว`); return null;
  }
  const label = labelStatuses(petition).find((entry) => entry.status !== 'cancelled' && sameLabelNo(entry.label_no, labelNo));
  if (!label) { fail(res, 404, 'not_found', `ไม่พบใบนำส่ง ${labelNo} ในคำขอนี้`); return null; }
  if (label.status === 'received') { fail(res, 409, 'label_received', `ใบนำส่ง ${label.label_no} รับตัวอย่างแล้ว แก้ไขไม่ได้`); return null; }
  const who = req.body?.[actorField] ? await resolveEmployeeActor(req.body[actorField]) : null;
  return { petition, label, actor: String(who?.name || 'Production System').trim() };
}

// บันทึกแบบ __v guard + audit log + แจ้ง Production; คืนเอกสารใหม่ หรือ null เมื่อชนกัน
async function saveLabelChange(petition, update, audit) {
  const saved = await Petition.findOneAndUpdate(
    { _id: petition._id, __v: petition.__v == null ? { $exists: false } : petition.__v },
    { $set: update, $inc: { __v: 1 } },
    { new: true, runValidators: true },
  );
  if (!saved) return null;
  await PetitionAuditLog.create({ petitionId: saved._id, petitionNo: saved.petitionNo, event: 'updated', toStatus: saved.status, ...audit });
  productionCallback.notifyProductionOnEvent(saved);
  return saved;
}

function withoutGroupSide(petition, key, side) {
  return (petition.sampleLabelNumbers?.groups || []).map((group) => {
    if (group.key !== key) return group;
    const { [side]: _drop, ...rest } = group;
    return rest;
  });
}

router.post('/petitions/:petitionNo/labels/cancel', async (req, res) => {
  try {
    const reason = String(req.body?.reason || '').trim();
    if (!reason) return fail(res, 400, 'bad_request', 'กรุณาระบุเหตุผลที่ยกเลิกใบนำส่ง');
    const ctx = await loadLabel(req, res, 'cancelledBy');
    if (!ctx) return;
    const { petition, label, actor } = ctx;
    if (labelStatuses(petition).filter((entry) => entry.status !== 'cancelled').length <= 1) {
      // label.status === 'received' ถูกดักไว้แล้วใน loadLabel (ข้างบน) ก่อนถึงจุดนี้ — ถึงตรงนี้แปลว่ายังไม่รับตัวอย่าง
      const requestNo = String(req.body?.requestNo || '').trim();
      const result = await cancelPetitionCore(petition, { reason, actor, requestNo });
      if (!result) return fail(res, 409, 'conflict', 'คำขอเปลี่ยนแปลงแล้ว กรุณาลองใหม่');
      return res.json({ ok: true, labelNo: label.label_no, status: 'cancelled', petitionCancelled: true, cancelledAt: result.at.toISOString() });
    }
    const at = new Date();
    const groupNo = (petition.sampleLabelNumbers.groups || []).find((group) => group.key === label.key)?.[label.side];
    const other = label.side === 'qc' ? 'lab' : 'qc';
    const items = (petition.items || []).map((item) => {
      if (sampleLabelGroupKey(item) !== label.key || !itemSendsTo(item, label.side)) return item;
      const next = { ...item, [label.side === 'qc' ? 'sendToQc' : 'sendToLab']: false };
      // รายการที่ไม่เหลือฝั่งไหน: ระบุฝั่งชิ้นตัวอย่างเป็นฝั่งที่ยกเลิก ไม่ให้ไหลไปออกเลขฝั่งอื่น
      if (!itemSendsTo(item, other)) next.labelQuantitySides = Array.from({ length: Math.max(1, Math.floor(Number(item.sampleQuantity)) || 1) }, () => label.side);
      return next;
    });
    const saved = await saveLabelChange(petition, {
      items,
      'sampleLabelNumbers.groups': withoutGroupSide(petition, label.key, label.side),
      cancelledLabels: [...(petition.cancelledLabels || []), { key: label.key, side: label.side, labelNo: groupNo, reason, by: actor, at }],
    }, { actor, note: `Production ยกเลิกใบนำส่ง ${label.label_no}: ${reason}`, metadata: { type: 'labelCancelled', labelNo: label.label_no, key: label.key, side: label.side, reason } });
    if (!saved) return fail(res, 409, 'conflict', 'คำขอเปลี่ยนแปลงแล้ว กรุณาลองใหม่');
    res.json({ ok: true, labelNo: label.label_no, status: 'cancelled', cancelledAt: at.toISOString(), labels: labelStatuses(saved.toObject()) });
  } catch (err) {
    fail(res, 400, 'bad_request', err.message);
  }
});

router.post('/petitions/:petitionNo/labels/change-side', async (req, res) => {
  try {
    const toSide = req.body?.toSide;
    if (!['qc', 'lab'].includes(toSide)) return fail(res, 400, 'bad_request', 'toSide ต้องเป็น qc หรือ lab');
    const ctx = await loadLabel(req, res, 'changedBy');
    if (!ctx) return;
    const { petition, label, actor } = ctx;
    if (label.side === toSide) return fail(res, 409, 'same_side', `ใบนำส่ง ${label.label_no} อยู่ฝั่ง ${toSide.toUpperCase()} อยู่แล้ว`);
    const groups = withoutGroupSide(petition, label.key, label.side);
    const group = groups.find((entry) => entry.key === label.key);
    if (group[toSide]) return fail(res, 409, 'side_exists', `Batch นี้มีใบนำส่งฝั่ง ${toSide.toUpperCase()} อยู่แล้ว`);
    const reason = String(req.body?.reason || '').trim();
    const adminOnly = Boolean(petition.adminOnly);
    const year = Number(petition.sampleLabelNumbers.year);
    // ponytail: จองเลขก่อนบันทึก — ถ้าชน (409 conflict) เลขที่จองจะข้าม เหมือนการออกเลขเดิม
    const newNo = formatSampleLabelNo(toSide, await nextSampleLabelSequence(adminOnly ? `${toSide}Admin` : toSide, year), adminOnly);
    group[toSide] = newNo;
    const fromNo = (petition.sampleLabelNumbers.groups || []).find((entry) => entry.key === label.key)?.[label.side];
    const items = (petition.items || []).map((item) => (sampleLabelGroupKey(item) === label.key && itemSendsTo(item, label.side)
      ? { ...item, sendToQc: toSide === 'qc', sendToLab: toSide === 'lab', labelQuantitySides: (item.labelQuantitySides || []).map(() => toSide) }
      : item));
    const routeTargets = (petition.routeTargets || []).length && !petition.routeTargets.includes(toSide) ? [...petition.routeTargets, toSide] : petition.routeTargets;
    const at = new Date();
    const newLabel = `${newNo}/${String(year % 100).padStart(2, '0')}`;
    const saved = await saveLabelChange(petition, {
      items,
      routeTargets,
      'sampleLabelNumbers.groups': groups,
      cancelledLabels: [...(petition.cancelledLabels || []), { key: label.key, side: label.side, labelNo: fromNo, reason: reason || `เปลี่ยนเป็น ${toSide.toUpperCase()}`, by: actor, at, replacedBy: newNo }],
    }, { actor, note: `Production เปลี่ยนใบนำส่ง ${label.label_no} เป็น ${toSide.toUpperCase()} (${newLabel})${reason ? `: ${reason}` : ''}`, metadata: { type: 'labelSideChanged', labelNo: label.label_no, newLabelNo: newLabel, key: label.key, fromSide: label.side, toSide, reason } });
    if (!saved) return fail(res, 409, 'conflict', 'คำขอเปลี่ยนแปลงแล้ว กรุณาลองใหม่');
    res.json({ ok: true, cancelledLabelNo: label.label_no, newLabelNo: newLabel, labels: labelStatuses(saved.toObject()) });
  } catch (err) {
    fail(res, 400, 'bad_request', err.message);
  }
});

// เพิ่มฝั่งที่สองให้ batch เดิม (QC → QC + Lab หรือกลับกัน): ใบเดิมคงอยู่ ออกเลขใหม่ของอีกฝั่ง
// body: { requestNo, labelNo, toSide, quantity: "300 G", reason?, addedBy? }
router.post('/petitions/:petitionNo/labels/add-side', async (req, res) => {
  try {
    const toSide = req.body?.toSide;
    const quantity = String(req.body?.quantity || '').trim();
    if (!['qc', 'lab'].includes(toSide)) return fail(res, 400, 'bad_request', 'toSide ต้องเป็น qc หรือ lab');
    if (!quantity) return fail(res, 400, 'bad_request', 'กรุณาระบุปริมาณของฝั่งที่เพิ่ม');
    const ctx = await loadLabel(req, res, 'addedBy');
    if (!ctx) return;
    const { petition, label, actor } = ctx;
    if (label.side === toSide) return fail(res, 409, 'same_side', `ใบนำส่ง ${label.label_no} อยู่ฝั่ง ${toSide.toUpperCase()} อยู่แล้ว`);
    const groups = (petition.sampleLabelNumbers?.groups || []).map((g) => ({ ...g }));
    const group = groups.find((g) => g.key === label.key);
    if (!group || group[toSide]) return fail(res, 409, 'side_exists', `Batch นี้มีใบนำส่งฝั่ง ${toSide.toUpperCase()} อยู่แล้ว`);
    const adminOnly = Boolean(petition.adminOnly);
    const year = Number(petition.sampleLabelNumbers.year);
    const newNo = formatSampleLabelNo(toSide, await nextSampleLabelSequence(adminOnly ? `${toSide}Admin` : toSide, year), adminOnly);
    group[toSide] = newNo;
    // ชิ้นเดิมทั้งหมดเป็นของฝั่งเดิม + ต่อท้ายหนึ่งชิ้นของฝั่งใหม่
    const items = (petition.items || []).map((item) => {
      if (sampleLabelGroupKey(item) !== label.key || !itemSendsTo(item, label.side)) return item;
      const qtys = item.labelQuantities?.length ? item.labelQuantities : [item.labelQuantity].filter(Boolean);
      const sides = item.labelQuantitySides?.length === qtys.length ? item.labelQuantitySides : qtys.map(() => label.side);
      const labelQuantities = [...qtys, quantity];
      // sampleQuantity = จำนวนป้าย; ต้องครอบชิ้นใหม่ไม่งั้นฝั่งใหม่ไม่ถูกนับ
      return { ...item, sendToQc: true, sendToLab: true, sampleQuantity: Math.max(labelQuantities.length, Math.floor(Number(item.sampleQuantity)) || 1), labelQuantities, labelQuantity: labelQuantities.join(', '), labelQuantitySides: [...sides, toSide] };
    });
    const routeTargets = (petition.routeTargets || []).length && !petition.routeTargets.includes(toSide) ? [...petition.routeTargets, toSide] : petition.routeTargets;
    const reason = String(req.body?.reason || '').trim();
    const newLabel = `${newNo}/${String(year % 100).padStart(2, '0')}`;
    const saved = await saveLabelChange(petition, { items, routeTargets, 'sampleLabelNumbers.groups': groups },
      { actor, note: `Production เพิ่มใบนำส่ง ${toSide.toUpperCase()} ${newLabel} ให้ Batch ของ ${label.label_no}${reason ? `: ${reason}` : ''}`, metadata: { type: 'labelSideAdded', labelNo: label.label_no, newLabelNo: newLabel, key: label.key, toSide, quantity, reason } });
    if (!saved) return fail(res, 409, 'conflict', 'คำขอเปลี่ยนแปลงแล้ว กรุณาลองใหม่');
    res.json({ ok: true, labelNo: label.label_no, newLabelNo: newLabel, labels: labelStatuses(saved.toObject()) });
  } catch (err) {
    fail(res, 400, 'bad_request', err.message);
  }
});

const FIELDS = { sendDate: 'วันส่ง', quantity: 'ปริมาณ', remark: 'หมายเหตุ', collectDate: 'วันเก็บตัวอย่าง', productionDate: 'วันผลิต', unit: 'หน่วย', samplePart: 'ส่วนตัวอย่าง', batchNo: 'Batch' };
const EDITABLE = ['requestNo', 'labelNo', 'updatedBy', ...Object.keys(FIELDS)];
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v);
router.post('/petitions/:petitionNo/labels/update', async (req, res) => {
  try {
    const extra = Object.keys(req.body || {}).filter((key) => !EDITABLE.includes(key));
    if (extra.length) return fail(res, 400, 'field_not_editable', `แก้ไขไม่ได้: ${extra.join(', ')}`);
    const body = Object.fromEntries(Object.keys(FIELDS).filter((k) => req.body[k] !== undefined).map((k) => [k, String(req.body[k] ?? '').trim()]));
    if (!Object.keys(body).length) return fail(res, 400, 'bad_request', 'ไม่มีข้อมูลที่จะแก้ไข');
    const { sendDate, quantity, remark, collectDate, productionDate, unit, samplePart, batchNo } = body;
    for (const k of ['sendDate', 'collectDate', 'productionDate']) {
      if (body[k] !== undefined && body[k] !== '' && !isDate(body[k])) return fail(res, 400, 'bad_request', `${FIELDS[k]}ต้องเป็น YYYY-MM-DD`);
    }
    if (unit !== undefined && !['G', 'CC'].includes(unit.toUpperCase())) return fail(res, 400, 'bad_request', 'หน่วยต้องเป็น G หรือ CC');
    if (batchNo === '') return fail(res, 400, 'bad_request', 'Batch ห้ามว่าง');
    const ctx = await loadLabel(req, res, 'updatedBy');
    if (!ctx) return;
    const { petition, label, actor } = ctx;
    const changes = Object.entries(body).map(([k, v]) => `${FIELDS[k]} ${v || '-'}`);
    const inLabel = (item) => sampleLabelGroupKey(item) === label.key && itemSendsTo(item, label.side);
    // Batch/ส่วนตัวอย่างเป็นส่วนของ key ใบนำส่ง: เปลี่ยนได้เมื่อทุกรายการของ key อยู่ในใบนี้ แล้วย้าย key ทุกที่ให้เลขใบเดิมคงอยู่
    let newKey = null;
    if (batchNo !== undefined || samplePart !== undefined) {
      const sample = (petition.items || []).find(inLabel) || {};
      newKey = sampleLabelGroupKey({ ...sample, batchNo: batchNo ?? sample.batchNo, part: samplePart !== undefined ? samplePart : sample.part });
      if (newKey === label.key) newKey = null;
      else if ((petition.items || []).some((item) => sampleLabelGroupKey(item) === label.key && !inLabel(item))) {
        return fail(res, 409, 'label_shared', `ใบนำส่ง ${label.label_no} ใช้ Batch/ส่วนตัวอย่างร่วมกับใบอื่น แก้ Batch/ส่วนตัวอย่างไม่ได้ (ยกเลิกแล้วสร้างใหม่แทน)`);
      } else if ((petition.sampleLabelNumbers?.groups || []).some((g) => g.key === newKey) || (petition.items || []).some((item) => sampleLabelGroupKey(item) === newKey)) {
        return fail(res, 409, 'label_key_exists', `Batch/ส่วนตัวอย่างใหม่ซ้ำกับรายการอื่นในคำขอนี้`);
      }
    }
    const items = (petition.items || []).map((item) => {
      if (!inLabel(item)) return item;
      const next = { ...item };
      if (sendDate !== undefined) next.labelSampledDate = sendDate;
      if (collectDate !== undefined) next.collectDate = collectDate || undefined;
      if (productionDate !== undefined) next.productionDate = productionDate || null;
      if (batchNo !== undefined) next.batchNo = batchNo;
      if (samplePart !== undefined) next.part = samplePart.replace(/\s+/g, ' ') || undefined;
      // หน่วยไม่มี field แยก — อยู่ท้ายปริมาณบนป้าย (เช่น "100 G")
      if (unit !== undefined && quantity === undefined) {
        const sides = item.labelQuantitySides || [];
        next.labelQuantities = (item.labelQuantities || []).map((q, i) => (!sides.length || sides[i] === label.side ? String(q).replace(/\s*[A-Za-z]+\s*$/, '') + ` ${unit.toUpperCase()}` : q));
        next.labelQuantity = next.labelQuantities.join(', ');
      }
      // ponytail: ปริมาณใช้กับทุกชิ้นของรายการในใบนั้น — ถ้ารายการเดียวมีหลายชิ้นต่างปริมาณ ค่อยรับเป็นรายชิ้น
      if (quantity !== undefined) {
        const q = quantity;
        const sides = item.labelQuantitySides || [];
        next.labelQuantities = (item.labelQuantities?.length ? item.labelQuantities : [q]).map((old, i) => (!sides.length || sides[i] === label.side ? q : old));
        next.labelQuantity = next.labelQuantities.join(', ');
      }
      if (remark !== undefined) next.note = replaceProductionNote(item.note, remark);
      return next;
    });
    const update = { items };
    if (newKey) {
      const rekey = (list) => (list ? list.map((e) => (e.key === label.key ? { ...e, key: newKey } : e)) : list);
      update['sampleLabelNumbers.groups'] = rekey(petition.sampleLabelNumbers?.groups || []);
      for (const f of ['labelReceipts', 'cancelledLabels', 'labelDeliveries']) if (petition[f]) update[f] = rekey(petition[f]);
    }
    const saved = await saveLabelChange(petition, update, { actor, note: `Production แก้ใบนำส่ง ${label.label_no}: ${changes.join(', ')}`, metadata: { type: 'labelUpdated', labelNo: label.label_no, key: label.key, ...(newKey ? { newKey } : {}), side: label.side, fields: Object.keys(body), ...body } });
    if (!saved) return fail(res, 409, 'conflict', 'คำขอเปลี่ยนแปลงแล้ว กรุณาลองใหม่');
    res.json({ ok: true, labelNo: label.label_no, labels: labelStatuses(saved.toObject()) });
  } catch (err) {
    fail(res, 400, 'bad_request', err.message);
  }
});

module.exports = router;
