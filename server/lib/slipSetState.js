// สถานะรายชุดใบนำส่ง (batch + ส่วน: ใบ P และ/หรือ L ของชุดเดียวกัน) ทุกขั้น
// อ่านข้อมูลรายชุดก่อน (labelDeliveries/labelReceipts/slipStates/...Slips/finalResultSets)
// ไม่มีจึง fallback ฟิลด์ระดับคำร้องเดิม — คำร้องเก่ายังแสดงและใช้งานได้เหมือนเดิม
// mirror ฝั่ง FE: src/lib/slipSetState.ts (แก้คู่กัน)
const { approvalSlipSets } = require('./approvalSlipSets');

const time = (v) => (v ? new Date(v).getTime() : NaN);
const latest = (values) => values.filter(Boolean).sort((a, b) => time(b) - time(a))[0] || null;

function overlaps(seqs, set) {
  const mine = new Set(set.itemSeqs.map(Number));
  return (seqs || []).some((seq) => mine.has(Number(seq)));
}

function slipEntry(petition, key) {
  return (petition?.slipStates || []).find((entry) => entry.key === key) || null;
}

/** ผู้รับงาน Lab ของชุด: รายชุดก่อน แล้วผู้รับหลักเดิม (เริ่มงานนับเฉพาะชุดที่รับตัวอย่างก่อนเวลาเริ่มงาน) */
function slipAssignee(petition, set, labReceivedAt) {
  const own = slipEntry(petition, set.key)?.assignee;
  if (own?.employeeId || own?.name) return own;
  const legacy = petition?.assignedTo;
  if (!legacy?.employeeId && !legacy?.name) return null;
  const plain = typeof legacy.toObject === 'function' ? legacy.toObject() : { ...legacy };
  // งานพ่วง: ชุดที่ Lab รับหลังผู้รับเดิมกดเริ่มงาน ยังไม่ถือว่าเริ่ม (ต้องเลือกคน/เริ่มงานของชุดนี้เอง)
  if (plain.acceptedAt && labReceivedAt && time(labReceivedAt) > time(plain.acceptedAt)) {
    return { ...plain, acceptedAt: null, acceptedBy: undefined, carriedOver: true };
  }
  return plain;
}

function slipSetState(petition, set) {
  const key = set.key;
  const single = approvalSlipSets(petition).length <= 1;
  const entry = slipEntry(petition, key);
  const sent = (petition?.labelDeliveries || []).find((d) => d.key === key);
  const receipt = (side) => (petition?.labelReceipts || []).find((r) => r.key === key && r.side === side);
  const hasSideReceipts = (side) => (petition?.labelReceipts || []).some((r) => r.side === side);
  const received = (side) => {
    const own = receipt(side);
    if (own) return { at: own.receivedAt, by: own.receivedBy };
    // รับทั้งคำร้องแบบเดิม (ไม่มีรายป้าย) หรือรับครบแล้ว
    const at = side === 'lab' ? petition?.labReceivedAt : petition?.qcReceivedAt;
    if (at && (single || !hasSideReceipts(side))) return { at, by: side === 'lab' ? petition?.labReceivedBy : petition?.qcReceivedBy };
    return { at: null, by: null };
  };
  const lab = received('lab');
  const qc = received('qc');
  const labSlips = (petition?.labCompletedSlips || []).filter((s) => overlaps(s.itemSeqs, set));
  const qcSlips = (petition?.qcCompletedSlips || []).filter((s) => s.key === key || overlaps(s.itemSeqs, set));
  const final = (petition?.finalResultSets || []).find((f) => f.key === key);
  const recheckOwn = entry?.recheckRequestedAt ? entry : null;
  const recheckLegacy = !recheckOwn && petition?.labRecheckRequestedAt
    && !(petition?.labApprovedAt && time(petition.labApprovedAt) > time(petition.labRecheckRequestedAt))
    && (single || !(petition?.slipStates || []).some((e) => e.recheckRequestedAt));
  return {
    key,
    labels: set.labels,
    itemSeqs: set.itemSeqs,
    sentAt: sent?.sentAt || petition?.sampleSentAt || null,
    qcReceivedAt: qc.at || null,
    qcReceivedBy: qc.by || null,
    labReceivedAt: lab.at || null,
    labReceivedBy: lab.by || null,
    assignee: slipAssignee(petition, set, receipt('lab')?.receivedAt),
    labCompletedAt: latest(labSlips.map((s) => s.completedAt)) || petition?.labCompletedAt || null,
    labApprovedAt: latest(labSlips.map((s) => s.approvedAt)) || (petition?.labCompletedAt ? petition?.labApprovedAt : null) || null,
    qcCompletedAt: latest(qcSlips.map((s) => s.completedAt)) || petition?.qcCompletedAt || null,
    finalAt: final?.at || (petition?.status === 'approved' ? petition?.approvedAt : null) || null,
    recheck: recheckOwn
      ? { at: recheckOwn.recheckRequestedAt, by: recheckOwn.recheckRequestedBy, reason: recheckOwn.recheckReason }
      : recheckLegacy ? { at: petition.labRecheckRequestedAt, by: petition.labRecheckRequestedBy, reason: petition.labRecheckReason } : null,
    labReturnNote: entry?.labReturnNote ?? (single ? petition?.labReturnNote : null) ?? null,
    qcReturnNote: entry?.qcReturnNote ?? (single ? petition?.qcReturnNote : null) ?? null,
    conclusion: entry?.conclusion ?? final?.conclusion ?? (single ? petition?.conclusion : null) ?? null,
    conclusionNote: entry && 'conclusionNote' in entry && entry.conclusionNote !== undefined
      ? entry.conclusionNote
      : (single ? petition?.conclusionNote : null) ?? null,
  };
}

function slipSetStates(petition) {
  return approvalSlipSets(petition).map((set) => slipSetState(petition, set));
}

/** หาหรือสร้างรายการ slipStates ของชุด (ใช้ตอนเขียน) */
function ensureSlipEntry(doc, key) {
  if (!Array.isArray(doc.slipStates)) doc.slipStates = [];
  let entry = doc.slipStates.find((e) => e.key === key);
  if (!entry) { doc.slipStates.push({ key }); entry = doc.slipStates.find((e) => e.key === key); }
  return entry;
}

module.exports = { slipSetState, slipSetStates, ensureSlipEntry };

