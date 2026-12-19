import type { Petition, PetitionStatus } from '@/types/petition.types';
import { statusBadge, toneBadge, type StatusBadge, type PetitionStatusStep } from './statusBadge';
import { isLabAwaitingSgConfirmation, SG_PENDING_LABEL } from './sgConfirmation';
import { hasPartialLabelReceipt, labelReceiptProgress } from './labelReceipt';

/**
 * Per-side receive status (Lab / QC), with legacy backward-compat.
 *
 * ใบที่รับก่อนมีฟีเจอร์แยก Lab/QC มีแต่ field รวม `receivedBy`/`receivedAt`
 * (ไม่มี `labReceivedAt`/`qcReceivedAt`). ถือว่าเป็น "legacy received" แล้วให้
 * `receivedBy`/`receivedAt` นับเป็นของฝั่งที่ถาม (ทั้ง Lab และ QC) — ใบเก่าจึง
 * โชว์ว่ารับแล้ว + ชื่อผู้รับได้
 *
 * ใบใหม่ที่มี side field อย่างน้อยหนึ่งฝั่งแล้ว จะ "ไม่" fallback — กันไม่ให้
 * ใบ mixed (เช่น Lab รับก่อน) แสดงผู้รับฝั่ง Lab เป็นผู้รับฝั่ง QC ผิดๆ
 */
export function isLegacyReceived(p: Pick<Petition, 'labReceivedAt' | 'qcReceivedAt' | 'receivedAt'>): boolean {
  return !p.labReceivedAt && !p.qcReceivedAt && !!p.receivedAt;
}

type ReceiveFields = Pick<
  Petition,
  | 'labReceivedAt'
  | 'labReceivedBy'
  | 'labCompletedAt'
  | 'labApprovedAt'
  | 'labRecheckRequestedAt'
  | 'qcReceivedAt'
  | 'qcReceivedBy'
  | 'qcCompletedAt'
  | 'receivedAt'
  | 'receivedBy'
  | 'assignedTo'
>;

export function labReceivedAt(p: ReceiveFields): string | null | undefined {
  return p.labReceivedAt ?? (isLegacyReceived(p) ? p.receivedAt : null);
}

export function labReceivedBy(p: ReceiveFields): string | undefined {
  return p.labReceivedBy ?? (isLegacyReceived(p) ? p.receivedBy : undefined);
}

/** Lab รับตัวอย่างแล้ว หรือรับทีละป้ายไปแล้วบางป้าย — เข้าไปเริ่มงาน/กรอกผลของป้ายที่รับแล้วได้ */
export function labWorkReceived(p: ReceiveFields): boolean {
  return !!labReceivedAt(p) || hasPartialLabelReceipt(p as unknown as Petition, 'lab');
}

export function qcReceivedAt(p: ReceiveFields): string | null | undefined {
  return p.qcReceivedAt ?? (isLegacyReceived(p) ? p.receivedAt : null);
}

/** QC รับตัวอย่างแล้ว หรือรับทีละใบนำส่งไปแล้วบางป้าย — เข้าไปกรอกผลของป้ายที่รับแล้วได้ */
export function qcWorkReceived(p: ReceiveFields): boolean {
  return !!qcReceivedAt(p) || hasPartialLabelReceipt(p as unknown as Petition, 'qc');
}

export function qcReceivedBy(p: ReceiveFields): string | undefined {
  return p.qcReceivedBy ?? (isLegacyReceived(p) ? p.receivedBy : undefined);
}

/** ป้าย "รอรับ" — คำขอที่รับทีละป้ายแล้วบางส่วนแสดงความคืบหน้า เช่น "รับแล้ว 1/2 ป้าย" */
function waitingReceiveBadge(p: ReceiveFields, side: 'qc' | 'lab'): StatusBadge {
  // caller บางจุดส่งมาเฉพาะ field รับตัวอย่าง (ไม่มี items/เลขป้าย) — helper คืน null เอง
  const progress = labelReceiptProgress(p as unknown as Petition, side);
  return progress?.received ? toneBadge('warning', `รับแล้ว ${progress.received}/${progress.total} ป้าย`) : toneBadge('warning', 'รอรับ');
}

/**
 * สถานะที่โชว์ในลิสต์ "การทดสอบ Lab" — อิง track ของ Lab เอง ไม่ใช่ status รวม.
 *
 * petition.status เป็นตัวเดียวใช้ร่วมทั้ง Lab/QC พอ QC รับ+assign จะกลายเป็น
 * `inProgress` ("QC กำลังตรวจ") ทั้งที่ Lab ยังไม่ได้รับตัวอย่าง ถ้าโชว์ตรงๆ
 * ฝั่ง Lab จะเห็น "QC กำลังตรวจ" ผิด — ต้องรับตัวอย่างก่อน assign
 */
/** เจ้าหน้าที่รับงานที่หัวหน้า assign แล้ว (งานเก่าที่เริ่มบันทึกผลไปแล้วถือว่ารับแล้ว) */
export function isLabWorkAccepted(
  p: Pick<Petition, 'assignedTo' | 'firstResultAt' | 'labCompletedAt'> & Partial<Pick<Petition, 'reviewHistory' | 'slipStates'>> & { labGroupKey?: string },
): boolean {
  // การ์ดรายชุดใบนำส่ง (งานพ่วง) ที่มีผู้รับของชุดเอง: ดูการเริ่มงานของชุดนั้น
  const own = p.labGroupKey ? p.slipStates?.find((e) => e.key === p.labGroupKey)?.assignee : undefined;
  if (own?.employeeId || own?.name) return !!(own.acceptedAt || p.labCompletedAt);
  // งานที่ assign แล้ว ต้องกดเริ่มงาน (acceptedAt) เอง; firstResultAt อาจมาจากการบันทึกผลฝั่ง QC/ผลทางกายภาพ จึงไม่นับ
  if (p.assignedTo?.employeeId || p.assignedTo?.name) return !!(p.assignedTo.acceptedAt || p.labCompletedAt);
  return !!(p.assignedTo?.acceptedAt || p.firstResultAt || p.labCompletedAt)
    || (p.reviewHistory ?? []).some((r) => r.action === 'startTesting');
}

// mirror ของ buildLabTrack ใน server/lib/petitionStatusLog.js
export function labTrackStatusBadge(p: ReceiveFields & { status: PetitionStatus }): StatusBadge {
  if (p.status === 'approved') return toneBadge('success', 'ผลวิเคราะห์ออกแล้ว');
  if (p.status === 'rejected') return statusBadge(p.status);
  if (p.labApprovedAt) return toneBadge('warning', 'Lab ออกผลแล้วรอ QC ยืนยันผล');
  if (p.labCompletedAt) return toneBadge('warning', 'เจ้าหน้าที่บันทึกผลแล้วรออนุมัติ');
  // caller บางจุดส่งมาเฉพาะ field รับตัวอย่าง (ไม่มี items) — helper คืน false เองเมื่อไม่มี items
  if (isLabAwaitingSgConfirmation(p as unknown as Petition)) return toneBadge('warning', SG_PENDING_LABEL);
  if (!labReceivedAt(p) && (!p.assignedTo || !labWorkReceived(p))) return waitingReceiveBadge(p, 'lab');
  if (!p.assignedTo) return toneBadge('info', 'Lab รับงานแล้ว รอ assign');
  if (!isLabWorkAccepted(p)) return toneBadge('warning', 'Lab มอบหมายงานแล้ว รอเจ้าหน้าที่รับ');
  return toneBadge('info', 'เจ้าหน้าที่กำลังดำเนินการวิเคราะห์');
}

/**
 * Re-check ฝั่ง Lab ที่ยังไม่ถูกปิดด้วยการออกผลของหัวหน้า Lab — วันที่ทำซ้ำอาจไม่ใช่
 * คนเดิม จึงต้องให้งานกลับมาบนบอร์ด Assign เพื่อเปลี่ยนผู้รับงานได้
 */
export function isLabRecheckPending(
  p: Pick<Petition, 'labRecheckRequestedAt' | 'labApprovedAt'> & { status: PetitionStatus },
): boolean {
  if (!p.labRecheckRequestedAt) return false;
  if (p.status === 'approved' || p.status === 'rejected') return false;
  if (!p.labApprovedAt) return true;
  return new Date(p.labApprovedAt).getTime() < new Date(p.labRecheckRequestedAt).getTime();
}

/**
 * Re-check รอบที่ยังเปิดให้หัวหน้าเปลี่ยนผู้รับงานที่เริ่มแล้วได้ — mirror server/lib/petitionEstimate.js isLabRecheckOpenForReassign
 * สั่งผ่าน /lab-recheck (labRecheckCount > 0), ยังไม่ออกผลรอบใหม่ และยังไม่มีใครกดเริ่มงาน/บันทึกผลหลังเวลาสั่ง Re-check
 */
export function isLabRecheckOpenForReassign(
  p: Pick<Petition, 'labRecheckRequestedAt' | 'labApprovedAt' | 'labCompletedAt' | 'assignedTo' | 'substanceAssignments'> & { status: PetitionStatus; labRecheckCount?: number },
): boolean {
  if (!((p.labRecheckCount ?? 0) > 0) || !isLabRecheckPending(p)) return false;
  const requested = new Date(p.labRecheckRequestedAt as string).getTime();
  const after = (value?: string | Date | null) => Boolean(value) && new Date(value as string).getTime() >= requested;
  if (after(p.labCompletedAt)) return false;
  if (after(p.assignedTo?.acceptedAt)) return false;
  return !(p.substanceAssignments ?? []).some((e) => after(e.acceptedAt));
}

export function labAssignBoardStatusBadge(
  p: ReceiveFields & { status: PetitionStatus },
  assigned?: boolean,
): StatusBadge {
  if (isLabRecheckPending(p)) return toneBadge('warning', 'Re-check · เปลี่ยนผู้รับงานได้');
  if (assigned) return toneBadge('info', 'assign แล้ว');
  // ตัวอย่างยังไม่ถึง Lab (assign ล่วงหน้าได้) → "กำลังส่งตัวอย่าง"
  if (!labReceivedAt(p)) return statusBadge('deliveringQC');
  return toneBadge('success', 'รับตัวอย่างแล้ว');
}

/**
 * สถานะที่โชว์ในลิสต์ "การทดสอบ QC" — อิง track ของ QC เอง (คู่ขนานกับ labTrackStatusBadge).
 *
 * ต่างจาก petitionStatusBadge (สถานะรวมทั้งใบ เช่น "QC ตรวจครบ · รอส่วนอื่น") — หน้า QC
 * ควรเห็นเฉพาะความคืบหน้าของ track QC เอง ก่อน QC รับให้โชว์ "รอรับ" เสมอ
 */
/**
 * การ์ด QC 1 ใบนำส่ง (card จาก splitPetitionByQcSlip) ถือว่าเสร็จเมื่อคำร้องปิด QC ทั้งหมด
 * หรือทุกรายการของการ์ดนี้อยู่ในใบนำส่งที่บันทึกแล้ว (qcCompletedSlips) — ไม่ต้องรอใบอื่นใน Petition เดียวกัน
 */
export function isQcCardSaved(p: {
  qcCompletedAt?: string | null;
  qcCompletedSlips?: Array<{ itemSeqs?: number[] }>;
  items?: Array<{ seq: number; sendToQc?: boolean }>;
}): boolean {
  if (p.qcCompletedAt) return true;
  const saved = new Set((p.qcCompletedSlips ?? []).flatMap((s) => s.itemSeqs ?? []).map(Number));
  const items = (p.items ?? []).filter((item) => item.sendToQc !== false);
  return items.length > 0 && items.every((item) => saved.has(Number(item.seq)));
}

export function qcTrackStatusBadge(p: ReceiveFields & { status: PetitionStatus }): StatusBadge {
  if (!qcReceivedAt(p) && !qcWorkReceived(p)) return waitingReceiveBadge(p, 'qc');
  if (['success', 'approved', 'rejected'].includes(p.status)) return statusBadge(p.status);
  if (!p.qcCompletedAt && isQcCardSaved(p as Parameters<typeof isQcCardSaved>[0])) return toneBadge('success', 'บันทึกผล QC แล้ว');
  if (p.status === 'deliveringQC') return statusBadge('pendingReview');
  if (p.qcCompletedAt) return toneBadge('warning', 'รอ Final Result');
  // ค่า config ของ inProgress = "QC กำลังตรวจ" อยู่แล้ว จึงปล่อยผ่านลง statusBadge ได้เลย
  return statusBadge(p.status);
}

const isClosedStatus = (status: PetitionStatus): boolean =>
  ['success', 'approved', 'rejected'].includes(status);

/** เติม `current` = step แรกที่ยังไม่ done (mirror ของ petitionStatusSteps) */
function withCurrentStep(steps: PetitionStatusStep[]): PetitionStatusStep[] {
  const firstOpen = steps.find((step) => !step.done);
  return steps.map((step) => ({ ...step, current: step === firstOpen }));
}

/**
 * Timeline เฉพาะ track Lab สำหรับหน้า /lab-testing:
 *   Assign → รับตัวอย่าง → Lab → ออกผล Lab
 * มอบหมายงานได้ก่อนรับตัวอย่าง (เลือกเลขตัวอย่างตอนสแกนรับ) จึงวาง Assign ไว้ก่อน
 * step กลางนับ done เมื่อ field ตัวเองมีหรือใบปิดแล้ว; step ออกผลผูกกับ labApprovedAt ล้วน
 */
export function labTrackStatusSteps(petition: Petition): PetitionStatusStep[] {
  const closed = isClosedStatus(petition.status);
  return withCurrentStep([
    { key: 'assigned', label: 'Assign', done: !!petition.assignedTo || closed },
    { key: 'received', label: 'รับตัวอย่าง', done: !!labReceivedAt(petition) || closed },
    { key: 'lab', label: 'Lab', done: !!petition.labCompletedAt || closed },
    { key: 'lab-approval', label: 'ออกผล Lab', done: !!petition.labApprovedAt },
  ]);
}

/**
 * Timeline เฉพาะ track QC สำหรับหน้า /qc-testing:
 *   รับตัวอย่าง → QC → ออก Final Result (QC ไม่มีขั้น Assign — มีเฉพาะ Lab)
 * step ปลายทางผูกกับ status === 'approved' (ตรงกับ petitionStatusSteps)
 */
export function qcTrackStatusSteps(petition: Petition): PetitionStatusStep[] {
  const closed = isClosedStatus(petition.status);
  // รับทีละใบนำส่ง: รับบางป้ายแล้วนับว่ารับตัวอย่างแล้ว
  const received = qcWorkReceived(petition);
  const recorded = isQcCardSaved(petition) || closed;
  const steps: PetitionStatusStep[] = petition.status === 'deliveringQC' && !received
    ? [{ key: 'delivering', label: 'กำลังส่งตัวอย่าง', done: false }]
    : [];
  steps.push(
    { key: 'received', label: 'รับตัวอย่าง', done: received || closed },
    { key: 'qc', label: 'QC กำลังวิเคราะห์', done: recorded },
    { key: 'qc-recorded', label: 'บันทึกผลแล้ว', done: recorded },
    { key: 'qc-approval', label: 'ออก Final Result', done: petition.status === 'approved' },
  );
  return withCurrentStep(steps);
}
