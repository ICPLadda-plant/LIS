import type { LabRequest } from "@/types/labRequest.types";
import type { Petition, PetitionItem } from "@/types/petition.types";
import type { ApprovalItemGroup } from "@/lib/qcApprovalRows";
import { petitionDepartmentLabel } from "@/lib/petitionDepartment";
import { pesticideTestMethod } from "@/lib/pesticideTestMethods";
import { itemSubmissionNoText } from "@/lib/petitionSampler";
import { formatLabResultText } from "@/lib/resultNumberFormat";
import { isPaclobutrazolItem } from "@/lib/paclobutrazolFields";
import { assignmentKeyCovers, assignmentsForGroup, buildSubstanceGroups, groupKeyWithoutSubstance, substanceIndexOfGroupKey } from "@/lib/labSubstanceGroups";
import { labReceivedAt } from "@/lib/receiveStatus";
import { sampleLabelGroupKey } from "@/lib/petitionSampler";
import { slipConclusionNote } from "@/lib/slipSetState";

/** ป้าย L ที่ Lab รับของรายการนี้ (คำร้องที่รับทีละป้าย) — ไม่มี = รับทั้งคำร้องแบบเดิม */
export function labReceiptForItem(petition: Petition, item: PetitionItem) {
  const key = sampleLabelGroupKey(item);
  return petition.labelReceipts?.find((r) => r.side === "lab" && r.key === key);
}

/** เลขลำดับรายวันของรายการ: เลขของป้าย L ที่รับ ถ้าไม่มีใช้เลขระดับคำร้อง */
export function labRunNoForItem(petition: Petition, item: PetitionItem): string {
  const receipt = labReceiptForItem(petition, item);
  if (receipt) return receipt.runNo || petition.labDailyRunNo || "";
  // ป้าย L ที่ Lab ยังไม่รับ ห้ามยืมเลขของป้ายอื่นที่รับไปก่อน (คนละวัน คนละลำดับ)
  return petition.labelReceipts?.some((r) => r.side === "lab") ? "" : petition.labDailyRunNo || "";
}

export interface LabReportRow {
  testItem: string;
  result: string;
  criteria: string;
  method: string;
}

export interface LabReportPage {
  reportNo: string;
  reportDate: string;
  customer: { name: string; company: string; department: string; email: string; phone: string };
  sample: {
    name: string;
    fullName?: string;
    batchNo: string;
    productionDate: string;
    submissionNo: string;
    manufacturer: string;
    sampleNo: string;
    sampleId: string;
    receivedDate: string;
    testedDate: string;
    reportedDate: string;
    condition: string;
  };
  rows: LabReportRow[];
  analystName: string;
  /** ยาสูตรผสมที่ assign แยกตามสาร: ชื่อผู้วิเคราะห์ตามลำดับสาร (parseSubstances) */
  substanceAnalystNames?: string[];
  labHeadName: string;
  remark: string;
}

const DASH = "-";
const COMPANY_NAME = "บริษัท ไอ ซี พี ลัดดา จำกัด";
const PHYSICAL_PARAMETER_NAME = "กายภาพ";
const PHYSICAL_DESCRIPTION_LABEL = "ลักษณะ";
const PHYSICAL_COLOR_LABEL = "สี";

function cleanText(value?: string | null): string {
  return value?.trim() || "";
}

export function fullThaiTitle(value?: string | null): string {
  return cleanText(value).replace(/^น\.?\s*ส\.?\s*/, "นางสาว");
}

export function buddhistDate(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yy = d.getFullYear() + 543;
  return `${dd}/${mm}/${yy}`;
}

// จับคู่ labRequest ต่อ item — ตำแหน่ง sampleSeq ก่อน, batchNo รอง
// หมายเหตุ: ตั้งใจไม่มี `?? labRequests[0]` fallback แบบ ResultReportPrintTemplate.labRequestFor —
// รายงานนี้เป็นรายตัวอย่าง ถ้า item ไม่ match ไม่ควรไปยืมข้อมูลลูกค้าของตัวอย่างอื่นมาใส่
function labRequestForItem(item: PetitionItem, labRequests: LabRequest[]): LabRequest | undefined {
  return (
    labRequests.find((lr) => lr.sampleSeq === item.seq) ??
    labRequests.find((lr) => lr.batchNo === item.batchNo)
  );
}

const HEAD_CRITERIA_LABEL = "เกณฑ์กรม";
// ช่วงผ่านอัตโนมัติ (เกณฑ์ 25%) ใช้ภายในตอนอนุมัติผลเท่านั้น ห้ามพิมพ์ลงใบรายงาน
const AUTO_PASS_CRITERIA_PATTERN = /ผ่าน(?:เกณฑ์)?\s*(?:25\s*%|[\d±])|ฉลาก\s*±/u;

function numericCriteriaParts(text: string, digits = 2): string[] {
  return text
    .split(/\s*(?:·|\|)\s*/u)
    .map((part) =>
      part
        .replace(/[^\d.,+–—<>≤≥=±%\s-]/gu, " ")
        .replace(/\s*([-–—])\s*/g, "$1")
        .replace(/\s+/g, " ")
        .trim()
        .replace(/\d+(?:[.,]\d+)?/g, (value) => Number(value.replace(",", ".")).toFixed(digits)),
    )
    .filter((part) => /\d/.test(part));
}

function labReportCriteriaText(standardText: string, digits = 2): string {
  const raw = standardText.trim();
  if (!raw) return "";

  // เกณฑ์กรมแสดงได้ตามปกติ แต่ตัดช่วงผ่านอัตโนมัติ (เกณฑ์ 25%) ที่อยู่ก่อนหน้าออก
  const headIndex = raw.lastIndexOf(HEAD_CRITERIA_LABEL);
  if (headIndex >= 0) {
    const headParts = numericCriteriaParts(raw.slice(headIndex + HEAD_CRITERIA_LABEL.length), digits);
    return headParts[0] || DASH;
  }
  if (AUTO_PASS_CRITERIA_PATTERN.test(raw)) return DASH;

  const numericParts = numericCriteriaParts(raw, digits);
  if (!numericParts.length) return raw;
  return numericParts.join(" · ");
}

const AI_CONTENT_PATTERN = /%\s*a\.?i\b|\bai\b|สารออกฤทธิ์|ปริมาณสาร/iu;

// วิธีทดสอบตาม FM-QP-07-01-002: จับจากชื่อสารใน label ก่อน ถ้าเป็นแถวปริมาณสารออกฤทธิ์ค่อยใช้ชื่อสามัญของตัวอย่าง
function methodForRow(label: string, parameterName: string, commonName?: string): string {
  const fromLabel = pesticideTestMethod(label.split(" · ")[0]);
  if (fromLabel) return fromLabel;
  if (AI_CONTENT_PATTERN.test(label) || AI_CONTENT_PATTERN.test(parameterName)) {
    return pesticideTestMethod(commonName) || DASH;
  }
  return DASH;
}

function rowsForItem(group: ApprovalItemGroup | undefined, sampleName?: string): LabReportRow[] {
  if (!group) return [];
  const out: LabReportRow[] = [];
  // PACLOBUTRAZOL ใช้แค่ Sample 1/2 (Internal standard) — ไม่แสดงแถว Sample 3
  const isPbz = isPaclobutrazolItem(sampleName || group.commonName);
  // ponytail: BROMADIOLONE 0.005% ความเข้มข้นต่ำ ต้องแสดงผล/เกณฑ์ 5 ตำแหน่ง; ถ้ามียาอื่นแบบนี้ค่อยย้ายเป็นตาราง
  const digits = /bromadiolone/i.test(`${sampleName} ${group.commonName}`) ? 5 : undefined;
  group.params
    .filter((p) => p.scope === "lab" || /ถ\.?\s*พ|density/i.test(p.parameterName))
    .forEach((p) => {
      p.rows.forEach((r) => {
        if (isPbz && /sample\s*3\b/i.test(r.label)) return;
        const unit = r.unit ? ` (${r.unit})` : "";
        // Density ต้องคงทศนิยมเดิม (ใบคำนวณแสดง 3 ตำแหน่ง) — ห้ามปัด 2 ตำแหน่งก่อน
        const isDensity = /ถ\.?\s*พ|density/i.test(r.label);
        out.push({
          testItem: `${r.label}${unit}`,
          result: r.value
            ? isDensity
              ? r.value
              : digits && Number.isFinite(Number(r.value))
                ? Number(r.value).toFixed(digits)
                : formatLabResultText(r.value)
            : DASH,
          criteria: r.standardText ? labReportCriteriaText(r.standardText, digits) : DASH,
          method: methodForRow(r.label, p.parameterName, sampleName || group.commonName),
        });
      });
    });
  return mergeDensityAndUnit(out, sampleName || group.commonName || DASH);
}

// ตามตัวอย่างใบรายงาน Lab: แถวสาร "Glufosinate ammonium | 15.43 %W/V" + แถว "Density (T30°C) | 1.060 g/cm³"
// มี Density จึงรายงาน %W/V; ถ้าไม่มีให้รายงานค่าฐานน้ำหนัก %W/W
function mergeDensityAndUnit(rows: LabReportRow[], fallbackName: string): LabReportRow[] {
  const isDensity = (r: LabReportRow) => /ถพ|density/i.test(r.testItem);
  const aiRows = rows.filter((r) => (AI_CONTENT_PATTERN.test(r.testItem) || r.method !== DASH) && !isDensity(r));
  const den = rows.find(isDensity);
  const hasDensity = Boolean(den && den.result !== DASH);
  const unit = hasDensity ? "%W/V" : "%W/W";
  // อุณหภูมิเป็นส่วนของ Density เสมอ — ถ.พ. ยังไม่มีค่าก็ไม่แสดงแยกเป็นแถวชื่อยา
  const tempRow = rows.find((r) => /อุณหภูมิ|temp/i.test(r.testItem));
  const out = rows
    .filter((r) => !isDensity(r) && r !== tempRow)
    .map((r) => {
      if (!aiRows.includes(r)) return { ...r, testItem: fallbackName };
      // ยาผสม: label "%AI — ACETOCHLOR (%)" ใช้ชื่อสารหลัง "—"
      const substance = r.testItem.split(" · ")[0].match(/\s—\s+(.+?)(?:\s*\([^)]*\))?$/)?.[1];
      return { ...r, testItem: substance || fallbackName, result: r.result === DASH ? DASH : `${r.result} ${unit}` };
    });
  if (den && hasDensity) {
    const temp = tempRow?.result;
    const t = temp && Number.isFinite(Number(temp)) ? `${Math.round(Number(temp))}°C` : "";
    const value = Number.isFinite(Number(den.result)) ? Number(den.result).toFixed(3) : den.result;
    out.push({ testItem: t ? `Density (T${t})` : "Density", result: `${value} g/cm³`, criteria: "", method: "" });
  }
  return out;
}

// shortcut: ข้อมูลติดต่อฮาร์ดโค้ด, ย้ายไปอ่านจากข้อมูลผู้ใช้เมื่อมี API
const CONTACT_FALLBACK: Record<string, { email: string; phone: string }> = {
  "นางอัจฉรา บุญไทย": { email: "achara.b@icpladda.com", phone: "034 305281 ต่อ 124" },
};

const conditionText = (c?: string) =>
  c === "normal" ? "ปกติ" : c === "defective" ? "บกพร่อง" : DASH;

function physicalFieldValue(rows: ApprovalItemGroup["params"][number]["rows"], label: string): string {
  const row = rows.find((fieldRow) => fieldRow.label.split(" · ")[0]?.trim() === label);
  const value = cleanText(row?.value);
  return value && value !== DASH ? value : "";
}

function physicalDescription(group: ApprovalItemGroup | undefined): string {
  for (const parameter of group?.params ?? []) {
    if (parameter.parameterName.trim() !== PHYSICAL_PARAMETER_NAME) continue;
    const description = physicalFieldValue(parameter.rows, PHYSICAL_DESCRIPTION_LABEL);
    const color = physicalFieldValue(parameter.rows, PHYSICAL_COLOR_LABEL);
    const text = [description, color].filter(Boolean).join(" ");
    if (text) return text;
  }
  return "";
}

export function buildLabReportPages(
  petition: Petition,
  labRequests: LabRequest[],
  groups: ApprovalItemGroup[],
): LabReportPage[] {
  const groupBySeq = new Map<number, ApprovalItemGroup>();
  groups.forEach((g) => groupBySeq.set(g.seq, g));

  // เลขที่รายงาน 10 หลัก = เลขรันมุมขวาใบรายงานผลการวิเคราะห์ (2 หลัก) + วันที่ Lab รับ ddmmyyyy (พ.ศ.)
  // วันที่ต้องเป็นวันที่ออกเลขรัน: ป้าย L ที่มีเลขของตัวเองใช้วันที่รับป้ายนั้น ที่เหลือใช้วันที่ Lab รับป้ายแรก
  const firstLabReceipt = (petition.labelReceipts ?? []).filter((r) => r.side === "lab" && r.receivedAt).map((r) => r.receivedAt as string).sort()[0];
  const dailyReportNo = (item: PetitionItem) => {
    const receipt = labReceiptForItem(petition, item);
    const runNo = labRunNoForItem(petition, item);
    const date = buddhistDate((receipt?.runNo && receipt.receivedAt) || firstLabReceipt || labReceivedAt(petition)).replace(/\//g, "");
    return runNo && date ? `${runNo}${date}` : "";
  };
  // ผู้วิเคราะห์: คนที่กดเสร็จ ถ้ายังไม่เสร็จใช้คนที่ได้รับ assign
  const analystName = fullThaiTitle(petition.assignedTo?.name || petition.labCompletedBy) || DASH;
  // มอบหมายแยกตามสาร/เลข L: ใช้ผู้รับของกลุ่มที่รายการนั้นอยู่ เช่น L153 คนหนึ่ง L154 อีกคน
  const assignments = petition.substanceAssignments ?? [];
  const groupKeyBySeq = new Map<number, string>();
  if (assignments.length) {
    buildSubstanceGroups(petition, new Map(), { labOnly: true }).forEach((g) => g.items.forEach((it) => groupKeyBySeq.set(it.seq, g.groupKey)));
  }
  const analystForItem = (item: PetitionItem) => {
    // คนที่กดเสร็จใบ L นั้นจริง สำคัญกว่าคนที่ถูก assign ทีหลังในคำร้องเดียวกัน
    const slip = (petition.labCompletedSlips ?? []).find((s) => s.completedBy && s.itemSeqs?.map(Number).includes(Number(item.seq)));
    if (slip) return fullThaiTitle(slip.completedBy) || analystName;
    const key = groupKeyBySeq.get(item.seq);
    const entry = key ? assignmentsForGroup(assignments, key)[0] : undefined;
    return entry ? fullThaiTitle(entry.name) || analystName : analystName;
  };
  const substanceAnalystsForItem = (item: PetitionItem): string[] | undefined => {
    if ((petition.labCompletedSlips ?? []).some((s) => s.completedBy && s.itemSeqs?.map(Number).includes(Number(item.seq)))) return undefined;
    const key = groupKeyBySeq.get(item.seq);
    if (!key) return undefined;
    const names: string[] = [];
    const exact = assignments.filter((e) => groupKeyWithoutSubstance(e.groupKey) === key);
    (exact.length ? exact : assignments.filter((e) => assignmentKeyCovers(groupKeyWithoutSubstance(e.groupKey), key))).forEach((e) => {
      const idx = substanceIndexOfGroupKey(e.groupKey);
      if (idx !== undefined) names[idx] = fullThaiTitle(e.name);
    });
    return names.length ? names : undefined;
  };
  const labHeadName = fullThaiTitle(petition.labApprovedBy) || DASH;
  // ผู้อนุมัติของใบ L นั้นจริง (คำร้องเดียวมีหลายใบ อนุมัติคนละคนได้)
  const approverForItem = (item: PetitionItem) => {
    const slip = (petition.labCompletedSlips ?? []).find((s) => s.approvedBy && s.itemSeqs?.map(Number).includes(Number(item.seq)));
    return slip ? fullThaiTitle(slip.approvedBy) || labHeadName : labHeadName;
  };

  return (petition.items ?? []).map((item) => {
    const approvedSlip = petition.labCompletedSlips?.find((slip) => slip.approvedAt && slip.itemSeqs?.map(Number).includes(Number(item.seq)));
    const completedSlip = petition.labCompletedSlips?.find((slip) => slip.completedAt && slip.itemSeqs?.map(Number).includes(Number(item.seq)));
    const reportedDate = buddhistDate(approvedSlip?.approvedAt || petition.labApprovedAt);
    const receivedAt = firstLabReceipt
      ? labReceiptForItem(petition, item)?.receivedAt
      : petition.labReceivedAt || petition.receivedAt || petition.sampleSentAt;
    const lr = labRequestForItem(item, labRequests);
    const requester = lr?.requester;
    const group = groupBySeq.get(item.seq);
    const requesterName = cleanText(requester?.fullName) || cleanText(petition.submittedBy?.name) || DASH;
    return {
      reportNo: dailyReportNo(item) || item.labReportNo || lr?.labRequestNo || petition.petitionNo,
      reportDate: reportedDate || DASH,
      customer: {
        name: requesterName,
        company: cleanText(lr?.reportCustomerName) || COMPANY_NAME,
        department: requester?.department || petitionDepartmentLabel(petition) || "",
        email: requester?.email || CONTACT_FALLBACK[requesterName]?.email || "",
        phone: requester?.phone || CONTACT_FALLBACK[requesterName]?.phone || "",
      },
      sample: {
        name: item.commonName || item.sampleName || "",
        fullName: item.commonName || item.sampleName || "",
        batchNo: item.batchNo || item.lotNo || "",
        productionDate: buddhistDate(item.productionDate) || "",
        submissionNo: itemSubmissionNoText(petition, item, "lab") || lr?.labRequestNo || petition.petitionNo,
        manufacturer: item.labelManufacturer || item.labelSeller || "",
        sampleNo: /^\d+$/.test(item.sampleId || "")
          ? `${item.sampleId}/${String((petition.sampleLabelNumbers?.year ?? new Date().getFullYear() + 543) % 100).padStart(2, "0")}`
          : item.sampleId || lr?.labRequestNo || "",
        sampleId: item.sampleId || "",
        receivedDate: buddhistDate(receivedAt),
        // วันที่ทดสอบรายใบนำส่ง — ข้อมูลเก่าไม่มี labCompletedSlips ใช้ระดับคำร้อง
        testedDate: buddhistDate(completedSlip?.completedAt || petition.firstResultAt || petition.labCompletedAt || petition.updatedAt) || "",
        reportedDate: reportedDate || "",
        condition: physicalDescription(group) || conditionText(item.condition),
      },
      rows: rowsForItem(group, item.commonName || item.sampleName),
      analystName: analystForItem(item),
      substanceAnalystNames: substanceAnalystsForItem(item),
      labHeadName: approverForItem(item),
      remark: slipConclusionNote(petition, sampleLabelGroupKey(item)) || "",
    };
  });
}

/** คนวิเคราะห์ห้ามเซ็นอนุมัติงานตัวเอง: ชื่อซ้ำ → เว้นช่อง Approved ให้หัวหน้าคนอื่นเซ็น */
export const approverNotAnalyst = (approver: string, analyst: string) =>
  approver && approver.replace(/\s+/g, "") === analyst.replace(/\s+/g, "") ? "" : approver;

/**
 * หน้าที่ควรพิมพ์ในใบรายงานผลการทดสอบ: เฉพาะตัวอย่างที่ส่ง Lab (เลขใบนำส่งขึ้นต้น L)
 * และคำนวณ %AI แล้ว — แสดงเฉพาะแถว %AI (ค่า Report ของใบคำนวณ + Density บรรทัดล่าง)
 * ผลจาก buildLabReportPages ยังต้องเรียงตาม petition.items สำหรับเอกสารอื่น จึงกรองตอนพิมพ์แทน
 */
export function labReportPagesWithResults(pages: LabReportPage[]): LabReportPage[] {
  // shortcut: จับแถว %AI จากหน่วย "%W/V|W/W" และแถว Density ที่ mergeDensityAndUnit สร้างให้
  return pages
    .filter((page) => /^L/i.test(page.sample.submissionNo.trim()))
    .map((page) => ({ ...page, rows: page.rows.filter((row) => /%W\/[VW]/.test(row.result) || /^Density\b/.test(row.testItem)) }))
    .filter((page) => page.rows.some((row) => /%W\/[VW]/.test(row.result)));
}

