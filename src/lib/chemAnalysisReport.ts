import type { Petition, PetitionItem, PetitionItemApproval, QCTestResult } from "@/types/petition.types";
import type { LabReportPage, LabReportRow } from "@/lib/labReport";
import { buddhistDate } from "@/lib/labReport";
import { itemRequiresSide } from "@/lib/itemApprovals";
import { labApprovedAny } from "@/lib/petitionPrintability";
import { mediaUrlsFromText } from "@/lib/mediaUrls";
import { FORM_ENTRY_INDEX_KEY, formatSpecificGravity } from "@/lib/formSpecificGravity";
import { isSgValueKey } from "@/lib/densitySync";
import { labReceivedAt } from "@/lib/receiveStatus";
import { sampleLabelGroupKey } from "@/lib/petitionSampler";

import { displayDrugName } from '@/lib/drugDisplayName';
import { aiSubstancesForItem } from "@/lib/aiSubstanceFields";
import { matchSubstanceKey, parseSubstances } from "@/lib/substances";
import { productionItemNote } from "@/lib/samplePart";
// วันที่ส่งตัวอย่าง: คำขอที่ส่งทีละใบนำส่งจะมี sampleSentAt เมื่อส่งครบทุกใบเท่านั้น
// ถ้ายังไม่มี ใช้เวลาส่งใบนำส่งแรกของรายการในใบนี้
export function sheetSentAt(petition: Petition, items: PetitionItem[]): string | null | undefined {
  const keys = new Set(items.map((item) => sampleLabelGroupKey(item)));
  const times = (petition.labelDeliveries ?? []).filter((d) => keys.has(d.key) && d.sentAt).map((d) => d.sentAt as string).sort();
  if (times[0]) return times[0];
  // วันส่งตามแผนของรายการ (labelSampledDate) เลยวันที่ส่งของคำร้อง = ส่งรอบหลัง ไม่ใช่รอบแรก
  // ponytail: ไม่มีเวลาส่งรายใบ จึงใช้เวลา Lab รับแทน ถ้าไม่มีใช้วันส่งตามแผน
  const planned = items.map((item) => item.labelSampledDate?.slice(0, 10)).filter(Boolean).sort().at(-1);
  if (petition.sampleSentAt && !(planned && planned > bangkokDay(petition.sampleSentAt))) return petition.sampleSentAt;
  if (planned) {
    const received = labReceivedAt(petition);
    return received && bangkokDay(received) >= planned ? received : planned;
  }
  return petition.sampleSentAt ?? (petition.labelDeliveries ?? []).map((d) => d.sentAt).filter(Boolean).sort()[0];
}

const bangkokDay = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" });

/** ฟอร์ม F-CHM-01-01 Rev 04 มีช่องตัวอย่าง 7 ช่องต่อหนึ่งใบ */
export const CHEM_REPORT_SAMPLES_PER_SHEET = 7;

export interface ChemReportSample {
  /** %AI ทีละสาร (ยาผสมมีหลายค่า) — ฟอร์มมี 3 บรรทัดต่อตัวอย่าง */
  ai: string[];
  sg: string;
  batchNo: string;
  productionDate: string;
  testRound: string;
  /** หมายเหตุจากฝ่ายผลิต แสดงท้ายบรรทัดเกณฑ์มาตรฐานตามเลขช่องตัวอย่าง */
  note: string;
  /** เลขที่ตัวอย่างของช่องนี้ ใช้นำหน้าหมายเหตุ */
  sampleNo: string;
}

export interface ChemReportSheet {
  /** เลขรันรายวันมุมขวาบน (ลำดับที่ Lab รับตัวอย่างในวันนั้น) */
  runNo?: string;
  customer: {
    recipientName: string;
    department: string;
    sampleName: string;
    sampleCount: string;
    submissionNo: string;
    sentDate: string;
    sentTime: string;
    importDate: string;
    batchNo: string;
    testRound: string;
    importedFrom: string;
  };
  lab: {
    sampleNo: string;
    reportDate: string;
    samples: ChemReportSample[];
    criteria: string;
    analystName: string;
    labHeadName: string;
  };
  qc: {
    passBatches: string;
    failBatches: string;
    remark: string;
    qcHeadName: string;
    usableBatches: string;
    unusableBatches: string;
    managerName: string;
    managerDate: string;
  };
}

const AI_PATTERN = /%\s*a\.?i\b|\bai\b|สารออกฤทธิ์|ปริมาณสาร/iu;
const SG_PATTERN = /ถ\.?\s*พ\.?|ความถ่วงจำเพาะ|specific\s*gravity|density|\bs\.?g\.?\b/iu;

const clean = (value?: string | null) => {
  const text = value?.trim() ?? "";
  return text === "-" ? "" : text;
};

const aiValue = (value?: string | null) => {
  const firstLine = clean(value).split(/\r?\n/, 1)[0];
  return firstLine.match(/[-+]?\d+(?:[.,]\d+)?/)?.[0] ?? firstLine;
};

const unique = (values: Array<string | undefined | null>) => [...new Set(values.map((v) => clean(v)).filter(Boolean))];

// ค่า ถพ. ที่ QC กรอกไว้ (พารามิเตอร์ "ค่า ถพ." ฝั่ง QC ไม่อยู่ในรายงาน Lab และ QC ไม่ต้องกดยืนยันแล้ว)
// ใช้ entry ที่เลือกไว้สำหรับฟอร์มก่อน แล้วค่อยหา entry อื่นที่มีค่า
export function qcSpecificGravity(results: QCTestResult[], seq: number): string {
  for (const result of results) {
    if (Number(result.itemSeq) !== Number(seq)) continue;
    const entries = (Array.isArray(result.entries) ? result.entries : []) as Record<string, unknown>[];
    const picked = entries[Number(result.values?.[FORM_ENTRY_INDEX_KEY] ?? 0)];
    for (const row of [picked, result.values, ...entries]) {
      const key = Object.keys(row ?? {}).find((k) => isSgValueKey(k) && clean(String(row?.[k] ?? "")));
      if (key) return clean(String(row?.[key]));
    }
  }
  return "";
}

/**
 * ใบรายงานผลการวิเคราะห์ (F-CHM-01-01) เปิดได้ตั้งแต่หัวหน้า Lab อนุมัติผล เพื่อให้ QC ดูและพิมพ์ประกอบการตัดสินได้
 * ส่วนของ QC ในใบจะเติมตามผลที่ QC ตัดสินแล้วเท่านั้น (รายการที่ยังรอตัดสินเว้นว่าง) และต้องมีรายการที่ส่ง Lab
 */
export function canPrintChemAnalysisReport(petition: Petition): boolean {
  if (petition.status !== "approved" && !labApprovedAny(petition)) return false;
  return (petition.items ?? []).some((item) => itemRequiresSide(petition, item, "lab"));
}

function findRow(rows: LabReportRow[], pattern: RegExp): LabReportRow | undefined {
  return rows.find((row) => pattern.test(row.testItem));
}

function aiRow(rows: LabReportRow[], item: PetitionItem): LabReportRow | undefined {
  const common = clean(item.commonName).toLowerCase();
  return (
    findRow(rows, AI_PATTERN)
    ?? (common ? rows.find((row) => row.testItem.toLowerCase().includes(common)) : undefined)
    ?? rows.find((row) => !SG_PATTERN.test(row.testItem) && /\d/.test(row.result) && !mediaUrlsFromText(row.result).length)
  );
}

// ยาผสม (A + B) มีแถว %AI หลายแถว: รายงาน Lab ต่อหน่วย "% W/V|W/W" เฉพาะแถวสารออกฤทธิ์ ถ้าไม่เจอใช้แถวเดียวแบบเดิม
function aiRows(rows: LabReportRow[], item: PetitionItem): LabReportRow[] {
  const withUnit = rows.filter((row) => /%\s*W\/[VW]/i.test(row.result));
  if (withUnit.length) return withUnit;
  // ยังไม่มีผล (result "-") ไม่มีหน่วย %W/V|W/W — จับแถวจากชื่อสาร เพื่อให้เกณฑ์ยังแสดง
  const keys = parseSubstances(item.commonName ?? "").map(matchSubstanceKey);
  const named = rows.filter((row) => !SG_PATTERN.test(row.testItem) && keys.includes(matchSubstanceKey(row.testItem)));
  if (named.length) return named;
  const single = aiRow(rows, item);
  return single ? [single] : [];
}

function positionedAiValues(rows: LabReportRow[], item: PetitionItem): string[] {
  const substances = aiSubstancesForItem(item.commonName);
  if (!substances.length) return rows.map((row) => aiValue(row.result));
  const values = Array<string>(substances.length).fill("");
  rows.forEach((row) => {
    const index = substances.findIndex((substance) => substance.key === matchSubstanceKey(row.testItem));
    if (index >= 0) values[index] = aiValue(row.result);
  });
  return values.some(Boolean) ? values : rows.map((row) => aiValue(row.result));
}

// ทดสอบครั้งที่ = 1 + จำนวนครั้งที่ Lab ขอตัวอย่างเพิ่มสำหรับรายการนี้
function testRound(petition: Petition, item: PetitionItem): number {
  const retests = (petition.additionalSampleRequests ?? []).filter((request) => (
    request.side === "lab" && request.items.some((entry) => entry.itemSeq === item.seq)
  )).length;
  return 1 + retests;
}

type ItemOutcome = "pass" | "accepted-oos" | "rejected" | "pending";

// หมายเหตุฝ่ายผลิต "ส่งวิเคราะห์ครั้งที่ N" มีผลเหนือจำนวนครั้งที่นับจากระบบ
export function noteTestRound(note: string): number | undefined {
  const round = Number(note.match(/ส่งวิเคราะห์\s*ครั้งที่\s*(\d+)/)?.[1]);
  return round > 0 ? round : undefined;
}

function approvalsFor(petition: Petition, seq: number): PetitionItemApproval[] {
  return (petition.itemApprovals ?? []).filter((entry) => Number(entry.seq) === Number(seq));
}

// รวมผลอนุมัติทั้ง 2 ฝั่ง: ฝั่งใดไม่อนุมัติ = ไม่อนุมัติ, ฝั่งใดอนุมัตินอกเกณฑ์ = นอกเกณฑ์แต่นำไปใช้ได้
function itemOutcome(petition: Petition, item: PetitionItem): ItemOutcome {
  const entries = approvalsFor(petition, item.seq);
  if (entries.some((entry) => entry.status === "rejected")) return "rejected";
  if (entries.some((entry) => entry.conclusion === "accepted-oos")) return "accepted-oos";
  if (entries.some((entry) => entry.status === "approved")) return "pass";
  if (petition.status === "approved") return petition.conclusion === "accepted-oos" ? "accepted-oos" : "pass";
  return "pending";
}

function latest(entries: PetitionItemApproval[]): PetitionItemApproval | undefined {
  return [...entries]
    .filter((entry) => clean(entry.by))
    .sort((a, b) => String(b.at ?? "").localeCompare(String(a.at ?? "")))[0];
}

function timeOf(iso?: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return `${String(date.getHours()).padStart(2, "0")}.${String(date.getMinutes()).padStart(2, "0")}`;
}

// รวมเวลาส่งหลายตัวอย่าง: "08.34 น." + "10.05, 08.34 น." → "08.34, 10.05 น."
export function joinSentTimes(times: string[]): string {
  const all = unique(times.flatMap((t) => t.replace(/\s*น\.$/, "").split(", "))).sort();
  return all.length ? `${all.join(", ")} น.` : "";
}

// เวลาส่งของแต่ละตัวอย่าง = เวลา Lab รับป้ายนั้น ถ้าไม่มีใช้เวลา Lab รับของคำร้อง
function sheetSentTimes(petition: Petition, items: PetitionItem[]): string {
  return joinSentTimes(items.map((item) => timeOf(
    petition.labelReceipts?.find((r) => r.side === "lab" && r.key === sampleLabelGroupKey(item))?.receivedAt
      || labReceivedAt(petition),
  )));
}

/**
 * ประกอบข้อมูลฟอร์ม F-CHM-01-01 จากหน้ารายงานผล Lab (เรียงตาม petition.items)
 * ใช้เฉพาะรายการที่ส่ง Lab และแบ่งใบละ 7 ตัวอย่างตามช่องในฟอร์ม
 */
export function buildChemAnalysisSheets(petition: Petition, labPages: LabReportPage[], qcResults: QCTestResult[] = []): ChemReportSheet[] {
  // เรียงตามเลขที่ตัวอย่างน้อยไปมาก — ยังไม่มีเลขไว้ท้าย (sort คงลำดับเดิมเมื่อเท่ากัน)
  const entries = (petition.items ?? [])
    .map((item, index) => ({ item, page: labPages[index] }))
    .filter((entry): entry is { item: PetitionItem; page: LabReportPage } => (
      Boolean(entry.page?.sample) && itemRequiresSide(petition, entry.item, "lab")
    ))
    .sort((a, b) => (Number(a.item.sampleId) || Infinity) - (Number(b.item.sampleId) || Infinity));
  if (!entries.length) return [];

  const sheets: ChemReportSheet[] = [];
  for (let start = 0; start < entries.length; start += CHEM_REPORT_SAMPLES_PER_SHEET) {
    const chunk = entries.slice(start, start + CHEM_REPORT_SAMPLES_PER_SHEET);
    const first = chunk[0].page;
    const samples = chunk.map(({ item, page }) => {
      const rows = page.rows ?? [];
      const ai = aiRows(rows, item);
      const sg = findRow(rows, SG_PATTERN);
      return {
        ai: positionedAiValues(ai, item),
        // ใบนี้มีหัวข้อ ถ.พ. อยู่แล้ว — ตัดหน่วย เช่น "0.966 g/cm³" เหลือ "0.966"
        // ค่าที่วัดจริงของชุดตัวอย่างนี้ (บน/ล่าง) มาก่อน: sgConfirmedValue ที่ยืนยันก่อนแยกรายการอาจเป็นค่าของอีกชุด
        sg: formatSpecificGravity(aiValue(clean(sg?.result) || qcSpecificGravity(qcResults, item.seq) || clean(item.sgConfirmedValue))),
        batchNo: clean(page.sample.batchNo),
        productionDate: clean(page.sample.productionDate),
        note: clean(productionItemNote(item.note)),
        testRound: String(noteTestRound(productionItemNote(item.note)) ?? testRound(petition, item)),
        sampleNo: page.sample.sampleId ? clean(page.sample.sampleNo) : "",
        criteria: unique(ai.map((row) => row.criteria)).join(" · "),
        outcome: itemOutcome(petition, item),
      };
    });
    const batchesWith = (...outcomes: ItemOutcome[]) => unique(
      samples.filter((sample) => outcomes.includes(sample.outcome)).map((sample) => sample.batchNo),
    ).join(", ");
    const chunkApprovals = chunk.flatMap(({ item }) => approvalsFor(petition, item.seq));
    const qcHead = latest(chunkApprovals.filter((entry) => entry.side === "qc")) ?? latest(chunkApprovals);
    const hasOos = samples.some((sample) => sample.outcome === "accepted-oos" || sample.outcome === "rejected");
    const oosApproval = latest(chunkApprovals.filter((entry) => entry.conclusion === "accepted-oos" || entry.status === "rejected"));
    const remarks = unique([petition.conclusionNote, ...chunkApprovals.map((entry) => entry.note)]);

    sheets.push({
      runNo: clean(petition.labDailyRunNo),
      customer: {
        recipientName: clean(first.customer.name),
        department: clean(first.customer.department),
        sampleName: unique(chunk.map(({ page }) => displayDrugName(page.sample.name))).join(", "),
        sampleCount: String(chunk.length),
        submissionNo: unique(chunk.map(({ page }) => page.sample.submissionNo)).join(", "),
        sentDate: buddhistDate(sheetSentAt(petition, chunk.map(({ item }) => item))),
        sentTime: sheetSentTimes(petition, chunk.map(({ item }) => item)),
        importDate: petition.dept === "rm" ? buddhistDate(petition.receivedAt) : "",
        batchNo: petition.dept === "rm" ? unique(samples.map((sample) => sample.batchNo)).join(", ") : "",
        testRound: petition.dept === "rm" ? unique(samples.map((sample) => sample.testRound)).join(", ") : "",
        importedFrom: petition.dept === "rm" ? unique(chunk.map(({ page }) => page.sample.manufacturer)).join(", ") : "",
      },
      lab: {
        // เลขที่ตัวอย่างมาจาก sampleId เท่านั้น — ไม่ใช้เลขใบ L ที่ labReport ใช้ fallback
        sampleNo: unique(chunk.map(({ page }) => (page.sample.sampleId ? page.sample.sampleNo : ""))).join(", "),
        reportDate: clean(first.reportDate),
        samples: samples.map(({ ai, sg, batchNo, productionDate, testRound: round, note, sampleNo }) => ({ ai, sg, batchNo, productionDate, testRound: round, note, sampleNo })),
        criteria: unique(samples.map((sample) => sample.criteria)).join(" · "),
        analystName: clean(first.analystName),
        labHeadName: clean(first.labHeadName),
      },
      qc: {
        passBatches: batchesWith("pass"),
        failBatches: batchesWith("accepted-oos", "rejected"),
        remark: remarks.join(" / "),
        qcHeadName: clean(qcHead?.by),
        usableBatches: batchesWith("accepted-oos"),
        unusableBatches: batchesWith("rejected"),
        managerName: hasOos ? clean(oosApproval?.by) : "",
        managerDate: hasOos ? buddhistDate(oosApproval?.at) : "",
      },
    });
  }
  return sheets;
}

