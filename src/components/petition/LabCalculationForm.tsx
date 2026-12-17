import type { ReactNode } from "react";
import { ICP_LADDA_LOGO_URL } from "@/lib/branding";
import type { LabReportPage } from "@/lib/labReport";
import { aiSubstanceFactor, calculateAi, calculateCcs, ccsDifference, formatCalculatedAi, CONTROL_HIGH_LABEL, CONTROL_LOW_LABEL, CONTROL_SAMPLE_LABEL } from "@/lib/aiCalculation";
import { isGrWpSpCommonName } from "@/lib/coaFormulation";
import { isForcedWwReportingItem } from "@/lib/sgConfirmation";
import { PBZ_PRINT_CSS, PaclobutrazolPrintSheet, paclobutrazolValues } from "./PaclobutrazolPrintSheet";
import { MCZ_PRINT_CSS, MancozebPrintSheet, mancozebValues } from "./MancozebPrintSheet";
import { calculatePaclobutrazol, pbzFixed } from "@/lib/paclobutrazolFields";
import { displayDrugName } from '@/lib/drugDisplayName';
export { ccsDifference } from "@/lib/aiCalculation";

export const LAB_CALCULATION_FORM_CODE = "FM-QP-07-08-002-R02 (02/11/69) P1/1";

export const LAB_CALCULATION_CSS = `
@page { size: A4 landscape; margin: 0; }
.brom-form-root, .brom-form-root * { box-sizing: border-box; color: #000; font-family: Tahoma, sans-serif; font-size: 8.5pt; line-height: 1.25; }
.brom-form-page { width: 297mm; min-height: 210mm; padding: 8mm 9mm 7mm; background: #fff; display: flex; flex-direction: column; }
.brom-form-top { display: grid; grid-template-columns: 30mm 1fr 30mm; align-items: center; }
.brom-form-logo { width: 26mm; height: auto; object-fit: contain; }
.brom-form-title { text-align: center; font-size: 13pt; font-weight: 700; }
.brom-form-bar { display: flex; align-items: center; gap: 6mm; margin-top: 2.5mm; padding: 1mm 2mm; font-weight: 700; background: #e0e0e0; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.brom-form-row { display: flex; align-items: flex-end; gap: 3mm; margin-top: 2mm; padding: 0 1mm; }
.brom-form-label { white-space: nowrap; }
.brom-form-line { display: block; min-height: 5.5mm; padding: 0 1mm 0.6mm; border-bottom: .6pt solid #000; text-align: center; overflow-wrap: anywhere; }
.brom-form-line--highlight { background: #f3f4f6; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.brom-form-row .brom-form-line { flex: 0 0 38mm; }
.brom-form-row .brom-form-grow { flex: 1 1 auto; }
.brom-form-grid { display: grid; column-gap: 12mm; margin-top: 2mm; }
.brom-form-grid-5 { grid-template-columns: repeat(5, 1fr); }
.brom-form-grid-4 { grid-template-columns: repeat(4, 1fr); }
.brom-form-cell { text-align: center; }
.brom-form-cell .brom-form-line { margin-top: 3mm; }
.brom-form-check { display: inline-flex; align-items: center; gap: 1.5mm; }
.brom-form-box { display: inline-block; width: 3.2mm; height: 3.2mm; border: .6pt solid #000; background: #fff; text-align: center; line-height: 3mm; font-weight: 700; }
.brom-form-summary { display: grid; grid-template-columns: auto 1fr auto auto 1fr auto auto 1fr auto; align-items: end; column-gap: 4mm; margin-top: 7mm; padding: 0 6mm; }
.brom-form-signatures { display: grid; grid-template-columns: 1fr 1fr; align-items: start; column-gap: 18mm; margin-top: 12mm; padding: 0 6mm; }
.brom-form-sign { display: grid; grid-template-columns: auto 1fr; align-items: end; column-gap: 6mm; }
.brom-form-sign-role { grid-column: 1; grid-row: 2; text-align: center; margin-top: 2mm; }
.brom-form-sign-name { grid-column: 2; grid-row: 2; text-align: center; margin-top: 1.5mm; }
.brom-form-footer { margin-top: auto; padding-top: 6mm; font-size: 8pt; }
@media screen { .brom-form-page { margin: 0 auto; box-shadow: 0 0 0 1px #ddd; } }
${PBZ_PRINT_CSS}
${MCZ_PRINT_CSS}`;

const BLANK = /^[-–—]?$/;
const fmtDensity = (v?: string) => (v && Number.isFinite(Number(v)) ? Number(v).toFixed(3) : v || "");
const fmtPrintDecimal = (value: string, digits = 3) => {
  const number = Number(value.replace(/,/g, ""));
  return value && Number.isFinite(number) ? number.toFixed(digits) : value;
};
// ส่วน Control sample / Analytical Results / Report ใช้ทศนิยม 2 ตำแหน่ง (ยกเว้น %Sample 1-3 ใช้ 3 ตำแหน่ง) BROMADIOLONE คงรูปแบบเดิม
const fmtResultDecimal = (value: string) => {
  const number = Number(value.replace(/,/g, ""));
  return value && Number.isFinite(number) ? number.toFixed(2) : value;
};

function values(page: LabReportPage, pattern: RegExp): string[] {
  return (page.rows ?? [])
    .filter((row) => pattern.test(row.testItem))
    .map((row) => row.result?.trim() ?? "")
    .filter((v) => !BLANK.test(v));
}

function firstValue(page: LabReportPage, pattern: RegExp, fallback = "") {
  return values(page, pattern)[0] || fallback;
}

/** แยกชื่อตัวอย่าง เช่น "OMETHOATE 50% SL" → ชื่อสามัญ / สูตร / รูปแบบ */
export function parseSampleName(name: string): { commonName: string; strength: string; form: string } {
  const clean = (name || "").trim();
  const m = clean.match(/^(.*?)\s+([\d.,]+)\s*%\s*(.*)$/);
  if (!m) return { commonName: clean || "-", strength: "-", form: "-" };
  return { commonName: m[1].trim() || "-", strength: m[2], form: m[3].trim() || "-" };
}

const AREA_INJ = /^Area\s*Inj/i;
const SAMPLE_N = /^%\s*Sample\s*\d/i;

/** หน้าไหนมีข้อมูลพอสำหรับใบคำนวณ (มีค่า Area Inj หรือ % Sample) */
export function hasCalculationData(page: LabReportPage): boolean {
  return values(page, AREA_INJ).length > 0 || values(page, SAMPLE_N).length > 0 || values(page, /^(PBZ|MCZ) /).length > 0;
}

export function hasCalculationFields(page: LabReportPage): boolean {
  return (page.rows ?? []).some((row) => AREA_INJ.test(row.testItem) || SAMPLE_N.test(row.testItem) || /^%\s*AI/i.test(row.testItem) || /^(PBZ|MCZ) /.test(row.testItem));
}

function triple(list: string[]): string[] {
  return [0, 1, 2].map((i) => list[i] || "");
}

// ค่าที่กรอกในหน้าการทดสอบ Lab อาจมีต่อท้าย " · รายการที่ n" — จับเฉพาะต้นชื่อช่อง
function labelPattern(label: string) {
  return new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\s*·|\\s*\\(|$)`, "i");
}

const toNumber = (value: string) => {
  const n = Number(value.replace(/,/g, ""));
  return value && Number.isFinite(n) ? n : null;
};

// ผล Control sample: อยู่ในช่วงเกณฑ์ยอมรับ = Pass
export function controlResult(value: string, low: string, high: string): string {
  const v = toNumber(value);
  const lo = toNumber(low);
  const hi = toNumber(high);
  if (v == null || lo == null || hi == null) return "";
  return v >= Math.min(lo, hi) && v <= Math.max(lo, hi) ? "Pass" : "No pass";
}

// "ไม่พบ" ต้องเช็กก่อน "พบ" เพราะมีคำว่าพบอยู่ข้างใน
function solventBlankFinding(value: string): "found" | "not-found" | "" {
  if (/ไม่พบ|not\s*(found|detect)|no\s*peak/i.test(value)) return "not-found";
  if (/พบ|found|detect/i.test(value)) return "found";
  return "";
}

const name = (value?: string) => (value && !BLANK.test(value.trim()) ? value.trim() : "");

function Field({ label, value, grow = false, field }: { label: ReactNode; value?: string; grow?: boolean; field?: string }) {
  return <><span className="brom-form-label">{label}</span><span className={`brom-form-line${grow ? " brom-form-grow" : ""}`} data-field={field}>{value}</span></>;
}

function Columns({ labels, items, field }: { labels: string[]; items: string[]; field: string }) {
  return (
    <div className={`brom-form-grid brom-form-grid-${labels.length}`}>
      {labels.map((label, index) => <div className="brom-form-cell" key={label}>{label}<span className="brom-form-line" data-field={`${field}-${index}`}>{items[index]}</span></div>)}
    </div>
  );
}

function Check({ checked, label, field }: { checked: boolean; label: string; field: string }) {
  return <span className="brom-form-check"><span className="brom-form-box" data-field={field}>{checked ? "✓" : ""}</span>{label}</span>;
}

/** PACLOBUTRAZOL มีใบคำนวณให้เลือก 2 แบบ: แบบเดิม (Internal standard) และแบบมาตรฐานเหมือนสารอื่น */
export function isPaclobutrazolPage(page: LabReportPage): boolean {
  return paclobutrazolValues(page) != null;
}

export type LabCalculationVariant = "default" | "standard";

/** ใบคำนวณผลวิเคราะห์ FM-QP-07-08-002-R02 (A4 แนวนอน) */
export default function LabCalculationForm({ page, variant = "default", standardOptions = [] }: { page: LabReportPage; variant?: LabCalculationVariant; /** เลขที่ Standard ของขวดที่กำลังใช้งานของสารนี้ ใช้เมื่อยังไม่ได้บันทึกค่า */ standardOptions?: string[] }) {
  // MANCOZEB ใช้ใบคำนวณไทเทรต 0.1 N I2 แทนใบคำนวณมาตรฐาน
  const mczValues = mancozebValues(page);
  if (mczValues) {
    return (
      <div className="brom-form-root">
        <style>{LAB_CALCULATION_CSS}</style>
        <MancozebPrintSheet page={page} values={mczValues} />
      </div>
    );
  }
  // PACLOBUTRAZOL: "default" = ใบ Internal standard แบบเดิม (FM-QP-07-08-002-R01), "standard" = ใบคำนวณแบบสารอื่น
  const pbzValues = paclobutrazolValues(page);
  if (pbzValues && variant === "default") {
    return (
      <div className="brom-form-root">
        <style>{LAB_CALCULATION_CSS}</style>
        <PaclobutrazolPrintSheet page={page} values={pbzValues} />
      </div>
    );
  }
  const aiResult = firstValue(page, /^%\s*AI/i);
  const area = [
    ...[1, 2, 3].map((n) => firstValue(page, new RegExp("^Area\\s*Inj\\.?\\s*" + n, "i"))),
    firstValue(page, /^Area\s*Av/i),
    firstValue(page, /^Area\s*%?\s*RSD/i),
  ];
  // PACLOBUTRAZOL: %Sample 1/2 = Mean Content ของ Sample 1/2 จากตาราง Internal standard
  const pbzCalc = pbzValues ? calculatePaclobutrazol(pbzValues, null) : null;
  // PACLOBUTRAZOL ใช้แค่ Sample 1/2 — ไม่มีช่อง %Sample 3
  const isPbz = /paclobutrazol/i.test(page.sample.name ?? "") && !String(page.sample.name ?? "").includes("+");
  const sampleNos = isPbz ? [1, 2] : [1, 2, 3];
  // Average ที่บันทึกไว้ถูกปัดเป็น 3 ตำแหน่งแล้ว (0.2747 → "0.275") ถ้าปัดซ้ำเป็น 2 ตำแหน่งจะได้ 0.28 ไม่ตรงกับ Report (0.27)
  // จึงเฉลี่ยจากค่า %Sample ดิบแบบเดียวกับตอนคำนวณ %AI เมื่อกรอกครบทุกช่อง; BROMADIOLONE คงค่าที่บันทึกไว้
  const rawSamples = sampleNos.map((n) => [`% Sample ${n}`, firstValue(page, new RegExp("^%\\s*Sample\\s*" + n, "i"))]);
  const exactAverage = /BROMADIOLONE/i.test(page.sample.name ?? "") || rawSamples.some(([, v]) => !v) ? null
    : calculateAi(Object.fromEntries(rawSamples)).sampleAverage;
  const sampleAverage = (exactAverage != null ? String(exactAverage) : firstValue(page, /^%\s*Sample\s*Av/i)) || (pbzCalc ? pbzFixed(pbzCalc.average, 4) : aiResult);
  const sample = [
    ...sampleNos.map((n) => firstValue(page, new RegExp("^%\\s*Sample\\s*" + n, "i")) || pbzFixed(pbzCalc?.sample[n - 1]?.meanContent, 4)),
    sampleAverage,
    // %RSD ใช้สูตรเดียวกับสารปกติ (SD แบบ n−1 × 100 ÷ Mean) จาก Mean Content ของ Sample 1/2
    firstValue(page, /^%\s*Sample\s*%?\s*RSD/i) || (pbzCalc ? formatCalculatedAi(calculateAi(Object.fromEntries(pbzCalc.sample.map((s, i) => [`% Sample ${i + 1}`, s.meanContent]).filter(([, v]) => v != null))).sampleRsd) : ""),
  ];
  const standardNo = (page.rows ?? []).filter((row) => /standard/i.test(row.testItem) && !/conc|mid/i.test(row.testItem))
    .map((row) => row.result?.trim() ?? "").find((v) => !BLANK.test(v) && !/^u_/i.test(v)) ?? (standardOptions.length === 1 ? standardOptions[0] : "");
  const correlation = firstValue(page, /correlation|^r(\s*·|\s*\(|$)/i);
  const midConc = firstValue(page, /mid[-\s]*level/i);
  const ccsConc = firstValue(page, /^ccs\s*conc/i);
  const ccs = {
    mid: midConc,
    conc: ccsConc,
    diff: firstValue(page, /difference|%\s*diff/i) || ccsDifference(midConc, ccsConc),
    result: firstValue(page, /^ccs\s*result/i) || calculateCcs(midConc, ccsConc).result,
  };
  const blank = solventBlankFinding(firstValue(page, /solvent\s*blank/i));
  // Control Sample + ช่วงยอมรับ มาจากผลที่บันทึกในหน้าการทดสอบ Lab
  const control = {
    value: firstValue(page, labelPattern(CONTROL_SAMPLE_LABEL)),
    low: firstValue(page, labelPattern(CONTROL_LOW_LABEL)),
    high: firstValue(page, labelPattern(CONTROL_HIGH_LABEL)),
  };
  const controlRange = control.low && control.high ? `${control.low} - ${control.high}` : control.low || control.high;
  const testedDate = name(page.sample.testedDate);
  const isWW =
    isGrWpSpCommonName(page.sample.name) ||
    /\bW\s*\/\s*W\b|premix/i.test(page.sample.name ?? "") ||
    isForcedWwReportingItem({ commonName: page.sample.fullName ?? page.sample.name });
  const isBroma = /BROMADIOLONE/i.test(page.sample.name ?? "");
  const fmtResult = isBroma ? (value: string) => value : fmtResultDecimal;
  const controlRangeText = isBroma ? controlRange : [control.low, control.high].filter(Boolean).map(fmtResultDecimal).join(" - ");
  const densityValue = isWW ? "-" : fmtDensity(firstValue(page, /density|ถ\.?\s*พ\.?/i) || (page.rows ?? []).map((row) => /Density\s*:\s*([\d.]+)/i.exec(row.result ?? "")?.[1]).find(Boolean));
  // %AI ยังว่าง (ข้อมูลเก่าที่ ถพ. ผูกสารอื่น) แต่มี Average + Density → Report %W/V = Average × Density
  const reportValue = aiResult || (!isWW && Number(sampleAverage) > 0 && Number(densityValue) > 0
    ? formatCalculatedAi(Number(sampleAverage) * Number(densityValue) * aiSubstanceFactor('', page.sample.name ?? page.sample.fullName ?? ''))
    : aiResult);

  return (
    <div className="brom-form-root">
      <style>{LAB_CALCULATION_CSS}</style>
      <section className="brom-form-page">
        <div className="brom-form-top"><img className="brom-form-logo" src={ICP_LADDA_LOGO_URL} alt="ICP Ladda" /><div className="brom-form-title">ใบคำนวณผลวิเคราะห์</div></div>

        <div className="brom-form-bar">Sample</div>
        <div className="brom-form-row">
          <Field label="ตัวอย่างเลขที่ :" value={name(page.sample.sampleNo) || name(page.sample.submissionNo)} field="sampleNo" />
          <Field grow label="ชื่อสามัญ (sample name)" value={name(displayDrugName(page.sample.name))} field="sampleName" />
          <Field label="วันที่วิเคราะห์" value={testedDate} field="testedDate" />
        </div>

        <div className="brom-form-bar">Calibration Curve</div>
        <div className="brom-form-row">
          <Field grow label="เลขที่ Standard" value={standardNo} field="standardNo" />
          <Field grow label="ค่า Correlation coefficient ( r ) ที่ได้" value={correlation} field="correlation" />
          <span className="brom-form-label" style={{ marginLeft: "8mm" }}>เกณฑ์</span><span className="brom-form-label" style={{ marginLeft: "6mm" }}>r ≥ 0.995</span>
        </div>

        <div className="brom-form-bar">System Suitability Test</div>
        <Columns labels={["Area Inj. 1", "Area Inj. 2", "Area Inj. 3", "Average", "%RSD (ไม่เกิน 2%)"]} items={area.map((value) => fmtPrintDecimal(value))} field="area" />

        <div className="brom-form-bar">Continuing Calibration Standard Test ; CCS</div>
        <Columns labels={["Mid-level Standard Conc. (mg/mL)", "CCS Conc. (mg/mL)", "% Difference", "Result"]} items={[ccs.mid, ccs.conc, ccs.diff].map((value) => fmtPrintDecimal(value)).concat(ccs.result)} field="ccs" />

        <div className="brom-form-bar" style={{ marginTop: "4mm" }}>
          <span style={{ width: "30mm" }}>Solvent Blank</span>
          <Check checked={blank === "found"} label="พบ Peak สารที่วิเคราะห์" field="blankFound" />
          <span style={{ marginLeft: "40mm" }}><Check checked={blank !== "found"} label="ไม่พบ Peak สารที่วิเคราะห์" field="blankNotFound" /></span>
        </div>

        <div className="brom-form-bar">Control sample Test</div>
        <div className="brom-form-row">
          <Field grow label="%Ai (W/W)" value={fmtResult(control.value)} field="controlValue" />
          <Field grow label="ช่วงเกณฑ์การยอมรับ" value={controlRangeText} field="controlRange" />
          <Field label="Result" value={firstValue(page, /^control\s*result/i) || controlResult(control.value, control.low, control.high)} field="controlResult" />
        </div>

        <div className="brom-form-bar">Analytical Results</div>
        <Columns labels={[...sampleNos.map((n) => `%Sample ${n}`), "Average", "%RSD (ไม่เกิน 5)"]} items={sample.map((value, i) => isBroma ? fmtPrintDecimal(value, 5) : i < sampleNos.length ? fmtPrintDecimal(value) : fmtResultDecimal(value))} field="sample" />

        <div className="brom-form-summary">
          <span>Average</span><span className="brom-form-line" data-field="average">{fmtResult(sampleAverage)}</span><span>%W/W</span>
          <span>Density (T<sub style={{ fontSize: "6pt" }}>30°C</sub>)</span><span className="brom-form-line" data-field="density">{densityValue}</span><span>g/cm<sup style={{ fontSize: "6pt" }}>3</sup></span>
          <span>Report</span><span className={`brom-form-line${isWW ? " brom-form-line--highlight" : ""}`} data-field="report">{fmtResult(reportValue)}</span><span>{isWW ? "%W/W" : "%W/V"}</span>
        </div>

        <div className="brom-form-signatures">
          <div className="brom-form-sign"><span>Analyst</span><span className="brom-form-line" /><span className="brom-form-sign-name" data-field="analyst">{name(page.analystName)}</span></div>
          <div className="brom-form-sign"><span>Approved</span><span className="brom-form-line" /><span className="brom-form-sign-role">(หัวหน้าห้องปฏิบัติการ)</span><span className="brom-form-sign-name" data-field="approved">{name(page.labHeadName)}</span></div>
        </div>
        <div className="brom-form-footer">{LAB_CALCULATION_FORM_CODE}</div>
      </section>
    </div>
  );
}
