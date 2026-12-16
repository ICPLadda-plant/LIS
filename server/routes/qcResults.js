const express = require("express");
const router = express.Router();

function flattenLegacyDottedValues(values = {}) {
  const flattened = {};
  const visit = (key, value) => {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const entries = Object.entries(value);
      if (entries.length > 0) {
        entries.forEach(([nestedKey, nestedValue]) => visit(`${key}.${nestedKey}`, nestedValue));
        return;
      }
    }
    flattened[key] = value;
  };
  Object.entries(values || {}).forEach(([key, value]) => visit(key, value));
  return flattened;
}
const mongoose = require('mongoose');
const QCTestResult = require("../models/QCTestResult");
const DailyCalibrationClear = require("../models/DailyCalibrationClear");
const { CLEARABLE_LABELS, SUBSTANCE_ONLY, drugKey, substanceNameKey, pickDailyCalibration } = require("../lib/dailyCalibration");
const Parameter = require("../models/Parameter");
const Petition = require("../models/Petition");
const { scheduleOrUnlockPhase2 } = require("../lib/phaseAdvance");
const PetitionAuditLog = require('../models/PetitionAuditLog');
const { recordQcHandler } = require('../lib/qcHandlers');
const { qcResultAuditEvent, qcResultNote } = require('../lib/auditEvents');
const { pendingAdditionalSamples, requiredSampleRoundId } = require('../lib/additionalSamples');
const { currentUser, canTestSide } = require('./additionalSamples');
const { normalizeRoles } = require('../lib/roles');
const { canWriteLabResult } = require('../lib/resultWriteAccess');
const { notifyPetitionEvent } = require('../lib/lineNotify');
const { serializePetitionWrite } = require('../lib/petitionWriteQueue');
const { sampleIdentityKey } = require('../lib/sampleIdentity');
const {
  SG_TEMP_LABEL,
  isLabAwaitingSgConfirmation,
  isSgParameter,
  itemNeedsSgConfirmation,
  readSgReading,
  sgPairedLabItems,
  sgReadingError,
} = require('../lib/sgConfirmation');

// ยืนยันค่า ถพ. แยกรายการ — ผูกเฉพาะคู่ QC-only ↔ Lab-only ของตัวอย่างเดียวกัน (ไม่รวมรายการบน/ล่างในใบเดียวกัน)
// แถวซ้ำที่ซ่อน (ชื่อ+batch+ส่วน+labelGroup เดียวกัน) ยังได้ค่าเดียวกัน
const sgRowKey = (item) => [item.sampleName ?? item.commonName ?? '', sampleIdentityKey(item)]
  .map((v) => String(v).trim().toUpperCase()).join('|');
function sgConfirmTargets(item, items) {
  const source = items.find((other) => other !== item && sgPairedLabItems(other, items).includes(item));
  const anchors = [item, ...(source ? [source] : []), ...sgPairedLabItems(item, items)];
  const keys = new Set(anchors.map(sgRowKey));
  return [...new Set([...anchors, ...items.filter((other) => keys.has(sgRowKey(other)))])];
}
const {
  computeAbnormalFlags,
  ensureRequestedIdsPresent,
  getEntryValuesJS,
} = require('../lib/abnormalFlags');

async function resultRoundContext(req, res, parameter) {
  const petition = await Petition.findById(req.body.petitionId).lean();
  if (!petition || !parameter) {
    res.status(404).json({ error: 'ไม่พบคำขอหรือหัวข้อทดสอบ' });
    return null;
  }
  const side = parameter.scope === 'lab' ? 'lab' : 'qc';
  const item = petition.items?.find(candidate => candidate.seq === req.body.itemSeq);
  if (!Number.isInteger(req.body.itemSeq) || !item) {
    res.status(400).json({ error: 'ไม่พบรายการตัวอย่างในคำขอนี้' });
    return null;
  }
  const user = await currentUser(req);
  if (!user) {
    res.status(401).json({ error: 'ไม่มีสิทธิ์บันทึกผลให้ฝ่ายนี้' });
    return null;
  }
  const allowed = side === 'lab' ? canWriteLabResult(user, petition, item, req.body.groupKey) : canTestSide(user, petition, side);
  if (!allowed) {
    res.status(403).json({ error: 'ไม่มีสิทธิ์บันทึกผลให้ฝ่ายนี้' });
    return null;
  }
  const sampleRoundId = requiredSampleRoundId(petition, side, req.body.itemSeq);
  // ผล Lab ที่บันทึกแล้วเป็นโหมดดูอย่างเดียว — แก้ได้เฉพาะหลังกด "แก้ไข" (มี labEditSession);
  // หลังออกผลแล้วมีแต่หัวหน้า Lab ที่เปิด labEditSession ได้ (ดู lab-result-action)
  const completedSlip = side === 'lab' && (petition.labCompletedSlips || []).some((slip) => (slip.itemSeqs || []).map(Number).includes(Number(item.seq)));
  const editCoversItem = side === 'lab' && petition.labEditSession && (!petition.labEditSession.itemSeqs?.length || petition.labEditSession.itemSeqs.map(Number).includes(Number(item.seq)));
  if (side === 'lab' && !editCoversItem && (petition.labApprovedAt || petition.labCompletedAt || completedSlip)) {
    res.status(409).json({ error: 'ผล Lab บันทึกแล้ว กรุณากด "แก้ไข" และระบุเหตุผลก่อนแก้ค่า' });
    return null;
  }
  if (pendingAdditionalSamples(petition, side).length || String(req.body.sampleRoundId || '') !== sampleRoundId) {
    res.status(409).json({ error: 'รอบตัวอย่างเปลี่ยนแปลงหรือยังไม่ได้รับ กรุณาโหลดคำขอใหม่' });
    return null;
  }
  if (petition.additionalSampleRequests?.length) {
    const sideIsClosed = side === 'qc'
      ? Boolean(petition.qcCompletedAt)
      : false;
    if (['approved', 'rejected'].includes(petition.status) || sideIsClosed) {
      res.status(409).json({ error: 'ฝ่ายนี้ยืนยันผลแล้ว ไม่สามารถแก้ผลตรวจได้' });
      return null;
    }
  }
  const round = petition.additionalSampleRequests?.find(entry => String(entry._id) === sampleRoundId);
  if (sampleRoundId && req.body.phase === 2 && round?.currentPhase !== 2) {
    res.status(409).json({ error: 'ตัวอย่างรอบนี้ยังไม่เปิด Phase 2 กรุณารอเงื่อนไขของรอบใหม่' });
    return null;
  }
  // ใบหลัก (ไม่มี sampleRoundId): Phase 2 เปิดเมื่อ currentPhase=2 หรือ timer ครบแล้ว
  // (lazy advance ยังไม่ทำงานจนกว่าจะมีคนเปิดใบ) — ไม่งั้นกันไว้ฝั่งหน้าเว็บอย่างเดียว
  if (!sampleRoundId && req.body.phase === 2) {
    const dueElapsed = petition.phase2DueAt && new Date(petition.phase2DueAt) <= new Date();
    if ((petition.currentPhase ?? 1) !== 2 && !dueElapsed) {
      res.status(409).json({ error: 'คำขอนี้ยังไม่เปิด Phase 2 กรุณารอเงื่อนไขตรวจซ้ำ' });
      return null;
    }
  }
  const allowedRoundIds = new Set(['', ...(petition.additionalSampleRequests || []).filter(round => round.side === side && round.status === 'received' && round.items.some(item => item.itemSeq === Number(req.body.itemSeq))).map(round => String(round._id))]);
  return { sampleRoundId, allowedRoundIds, user };
}

// ค่า ถพ. ถูกแก้หลัง QC กดยืนยันแล้ว → บันทึก audit (ค่าใหม่ไหลไป Lab เองเพราะ Lab อ่านจากผล QC)
function logSgEditAfterConfirm({ petition, parameter, itemSeq, fieldLabel, before, after, actor, sampleName }) {
  if (!petition || !isSgParameter(parameter)) return;
  const label = String(fieldLabel || '');
  const isSgField = label === SG_TEMP_LABEL || (parameter.valueFields || []).some((field) => label === field.label || label.startsWith(`${field.label}::`));
  if (!isSgField || label.endsWith('__source')) return;
  const item = (petition.items || []).find((it) => it.seq === Number(itemSeq));
  if (!item?.sgConfirmedAt) return;
  if (String(before ?? '') === String(after ?? '')) return;
  if (!mongoose.Types.ObjectId.isValid(String(petition._id))) return;
  PetitionAuditLog.create({
    petitionId: petition._id,
    petitionNo: petition.petitionNo,
    event: 'updated',
    actor: actor || 'system',
    note: `แก้ไขค่า ถพ. หลังยืนยัน${sampleName ? ` (${sampleName})` : ''}: ${label} ${before ?? '-'} → ${after ?? '-'}`,
    metadata: { kind: 'sgEditedAfterConfirm', itemSeq: Number(itemSeq), batchNo: item.batchNo, fieldLabel: label, before, after },
  }).catch((err) => console.error('[audit-log] sg edit write failed:', err.message));
}

// GET /api/qc-results/testers?petitionIds=id1,id2,...
// Returns a map of petitionId → unique tester names (from enteredBy/updatedBy)
function isItemInFinalSet(petition, itemSeq) {
  return (petition?.finalResultSets || []).some((set) => (set.itemSeqs || []).some((seq) => Number(seq) === Number(itemSeq)));
}

router.get("/testers", async (req, res) => {
  try {
    const raw = String(req.query.petitionIds || "").trim();
    if (!raw) return res.json({});
    const ids = raw.split(",").map((s) => s.trim()).filter(Boolean);
    if (ids.length === 0) return res.json({});

    let docs = await QCTestResult.find(
      { petitionId: { $in: ids } },
      { petitionId: 1, parameterId: 1, enteredBy: 1, updatedBy: 1 }
    ).lean();

    // ?scope=lab → เฉพาะผลของ parameter ฝั่ง Lab และแสดงคนบันทึกผล (enteredBy)
    // เพื่อไม่ให้ชื่อ QC หรือแอดมินที่เปิดดู/แก้ภายหลังปนในหน้าอนุมัติผล Lab
    const labOnly = req.query.scope === "lab";
    if (labOnly) {
      const paramIds = [...new Set(docs.map((d) => d.parameterId).filter((id) => mongoose.isValidObjectId(id)))];
      const labParams = await Parameter.find({ _id: { $in: paramIds }, scope: "lab" }, { _id: 1 }).lean();
      const labSet = new Set(labParams.map((p) => String(p._id)));
      docs = docs.filter((d) => labSet.has(String(d.parameterId)));
    }

    const map = {};
    for (const id of ids) map[id] = [];
    const seen = {};
    for (const id of ids) seen[id] = new Set();

    // Show only the current owner (= latest editor) of each doc.
    // Matches what the detail page displays per field, so list ↔ detail are consistent.
    for (const d of docs) {
      const pid = d.petitionId;
      const name = labOnly
        ? d.enteredBy?.name || d.updatedBy?.name
        : d.updatedBy?.name || d.enteredBy?.name;
      if (name && !seen[pid].has(name)) {
        seen[pid].add(name);
        map[pid].push(name);
      }
    }
    res.json(map);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/qc-results/progress?petitionIds=id1,id2,...
// Returns map of petitionId → [{ itemSeq, parameterId, filledLabels }] so the
// client can compute filled vs. required totals (denominator needs Parameter
// metadata that the QCTestResult collection doesn't carry).
router.get("/progress", async (req, res) => {
  try {
    const raw = String(req.query.petitionIds || "").trim();
    if (!raw) return res.json({});
    const ids = raw.split(",").map((s) => s.trim()).filter(Boolean);
    if (ids.length === 0) return res.json({});

    const docs = await QCTestResult.find(
      { petitionId: { $in: ids } },
      { petitionId: 1, itemSeq: 1, parameterId: 1, values: 1, entries: 1 }
    ).lean();

    const paramIds = Array.from(new Set(docs.map((d) => String(d.parameterId))));
    const params = paramIds.length
      ? await Parameter.find({ _id: { $in: paramIds } }, { valueFields: 1, multiEntry: 1 }).lean()
      : [];
    const paramById = new Map(params.map((p) => [String(p._id), p]));

    const map = {};
    for (const id of ids) map[id] = [];
    for (const d of docs) {
      const param = paramById.get(String(d.parameterId)) || {};
      const labels = new Set();
      for (const values of getEntryValuesJS(d, param)) {
        for (const [k, v] of Object.entries(values)) {
          // a field counts as filled if any entry/element carries a non-empty value
          if (Array.isArray(v)) {
            if (v.some((x) => x != null && String(x).trim() !== "")) labels.add(k);
          } else if (v != null && String(v).trim() !== "") {
            labels.add(k);
          }
        }
      }
      const bucket = map[d.petitionId];
      if (bucket) {
        bucket.push({
          itemSeq: d.itemSeq,
          parameterId: String(d.parameterId),
          filledLabels: Array.from(labels),
        });
      }
    }
    res.json(map);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/qc-results/abnormal-flags?petitionIds=id1,id2,...
// Returns map of petitionId → boolean (true if any field in any result is abnormal).
router.get("/abnormal-flags", async (req, res) => {
  try {
    const includeRestricted = String(req.query.includeRestricted || "").trim() === "1";
    const raw = String(req.query.petitionIds || "").trim();
    if (!raw) return res.json({});
    const ids = raw.split(",").map((s) => s.trim()).filter(Boolean);
    if (ids.length === 0) return res.json({});

    const docs = await QCTestResult.find(
      { petitionId: { $in: ids } },
      { petitionId: 1, parameterId: 1, itemSeq: 1, commonName: 1, values: 1, entries: 1 }
    ).lean();
    const paramIds = Array.from(new Set(docs.map((d) => String(d.parameterId))));
    const params = paramIds.length
      ? await Parameter.find({ _id: { $in: paramIds } }, { valueFields: 1, multiEntry: 1 }).lean()
      : [];
    const petitions = await Petition.find({ _id: { $in: ids } }, { dept: 1, items: 1 }).lean();

    const map = ensureRequestedIdsPresent(
      computeAbnormalFlags({ docs, params, petitions, includeRestricted }),
      ids,
    );
    res.json(map);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/qc-results/last-values?commonName=&parameterId=&excludePetitionId=
// คืนผลตรวจล่าสุดก่อนหน้าของ common name + parameter เดียวกัน (ไม่รวม petition ปัจจุบัน)
router.get("/last-values", async (req, res) => {
  try {
    const commonName = String(req.query.commonName || "").trim();
    const parameterId = String(req.query.parameterId || "").trim();
    const excludePetitionId = String(req.query.excludePetitionId || "").trim();
    if (!commonName || !parameterId) return res.json({});

    const filter = { commonName, parameterId };
    if (excludePetitionId) filter.petitionId = { $ne: excludePetitionId };

    const doc = await QCTestResult.findOne(filter)
      .sort({ enteredAt: -1, updatedAt: -1 })
      .lean();

    if (!doc) return res.json({});
    res.json({ petitionNo: doc.petitionNo, enteredAt: doc.enteredAt, values: doc.values || {} });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// น้ำหนัก Std PACLOBUTRAZOL ล่าสุด — ใช้ต่อจนกว่าจะเบิก Std PACLOBUTRAZOL ขวดใหม่
router.get("/paclobutrazol-std-weights", async (req, res) => {
  try {
    const STD1 = "PBZ Std 1 wt/mg";
    const STD2 = "PBZ Std 2 wt/mg";
    const commonName = String(req.query.commonName || "").trim();
    const excludePetitionId = String(req.query.excludePetitionId || "").trim();
    const excludeItemSeq = Number(req.query.excludeItemSeq);
    const filter = { $or: [{ [`values.${STD1}`]: { $nin: [null, ""] } }, { [`values.${STD2}`]: { $nin: [null, ""] } }] };
    if (mongoose.isValidObjectId(excludePetitionId)) filter.petitionId = { $ne: excludePetitionId };
    const StockUnit = require("../models/StockUnit");
    const lastWithdraw = await StockUnit.findOne({ itemName: /paclobutrazol/i, withdrawnDate: { $ne: null } })
      .sort({ withdrawnDate: -1 }).select("withdrawnDate purity").lean();
    // % Std = purity ของขวด Std PACLOBUTRAZOL ที่เบิกใช้อยู่
    const purity = String(lastWithdraw?.purity ?? "").replace(/%/g, "").trim();
    const doc = await QCTestResult.findOne(filter).sort({ updatedAt: -1, enteredAt: -1 }).lean();
    // Peak area / Internal std ของ Std 1/2: ใช้ค่าที่กรอกไว้แล้วในวันเดียวกัน (เวลาไทย) — ครั้งแรกของวันต้องกรอกเอง
    const IS_KEYS = ["Std 1", "Std 2"].flatMap((row) => ["Peak area 1", "Internal std 1", "Peak area 2", "Internal std 2"].map((col) => `PBZ ${row} ${col}`));
    const bkkNow = new Date(Date.now() + 7 * 3600 * 1000);
    const dayStart = new Date(Date.UTC(bkkNow.getUTCFullYear(), bkkNow.getUTCMonth(), bkkNow.getUTCDate()) - 7 * 3600 * 1000);
    // รวมคำร้องเดียวกันด้วย (ใบนำส่งคนละใบในคำร้องเดียวกันใช้ Std วันเดียวกัน)
    const isFilter = { updatedAt: { $gte: dayStart }, $or: IS_KEYS.map((k) => ({ [`values.${k}`]: { $nin: [null, ""] } })) };
    // ผลเก่าบางรายการไม่มี commonName; รับไว้ด้วย แต่กันเฉพาะรายการปัจจุบัน ไม่กันทั้งใบคำขอ
    if (commonName) isFilter.$and = [{ $or: [{ commonName }, { commonName: "" }, { commonName: { $exists: false } }] }];
    if (mongoose.isValidObjectId(excludePetitionId) && Number.isFinite(excludeItemSeq)) {
      isFilter.$nor = [{ petitionId: excludePetitionId, itemSeq: excludeItemSeq }];
    }
    let isDocs = await QCTestResult.find(isFilter).sort({ updatedAt: -1 }).select("values commonName petitionId itemSeq").limit(50).lean();
    if (commonName) {
      // ผลฝั่ง Lab มักไม่ได้บันทึก commonName → ดึงจากรายการในคำร้องแทน
      const ids = [...new Set(isDocs.filter((d) => !d.commonName && d.petitionId).map((d) => String(d.petitionId)))].filter((id) => mongoose.isValidObjectId(id));
      const petitions = ids.length ? await Petition.find({ _id: { $in: ids } }).select("items.seq items.commonName").lean() : [];
      const names = new Map(petitions.flatMap((p) => (p.items || []).map((i) => [`${p._id}:${i.seq}`, i.commonName])));
      isDocs = isDocs.filter((d) => (d.commonName || names.get(`${d.petitionId}:${d.itemSeq}`)) === commonName);
    }
    // เลือกค่าล่าสุดของวันนี้แยกทีละช่อง
    const internalStd = {};
    for (const k of IS_KEYS) {
      const hit = isDocs.find((d) => String(d.values?.[k] ?? ""));
      if (hit) internalStd[k] = String(hit.values[k]);
    }
    const extra = internalStd && Object.keys(internalStd).length ? { internalStd } : {};
    if (!doc) return res.json({ ...(purity ? { stdPct: purity } : {}), ...extra });
    const enteredAt = doc.updatedAt || doc.enteredAt;
    if (lastWithdraw?.withdrawnDate && enteredAt && new Date(lastWithdraw.withdrawnDate) > new Date(enteredAt)) return res.json({ ...(purity ? { stdPct: purity } : {}), ...extra });
    res.json({ std1: String(doc.values?.[STD1] ?? ""), std2: String(doc.values?.[STD2] ?? ""), stdPct: purity || String(doc.values?.["PBZ %Std"] ?? ""), petitionNo: doc.petitionNo, enteredAt, ...extra });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/qc-results/daily-calibration
const CALIB_BASE_LABELS = ["ค่า correlation coefficient ( r ) ที่ได้", "mid-level standard conc. (mg/ml)", "ccs conc. (mg/ml)", "area inj.1", "area inj.2", "area inj.3", "control sample", "control ช่วงต่ำสุด", "control ช่วงสูงสุด"];
const isCalibLabel = (label) => CALIB_BASE_LABELS.includes(String(label).split("::", 1)[0].trim().toLowerCase());
const bkkDayStart = () => {
  const bkkNow = new Date(Date.now() + 7 * 3600 * 1000);
  return new Date(Date.UTC(bkkNow.getUTCFullYear(), bkkNow.getUTCMonth(), bkkNow.getUTCDate()) - 7 * 3600 * 1000);
};
// ค่าประจำวันที่กรอก/เติมก่อนวันนี้ (เวลาไทย) ถือว่าเก่า; ผลเก่าที่ไม่มี stamp ใช้เวลา enteredAt แทน
const isStaleCalib = (doc, label, dayStart) => {
  const stamp = (doc.calibStamps || []).find((s) => s.label === label);
  const at = stamp?.at ?? doc.enteredAt;
  return !at || new Date(at) < dayStart;
};
// ค่าประจำวัน (r / Mid-level / CCS Conc. / Area Inj / Control Sample / เลขที่ Standard) ของ "วันนี้" (เวลาไทย) เท่านั้น
// = ค่าล่าสุดที่คนกรอกวันนี้และยังไม่ถูกกดล้าง (server/lib/dailyCalibration.js) — ไม่มีค่าวันนี้ = ว่าง ให้กรอกเอง
// คืน { [label]: { any, bySubstance: { [สาร]: ค่า } } }
router.get("/daily-calibration", async (req, res) => {
  try {
    const dayStart = bkkDayStart();
    // ผลที่มีค่าประจำวันที่กรอกวันนี้ (stamp ของช่อง หรือผลเก่าที่ไม่มี stamp ใช้ enteredAt)
    const docs = await QCTestResult.find({ $or: [{ "calibStamps.at": { $gte: dayStart } }, { enteredAt: { $gte: dayStart } }] })
      .sort({ updatedAt: -1 }).select("values commonName petitionId itemSeq enteredAt updatedAt calibStamps").limit(500).lean();
    // ผลฝั่ง Lab มักไม่ได้บันทึก commonName → ดึงจากรายการในคำร้องแทน
    const missingIds = [...new Set(docs.filter((d) => !d.commonName && d.petitionId).map((d) => String(d.petitionId)))]
      .filter((id) => mongoose.Types.ObjectId.isValid(id));
    if (missingIds.length) {
      const petitions = await Petition.find({ _id: { $in: missingIds } }).select("items.seq items.commonName").lean();
      const names = new Map(petitions.flatMap((p) => (p.items || []).map((i) => [`${p._id}:${i.seq}`, i.commonName])));
      for (const d of docs) if (!d.commonName) d.commonName = names.get(`${d.petitionId}:${d.itemSeq}`) || "";
    }
    for (const d of docs) d.values = flattenLegacyDottedValues(d.values) || {};
    const clears = await DailyCalibrationClear.find({ clearedAt: { $gte: dayStart } }).lean();
    res.json(pickDailyCalibration(docs, clears));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/qc-results/daily-calibration/clear  { entries: [{ key, value }], commonName, petitionId, itemSeq }
// บันทึกว่าค่าประจำวันที่กด "ล้างค่า" ใช้ครั้งนั้นพอ — ทุกเครื่อง/ผู้ใช้จะไม่ได้ค่านี้มาเติมอีก
router.post("/daily-calibration/clear", async (req, res) => {
  try {
    const user = await currentUser(req);
    if (!user) return res.status(401).json({ error: 'กรุณาเข้าสู่ระบบ' });
    if (!canTestSide(user, {}, 'qc')) return res.status(403).json({ error: 'ไม่มีสิทธิ์บันทึกผลให้ฝ่ายนี้' });
    const entries = Array.isArray(req.body?.entries) ? req.body.entries.slice(0, 50) : [];
    const commonName = String(req.body?.commonName || "");
    const now = new Date();
    const docs = [];
    for (const entry of entries) {
      const value = String(entry?.value ?? "").trim();
      const key = String(entry?.key ?? "");
      const [base, substance = ""] = key.split("::");
      const label = CLEARABLE_LABELS.find((l) => l.toLowerCase() === base.trim().toLowerCase());
      if (!label || !value) continue;
      const isArea = SUBSTANCE_ONLY.includes(label);
      const sub = substance.trim() ? substanceNameKey(substance.trim(), commonName) : (isArea ? drugKey(commonName) : "");
      // ค่ารวม (r / Mid-level / CCS) ล้างทั้งค่ารวมและค่าของสาร (ถ้ามี) เพราะเติมได้ทั้งสองทาง
      const subs = isArea ? [sub] : [...new Set(["", sub])];
      for (const s of subs) {
        if (isArea && !s) continue;
        docs.push({ label, substance: s, value, clearedAt: now, clearedBy: user?.name || user?.email || "", petitionId: String(req.body?.petitionId || ""), itemSeq: Number(req.body?.itemSeq) || undefined });
      }
    }
    if (!docs.length) return res.status(400).json({ error: "ไม่มีค่าที่ล้างได้" });
    await DailyCalibrationClear.insertMany(docs);
    res.json({ cleared: docs.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/qc-results/by-petitions?petitionIds=a,b&parameterIds=x,y
// ผลแบบย่อของหลายคำร้อง (เฉพาะ parameter ที่ขอ) — หน้า /petition ใช้อ่านค่า ถพ. ต่อ batch
router.get("/by-petitions", async (req, res) => {
  try {
    const split = (v) => String(v || "").split(",").map((s) => s.trim()).filter(Boolean).slice(0, 500);
    const petitionIds = split(req.query.petitionIds);
    const parameterIds = split(req.query.parameterIds);
    if (!petitionIds.length || !parameterIds.length) return res.json([]);
    const docs = await QCTestResult.find(
      { petitionId: { $in: petitionIds }, parameterId: { $in: parameterIds } },
      { petitionId: 1, itemSeq: 1, parameterId: 1, values: 1, entries: 1 },
    ).lean();
    res.json(docs.map((doc) => ({ ...doc, values: flattenLegacyDottedValues(doc.values) })));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/qc-results/:petitionId
router.get("/:petitionId", async (req, res) => {
  try {
    const results = await QCTestResult.find({ petitionId: req.params.petitionId }).lean();
    const petition = await Petition.findById(req.params.petitionId).select("status").lean().catch(() => null);
    const open = petition && !["approved", "rejected"].includes(petition.status);
    const dayStart = bkkDayStart();
    // คำร้องที่ยังไม่ปิด: ซ่อนค่าประจำวันที่เป็นของวันก่อน ๆ เพื่อให้หน้าเว็บเติมค่าของวันนี้แทน (หรือเว้นว่างให้กรอก)
    const freshValues = (result) => {
      const values = flattenLegacyDottedValues(result.values) || {};
      if (!open) return values;
      for (const key of Object.keys(values)) if (isCalibLabel(key) && isStaleCalib(result, key, dayStart)) delete values[key];
      return values;
    };
    res.json(results.map((result) => ({
      ...result,
      values: freshValues(result),
      valuesPhase2: flattenLegacyDottedValues(result.valuesPhase2),
    })));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PUT /api/qc-results — upsert a single field value
router.put("/", serializePetitionWrite(async (req, res) => {
  try {
    const {
      petitionId, petitionNo,
      itemSeq, sampleId, sampleName, commonName,
      parameterId, parameterName,
      fieldLabel, value, entryIndex,
      expectedValue,
      overrideReason,
      phase, // 1 = Phase 1 (default), 2 = Phase 2 (after)
      autoFilled, // true = หน้าเว็บเติมค่าประจำวัน/เลขที่ Standard ให้เอง ไม่ใช่คนกรอก
    } = req.body;

    if (!petitionId || itemSeq == null || !parameterId || !fieldLabel) {
      return res.status(400).json({ error: "petitionId, itemSeq, parameterId, fieldLabel are required" });
    }

    // sanity ceiling — entries are "unlimited" in practice but guard against runaway padding
    if (entryIndex != null && (!Number.isInteger(entryIndex) || entryIndex < 0 || entryIndex > 1000)) {
      return res.status(400).json({ error: "entryIndex อยู่นอกช่วงที่อนุญาต (0–1000)" });
    }

    // Reject saves for reference fields — their value is computed, not entered
    const paramForCheck = await Parameter.findById(parameterId).lean();
    const petitionForEdit = await Petition.findById(petitionId).lean();
    const existingUser = await currentUser(req);
    const roles = normalizeRoles(existingUser);
    // หัวหน้า Lab ที่เปิดแก้ไขผล Lab (labEditSession) แก้ได้แม้คำร้องปิดแล้ว — เหตุผล/log อยู่ที่ lab-result-action
    const labHeadEditing = paramForCheck?.scope === 'lab' && Boolean(petitionForEdit?.labEditSession) && (roles.includes('lab-head') || roles.includes('admin'));
    // ชุดใบนำส่งที่ออก Final Result แล้ว = ปิดเฉพาะรายการในชุดนั้น (แก้ได้เฉพาะ QC Head + เหตุผล เหมือนคำร้องที่ปิด)
    const isClosed = (['approved', 'rejected'].includes(petitionForEdit?.status) || isItemInFinalSet(petitionForEdit, itemSeq)) && !labHeadEditing;
    if (isClosed) {
      if (!roles.includes('qc-head') && !roles.includes('admin')) {
        return res.status(403).json({ error: 'แก้ไขผลที่ปิดงานแล้วได้เฉพาะ QC Head' });
      }
      if (!String(overrideReason || '').trim()) {
        return res.status(400).json({ error: 'กรุณาระบุเหตุผลการแก้ไขผล' });
      }
    }
    const roundContext = await resultRoundContext(req, res, paramForCheck);
    if (!roundContext) return;
    const enteredBy = Object.fromEntries(Object.entries({ name: roundContext.user.name || roundContext.user.email, email: roundContext.user.email, employeeId: roundContext.user.employeeId }).filter(([, value]) => value != null));
    const fieldDef = paramForCheck?.valueFields?.find((f) => f.label === fieldLabel);
    if (fieldDef?.type === 'reference') {
      return res.status(400).json({ error: "ช่องนี้ดึงค่าจาก parameter อื่นโดยอัตโนมัติ — บันทึกไม่ได้" });
    }

    const phaseNum = phase === 2 ? 2 : 1;
    const valuesKey = phaseNum === 2 ? "valuesPhase2" : "values";

    const filter = { petitionId, itemSeq, parameterId };
    const now = new Date();

    const existing = await QCTestResult.findOne(filter);
    if (existing && !roundContext.allowedRoundIds.has(String(existing.sampleRoundId || ''))) return res.status(409).json({ error: 'ผลตรวจอยู่ในรอบใหม่กว่า กรุณาโหลดคำขอใหม่' });
    const newRound = String(existing?.sampleRoundId || '') !== roundContext.sampleRoundId;
    if (existing) filter.sampleRoundId = existing.sampleRoundId || { $in: ['', null] };
    const isNew = !existing;
    // ค่าที่ระบบเติมให้เองไม่นับเป็นผู้บันทึกผล — คนที่กรอกค่าจริงคนแรกจะได้ชื่อแทน
    const isAutoFill = autoFilled === true;

    const baseSet = {
      petitionNo, sampleId, sampleName, commonName, parameterName,
      updatedAt: now,
      sampleRoundId: roundContext.sampleRoundId,
    };
    if (!isAutoFill) baseSet.updatedBy = enteredBy;
    if (newRound) Object.assign(baseSet, { values: {}, valuesPhase2: {}, entries: [], remark: '' });
    if (phaseNum === 1 && isCalibLabel(fieldLabel)) {
      const prior = newRound ? [] : (existing?.calibStamps || []);
      baseSet.calibStamps = [...prior.filter((s) => s.label !== fieldLabel).map((s) => ({ label: s.label, at: s.at, auto: s.auto })), { label: fieldLabel, at: now, auto: isAutoFill }];
    } else if (newRound) baseSet.calibStamps = [];
    // enteredBy เป็น nested path ของ Mongoose: เอกสารที่ยังไม่มีค่าจะได้ {} (truthy) จึงต้องเช็กชื่อ/อีเมล
    if (!isAutoFill && (isNew || newRound || !(existing?.enteredBy?.name || existing?.enteredBy?.email))) {
      baseSet.enteredBy = enteredBy;
      baseSet.enteredAt = now;
    }

    let existingFieldValue;
    const update = { $set: baseSet };

    if (phaseNum === 1 && Number.isInteger(entryIndex) && entryIndex >= 0) {
      // multiEntry write: read-modify-write the entries array (avoids dot-path
      // numeric-index creating an object instead of an array)
      const entries = !newRound && Array.isArray(existing?.entries)
        ? existing.entries.map((e) => ({ ...(e || {}) }))
        : [];
      while (entries.length <= entryIndex) entries.push({});
      existingFieldValue = entries[entryIndex][fieldLabel];
      entries[entryIndex][fieldLabel] = value;
      update.$set.entries = entries;
    } else {
      const nextValues = flattenLegacyDottedValues(newRound ? {} : existing?.[valuesKey]);
      existingFieldValue = nextValues[fieldLabel];
      nextValues[fieldLabel] = value;
      update.$set[valuesKey] = nextValues;
    }

    if (existing && Object.hasOwn(req.body, 'expectedValue') && JSON.stringify(existingFieldValue ?? null) !== JSON.stringify(expectedValue)) {
      return res.status(409).json({ error: 'ค่านี้ถูกแก้ไขโดยผู้ใช้อื่น กรุณาโหลดใหม่ก่อนบันทึก' });
    }

    const doc = await QCTestResult.findOneAndUpdate(filter, update, {
      upsert: !existing,
      new: true,
    });
    if (!doc) return res.status(409).json({ error: 'ผลตรวจเปลี่ยนรอบแล้ว กรุณาโหลดใหม่ก่อนบันทึก' });

    // ลง audit log ระดับ field ทุกครั้งที่บันทึก (fire-and-forget — ไม่ให้กระทบการบันทึกค่า)
    const auditEvent = qcResultAuditEvent({ existingFieldValue });
    const petitionObjId = mongoose.Types.ObjectId.isValid(petitionId)
      ? new mongoose.Types.ObjectId(petitionId)
      : undefined;
    if (petitionObjId) {
      PetitionAuditLog.create({
        petitionId: petitionObjId,
        petitionNo,
        event: isClosed ? 'updated' : auditEvent,
        actor: isAutoFill ? 'ระบบ (เติมค่าประจำวัน)' : (enteredBy?.name || enteredBy?.email || 'system'),
        note: isClosed ? `แก้ไขผลหลังปิดงาน: ${String(overrideReason).trim()} · ${qcResultNote(auditEvent, { parameterName, parameterId, fieldLabel, sampleName })}` : qcResultNote(auditEvent, { parameterName, parameterId, fieldLabel, sampleName }),
        metadata: { side: paramForCheck?.scope === 'lab' ? 'lab' : 'qc', itemSeq, sampleName, commonName, parameterId, parameterName, fieldLabel, phase: phaseNum, entryIndex, overrideReason: isClosed ? String(overrideReason).trim() : undefined, audience: isClosed ? 'qc' : undefined, recipientRoles: isClosed ? ['qc-head'] : undefined },
      }).catch((err) => {
        console.error('[audit-log] qc-result write failed:', err.message);
      });
    }

    if (!isClosed && paramForCheck?.scope !== 'lab') recordQcHandler(petitionId, existingUser || enteredBy);

    if (isClosed) {
      notifyPetitionEvent(petitionForEdit, {
        event: 'updated',
        actor: enteredBy?.name || enteredBy?.email || 'QC Head',
        note: `QC Head แก้ไขผล ${parameterName || parameterId} · เหตุผล: ${String(overrideReason).trim()}`,
        metadata: { audience: 'qc' },
      });
    }

    logSgEditAfterConfirm({
      petition: petitionForEdit,
      parameter: paramForCheck,
      itemSeq,
      fieldLabel,
      before: existingFieldValue,
      after: value,
      actor: enteredBy?.name || enteredBy?.email,
      sampleName,
    });
    // ค่า ถพ. เปลี่ยน → ส่งผลราย batch ให้ Production (ข้ามเองถ้าค่าไม่เปลี่ยน)
    if (isSgParameter(paramForCheck)) require('../lib/productionCallback').notifyProductionOnEvent(petitionForEdit);

    // If this field has triggersPhase2 and was filled in Phase 1, schedule advance
    if (phaseNum === 1 && fieldDef?.triggersPhase2 && paramForCheck) {
      try {
        await scheduleOrUnlockPhase2({
          petitionId,
          parameter: paramForCheck,
          field: fieldDef,
          fieldLabel,
          value,
          itemSeq,
          sampleRoundId: roundContext.sampleRoundId,
        });
      } catch (e) {
        if (roundContext.sampleRoundId) throw e;
        console.error("[phase-advance] schedule failed:", e.message);
      }
    }

    res.json(doc);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}));

// PUT /api/qc-results/entries — replace the whole entries array (multiEntry add/remove)
router.put("/entries", serializePetitionWrite(async (req, res) => {
  try {
    const {
      petitionId, petitionNo, itemSeq, sampleId, sampleName, commonName,
      parameterId, parameterName, entries, overrideReason,
    } = req.body;
    if (!petitionId || itemSeq == null || !parameterId || !Array.isArray(entries)) {
      return res.status(400).json({ error: "petitionId, itemSeq, parameterId, entries[] required" });
    }
    if (entries.length > 1001) {
      return res.status(400).json({ error: "entries เกินจำนวนที่อนุญาต" });
    }
    const parameter = await Parameter.findById(parameterId).lean();
    const petitionForEdit = await Petition.findById(petitionId).lean();
    const entryUser = await currentUser(req);
    const entryRoles = normalizeRoles(entryUser);
    const labHeadEditing = parameter?.scope === 'lab' && Boolean(petitionForEdit?.labEditSession) && (entryRoles.includes('lab-head') || entryRoles.includes('admin'));
    // ชุดใบนำส่งที่ออก Final Result แล้ว = ปิดเฉพาะรายการในชุดนั้น (แก้ได้เฉพาะ QC Head + เหตุผล เหมือนคำร้องที่ปิด)
    const isClosed = (['approved', 'rejected'].includes(petitionForEdit?.status) || isItemInFinalSet(petitionForEdit, itemSeq)) && !labHeadEditing;
    if (isClosed && (!entryRoles.includes('qc-head') && !entryRoles.includes('admin'))) return res.status(403).json({ error: 'แก้ไขผลที่ปิดงานแล้วได้เฉพาะ QC Head' });
    if (isClosed && !String(overrideReason || '').trim()) return res.status(400).json({ error: 'กรุณาระบุเหตุผลการแก้ไขผล' });
    const roundContext = await resultRoundContext(req, res, parameter);
    if (!roundContext) return;
    const enteredBy = Object.fromEntries(Object.entries({ name: roundContext.user.name || roundContext.user.email, email: roundContext.user.email, employeeId: roundContext.user.employeeId }).filter(([, value]) => value != null));
    const filter = { petitionId, itemSeq, parameterId };
    const now = new Date();
    const existing = await QCTestResult.findOne(filter);
    if (existing && !roundContext.allowedRoundIds.has(String(existing.sampleRoundId || ''))) return res.status(409).json({ error: 'ผลตรวจอยู่ในรอบใหม่กว่า กรุณาโหลดคำขอใหม่' });
    const newRound = String(existing?.sampleRoundId || '') !== roundContext.sampleRoundId;
    if (existing) filter.sampleRoundId = existing.sampleRoundId || { $in: ['', null] };
    const update = {
      $set: {
        petitionNo, sampleId, sampleName, commonName, parameterName,
        entries, updatedBy: enteredBy, updatedAt: now,
        sampleRoundId: roundContext.sampleRoundId,
      },
    };
    if (newRound) Object.assign(update.$set, { values: {}, valuesPhase2: {}, remark: '' });
    if (!existing || newRound || !existing.enteredBy) {
      update.$set.enteredBy = enteredBy;
      update.$set.enteredAt = now;
    }
    const doc = await QCTestResult.findOneAndUpdate(filter, update, { upsert: !existing, new: true });
    if (!doc) return res.status(409).json({ error: 'ผลตรวจเปลี่ยนรอบแล้ว กรุณาโหลดใหม่ก่อนบันทึก' });

    // audit (fire-and-forget) — entries array was replaced (add/remove/edit of multiEntry rows).
    // entry removal deletes recorded data, so it must be audited. event is enum-constrained
    // (see PetitionAuditLog) — reuse 'resultUpdated' and put the detail in the note.
    const petitionObjId = mongoose.Types.ObjectId.isValid(petitionId)
      ? new mongoose.Types.ObjectId(petitionId)
      : undefined;
    if (petitionObjId) {
      PetitionAuditLog.create({
        petitionId: petitionObjId,
        petitionNo,
        event: isClosed ? 'updated' : 'resultUpdated',
        actor: enteredBy?.name || enteredBy?.email || 'system',
        note: `${isClosed ? `แก้ไขผลหลังปิดงาน: ${String(overrideReason).trim()} · ` : ''}QC ปรับรายการหลายค่า ${parameterName || parameterId}: ${entries.length} รายการ${sampleName ? ` (${sampleName})` : ''}`,
        metadata: { itemSeq, sampleName, commonName, parameterId, parameterName, entryCount: entries.length, overrideReason: isClosed ? String(overrideReason).trim() : undefined, audience: isClosed ? 'qc' : undefined, recipientRoles: isClosed ? ['qc-head'] : undefined },
      }).catch((err) => {
        console.error('[audit-log] qc-result entries write failed:', err.message);
      });
    }
    if (isClosed) notifyPetitionEvent(petitionForEdit, { event: 'updated', actor: enteredBy?.name || enteredBy?.email || 'QC Head', note: `QC Head แก้ไขผล ${parameterName || parameterId} · เหตุผล: ${String(overrideReason).trim()}`, metadata: { audience: 'qc' } });

    if (isSgParameter(parameter)) {
      const before = readSgReading(existing ? { values: existing.values, entries: existing.entries } : null);
      const after = readSgReading({ values: doc.values, entries: doc.entries });
      const actor = enteredBy?.name || enteredBy?.email;
      logSgEditAfterConfirm({ petition: petitionForEdit, parameter, itemSeq, fieldLabel: 'ค่าถพ.', before: before.value, after: after.value, actor, sampleName });
      logSgEditAfterConfirm({ petition: petitionForEdit, parameter, itemSeq, fieldLabel: SG_TEMP_LABEL, before: before.temperature, after: after.temperature, actor, sampleName });
      require('../lib/productionCallback').notifyProductionOnEvent(petitionForEdit);
    }

    res.json(doc);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}));

// PUT /api/qc-results/remark — หมายเหตุอิสระต่อ parameter ต่อตัวอย่าง (ผู้บันทึกผล QC และ Lab)
// เก็บที่ QCTestResult.remark (+ remarkBy/remarkAt) ของผลรายพารามิเตอร์นั้น
router.put("/remark", serializePetitionWrite(async (req, res) => {
  try {
    const {
      petitionId, petitionNo, sampleId, sampleName, commonName,
      parameterId, parameterName, remark,
    } = req.body;
    const itemSeq = Number(req.body.itemSeq);
    if (!petitionId || !Number.isInteger(itemSeq) || !parameterId) {
      return res.status(400).json({ error: "petitionId, itemSeq, parameterId are required" });
    }
    const text = String(remark ?? '').trim().slice(0, 1000);
    const [parameter, petition] = await Promise.all([
      mongoose.Types.ObjectId.isValid(String(parameterId)) ? Parameter.findById(parameterId).lean() : null,
      mongoose.Types.ObjectId.isValid(String(petitionId)) ? Petition.findById(petitionId).lean() : null,
    ]);
    if (!petition || !parameter) return res.status(404).json({ error: 'ไม่พบคำขอหรือหัวข้อทดสอบ' });
    if (!petition.items?.some((item) => item.seq === itemSeq)) return res.status(400).json({ error: 'ไม่พบรายการตัวอย่างในคำขอนี้' });
    const side = parameter.scope === 'lab' ? 'lab' : 'qc';
    const user = await currentUser(req);
    if (!user) return res.status(401).json({ error: 'ไม่มีสิทธิ์บันทึกผลให้ฝ่ายนี้' });
    const item = petition.items.find((candidate) => candidate.seq === itemSeq);
    if (!(side === 'lab' ? canWriteLabResult(user, petition, item, req.body.groupKey) : canTestSide(user, petition, side))) {
      return res.status(403).json({ error: 'ไม่มีสิทธิ์บันทึกผลให้ฝ่ายนี้' });
    }
    const enteredBy = Object.fromEntries(Object.entries({ name: user.name || user.email, email: user.email, employeeId: user.employeeId }).filter(([, value]) => value != null));
    // กฎเดียวกับการแก้ค่าผล Lab: บันทึกแล้วต้องเปิด "แก้ไข" (labEditSession) ก่อน
    if (side === 'lab' && !petition.labEditSession && (petition.labApprovedAt || petition.labCompletedAt)) {
      return res.status(409).json({ error: 'ผล Lab บันทึกแล้ว กรุณากด "แก้ไข" และระบุเหตุผลก่อนแก้หมายเหตุ' });
    }
    if (['approved', 'rejected'].includes(petition.status)) {
      const roles = normalizeRoles(user);
      if (!roles.includes('admin') && !roles.includes(`${side}-head`)) {
        return res.status(403).json({ error: 'แก้ไขหมายเหตุของงานที่ปิดแล้วได้เฉพาะหัวหน้า' });
      }
    }

    const filter = { petitionId: String(petitionId), itemSeq, parameterId: String(parameterId) };
    const existing = await QCTestResult.findOne(filter).lean();
    const before = String(existing?.remark || '');
    if (before === text) return res.json(existing || null);

    const now = new Date();
    const set = { remark: text, remarkBy: enteredBy, remarkAt: now };
    if (!existing) {
      Object.assign(set, {
        petitionNo, sampleId, sampleName, commonName, parameterName,
        sampleRoundId: requiredSampleRoundId(petition, side, itemSeq),
        enteredBy, enteredAt: now, updatedBy: enteredBy, updatedAt: now,
      });
    }
    const doc = await QCTestResult.findOneAndUpdate(filter, { $set: set }, { upsert: !existing, new: true });
    if (!doc) return res.status(409).json({ error: 'ผลตรวจเปลี่ยนแปลงแล้ว กรุณาโหลดใหม่' });

    PetitionAuditLog.create({
      petitionId: petition._id,
      petitionNo: petition.petitionNo,
      event: 'resultUpdated',
      actor: enteredBy?.name || enteredBy?.email || 'system',
      note: `${side === 'lab' ? 'Lab' : 'QC'} ${text ? 'บันทึก' : 'ลบ'}หมายเหตุ ${parameterName || parameter.name || parameterId}${sampleName ? ` (${sampleName})` : ''}${text ? `: ${text}` : ''}`,
      metadata: { kind: 'remark', side, itemSeq, sampleName, parameterId: String(parameterId), parameterName: parameterName || parameter.name, before, after: text },
    }).catch((err) => console.error('[audit-log] remark write failed:', err.message));

    res.json(doc);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}));

// POST /api/qc-results/sg-confirm — QC ยืนยันค่า ถพ. + อุณหภูมิ ของตัวอย่างกลุ่มน้ำ
// เมื่อยืนยันครบทุกตัวอย่างที่ส่ง Lab งานจะปล่อยไป Lab (ดู lib/sgConfirmation.js)
// กดซ้ำได้หลังแก้ค่า เพื่อบันทึกค่าที่ยืนยันล่าสุด
router.post("/sg-confirm", serializePetitionWrite(async (req, res) => {
  try {
    const petitionId = String(req.body?.petitionId || '');
    const itemSeq = Number(req.body?.itemSeq);
    const user = await currentUser(req);
    if (!user) return res.status(401).json({ error: 'กรุณาเข้าสู่ระบบ' });
    const roles = normalizeRoles(user);
    if (!roles.some((role) => role === 'admin' || String(role).startsWith('qc'))) {
      return res.status(403).json({ error: 'เฉพาะเจ้าหน้าที่ QC ยืนยันค่า ถพ. ได้' });
    }
    if (!mongoose.Types.ObjectId.isValid(petitionId) || !Number.isInteger(itemSeq)) {
      return res.status(400).json({ error: 'petitionId, itemSeq are required' });
    }
    const petition = await Petition.findById(petitionId);
    if (!petition) return res.status(404).json({ error: 'ไม่พบคำขอ' });
    if (['approved', 'rejected'].includes(petition.status)) return res.status(409).json({ error: 'คำขอนี้ปิดแล้ว' });
    const item = petition.items.find((it) => it.seq === itemSeq);
    if (!item) return res.status(404).json({ error: 'ไม่พบรายการตัวอย่างในคำขอนี้' });
    if (!itemNeedsSgConfirmation(item, petition.items)) return res.status(400).json({ error: 'ตัวอย่างนี้ไม่ต้องยืนยันค่า ถพ.' });

    const results = await QCTestResult.find({ petitionId, itemSeq }).lean();
    const parameterIds = results.map((r) => r.parameterId).filter((id) => mongoose.Types.ObjectId.isValid(String(id)));
    const parameters = parameterIds.length ? await Parameter.find({ _id: { $in: parameterIds } }).lean() : [];
    const sgParamIds = new Set(parameters.filter((p) => (p.scope ?? 'qc') === 'qc' && isSgParameter(p)).map((p) => String(p._id)));
    const reading = readSgReading(results.find((r) => sgParamIds.has(String(r.parameterId))));
    const readingError = sgReadingError(reading);
    if (readingError) return res.status(400).json({ error: readingError });

    const actor = user.name || user.email;
    const previous = item.sgConfirmedAt
      ? { at: item.sgConfirmedAt, by: item.sgConfirmedBy, value: item.sgConfirmedValue, temperature: item.sgConfirmedTemperature }
      : null;
    const wasAwaiting = isLabAwaitingSgConfirmation(petition.toObject());
    const confirmedAt = new Date();
    // รายการนี้ + twin QC-only/Lab-only ต้องใช้สถานะเดียวกัน ไม่เช่นนั้น Lab ยังติด SG_PENDING
    for (const target of sgConfirmTargets(item, petition.items)) {
      target.sgConfirmedAt = confirmedAt;
      target.sgConfirmedBy = actor;
      target.sgConfirmedValue = reading.value;
      target.sgConfirmedTemperature = reading.temperature;
    }
    petition.increment();
    await petition.save();
    const releasedToLab = wasAwaiting && !isLabAwaitingSgConfirmation(petition.toObject());

    const label = item.batchNo ? `batch ${item.batchNo}` : `รายการที่ ${itemSeq}`;
    const reading$ = `${reading.value} ที่ ${reading.temperature} °C`;
    const payload = {
      event: 'updated',
      fromStatus: petition.status,
      toStatus: petition.status,
      actor,
      note: previous
        ? `QC ยืนยันค่า ถพ. ใหม่ ${label}: ${reading$} (เดิม ${previous.value ?? '-'} ที่ ${previous.temperature ?? '-'} °C)`
        : `QC ยืนยันค่า ถพ. ${label}: ${reading$}${releasedToLab ? ' · ส่งงานให้ Lab แล้ว' : ''}`,
      metadata: {
        kind: 'sgConfirmed',
        itemSeq,
        batchNo: item.batchNo,
        value: reading.value,
        temperature: reading.temperature,
        previous,
        releasedToLab,
        audience: releasedToLab ? 'lab' : 'qc',
      },
    };
    await PetitionAuditLog.create({ petitionId: petition._id, petitionNo: petition.petitionNo, ...payload });
    if (releasedToLab) notifyPetitionEvent(petition, payload);
    res.json(petition.toObject());
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}));

module.exports = router;
module.exports.sgConfirmTargets = sgConfirmTargets;
