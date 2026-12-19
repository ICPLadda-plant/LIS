// ===== Petition status =====
export type PetitionStatus =
  | 'deliveringQC'
  | 'sampleSent'
  | 'pendingReview'
  | 'inProgress'
  | 'success'
  | 'approved'
  | 'rejected';

export const PETITION_STATUSES: PetitionStatus[] = [
  'deliveringQC',
  'sampleSent',
  'pendingReview',
  'inProgress',
  'success',
  'approved',
  'rejected',
];

export type StatusBadgeVariant =
  | 'primary' | 'primary-soft'
  | 'yellow' | 'yellow-soft'
  | 'green' | 'green-soft'
  | 'red' | 'red-soft'
  | 'blue' | 'blue-soft'
  | 'purple' | 'purple-soft'
  | 'gray' | 'gray-soft';

export const PETITION_STATUS_CONFIG: Record<
  PetitionStatus,
  { label: string; variant: StatusBadgeVariant }
> = {
  deliveringQC:  { label: 'กำลังส่งตัวอย่าง', variant: 'yellow-soft' },
  sampleSent:    { label: 'ส่งตัวอย่างแล้ว',  variant: 'primary-soft' },
  pendingReview: { label: 'รับตัวอย่างแล้ว',  variant: 'yellow-soft' },
  inProgress:    { label: 'กำลังดำเนินการ',     variant: 'blue-soft' },
  success:       { label: 'ทดสอบเสร็จสิ้น',  variant: 'green-soft' },
  approved:      { label: 'เสร็จสิ้น', variant: 'purple-soft' },
  rejected:      { label: 'Rework',    variant: 'red-soft' },
};

// ===== Department =====
export type PetitionDept = 'production' | 'rm' | 'fg';
export type PetitionRouteTarget = 'qc' | 'lab';

export const PETITION_DEPT_LABELS: Record<PetitionDept, string> = {
  production: 'แผนกผลิต',
  rm: 'แผนก RM (วัตถุดิบ)',
  fg: 'แผนก FG (สินค้าสำเร็จรูป)',
};

// batch ที่ลงท้าย '1' หรือ '6' = lab batch (ต้องยื่นใบคำขอรับบริการ)
export function isLabBatch(batchNo: string): boolean {
  const last = batchNo.trim().slice(-1);
  return last === '1' || last === '6';
}

// ===== Items =====
export type ItemCondition = 'normal' | 'defective';

export interface PetitionItem {
  seq: number;
  sampleName: string;
  commonName?: string;
  batchNo: string;
  labReportNo?: string;
  lotNo?: string;
  productionDate?: string | null;
  submissionNo?: string;
  packageUnit?: string;
  testUnit?: string;
  testItems?: string;
  sendToLab?: boolean;
  /** ฝ่ายผลิตเลือกส่ง QC ต่อ batch — undefined (คำร้องเก่า) = ส่ง QC */
  sendToQc?: boolean;
  MF_Before?: string | null;
  MF_Lasted?: string | null;
  MF_GapDays?: number | null;
  MF_BatchAfterGap?: number | null;
  MF_ConsecutivePassCount?: number | null;
  note?: string;
  sampleQuantity?: number;
  labelManufacturer?: string;
  labelSeller?: string;
  labelQuantity?: string;
  labelQuantities?: string[];
  /** ฝั่งของแต่ละตัวอย่างใน labelQuantities (ลำดับเดียวกัน) — ไม่มีค่า = ใช้กฎปริมาณน้อย QC / มาก LAB */
  labelQuantitySides?: Array<'qc' | 'lab'>;
  /** ส่วนของ batch ที่เก็บตัวอย่าง (บน/กลาง/ล่าง/...) — ว่าง = ทั่วไป/รวม */
  part?: string;
  /** รหัสบรรทัดจาก Production — รหัสต่างกัน = คนละตัวอย่าง */
  lineRef?: string;
  /** ชุดตัวอย่างใน batch + ส่วนเดียวกันที่หมายเหตุต่างกัน (1, 2, ...) — คนละใบนำส่ง */
  labelGroup?: string;
  labelSampledBy?: string;
  labelSampledDate?: string;
  collectDate?: string;
  labelRemark?: string;
  sampleId?: string;
  sampleIdAt?: string;
  // รหัสสินค้าจาก Master Item (item_no) ของแถวที่เลือก — คนละเรื่องกับ sampleId
  // ซึ่งเป็น key ของ Approval/PhysicalResult (ซ้ำกันข้าม item ไม่ได้). ใช้ขับ
  // "หมวดหมู่ย่อย (prefix code)" + "กลุ่ม Item" ของ parameter — ดู getItemSubCategory.
  itemNo?: string;
  condition?: ItemCondition;
  /** ตัวอย่างกลุ่มน้ำที่ส่ง Lab: เวลาที่ QC ยืนยันค่า ถพ. (ยังไม่ยืนยัน = Lab ยังรับงานไม่ได้) */
  sgConfirmedAt?: string | null;
  sgConfirmedBy?: string;
  /** ค่า ถพ. / อุณหภูมิ ณ ตอนกดยืนยันครั้งล่าสุด */
  sgConfirmedValue?: string;
  sgConfirmedTemperature?: string;
}

// ===== Submitter (ผู้ยื่นคำขอ) =====
export interface PetitionSubmitter {
  employeeId?: string;
  name: string;
  email?: string;
  department?: string;
  submittedAt: string;
}

// ===== Deliverer (ผู้นำส่ง) =====
export interface PetitionDeliverer {
  employeeId?: string;
  name: string;
  email?: string;
}

// ===== Review history =====
export type ReviewAction = 'note' | 'approve' | 'reject' | 'startTesting';

export interface SpecificGravity {
  seq: number;
  sampleName: string;
  value?: string;
}

export interface ReviewEntry {
  action: ReviewAction;
  reviewedBy: string;
  reviewedAt: string;
  note?: string;
  specificGravities?: SpecificGravity[];
}

export interface PetitionAssignee {
  employeeId: string;
  name: string;
  department?: string;
  position?: string;
  assignedAt?: string;
  assignedBy?: string;
  acceptedAt?: string | null;
  acceptedBy?: string;
  completedAt?: string | null;
  completedBy?: string;
}

/** มอบหมายแยกตามสาร (groupKey) */
export interface PetitionSubstanceAssignment extends PetitionAssignee {
  groupKey: string;
}

export interface PetitionAssignedMachine {
  machineId: string;
  code: string;
  name: string;
  location?: string;
  // Substance identity — when a petition has multiple substances, each substance
  // group (items sharing sampleName + commonName) gets its own machine assignment.
  sampleName?: string;
  commonName?: string;
  standardTimeId?: string;
  estimatedMinutes?: number;
  estimatedSource?: string;
}

// ===== Audit log =====
export type PetitionAuditEvent =
  | 'created'
  | 'statusChanged'
  | 'assigned'
  | 'reviewed'
  | 'updated'
  | 'deleted'
  | 'received'
  | 'accepted'
  | 'resultEntered'
  | 'resultUpdated';

export interface PetitionAuditLogEntry {
  _id: string;
  petitionId: string;
  petitionNo: string;
  event: PetitionAuditEvent;
  fromStatus?: PetitionStatus;
  toStatus?: PetitionStatus;
  actor?: string;
  note?: string;
  metadata?: Record<string, unknown>;
  createdAt: string;
}

export const PETITION_AUDIT_EVENT_LABELS: Record<PetitionAuditEvent, string> = {
  created: 'สร้างคำร้อง',
  statusChanged: 'เปลี่ยนสถานะ',
  assigned: 'มอบหมาย',
  reviewed: 'พิจารณา',
  updated: 'แก้ไขข้อมูล',
  deleted: 'ลบคำร้อง',
  received: 'รับตัวอย่าง',
  accepted: 'เจ้าหน้าที่รับงาน',
  resultEntered: 'ใส่ค่า QC',
  resultUpdated: 'แก้ค่า QC',
};

// ===== Phase 2 tracking (for parameters with hasPhases=true) =====
export interface PhaseTriggerInfo {
  parameterId: string;
  parameterName?: string;
  fieldLabel: string;
  itemSeq: number;
  triggeredAt: string;
}

export type PetitionPhase = 1 | 2;

export interface ProductionWorkflow {
  requestNo?: string;
  requesterEmail?: string;
  lisPetitionNo?: string;
  petitionNo?: string;
  lisStatus?: string;
  lisSent?: boolean;
  sentAt?: string | null;
}

// ===== Petition (discriminated by dept) =====
export interface AdditionalSampleRequest {
  _id: string;
  qrCode: string;
  side: 'qc' | 'lab';
  reason: string;
  items: { itemSeq: number; quantity: number; weights?: number[] }[];
  requestedAt: string;
  requestedBy: { name: string; email?: string; employeeId?: string };
  status: 'requested' | 'sent' | 'received';
  sentAt?: string;
  receivedAt?: string;
  receivedBy?: { name: string };
  previousResults?: unknown[];
  currentPhase?: PetitionPhase;
  phase2DueAt?: string | null;
  phase2UnlockedAt?: string | null;
  phase2TriggeredBy?: PhaseTriggerInfo | null;
}

interface PetitionBase {
  _id: string;
  petitionNo: string;
  dept: PetitionDept;
  status: PetitionStatus;
  submittedBy: PetitionSubmitter;
  deliveredBy?: PetitionDeliverer;
  /** QC รายวันที่ฝ่ายผลิตเลือก ("สุ่มโดย" บนป้าย / ผู้นำส่งที่ /scanner) */
  sampledBy?: { employeeId?: string; name: string };
  items: PetitionItem[];
  routeTargets?: PetitionRouteTarget[];
  /**
   * เลขที่ป้ายนำส่งตัวอย่าง: qc = "P01", lab = "L01", year = ปี พ.ศ. เต็ม (server ออกเลขให้)
   * groups = เลขแยกตามกลุ่ม batch + ส่วน (key = "BATCH|ส่วน"); คำขอเก่าที่ไม่มี groups ใช้ qc/lab ระดับคำขอ
   */
  sampleLabelNumbers?: { qc?: string; lab?: string; year?: number; groups?: Array<{ key: string; qc?: string; lab?: string }> };
  additionalSampleRequests?: AdditionalSampleRequest[];
  scannedAdditionalSampleId?: string;
  scannedItemSeq?: number;
  scannedAdditionalSampleCode?: string;
  priority?: 0 | 1;
  cause?: string;
  reviewHistory?: ReviewEntry[];
  assignedTo?: PetitionAssignee | null;
  substanceAssignments?: PetitionSubstanceAssignment[];
  assignedMachines?: PetitionAssignedMachine[];
  prodOrderNos?: string[];
  productionWorkflow?: ProductionWorkflow;
  deletedAt?: string | null;
  deletedBy?: string;
  cancellation?: { reason?: string; by?: string; at?: string };
  sampleSentAt?: string | null;
  receivedAt?: string | null;
  receivedBy?: string;
  labReceivedAt?: string | null;
  labReceivedBy?: string;
  labDailyRunNo?: string;
  qcReceivedAt?: string | null;
  qcReceivedBy?: string;
  /** รับตัวอย่างทีละป้าย: key = กลุ่มใน sampleLabelNumbers.groups; ฝั่งนั้นนับว่ารับแล้วเมื่อครบทุกป้าย */
  labelReceipts?: Array<{ key: string; side: 'qc' | 'lab'; receivedAt?: string; receivedBy?: string; runNo?: string }>;
  /** ส่งตัวอย่างทีละใบนำส่ง: key = กลุ่มใน sampleLabelNumbers.groups; sampleSentAt ตั้งเมื่อส่งครบทุกใบ */
  labelDeliveries?: Array<{ key: string; sentAt?: string; sentBy?: string; deliveredBy?: string }>;
  labCompletedAt?: string | null;
  labCompletedBy?: string;
  qcCompletedAt?: string | null;
  qcCompletedBy?: string;
  labApprovedAt?: string | null;
  labApprovedBy?: string;
  /** คำร้อง PACLOBUTRAZOL เฉพาะ Admin — เห็นและรับงานได้เฉพาะ role admin */
  adminOnly?: boolean;
  // กด Re-check ฝั่ง Lab — งานกลับไปโชว์บนบอร์ด Assign ให้เปลี่ยนผู้รับงานได้จนกว่าหัวหน้า Lab ออกผล
  labRecheckRequestedAt?: string | null;
  labRecheckRequestedBy?: string;
  labRecheckReason?: string;
  /** ผลทบทวนคำขอ — ใช้เมื่อคำร้องไม่มีใบ L */
  labAgreementReview?: import('./labRequest.types').LabAgreementReview;
  labRecheckCount?: number;
  /** เวลาที่คาดว่าจะได้รับผล Lab — บันทึกตอนกด "เริ่มงาน" / เปลี่ยนเครื่อง / Re-check */
  labExpected?: {
    startedAt: string;
    at: string;
    minutes: number;
    estimated: boolean;
    basis: Array<{ code: string; name?: string; minutes: number; source: "standard" | "default"; standardTimeId?: string; estimatedSource?: string }>;
  } | null;
  /** มีค่าเมื่อผู้รับผิดชอบกด "แก้ไข" ผล Lab ที่บันทึกแล้วและยังไม่กดบันทึก/ยกเลิก */
  labEditSession?: { startedAt: string; startedBy?: string; reason: string; slip?: string; itemSeqs?: number[] } | null;
  qcCompletedSlips?: { key: string; slip: string; itemSeqs: number[]; completedAt: string; completedBy?: string }[];
  labCompletedSlips?: { slip: string; itemSeqs: number[]; completedAt: string; completedBy?: string; approvedAt?: string; approvedBy?: string; abnormal?: boolean; abnormalNote?: string }[];
  /** ออกผล Lab ทั้งคำร้องแบบผลผิดปกติ (อนุมัติตามค่าที่ได้ — ไม่ใช่ตัดสินว่าผ่าน) */
  labApprovedAbnormal?: boolean;
  labReturnNote?: string;
  qcReturnNote?: string;
  labRedoExplanation?: string;
  qcRedoExplanation?: string;
  firstResultAt?: string | null;
  completedAt?: string | null;
  conclusion?: "pass" | "accepted-oos" | "returned-to-requester" | null;
  conclusionNote?: string;
  // 2-phase testing
  currentPhase?: PetitionPhase;
  phase2UnlockedAt?: string | null;
  phase2DueAt?: string | null;
  phase2TriggeredBy?: PhaseTriggerInfo | null;
  revisionOf?: string | null;
  approvedAt?: string | null;
  rejectedAt?: string | null;
  /** อนุมัติ/ไม่อนุมัติรายรายการ (ต่อ item.seq ต่อฝั่ง) — ดู src/lib/itemApprovals.ts */
  itemApprovals?: PetitionItemApproval[];
  /** ออก Final Result ทีละชุดใบนำส่ง (batch + ส่วน) — ชุดสุดท้ายปิดคำร้อง */
  finalResultSets?: { key: string; labels: string[]; itemSeqs: number[]; at: string; by?: string; conclusion?: string }[];
  /** สถานะรายชุดใบนำส่ง (batch + ส่วน) — ไม่มีจึงใช้ฟิลด์ระดับคำร้อง ดู src/lib/slipSetState.ts */
  slipStates?: PetitionSlipState[];
  createdAt: string;
  updatedAt: string;
}

export interface PetitionSlipState {
  key: string;
  assignee?: PetitionAssignee | null;
  recheckRequestedAt?: string | null;
  recheckRequestedBy?: string;
  recheckReason?: string;
  labReturnNote?: string;
  qcReturnNote?: string;
  conclusion?: string;
  conclusionNote?: string;
}

export interface PetitionItemApproval {
  seq: number;
  side: "qc" | "lab";
  status: "approved" | "rejected";
  conclusion?: "pass" | "accepted-oos";
  note?: string;
  by?: string;
  at?: string;
  source?: "qc-approval" | "lab-head-edit";
}

export interface ProductionPetition extends PetitionBase {
  dept: 'production';
}

export interface RmPetition extends PetitionBase {
  dept: 'rm';
}

export interface FgPetition extends PetitionBase {
  dept: 'fg';
}

export type Petition = ProductionPetition | RmPetition | FgPetition;

// ===== QC Test Results =====
export interface QCTestResult {
  _id?: string;
  sampleRoundId?: string;
  petitionId: string;
  petitionNo?: string;
  itemSeq: number;
  sampleId?: string;
  sampleName?: string;
  commonName?: string;
  parameterId: string;
  parameterName?: string;
  values: Record<string, unknown>;
  // Phase 2 retest values after a trigger/timer unlocks the second pass.
  valuesPhase2?: Record<string, unknown>;
  // For multiEntry parameters — array of per-entry value-objects.
  entries?: Record<string, unknown>[];
  /** หมายเหตุของผู้บันทึกผล ต่อ parameter ต่อตัวอย่าง (QC และ Lab) — ไม่พิมพ์ใน COA */
  remark?: string;
  remarkBy?: { name: string; email?: string };
  remarkAt?: string;
  enteredBy?: { name: string; email: string };
  enteredAt?: string;
  updatedBy?: { name: string; email: string };
  updatedAt?: string;
}

export interface SaveQCResultPayload {
  sampleRoundId?: string;
  groupKey?: string;
  petitionId: string;
  petitionNo?: string;
  itemSeq: number;
  sampleId?: string;
  sampleName?: string;
  commonName?: string;
  parameterId: string;
  parameterName?: string;
  fieldLabel: string;
  value: unknown;
  /** ค่าที่ผู้ใช้เห็นก่อนแก้ ใช้กันการบันทึกทับค่าใหม่จากผู้ใช้อื่น */
  expectedValue?: unknown;
  // For multiEntry parameters — which entry row this field write targets.
  entryIndex?: number;
  enteredBy: { name: string; email: string };
  // true = ระบบเติมค่าให้เอง (ค่าประจำวัน/เลขที่ Standard) — ไม่นับคนที่เปิดหน้าเป็นผู้บันทึกผล
  autoFilled?: boolean;
  // 1 = Phase 1 (default, ค่าก่อน), 2 = Phase 2 retest values
  phase?: PetitionPhase;
  overrideReason?: string;
}
