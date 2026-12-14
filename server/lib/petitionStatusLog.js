// Derives a human-readable status_log ({ current, timeline }) for a petition.
// Pure functions — NO DB access. The route loads inputs and calls buildStatusLog.
const { defaultSendItemToLab, hasProductionSendTargets, isLabBatchNo, isMandatoryLabProduct, isResearchAndDevelopmentDepartment, requiresQcTrack, shouldSendItemToQc } = require('./petitionSubmissionRules');
const { estimateTrackEnd, resolveLabExpected, formatThai } = require('./petitionEstimate');
const { SG_PENDING_LABEL, isLabAwaitingSgConfirmation } = require('./sgConfirmation');

// Lab batch rule (mirrors src/types/petition.types.ts isLabBatch):
// last char of trimmed batchNo is '1' or '6'.
function isLabBatch(batchNo) {
  return isLabBatchNo(batchNo);
}

function shouldSendItemToLab(item) {
  if (!item) return false;
  if (hasProductionSendTargets(item) && typeof item.sendToLab === 'boolean') return item.sendToLab;
  if (isMandatoryLabProduct(item)) return true;
  return typeof item.sendToLab === 'boolean' ? item.sendToLab : defaultSendItemToLab(item);
}

function hasLabTrack(petition) {
  if (Array.isArray(petition?.routeTargets) && petition.routeTargets.length) return petition.routeTargets.includes('lab');
  if (isResearchAndDevelopmentDepartment(petition?.submittedBy?.department)) return true;
  return ((petition ?? {}).items ?? []).some((it) => shouldSendItemToLab(it));
}

// True if a QCTestResult.values object has at least one non-empty field value.
function hasFilledValue(values) {
  if (!values || typeof values !== 'object') return false;
  return Object.values(values).some((v) => v != null && String(v).trim() !== '');
}

// Lightweight QC-applicability check (heuristic — intentionally OMITS
// productType / subCategory / itemGroup / simple-method dimensions that the
// frontend matchParametersForItem uses).
function qcParamAppliesToItem(param, item) {
  if (String(param.name ?? '').trim() === 'ช่วง Control') return false; // ค่าตั้งค่าช่วง Control ไม่ใช่งานตรวจ
  const commonName = String(item.commonName ?? '').trim().toUpperCase();
  if (commonName && (param.excludeCommonNames ?? []).some((c) => String(c).trim().toUpperCase() === commonName)) {
    return false;
  }
  const sampleName = String(item.sampleName ?? '').trim();
  if (sampleName && (param.excludeItemNames ?? []).some((n) => String(n).trim() === sampleName)) {
    return false;
  }
  if (commonName && (param.commonNames ?? []).some((c) => String(c).trim().toUpperCase() === commonName)) {
    return true;
  }
  if (param.applyAll) return true;
  if (sampleName && (param.itemNames ?? []).some((n) => String(n).trim() === sampleName)) {
    return true;
  }
  const testNames = String(item.testItems ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (testNames.length && testNames.includes(String(param.name ?? '').trim().toLowerCase())) {
    return true;
  }
  return false;
}

// Countable value-fields of a parameter (mirrors the frontend `isCountableField`:
// everything except photo). substanceMode fields are NOT unit-expanded here — that
// is the documented heuristic approximation vs the QC page's per-substance bar.
function countableFields(param) {
  return (param.valueFields ?? []).filter((f) => f && f.type !== 'photo');
}

// Number of non-empty entries in a QCTestResult.values object.
function countFilledFields(values) {
  if (!values || typeof values !== 'object') return 0;
  return Object.values(values).filter((v) => v != null && String(v).trim() !== '').length;
}

// { filled, total, percent } at FIELD granularity — total counts every countable
// value-field of every matched QC param (so entering one field of many is < 100%).
function computeQcHeuristic(petition, qcResults, parameters) {
  const items = (petition ?? {}).items ?? [];
  const qcParams = (parameters ?? []).filter(
    (p) => p.status === 'active' && (p.scope ?? 'qc') !== 'lab',
  );

  let total = 0;
  for (const item of items) {
    for (const p of qcParams) {
      if (qcParamAppliesToItem(p, item)) total += countableFields(p).length;
    }
  }

  let filled = 0;
  for (const r of qcResults ?? []) filled += countFilledFields(r.values);
  if (total > 0 && filled > total) filled = total; // cap so percent never exceeds 100
  const percent = total > 0 ? Math.round((filled / total) * 100) : 0;
  return { filled, total, percent };
}

// Distinct "param › field" labels for each filled field, ordered by the result's
// enteredAt then key order. e.g. กายภาพ with values { สี: 'แดง' } → "กายภาพ › สี".
function enteredFieldLabels(qcResults) {
  const rows = (qcResults ?? [])
    .filter((r) => hasFilledValue(r.values))
    .slice()
    .sort((a, b) => new Date(a.enteredAt ?? 0) - new Date(b.enteredAt ?? 0));
  const seen = new Set();
  const labels = [];
  for (const r of rows) {
    const param = String(r.parameterName ?? r.parameterId ?? '').trim();
    for (const [key, val] of Object.entries(r.values ?? {})) {
      if (val == null || String(val).trim() === '') continue;
      const field = String(key).replace('::', ' — '); // substance keys are label::สาร
      const label = param ? `${param} › ${field}` : field;
      if (!seen.has(label)) {
        seen.add(label);
        labels.push(label);
      }
    }
  }
  return labels;
}

// Current detailed status. First matching rule wins (see spec table).
// qc = output of computeQcHeuristic; fieldLabels = enteredFieldLabels(...) ("param › field");
// labDone = every lab sampleId has a completed PhysicalResult (route-computed).
function buildCurrent(petition, qc, fieldLabels, labDone) {
  const status = petition.status;
  const labOnClose = (label, lab) => (hasLabTrack(petition)
    ? { label, tracks: { lab: { side: 'lab', label: lab } } }
    : { label });

  // --- terminal / pre-receive states: single label, no tracks ---
  if (status === 'approved') return labOnClose('หัวหน้า QC ออก Final Result — ปิดงาน', 'ผลวิเคราะห์ออกแล้ว');
  if (status === 'rejected') return { label: 'ส่งกลับให้แก้ไข' };
  if (status === 'success') {
    return { ...labOnClose('เสร็จสิ้น — รอหัวหน้า QC ยืนยัน', 'Lab ออกผลแล้วรอ QC ยืนยันผล'), side: 'qc' };
  }

  // รับทีละใบนำส่ง: รับไปแล้วบางป้ายก็นับว่าฝั่งนั้นรับแล้ว
  const partialReceipt = (side) => (petition.labelReceipts ?? []).some((r) => r.side === side);
  const qcReceived = !!petition.qcReceivedAt || partialReceipt('qc');
  const labReceived = !!petition.labReceivedAt || partialReceipt('lab');
  if (!qcReceived && !labReceived) {
    if (status === 'sampleSent' && !isResearchAndDevelopmentDepartment(petition?.submittedBy?.department)) {
      return { label: 'ส่งตัวอย่างแล้ว — รอรับ' };
    }
    if (status !== 'sampleSent') {
      return {
        label: isResearchAndDevelopmentDepartment(petition?.submittedBy?.department)
          ? 'กำลังนำส่ง Lab'
          : 'กำลังนำส่ง QC',
      };
    }
  }

  // --- dual-track: QC and Lab advance independently ---
  const hasLabItem = hasLabTrack(petition);
  const hasQcTrack = requiresQcTrack(petition);
  const assignee = petition.assignedTo;
  const assigneeSide = assigneeSideOf(assignee); // 'lab' | 'qc' | null — assignment belongs to ONE side
  // "รับงาน" (job accepted) signal — single, per-petition (model has no per-side accept):
  // explicit startTesting review, OR first result recorded, OR QC already has values.
  const started =
    (petition.reviewHistory ?? []).some((r) => r.action === 'startTesting') ||
    !!petition.firstResultAt ||
    qc.filled > 0;

  const qcTrack = hasQcTrack
    ? buildQcTrack({
      qcReceived, isAssignee: assigneeSide === 'qc', assignee, started, qc, fieldLabels,
      qcCompleted: !!petition.qcCompletedAt,
    })
    : null;
  const labTrack = hasLabItem
    ? buildLabTrack({
      labReceived, isAssignee: assigneeSide === 'lab', assignee, started, labDone,
      labCompleted: !!petition.labCompletedAt,
      // งานเก่าก่อนมีปุ่มรับงาน: เริ่มตรวจ/บันทึกผลไปแล้วถือว่ารับงานแล้ว
      accepted: (assignee?.employeeId || assignee?.name)
        ? !!assignee.acceptedAt || !!petition.labCompletedAt
        : !!petition.firstResultAt || !!petition.labCompletedAt
          || (petition.reviewHistory ?? []).some((r) => r.action === 'startTesting'),
      labApproved: !!petition.labApprovedAt,
      sgPending: isLabAwaitingSgConfirmation(petition),
    })
    : null;

  const tracks = {};
  if (qcTrack) tracks.qc = { side: 'qc', ...qcTrack };
  if (labTrack) tracks.lab = { side: 'lab', ...labTrack };
  const label = [qcTrack?.label, labTrack?.label].filter(Boolean).join(' | ');
  return { label, tracks };
}

// Which side a (single) assignee belongs to, from HR department/position — the
// petition has one assignedTo with no explicit side, so the assignment line shows
// only on this track. Lab if dept/position mentions "lab"/"วิเคราะห์"; else QC.
function assigneeSideOf(assignee) {
  if (!assignee) return null;
  const hay = `${assignee.department || ''} ${assignee.position || ''}`.toLowerCase();
  if (hay.includes('lab') || hay.includes('วิเคราะห์')) return 'lab';
  return 'qc';
}

// QC side of `current`. Returns { label, percent? }. `isAssignee` = the single
// petition assignee belongs to QC (only then does the assign/accept line show here).
// "ตรวจครบ" is driven by the authoritative qcCompletedAt flag (set when QC presses
// บันทึกผล via POST /complete), NOT by the qc.filled>=qc.total heuristic: `filled`
// counts per-substance keys + stray result rows that `total` does not, so the
// heuristic can reach 100% while required cells are still empty (P-2606-0013).
function buildQcTrack({ qcReceived, isAssignee, assignee, started, qc, fieldLabels, qcCompleted }) {
  if (!qcReceived) return { label: 'QC รอรับ' };
  if (qcCompleted) return { label: 'QC ตรวจครบ — รอยืนยัน' };
  if (qc.filled > 0) {
    // Heuristic percent is approximate and can hit 100 before QC confirms — cap at
    // 99 so the in-progress bar never reads fully done ahead of the qcCompletedAt flag.
    const percent = Math.min(qc.percent, 99);
    const names = (fieldLabels ?? []).length ? ` — ${fieldLabels.join(', ')}` : '';
    return { label: `QC กำลังตรวจ${names} (${percent}%)`, percent };
  }
  if (isAssignee) {
    return started
      ? { label: `QC ${assignee.name} รับงานแล้ว · กำลังตรวจ` }
      : { label: 'QC มอบหมายงานแล้ว รอเจ้าหน้าที่รับงาน' };
  }
  return { label: 'QC รับแล้ว' };
}

// Lab side of `current`. Keep the track visible after Lab finishes so callers can
// still identify Lab-owned results such as %AI while QC continues independently.
// Flow: หัวหน้า Lab รับ → assign → เจ้าหน้าที่รับงาน (acceptedAt) → บันทึกผล → อนุมัติ → QC ยืนยัน
function buildLabTrack({ labReceived, isAssignee, labDone, labCompleted, accepted, labApproved, sgPending }) {
  if (labApproved) return { label: 'Lab ออกผลแล้วรอ QC ยืนยันผล' };
  if (labDone || labCompleted) return { label: 'เจ้าหน้าที่บันทึกผลแล้วรออนุมัติ' };
  if (sgPending) return { label: SG_PENDING_LABEL };
  if (!labReceived) return { label: 'Lab รอรับ' };
  if (!isAssignee) return { label: 'Lab รับงานแล้ว รอ assign' };
  if (!accepted) return { label: 'Lab มอบหมายงานแล้ว รอเจ้าหน้าที่รับ' };
  return { label: 'เจ้าหน้าที่กำลังดำเนินการวิเคราะห์' };
}

// Maps one audit-log row to a Thai milestone label, or null to skip it.
function timelineLabel(log, petition) {
  const md = log.metadata || {};
  switch (log.event) {
    case 'created':
      return 'ยื่นคำขอ';
    case 'received':
      return md.side === 'lab' ? 'Lab รับตัวอย่าง' : 'QC รับตัวอย่าง';
    case 'accepted':
      return log.note || 'เจ้าหน้าที่รับงาน';
    case 'assigned':
      return petition?.assignedTo?.name
        ? `มอบหมายให้ ${petition.assignedTo.name}`
        : (log.note || 'มอบหมาย');
    case 'recheck':
      return 'ขอตรวจสอบใหม่';
    case 'resultEntered': {
      const p = md.parameterName || md.parameterId || '';
      return p ? `QC บันทึกผล — ${p}` : 'QC บันทึกผล';
    }
    case 'resultUpdated': {
      const p = md.parameterName || md.parameterId || '';
      return p ? `QC แก้ไขผล — ${p}` : 'QC แก้ไขผล';
    }
    case 'updated':
      if (md.type === 'additionalSampleRequested') return 'ต้องการตัวอย่างเพิ่ม';
      if (md.type === 'additionalProcessRequested') return 'ขอเพิ่มกระบวนการ';
      if (md.type === 'otherRequest') return 'แจ้งคำขออื่นๆ';
      return null;
    case 'statusChanged':
      if (log.toStatus === 'sampleSent') return 'ส่งตัวอย่าง';
      if (log.toStatus === 'success') return 'เสร็จสิ้น — รอหัวหน้า QC ยืนยัน';
      if (log.toStatus === 'approved') return 'หัวหน้า QC ออก Final Result — ปิดงาน';
      if (log.toStatus === 'rejected') return 'ส่งกลับให้แก้ไข';
      return null; // other status transitions are not milestones
    default:
      return null; // reviewed / updated / deleted → skipped
  }
}

// Builds the milestone timeline from audit logs (assumed already ascending by createdAt).
function buildTimeline(auditLogs, petition) {
  const out = [];
  for (const log of auditLogs ?? []) {
    const label = timelineLabel(log, petition);
    if (!label) continue;
    const entry = { label, at: log.createdAt, actor: log.actor };
    if (log.event === 'received' && log.metadata?.side) entry.side = log.metadata.side;
    if (log.event === 'recheck' || log.event === 'accepted') entry.side = 'lab';
    if (log.event === 'assigned') {
      // assignment belongs to ONE side — derive from the assignee snapshot logged
      // at assign time (falls back to the petition's current assignee on old logs).
      const side = assigneeSideOf(log.metadata?.assignee || petition?.assignedTo);
      if (side) entry.side = side;
    }
    out.push(entry);
  }
  return out;
}

// Keep readings from earlier additional-sample rounds alongside the current results.
function buildTestResults(petition, qcResults, parameters) {
  const paramById = new Map((parameters ?? []).map((param) => [String(param._id), param]));
  const itemsBySeq = new Map((petition.items ?? []).map((item) => [item.seq, item]));
  const output = [];
  const snapshotted = new Set();
  const resultKey = (result) => `${result.itemSeq}:${result.parameterId}:${result.sampleRoundId || ''}`;
  const append = (result, side, sampleRoundId) => {
    const item = itemsBySeq.get(result.itemSeq);
    const base = {
      itemSeq: result.itemSeq,
      sampleId: result.sampleId || item?.sampleId || null,
      sampleName: result.sampleName || item?.sampleName || null,
      side,
      sampleRoundId: String(sampleRoundId || ''),
      parameterName: result.parameterName || paramById.get(String(result.parameterId))?.name || '',
    };
    const addValues = (values, phase, entryIndex) => {
      for (const [fieldLabel, value] of Object.entries(values ?? {})) {
        if (value == null || String(value).trim() === '' || /__source$/.test(fieldLabel)) continue;
        const label = fieldLabel.split('::')[0].trim();
        if (!/^(?:ค่าถพ\.|density)$/i.test(label) && !/^%\s*ai(?:$|\s|[-—:])/i.test(label)) continue;
        output.push({ ...base, fieldLabel, value, phase, ...(entryIndex == null ? {} : { entryIndex }) });
      }
    };
    addValues(result.values, 1);
    addValues(result.valuesPhase2, 2);
    for (const [index, values] of (result.entries ?? []).entries()) addValues(values, 1, index);
  };

  for (const round of petition.additionalSampleRequests ?? []) {
    for (const result of round.previousResults ?? []) {
      snapshotted.add(resultKey(result));
      append(result, round.side, result.sampleRoundId);
    }
  }
  for (const result of qcResults ?? []) {
    if (snapshotted.has(resultKey(result))) continue;
    const param = paramById.get(String(result.parameterId));
    if (!param) continue;
    append(result, param.scope === 'lab' ? 'lab' : 'qc', result.sampleRoundId);
  }
  return output;
}

function latestTrackValue(testResults, side, fieldPattern) {
  for (let index = testResults.length - 1; index >= 0; index -= 1) {
    const result = testResults[index];
    if (result.side === side && fieldPattern.test(result.fieldLabel.split('::')[0].trim())) return result.value;
  }
  return undefined;
}

function hasApplicableTrackField(petition, parameters, side, fieldPattern) {
  return (parameters ?? []).some((param) => {
    if (param.status !== 'active' || (param.scope === 'lab' ? 'lab' : 'qc') !== side) return false;
    const labels = [param.name, ...(param.valueFields ?? []).map((field) => field.label)];
    if (!labels.some((label) => fieldPattern.test(String(label ?? '').trim()))) return false;
    return (petition.items ?? []).some((item) => {
      if (side === 'lab' && !shouldSendItemToLab(item)) return false;
      if (side === 'qc' && !shouldSendItemToQc(item)) return false;
      const selected = String(item.testItems ?? '').split(',').map((name) => name.trim().toLowerCase()).filter(Boolean);
      if (selected.length > 0 && !selected.includes(String(param.name ?? '').trim().toLowerCase())) return false;
      return qcParamAppliesToItem(param, item);
    });
  });
}

// Success gate — true when every REQUIRED track has recorded completion.
// QC is required on EVERY petition; Lab is required only when the petition has a
// lab-batch item. A petition may transition to `success` only when this holds —
// so a single track finishing (Lab OR QC) never completes the petition alone.
function isPetitionComplete(petition) {
  if (petition?.additionalSampleRequests?.some(round => round.status !== 'received')) return false;
  const hasLabItem = hasLabTrack(petition);
  const qcDone = !!(petition ?? {}).qcCompletedAt;
  const labDone = !hasLabItem || !!(petition ?? {}).labApprovedAt;
  return (!requiresQcTrack(petition) || qcDone) && labDone;
}

// Lab re-check ที่หัวหน้า Lab ยังไม่ออกผลรอบใหม่ (mirror ของ isLabRecheckPending ฝั่ง FE
// ใน src/lib/receiveStatus.ts และ filter ?labRecheckPending ใน routes/petitions.js)
function isLabRecheckPending(petition) {
  const requestedAt = petition?.labRecheckRequestedAt;
  if (!requestedAt) return false;
  if (petition.status === 'approved' || petition.status === 'rejected') return false;
  if (!petition.labApprovedAt) return true;
  return new Date(petition.labApprovedAt).getTime() < new Date(requestedAt).getTime();
}

// Top-level: assemble { current, timeline } from route-loaded inputs.
function buildStatusLog(petition, auditLogs, qcResults, parameters, labDone, now = new Date()) {
  const parameterById = new Map((parameters ?? []).map((param) => [String(param._id), param]));
  // QCTestResult stores entries from both screens.  Only QC-scoped entries may
  // drive the QC progress label; otherwise Lab %AI fields are incorrectly
  // reported as "QC กำลังตรวจ".  Keep unknown legacy rows on QC as the safe
  // backward-compatible default, matching the default parameter scope.
  const qcScopedResults = (qcResults ?? []).filter((result) => {
    const parameter = parameterById.get(String(result.parameterId));
    return !parameter || parameter.scope !== 'lab';
  });
  const qc = computeQcHeuristic(petition, qcScopedResults, parameters);
  const fieldLabels = enteredFieldLabels(qcScopedResults);
  const labRecheck = isLabRecheckPending(petition) && hasLabTrack(petition);
  // re-check = Lab ยังไม่จบ แม้เคยบันทึกผลไปแล้ว → คง track Lab ไว้
  const current = buildCurrent(petition, qc, fieldLabels, !!labDone && !labRecheck);
  if (labRecheck && !current.tracks?.lab) {
    // success → buildCurrent ตอบ label เดียวไม่มี track; เติม track Lab ให้เห็นว่ากำลังตรวจซ้ำ
    current.tracks = { ...(current.tracks || {}), lab: { side: 'lab', label: 'Lab ตรวจสอบใหม่' } };
  }
  const timeline = buildTimeline(auditLogs, petition);
  const testResults = buildTestResults(petition, qcResults, parameters);
  if (current.tracks?.qc) {
    const density = latestTrackValue(testResults, 'qc', /^(?:ค่าถพ\.|density)$/i);
    const needsDensity = density != null || hasApplicableTrackField(
      petition, parameters, 'qc', /^(?:ค่า\s*ถพ\.|ค่าถพ\.|density)$/i,
    );
    current.tracks.qc.density = petition.qcReceivedAt && needsDensity
      ? (density == null ? 'รอ QC ใส่ผล' : String(density))
      : '';
  }
  if (current.tracks?.lab) {
    const ai = latestTrackValue(testResults, 'lab', /^%\s*ai(?:$|\s|[-—:])/i);
    const needsAi = ai != null || hasApplicableTrackField(
      petition, parameters, 'lab', /^%\s*ai(?:$|\s|[-—:])/i,
    );
    // มี %AI แล้วแต่โดน re-check → ค่าเดิมยังเชื่อไม่ได้ จนกว่าหัวหน้า Lab ออกผลรอบใหม่
    current.tracks.lab['%AI'] = petition.labReceivedAt && needsAi
      ? (ai == null ? 'รอ LAB ใส่ผล' : labRecheck ? 'ตรวจสอบใหม่' : String(ai))
      : '';
  }
  // เวลาที่คาดว่าจะได้รับผล ต่อฝั่ง · ฝั่งที่จบแล้วใช้เวลาจริง (qcCompletedAt / labApprovedAt)
  const setExpected = (track, doneAt, estimate) => {
    const at = doneAt ? new Date(doneAt) : estimate();
    track.expectedAt = at ? at.toISOString() : null;
    track.expectedText = at ? formatThai(at) : '';
  };
  if (current.tracks?.qc) {
    const qcParams = (parameters ?? []).filter((p) => p.status === 'active' && (p.scope ?? 'qc') !== 'lab');
    const qcTaskCount = (petition.items ?? [])
      .reduce((n, item) => n + qcParams.filter((p) => qcParamAppliesToItem(p, item)).length, 0);
    setExpected(current.tracks.qc, petition.qcCompletedAt,
      () => estimateTrackEnd(petition, 'qc', { qcTaskCount, now }));
  }
  if (current.tracks?.lab) {
    // Lab ผูกกับ Standard Time: เริ่มนับเมื่อกด "เริ่มงาน" (หรือเวลาที่สั่ง Re-check)
    const lab = current.tracks.lab;
    const doneAt = labRecheck ? null : petition.labApprovedAt;
    const expected = doneAt ? null : resolveLabExpected(petition);
    lab.expectedEstimated = false;
    lab.expectedOverdue = false;
    if (doneAt) {
      setExpected(lab, doneAt, () => null);
    } else if (!expected) {
      lab.expectedAt = null;
      lab.expectedText = 'รอเริ่มงาน';
    } else {
      setExpected(lab, null, () => expected.at);
      lab.expectedEstimated = !!expected.estimated;
      lab.expectedOverdue = expected.at.getTime() < now.getTime();
      if (lab.expectedEstimated) lab.expectedText += ' (ประมาณ)';
      if (lab.expectedOverdue) lab.expectedText += ' (เกินกำหนด)';
    }
  }
  return { current, timeline, testResults };
}

module.exports = {
  isLabBatch,
  shouldSendItemToLab,
  hasLabTrack,
  hasFilledValue,
  qcParamAppliesToItem,
  countableFields,
  countFilledFields,
  computeQcHeuristic,
  enteredFieldLabels,
  buildCurrent,
  timelineLabel,
  buildTimeline,
  buildTestResults,
  buildStatusLog,
  isPetitionComplete,
};
