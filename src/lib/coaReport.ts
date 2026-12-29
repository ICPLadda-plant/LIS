import type { CoaDocument, CoaResultSnapshot, CoaSampleSnapshot } from "@/types/coa.types";
import { isAiContentTestItem, resolveAiToleranceCriteria } from "@/lib/aiToleranceCriteria";
import { isGrWpSpCommonName } from "@/lib/coaFormulation";
import { formulationCodeFromDensityNames } from "@/lib/productClassification";
import { formatDate as formatDisplayDate } from "@/lib/dateTime";

import { displayDrugName } from '@/lib/drugDisplayName';
export type CoaReportTemplateKind = "standard" | "grWpSp" | "liquid" | "bromadiolone0005" | "labTestReport";

export type CoaReportSample = CoaSampleSnapshot & {
  rows: CoaResultSnapshot[];
  selectedResultsOnly?: boolean;
  product: string;
  manufacturingDate: string;
  expiredDate: string;
  batchLabel: string;
  aiContentResult: string;
  aiContentCriteria: string;
  densityResult: string;
  waxBlockSizeResult: string;
  waxBlockSizeCriteria?: string;
  dateOfAnalysis: string;
};

export type CoaReportPage = {
  template: CoaReportTemplateKind;
  coaNo: string;
  revision: number;
  issueDate: string;
  petitionNo: string;
  customer: NonNullable<CoaDocument["customerSnapshot"]>;
  samples: CoaReportSample[];
  remark: string;
  approvedBy: string;
  approvedAt: string;
  approvedSignatureUrl?: string;
};

function formatDate(iso?: string): string {
  return formatDisplayDate(iso);
}

function formatGregorianDate(value?: string): string {
  if (!value) return "-";
  const isoDate = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoDate) return `${isoDate[3]}/${isoDate[2]}/${isoDate[1]}`;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return date.toLocaleDateString("en-GB");
}

function formatEnglishIssueDate(value?: string): string {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return date.toLocaleDateString("en-US", { month: "long", day: "2-digit", year: "numeric", timeZone: "Asia/Bangkok" });
}

function addYears(value: string | undefined, years: number): string {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  date.setFullYear(date.getFullYear() + years);
  return formatGregorianDate(date.toISOString());
}

function isLiquidCommonName(commonName?: string): boolean {
  const name = commonName?.trim() ?? "";
  return /\b(SL|EC|EW|ME|SC|ZC|W\/V)$/i.test(name)
    || Boolean(formulationCodeFromDensityNames(name));
}

function normalizeCommonName(commonName?: string): string {
  return commonName?.trim().replace(/\s+/g, " ").toUpperCase() ?? "";
}

function isBromadiolone0005CommonName(commonName?: string): boolean {
  return /^BROMADIOLONE\s+0\.005%(?:\s|$)/.test(normalizeCommonName(commonName));
}

/** แบบฟอร์มผลแล็บเก่าสำหรับรายการที่ไม่มีรหัสสูตรยาน้ำ */
export function isLabTestReportCommonName(commonName?: string): boolean {
  const name = normalizeCommonName(commonName);
  if (isLiquidCommonName(name)) return false;
  if (/CYPER/.test(name) && !/\bTECH/.test(name)) return true;
  return /^FIPRONIL\s*5\s*%.*\bSC$/.test(name);
}

function productLabel(sample: CoaSampleSnapshot): string {
  const tradeName = displayDrugName(sample.sampleName?.trim());
  const commonName = displayDrugName(sample.commonName?.trim());
  if (tradeName && commonName) return `${tradeName} (${commonName})`;
  return tradeName || commonName || "-";
}

function displayBatchCode(value?: string): string {
  return value?.trim().replace(/^\d{2}S-/i, "").replace(/-\d{6}$/, "") || "";
}

function coverageBatchCode(value?: string): string {
  const batch = value?.trim() || "";
  return batch.match(/(\d+)$/)?.[1] || batch;
}

function thaiList(values: string[]): string {
  if (values.length < 2) return values[0] || "";
  return `${values.slice(0, -1).join(", ")} และ ${values.at(-1)}`;
}

function coverageAnalysisBatch(sample: CoaSampleSnapshot, samples: CoaSampleSnapshot[]): string {
  const explicit = sample.analysisBatchNo?.trim();
  if (explicit && explicit !== sample.batchNo?.trim()) return explicit;
  const ownBatch = sample.batchNo?.trim();
  return ownBatch && samples.some((item) => item.analysisBatchNo?.trim() === ownBatch) ? ownBatch : "";
}

function batchLabel(sample: CoaSampleSnapshot, samples: CoaSampleSnapshot[]): string {
  if (isBromadiolone0005CommonName(sample.commonName)) {
    const batchNo = sample.batchNo?.trim();
    if (!batchNo) return "-";
    return batchNo.match(/(\d+)$/)?.[1] || batchNo;
  }
  const analysisBatchNo = coverageAnalysisBatch(sample, samples);
  if (analysisBatchNo) {
    const covered = [...new Set(samples
      .filter((item) => item.analysisBatchNo?.trim() === analysisBatchNo
        && item.batchNo?.trim() !== analysisBatchNo
        && normalizeCommonName(item.commonName) === normalizeCommonName(sample.commonName))
      .map((item) => item.batchNo?.trim())
      .filter(Boolean))];
    return coverageBatchCode(analysisBatchNo) + " ครอบคลุม\nแบช "
      + thaiList(covered.map(coverageBatchCode));
  }
  return [...new Set([displayBatchCode(sample.lotNo), displayBatchCode(sample.batchNo)].filter(Boolean))].join(" / ") || "-";
}

function aiContentResult(rows: CoaResultSnapshot[]): string {
  return rows.find((row) => isAiContentTestItem(row.testItem))?.result || "-";
}

function aiContentCriteria(rows: CoaResultSnapshot[], sample: CoaSampleSnapshot): string {
  const storedCriteria = rows.find((row) => (
    isAiContentTestItem(row.testItem) && row.criteria && row.criteria !== "-"
  ))?.criteria;
  return resolveAiToleranceCriteria(sample.commonName, storedCriteria) || "-";
}

function waxBlockSizeResult(rows: CoaResultSnapshot[]): string {
  const row = rows.find((item) => /wax\s*block\s*size/i.test(item.testItem ?? ""));
  if (!row?.result) return "-";
  return row.unit && !row.result.toLowerCase().endsWith(row.unit.toLowerCase()) ? `${row.result} ${row.unit}` : row.result;
}

function waxBlockSizeCriteria(rows: CoaResultSnapshot[], sample: CoaSampleSnapshot): string {
  const row = rows.find((item) => /wax\s*block\s*size/i.test(item.testItem ?? ""));
  if (row?.criteria && row.criteria !== "-") return row.criteria;
  const result = Number(row?.result?.match(/\d+(?:\.\d+)?/)?.[0]);
  const product = [sample.sampleName, sample.condition].filter(Boolean).join(" ");
  return /ก้อนใหญ่|large\s*(?:wax\s*)?block/i.test(product) || result > 10
    ? "23.50-26.00 g"
    : "5.88 gm ± 5%";
}

function densityResult(rows: CoaResultSnapshot[]): string {
  return rows.find((row) => /density/i.test(row.testItem ?? ""))?.result || "-";
}

function dateOfAnalysis(rows: CoaResultSnapshot[]): string {
  const row = rows.find((item) => /date\s*of\s*analysis/i.test(item.testItem ?? ""));
  if (!row?.result) return "-";
  const formatted = formatGregorianDate(row.result);
  return formatted === "-" ? row.result : formatted;
}

function templateKindFor(samples: CoaReportSample[]): CoaReportTemplateKind {
  if (samples.some((sample) => isLabTestReportCommonName(sample.commonName))) return "labTestReport";
  if (samples.some((sample) => isGrWpSpCommonName(sample.commonName))) return "grWpSp";
  if (samples.some((sample) => isBromadiolone0005CommonName(sample.commonName))) return "bromadiolone0005";
  if (samples.some((sample) => isLiquidCommonName(sample.commonName))) return "liquid";
  return "standard";
}

export function buildCoaReportPages(doc: CoaDocument): CoaReportPage[] {
  const rowsBySeq = new Map<number, CoaResultSnapshot[]>();
  for (const row of doc.resultSnapshots || []) {
    const bucket = rowsBySeq.get(row.itemSeq) || [];
    bucket.push(row);
    rowsBySeq.set(row.itemSeq, bucket);
  }
  const samples = (doc.sampleSnapshots || []).map((sample) => {
    const rows = rowsBySeq.get(sample.itemSeq) || [];
    const resolvedAiContentCriteria = aiContentCriteria(rows, sample);
    const rowsWithAiCriteria = rows.map((row) => (
      isAiContentTestItem(row.testItem) && resolvedAiContentCriteria !== "-" && row.criteria !== resolvedAiContentCriteria
        ? { ...row, criteria: resolvedAiContentCriteria }
        : row
    ));
    return {
      ...sample,
      rows: rowsWithAiCriteria,
      selectedResultsOnly: doc.sourceType === "erpManual" || Boolean(doc.formSelections?.some((selection) => selection.itemSeq === sample.itemSeq && Array.isArray(selection.resultKeys))),
      product: productLabel(sample),
      manufacturingDate: formatGregorianDate(sample.productionDate),
      expiredDate: addYears(sample.productionDate, 2),
      batchLabel: batchLabel(sample, doc.sampleSnapshots || []),
      aiContentResult: aiContentResult(rows),
      aiContentCriteria: resolvedAiContentCriteria,
      densityResult: densityResult(rows),
      waxBlockSizeResult: waxBlockSizeResult(rows),
      waxBlockSizeCriteria: waxBlockSizeCriteria(rows, sample),
      dateOfAnalysis: dateOfAnalysis(rows),
    };
  });
  const seenCoverage = new Set<string>();
  const orderedSamples = [...samples].sort((left, right) => (
    Number(Boolean(coverageAnalysisBatch(right, doc.sampleSnapshots || []) && right.batchNo?.trim() === coverageAnalysisBatch(right, doc.sampleSnapshots || [])))
    - Number(Boolean(coverageAnalysisBatch(left, doc.sampleSnapshots || []) && left.batchNo?.trim() === coverageAnalysisBatch(left, doc.sampleSnapshots || [])))
  ));
  const reportSamples = orderedSamples.filter((sample) => {
    const analysisBatchNo = coverageAnalysisBatch(sample, doc.sampleSnapshots || []);
    if (!analysisBatchNo) return true;
    const key = [
      normalizeCommonName(sample.sampleName), normalizeCommonName(sample.commonName),
      analysisBatchNo.toUpperCase(), sample.productionDate?.slice(0, 10) || "", sample.manufacturer?.trim() || "",
    ].join("|");
    if (seenCoverage.has(key)) return false;
    seenCoverage.add(key);
    return true;
  });
  const allBromadiolone = reportSamples.length > 0 && reportSamples.every((sample) => isBromadiolone0005CommonName(sample.commonName));
  const sameProductionDate = new Set(reportSamples.map((sample) => sample.productionDate?.slice(0, 10) || "")).size <= 1;
  const singleGroups = allBromadiolone && sameProductionDate
    ? [reportSamples]
    : reportSamples.some((sample) => templateKindFor([sample]) !== "standard")
      ? reportSamples.map((sample) => [sample])
      : [reportSamples];
  // GR/WP/SP: product + manufacturing date เดียวกัน รวมเป็นหน้าเดียวตารางเดียว
  const grGroups = new Map<string, CoaReportSample[]>();
  const sampleGroups = singleGroups.filter((group) => {
    if (group.length !== 1 || templateKindFor(group) !== "grWpSp") return true;
    const key = group[0].product + "|" + group[0].manufacturingDate;
    const existing = grGroups.get(key);
    if (existing) { existing.push(group[0]); return false; }
    grGroups.set(key, group);
    return true;
  });
  return sampleGroups.map((group) => {
    const template = templateKindFor(group);
    const issueDate = doc.approval?.approvedAt || doc.createdAt;
    return {
      template,
      coaNo: doc.coaNo || "-",
      revision: doc.revision || 0,
      issueDate: template === "standard" || template === "labTestReport" ? formatDate(issueDate) : formatEnglishIssueDate(issueDate),
      petitionNo: doc.petitionNoSnapshot || "-",
      customer: doc.customerSnapshot || {},
      samples: group,
      remark: doc.remark || "",
      approvedBy: doc.approval?.approvedBy?.name || "-",
      approvedAt: formatDate(doc.approval?.approvedAt),
      approvedSignatureUrl: doc.approval?.approvedAt ? doc.approval.approvedBy?.signatureUrl || "" : "",
    };
  });
}
