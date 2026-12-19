const mongoose = require('mongoose');
const { softDeletePlugin } = require('../lib/softDelete');

const PetitionItemSchema = new mongoose.Schema(
  {
    seq: { type: Number, required: true },
    sampleName: { type: String, required: true },
    commonName: String,
    batchNo: String,
    labReportNo: String, // เลขที่รายงานผล 10 หลัก กำหนดตอนหัวหน้า Lab ออกผล
    lotNo: String,
    productionDate: String,
    submissionNo: String,
    packageUnit: String,
    testUnit: String,
    testItems: String,
    sendToLab: Boolean,
    // ฝ่ายผลิตเลือก "ส่งวิเคราะห์ QC" ต่อ batch — undefined (คำร้องเก่า) = ส่ง QC
    sendToQc: Boolean,
    note: String,
    sampleQuantity: { type: Number, default: 1 },
    labelManufacturer: String,
    labelSeller: String,
    labelQuantity: String,
    labelQuantities: [String],
    // ฝั่งของแต่ละตัวอย่างใน labelQuantities ('qc' | 'lab') — Production ส่งได้หลายชิ้นต่อฝั่ง
    labelQuantitySides: [String],
    // ส่วนของ batch ที่เก็บตัวอย่าง (บน/กลาง/ล่าง/...) — ว่าง = ทั่วไป/รวม
    part: String,
    // รหัสบรรทัดจาก Production: รหัสต่างกัน = คนละตัวอย่าง (ไม่รวมแถวให้)
    lineRef: String,
    // ชุดตัวอย่างใน batch + ส่วนเดียวกันที่หมายเหตุต่างกัน (1, 2, ...) — คนละใบนำส่ง (sampleLabelGroupKey)
    labelGroup: String,
    labelSampledBy: String,
    labelSampledDate: String,
    collectDate: String,
    labelRemark: String,
    sampleId: String,
    // เวลาที่ใส่เลขตัวอย่าง Lab — ใช้หาตัวอย่างที่รับวันนี้ (ใบ F-CHM-01-01)
    sampleIdAt: Date,
    // รหัส Master Item (item_no) ของแถวที่เลือก — คนละเรื่องกับ sampleId ซึ่งเป็น key
    // ของ Approval/PhysicalResult. ใช้ขับ "หมวดหมู่ย่อย (prefix code)" + "กลุ่ม Item"
    // ตอนจับคู่ parameter (ดู src/lib/petitionTestItems.ts)
    itemNo: String,
    condition: { type: String, enum: ['normal', 'defective'] },
    // ตัวอย่างกลุ่มน้ำที่ส่ง Lab: QC ยืนยันค่า ถพ. + อุณหภูมิแล้วจึงปล่อยงานไป Lab (ดู lib/sgConfirmation.js)
    sgConfirmedAt: Date,
    sgConfirmedBy: String,
    sgConfirmedValue: String,
    sgConfirmedTemperature: String,
  },
  { _id: false },
);

const SpecificGravitySchema = new mongoose.Schema(
  { seq: Number, sampleName: String, value: String },
  { _id: false },
);

const ReviewEntrySchema = new mongoose.Schema(
  {
    action: {
      type: String,
      enum: ['note', 'approve', 'reject', 'startTesting', 'lab-approve', 'lab-reject', 'lab-recheck', 'additional-request'],
      required: true,
    },
    reviewedBy: { type: String, required: true },
    reviewedAt: { type: Date, required: true, default: Date.now },
    note: String,
    specificGravities: [SpecificGravitySchema],
  },
  { _id: false },
);

const PetitionAssigneeSchema = new mongoose.Schema(
  {
    employeeId: { type: String, required: true },
    name: { type: String, required: true },
    department: String,
    position: String,
    assignedAt: { type: Date, default: Date.now },
    assignedBy: String,
    // เจ้าหน้าที่กดรับงานหลังหัวหน้า assign — เริ่มนับเวลาคาดว่าจะได้รับผลจากตรงนี้
    acceptedAt: Date,
    acceptedBy: String,
  },
  { _id: false },
);

const PetitionAssignedMachineSchema = new mongoose.Schema(
  {
    machineId: { type: String, required: true },
    code: { type: String, required: true },
    name: { type: String, required: true },
    location: String,
    // Substance identity — petition items sharing the same sampleName+commonName form
    // one substance group; each group is assigned its own machine(s).
    sampleName: String,
    commonName: String,
    standardTimeId: String,
    estimatedMinutes: Number,
    estimatedSource: String,
  },
  { _id: false },
);

const SubmittedBySchema = new mongoose.Schema(
  {
    employeeId: String,
    name: { type: String, required: true },
    email: String,
    department: String, // แผนกผู้ยื่น จาก HR/Microsoft
    submittedAt: { type: Date, default: Date.now },
  },
  { _id: false },
);

const DeliveredBySchema = new mongoose.Schema(
  {
    employeeId: String,
    name: { type: String, required: true },
    email: String,
  },
  { _id: false },
);

const ProductionWorkflowSchema = new mongoose.Schema(
  {
    requestNo: { type: String, index: true },
    requesterEmail: String,
    lisPetitionNo: String,
    petitionNo: String,
    lisStatus: String,
    lisSent: Boolean,
    sentAt: Date,
    // สถานะล่าสุดที่แจ้งกลับ Production แล้ว (lib/productionCallback.js)
    lastSyncKey: String,
    lastSyncAt: Date,
  },
  { _id: false },
);

const PetitionSchema = new mongoose.Schema(
  {
    petitionNo: { type: String, required: true, index: true },
    dept: {
      type: String,
      enum: ['production', 'rm', 'fg'],
      required: true,
      index: true,
    },
    routeTargets: [{ type: String, enum: ['qc', 'lab'] }],
    // เลขที่บนป้ายนำส่งตัวอย่าง (server/lib/sampleLabelNumber.js): qc = P01, lab = L01, year = ปี พ.ศ. เต็ม
    // groups = เลขแยกตามกลุ่ม batch + ส่วน (key = "BATCH|ส่วน"); qc/lab ระดับคำขอ = เลขแรกของคำขอ (คำขอเก่าใช้ค่านี้)
    sampleLabelNumbers: {
      type: new mongoose.Schema({
        qc: String,
        lab: String,
        year: Number,
        groups: {
          type: [new mongoose.Schema({ key: String, qc: String, lab: String }, { _id: false })],
          default: undefined,
        },
      }, { _id: false }),
      default: undefined,
    },
    status: {
      type: String,
      enum: ['deliveringQC', 'sampleSent', 'pendingReview', 'inProgress', 'success', 'approved', 'rejected'],
      default: 'deliveringQC',
      index: true,
    },
    // ลำดับความสำคัญของคำขอ (0 = ปกติ, ยิ่งมากยิ่งด่วน). ตอนนี้เก็บฝั่ง backend อย่างเดียว —
    // ยังไม่มี UI/route ให้แก้ค่านี้ ทุกคำขอจึงเป็น 0 จนกว่าจะเปิดใช้งานภายหลัง.
    priority: { type: Number, default: 0 },
    sampleSentAt: Date,
    receivedAt: Date,
    receivedBy: String,
    labReceivedAt: Date,
    labReceivedBy: String,
    labDailyRunNo: String, // เลขรันรายวัน 01.. ตามลำดับที่ Lab รับตัวอย่าง แสดงมุมขวาใบรายงานผลการวิเคราะห์
    qcReceivedAt: Date,
    qcReceivedBy: String,
    // รับตัวอย่างทีละป้าย (คำขอที่มีหลายเลขป้ายต่อฝั่ง): key = กลุ่มใน sampleLabelNumbers.groups
    // qcReceivedAt/labReceivedAt ตั้งเมื่อรับครบทุกป้ายของฝั่งนั้น
    labelReceipts: {
      // runNo = เลขลำดับรายวันของป้าย L นั้น (ฝั่ง lab) — คนละ L รับคนละวันได้คนละเลข
      type: [new mongoose.Schema({ key: String, side: { type: String, enum: ['qc', 'lab'] }, receivedAt: Date, receivedBy: String, runNo: String }, { _id: false })],
      default: undefined,
    },
    // ใบนำส่งที่ Production ยกเลิก/เปลี่ยน QC-Lab (routes/productionIntegration.js): เลขเดิมถูกถอดออกจาก sampleLabelNumbers.groups
    cancelledLabels: {
      type: [new mongoose.Schema({ key: String, side: { type: String, enum: ['qc', 'lab'] }, labelNo: String, reason: String, by: String, at: Date, replacedBy: String }, { _id: false })],
      default: undefined,
    },
    // ส่งตัวอย่างทีละใบนำส่ง (คำขอที่มีหลายกลุ่ม batch): key = กลุ่มใน sampleLabelNumbers.groups
    // sampleSentAt/status sampleSent ตั้งเมื่อส่งครบทุกใบ
    labelDeliveries: {
      type: [new mongoose.Schema({ key: String, sentAt: Date, sentBy: String, deliveredBy: String }, { _id: false })],
      default: undefined,
    },
    // Per-track completion ("บันทึกผล" pressed). Petition → success only when every
    // required track is done (QC always; Lab when there is a lab-batch item).
    labCompletedAt: Date,
    labCompletedBy: String,
    // หัวหน้า Lab อนุมัติทั้งคำขอตามค่าที่ได้ทั้งที่ผลผิดปกติ (ให้ QC เห็นเครื่องหมาย)
    labApprovedAbnormal: Boolean,
    // บันทึกผล Lab ทีละใบนำส่ง (L03/69 ...) — labCompletedAt ตั้งเมื่อครบทุกใบ
    labCompletedSlips: {
      // abnormal = หัวหน้า Lab อนุมัติตามค่าที่ได้ทั้งที่ผลผิดปกติ/นอกเกณฑ์ (แค่ยืนยันค่า — QC เป็นผู้ตัดสินผ่าน/ไม่ผ่าน)
      type: [new mongoose.Schema({ slip: String, itemSeqs: [Number], completedAt: Date, completedBy: String, approvedAt: Date, approvedBy: String, abnormal: Boolean, abnormalNote: String }, { _id: false })],
      default: undefined,
    },
    qcCompletedAt: Date,
    // บันทึกผล QC ทีละใบนำส่ง P ที่รับแล้ว — qcCompletedAt ตั้งเมื่อบันทึกทั้งคำร้อง
    qcCompletedSlips: {
      type: [new mongoose.Schema({ key: String, slip: String, itemSeqs: [Number], completedAt: Date, completedBy: String }, { _id: false })],
      default: undefined,
    },
    qcCompletedBy: String,
    // คนที่ทำงานฝั่ง QC ของคำขอนี้ (รับตัวอย่าง/บันทึกผล/ยืนยันผล) — ใช้แจ้งเตือน "งานของตัวเอง"
    qcHandlers: {
      type: [new mongoose.Schema({ employeeId: String, email: String, name: String }, { _id: false })],
      default: undefined,
    },
    // Lab supervisor approval (ด่านหลังผู้ทดสอบ Lab บันทึกผล — success เกิดหลังขั้นนี้)
    labApprovedAt: Date,
    labApprovedBy: String,
    // กด Re-check ฝั่ง Lab — คนที่มาทำซ้ำอีกวันอาจไม่ใช่คนเดิม งานจึงกลับไปโชว์บนบอร์ด
    // Assign ให้เปลี่ยนผู้รับงานได้ จนกว่าหัวหน้า Lab ออกผล (labApprovedAt ใหม่กว่า)
    labRecheckRequestedAt: Date,
    labRecheckRequestedBy: String,
    labRecheckReason: String,
    // ผลทบทวนคำขอของหัวหน้า Lab — ใช้เมื่อคำร้องไม่มีใบ L (ถ้ามีใบ L จะเขียนลงใบ L ด้วย)
    labAgreementReview: { type: mongoose.Schema.Types.Mixed, default: undefined },
    labRecheckCount: { type: Number, default: 0 },
    // แก้ไขผล Lab ที่บันทึกแล้ว: snapshot ก่อนแก้ (ใช้คืนค่าตอนยกเลิก + เก็บ log ค่าเดิม)
    labEditSession: { type: mongoose.Schema.Types.Mixed, default: null },
    // เหตุผลล่าสุดที่ track ถูกส่งกลับ (เคลียร์เมื่อผู้ทดสอบ re-confirm)
    labReturnNote: String,
    qcReturnNote: String,
    // ผู้ทดสอบอธิบาย "ทำใหม่ยังไง" ตอน re-confirm หลังโดนส่งกลับ
    labRedoExplanation: String,
    qcRedoExplanation: String,
    firstResultAt: Date,
    completedAt: Date,
    // ผลสรุปสุดท้ายจากหัวหน้า QC (ไว้แสดงในหน้าผลวิเคราะห์)
    //  pass                  = ผลปกติ-ถูกต้อง อนุมัติ
    //  accepted-oos          = ยอมรับผลไม่ปกติเป็นผลจริง (ต้องมีเหตุผล)
    //  returned-to-requester = ส่งคืนผู้ส่งให้แก้ product (ปิดงาน)
    conclusion: {
      type: String,
      enum: ['pass', 'accepted-oos', 'returned-to-requester'],
      default: null,
    },
    conclusionNote: String,
    submittedBy: { type: SubmittedBySchema, required: true },
    deliveredBy: { type: DeliveredBySchema },
    // QC รายวันที่ฝ่ายผลิตเลือกตอนสร้างคำขอ — ใช้เป็น "สุ่มโดย" บนป้าย และผู้นำส่งที่ /scanner
    sampledBy: {
      type: new mongoose.Schema({ employeeId: String, name: { type: String, required: true } }, { _id: false }),
      default: undefined,
    },
    items: { type: [PetitionItemSchema], default: [] },
    cause: String,
    reviewHistory: { type: [ReviewEntrySchema], default: [] },
    // คำร้อง PACLOBUTRAZOL เฉพาะ Admin: เห็น/รับงานได้เฉพาะ role admin และไม่ปนกับรายการคำร้องปกติ
    adminOnly: { type: Boolean, default: false, index: true },
    assignedTo: PetitionAssigneeSchema,
    // มอบหมายแยกตามสาร (groupKey) — ใช้เมื่อคำร้องเดียวมีสารหลายตัวที่ให้คนละคน; assignedTo ยังเป็นผู้รับงานหลัก
    substanceAssignments: {
      type: [new mongoose.Schema({
        groupKey: { type: String, required: true },
        employeeId: { type: String, required: true },
        name: { type: String, required: true },
        department: String,
        position: String,
        assignedAt: { type: Date, default: Date.now },
        assignedBy: String,
        acceptedAt: Date,
        completedAt: Date,
        completedBy: String,
      }, { _id: false })],
      default: [],
    },
    assignedMachines: { type: [PetitionAssignedMachineSchema], default: [] },
    // เวลาที่คาดว่าจะได้รับผล Lab — บันทึกตอนกด "เริ่มงาน" / เปลี่ยนเครื่อง / Re-check
    // { startedAt, at, minutes, estimated, basis: [{ code, name, minutes, source: 'standard'|'default', ... }] }
    labExpected: { type: mongoose.Schema.Types.Mixed, default: null },
    prodOrderNos: { type: [String], default: [], index: true },
    productionWorkflow: ProductionWorkflowSchema,
    // LIS ยกเลิกคำขอ (routes/petitions.js POST /:id/cancel) — เอกสารถูก soft delete ต่อทันที
    cancellation: {
      reason: String,
      by: String,
      at: Date,
    },
    additionalSampleRequests: {
      type: [new mongoose.Schema({
        qrCode: { type: String, required: true },
        side: { type: String, enum: ['qc', 'lab'], required: true },
        reason: { type: String, required: true, maxlength: 2000 },
        items: { type: [new mongoose.Schema({
          itemSeq: { type: Number, required: true },
          quantity: { type: Number, required: true, min: 1, max: 1000, validate: Number.isInteger },
          // ปริมาณที่ Production กรอกตอนกด "ส่งตัวอย่างเพิ่ม"
          sentAmount: { type: Number, min: 0 },
          sentUnit: String,
          weights: {
            type: [{ type: Number, min: 1, validate: Number.isSafeInteger }],
            default: undefined,
            validate: {
              validator: function (weights) { return weights === undefined || (Array.isArray(weights) && weights.length === this.quantity); },
              message: 'กรุณาเลือกน้ำหนักให้ครบทุกตัวอย่าง',
            },
          },
        }, { _id: false })], required: true },
        requestedAt: { type: Date, required: true },
        requestedBy: { name: String, email: String, employeeId: String },
        status: { type: String, enum: ['requested', 'sent', 'received'], default: 'requested' },
        sentAt: Date,
        sentBy: { name: String, email: String, employeeId: String },
        receivedAt: Date,
        receivedBy: { name: String, email: String, employeeId: String },
        previousResults: { type: [mongoose.Schema.Types.Mixed], default: [] },
        currentPhase: { type: Number, enum: [1, 2], default: 1 },
        phase2DueAt: { type: Date, default: null },
        phase2UnlockedAt: { type: Date, default: null },
        phase2TriggeredBy: { type: mongoose.Schema.Types.Mixed, default: null },
      })],
      default: [],
    },

    // 2-phase testing — used when at least one parameter on this petition has hasPhases=true
    currentPhase: { type: Number, enum: [1, 2], default: 1, index: true },
    phase2UnlockedAt: { type: Date, default: null },
    phase2DueAt: { type: Date, default: null },
    phase2TriggeredBy: {
      type: new mongoose.Schema(
        {
          parameterId: String,
          parameterName: String,
          fieldLabel: String,
          itemSeq: Number,
          triggeredAt: Date,
          side: { type: String, enum: ['qc', 'lab'] },
        },
        { _id: false },
      ),
      default: null,
    },
    revisionOf: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Petition',
      default: null,
      index: true,
    },
    approvedAt: { type: Date, default: null },
    rejectedAt: { type: Date, default: null },
    // อนุมัติ/ไม่อนุมัติรายรายการ (ต่อ item.seq ต่อฝั่ง) จากหน้า /qc-approval และการแก้ผลโดยหัวหน้า Lab
    // คำร้องออก Final Result (status approved) อัตโนมัติเมื่อทุกรายการอนุมัติครบทุกฝั่ง — ดู server/lib/itemApprovals.js
    // ออก Final Result ทีละชุดใบนำส่ง (batch + ส่วน: ใบ P + L) — ชุดสุดท้ายปิดคำร้องเป็น approved
    finalResultSets: {
      type: [new mongoose.Schema({ key: String, labels: [String], itemSeqs: [Number], at: Date, by: String, conclusion: String }, { _id: false })],
      default: undefined,
    },
    // สถานะรายชุดใบนำส่ง (ผู้รับงาน/Re-check/ส่งกลับ/สรุปผล) — ไม่มีจึงใช้ฟิลด์ระดับคำร้องเดิม ดู server/lib/slipSetState.js
    slipStates: {
      type: [new mongoose.Schema({
        key: String,
        assignee: PetitionAssigneeSchema,
        recheckRequestedAt: Date,
        recheckRequestedBy: String,
        recheckReason: String,
        labReturnNote: String,
        qcReturnNote: String,
        conclusion: String,
        conclusionNote: String,
      }, { _id: false })],
      default: undefined,
    },
    itemApprovals: {
      type: [new mongoose.Schema({
        seq: { type: Number, required: true },
        side: { type: String, enum: ['qc', 'lab'], required: true },
        status: { type: String, enum: ['approved', 'rejected'], required: true },
        conclusion: { type: String, enum: ['pass', 'accepted-oos'], default: undefined },
        note: String,
        by: String,
        at: Date,
        source: { type: String, enum: ['qc-approval', 'lab-head-edit'], default: 'qc-approval' },
      }, { _id: false })],
      default: [],
    },
  },
  { timestamps: true, optimisticConcurrency: true },
);

PetitionSchema.index({ petitionNo: 1, deletedAt: 1 }, { unique: true });
PetitionSchema.index({ 'additionalSampleRequests.qrCode': 1 }, { sparse: true });

PetitionSchema.plugin(softDeletePlugin);
// ล้างผล/ส่งกลับ/ขึ้น phase ใหม่ (labCompletedAt → null) ต้องเริ่มบันทึกรายใบนำส่งใหม่ด้วย
PetitionSchema.pre('save', function resetLabSlips() {
  // ส่งกลับเฉพาะชุดใบนำส่ง (approvals.js) ตั้งรายใบที่เหลือเอง — ไม่ล้างทับ
  if (this.isModified('labCompletedAt') && !this.labCompletedAt && !this.isModified('labCompletedSlips')) this.labCompletedSlips = undefined;
  if (this.isModified('qcCompletedAt') && !this.qcCompletedAt && !this.isModified('qcCompletedSlips')) this.qcCompletedSlips = undefined;
});
module.exports = mongoose.model('Petition', PetitionSchema);
