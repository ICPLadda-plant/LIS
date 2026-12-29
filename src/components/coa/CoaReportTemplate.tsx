import { ICP_LADDA_LOGO_URL } from "@/lib/branding";
import SIRIPICH_SIGNATURE_URL from "@/assets/siripich-signature.png";
import COA_FINAL_PAGE_TEMPLATE_URL from "@/assets/coa-final-page-template.png";
import type { CoaReportPage, CoaReportSample } from "@/lib/coaReport";
import { isAiContentTestItem } from "@/lib/aiToleranceCriteria";
import { PrintMediaValue } from "@/components/lis/PrintMediaValue";
import { A4_PRINT_FONT_FAMILY, A4_PRINT_FONT_SIZE, A4_PRINT_HEADING_FONT_WEIGHT } from "@/lib/printConfig";
import { Fragment, useId, type ReactNode } from "react";

import { displayDrugName } from '@/lib/drugDisplayName';
export const COA_REPORT_CSS = `
.coa-root, .coa-root * { box-sizing: border-box; color: #000; font-family: ${A4_PRINT_FONT_FAMILY}; font-size: ${A4_PRINT_FONT_SIZE}; }
.coa-page { position: relative; width: 210mm; min-height: 297mm; padding: 12mm; background: #fff; overflow: hidden; }
.coa-letterhead { position: absolute; inset: 0; z-index: 0; width: 100%; height: 100%; object-fit: fill; pointer-events: none; }
.coa-page > :not(.coa-letterhead) { position: relative; z-index: 1; }
/* ระยะห่างระหว่างใบมีแค่บนจอ: ตอนพิมพ์ 6mm + สูงใบ 296mm เกิน A4 จนล้นเป็นหน้าว่างคั่นทุกใบ */
.coa-page + .coa-page { page-break-before: always; break-before: page; }
.coa-table { width: 100%; border-collapse: collapse; table-layout: fixed; }
.coa-table td, .coa-table th { border: 0.8pt solid #000; padding: 2.4mm; vertical-align: top; word-break: break-word; }
.coa-title { text-align: center; font-size: 15pt; font-weight: 700; }
.coa-logo { height: 16mm; }
.coa-center { text-align: center; }
.coa-right { text-align: right; }
.coa-muted { color: #555; }
.coa-ai-result { position: relative; overflow: hidden; }
.coa-ai-dots { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
.coa-ai-value { position: relative; font-weight: 700; text-shadow: -0.3mm 0 #fff, 0.3mm 0 #fff, 0 -0.3mm #fff, 0 0.3mm #fff; }
.coa-sign { margin-top: 14mm; text-align: center; }
.coa-line { display: inline-block; min-width: 62mm; border-bottom: 0.8pt dotted #000; }
.coa-signature-image { display: block; max-width: 62mm; height: 18mm; margin: 0 auto -2mm; object-fit: contain; }
.coa-special-page { padding: 12mm 22mm 10mm; }
.coa-special-title { margin-top: 0; text-align: center; font-size: 14pt; font-weight: 700; letter-spacing: 0; }
.coa-special-meta { margin-top: 7mm; text-align: right; line-height: 1.7; }
.coa-special-fields { margin-top: 5mm; line-height: 1.55; }
.coa-special-label { font-weight: 700; }
.coa-special-table { margin-top: 5mm; }
.coa-special-table th, .coa-special-table td { text-align: center; vertical-align: middle; }
.coa-special-sign { margin-top: 10mm; margin-left: auto; width: 78mm; text-align: center; line-height: 1.35; }
.coa-liquid-page, .coa-liquid-page * { font-size: 18pt; }
.coa-liquid-page .coa-special-title { font-size: 20pt; }
.coa-liquid-page .coa-special-label { font-weight: 400; }
.coa-liquid-page .coa-special-table th { font-weight: 400 !important; }
.coa-brom-page { padding: 42mm 22mm 40mm; }
.coa-brom-title { margin-top: 0; text-align: center; font-size: 14pt; font-weight: 700; letter-spacing: 0; }
.coa-brom-meta { margin-top: 7mm; text-align: right; line-height: 1.7; }
.coa-brom-fields { margin-top: 7mm; line-height: 2.35; }
.coa-brom-label { font-weight: 700; }
.coa-brom-table { margin-top: 8mm; width: 128mm; border: 0.8pt solid #000; }
.coa-brom-table th, .coa-brom-table td { text-align: center; vertical-align: middle; border: 0.8pt solid #000; padding: 2.2mm 2.6mm; line-height: 1.35; }
.coa-brom-table th:nth-child(1), .coa-brom-table td:nth-child(1) { width: 42%; }
.coa-brom-table th:nth-child(2), .coa-brom-table td:nth-child(2) { width: 34%; }
.coa-brom-table th:nth-child(3), .coa-brom-table td:nth-child(3) { width: 24%; }
.coa-brom-sign { margin-top: 30mm; margin-left: auto; width: 78mm; text-align: center; line-height: 1.55; }
.coa-page { print-color-adjust: exact; -webkit-print-color-adjust: exact; }
.coa-ltr-page, .coa-ltr-page:last-child { padding: 12mm 14mm 10mm; background: #fff; display: flex; flex-direction: column; }
.coa-ltr-page .coa-table td, .coa-ltr-page .coa-table th { padding: 1.2mm 1.6mm; }
.coa-ltr-logo { height: 14mm; }
.coa-ltr-company { font-weight: 700; margin-top: 1mm; }
.coa-ltr-small, .coa-ltr-small * { font-size: 9pt; }
.coa-ltr-lab { text-align: center; vertical-align: middle !important; font-weight: 700; }
.coa-ltr-title { text-align: center; font-weight: 700; font-size: 13pt; height: 15mm; }
.coa-ltr-gap { margin-top: 1mm; }
.coa-ltr-src { text-align: right; font-style: italic; font-size: 8pt; }
.coa-ltr-info td { line-height: 1.9; }
.coa-ltr-results th { font-weight: 400 !important; text-align: center; }
.coa-ltr-results td { height: 8mm; }
.coa-ltr-results tbody tr:last-child td { height: auto; min-height: 30mm; }
.coa-ltr-remark { margin-top: 6mm; }
.coa-ltr-signs { margin-top: 8mm; margin-left: 30mm; line-height: 1.6; }
.coa-ltr-signs .coa-ltr-sign-row { display: grid; grid-template-columns: 26mm 72mm auto; align-items: end; }
.coa-ltr-signs .coa-ltr-sign-row > :first-child { text-align: right; padding-right: 2mm; }
.coa-ltr-signs .coa-ltr-name { grid-column: 2; text-align: center; margin-bottom: 3mm; }
.coa-ltr-dots { border-bottom: 0.8pt dotted #000; min-height: 6mm; text-align: center; }
.coa-ltr-dots .coa-signature-image { height: 12mm; margin-bottom: -1mm; }
.coa-ltr-note { margin-top: 2mm; }
.coa-ltr-note-indent { padding-left: 14mm; }
.coa-ltr-footer { margin-top: auto; padding-top: 4mm; display: flex; gap: 40mm; font-size: 9pt; }
@media screen { .coa-page { margin: 0 auto; box-shadow: 0 0 0 1px #ddd; } .coa-page + .coa-page { margin-top: 6mm; } }
.coa-root h1, .coa-root th, .coa-title, .print-heading { font-weight: ${A4_PRINT_HEADING_FONT_WEIGHT} !important; }
`;

function dayMonthYear(value: string) {
  return value.replace(/^(\d{4})-(\d{2})-(\d{2})$/, "$3/$2/$1");
}

function ApprovalSignature({ page, fallbackUrl }: { page: CoaReportPage; fallbackUrl?: string }) {
  const signatureUrl = page.approvedSignatureUrl || fallbackUrl;
  return page.approvedAt !== "-" && signatureUrl
    ? <img className="coa-signature-image" src={signatureUrl} alt="ลายเซ็นผู้อนุมัติ" />
    : null;
}

function liquidBatchNumber(sample: CoaReportSample) {
  const value = sample.batchNo || sample.batchLabel || "";
  return value.match(/(\d+)\s*$/)?.[1] || value;
}

function liquidBatchText(samples: CoaReportSample[]) {
  return samples.map(liquidBatchNumber).filter(Boolean).join("\n");
}

function liquidDensityText(samples: CoaReportSample[]) {
  const entries = samples
    .map((sample) => ({ batch: liquidBatchNumber(sample), density: sample.densityResult }))
    .filter((entry) => entry.batch && entry.density && entry.density !== "-");
  if (!entries.length) return "";
  if (new Set(entries.map((entry) => entry.density)).size <= 1) return entries[0].density;
  return entries.map((entry) => entry.batch + " = " + entry.density).join("\n");
}

function AiResultValue({ children }: { children: ReactNode }) {
  const patternId = useId().replace(/:/g, "");
  return <>
    <svg className="coa-ai-dots" aria-hidden="true">
      <defs><pattern id={patternId} width="7.5" height="7.5" patternUnits="userSpaceOnUse"><circle cx="3.75" cy="3.75" r="0.5" fill="#666" /></pattern></defs>
      <rect width="100%" height="100%" fill={`url(#${patternId})`} />
    </svg>
    <span className="coa-ai-value">{children}</span>
  </>;
}

function CoaLetterhead() {
  return <img className="coa-letterhead" src={COA_FINAL_PAGE_TEMPLATE_URL} alt="" aria-hidden="true" />;
}

function SelectedCoaRows({ sample, hideDensity = false, hideAppearance = false }: { sample: CoaReportSample; hideDensity?: boolean; hideAppearance?: boolean }) {
  const rows = hideDensity
    ? sample.rows.filter((row) => !/\bdensity\b/i.test(row.testItem || ""))
    : sample.rows;
  const appearanceRows = rows.filter((row) => /^appearance$/i.test(row.testItem?.trim() ?? ""));
  const remainingRows = rows.filter((row) => !/^appearance$/i.test(row.testItem?.trim() ?? ""));

  const renderRows = (selectedRows: typeof rows) => selectedRows.map((row, index) => {
    const hasUnit = row.unit === "%" ? row.result?.includes("%") : row.result?.endsWith(row.unit || "");
    const result = `${row.result}${!isAiContentTestItem(row.testItem) && row.unit && !hasUnit ? ` ${row.unit}` : ""}`;
    return /date\s*of\s*analysis/i.test(row.testItem || "") ? (
      <tr key={`${row.testItem}-${index}`}><td colSpan={2}>{row.testItem}</td><td>{dayMonthYear(result)}</td></tr>
    ) : (
      <tr key={`${row.testItem}-${index}`}>
        <td colSpan={/density/i.test(row.testItem || "") ? 2 : undefined}>{row.testItem}</td>
        {!/density/i.test(row.testItem || "") && <td>{row.criteria === "-" ? "" : row.criteria}</td>}
        <td className={isAiContentTestItem(row.testItem) ? "coa-ai-result" : undefined}>{isAiContentTestItem(row.testItem) ? <AiResultValue><PrintMediaValue value={row.result}>{result}</PrintMediaValue></AiResultValue> : <PrintMediaValue value={row.result}>{result}</PrintMediaValue>}</td>
      </tr>
    );
  });

  return (
    <>
      {!hideAppearance && renderRows(appearanceRows)}
      <tr><td colSpan={2}>BATCH NO.</td><td style={{ whiteSpace: "pre-line" }}>{sample.batchLabel === "-" ? "" : sample.batchLabel}</td></tr>
      {renderRows(remainingRows)}
    </>
  );
}

function SpecialCoaPage({ page, index }: { page: CoaReportPage; index: number }) {
  const sample = page.samples[0];
  const appearance = sample?.rows.find((row) => /^appearance$/i.test(row.testItem?.trim() ?? ""));

  return (
    <section className="coa-page coa-special-page" key={`${page.coaNo}-${index}`}>
      <CoaLetterhead />
      <h1 className="coa-special-title">CERTIFICATE OF ANALYSIS</h1>
      <div className="coa-special-meta">
        <div>NO. {page.coaNo === "-" ? "" : page.coaNo}</div>
        <div>{page.issueDate === "-" ? "" : page.issueDate}</div>
      </div>

      <div className="coa-special-fields">
        <div><span className="coa-special-label">PRODUCT :</span> {sample?.product || "-"}</div>
        <div><span className="coa-special-label">MANUFACTURER :</span> I C P Ladda Company Limited, Thailand</div>
        <div><span className="coa-special-label">MANUFACTURING DATE :</span> {sample?.manufacturingDate || "-"}</div>
        <div><span className="coa-special-label">EXPIRED DATE :</span> {sample?.expiredDate || "-"}</div>
      </div>

      <table className="coa-table coa-special-table">
        <thead>
          <tr>
            <th>TEST ITEM</th>
            <th>Specification</th>
            <th>Result</th>
          </tr>
        </thead>
        <tbody>
          {!sample?.selectedResultsOnly && <tr>
            <td>Appearance</td>
            <td>{appearance?.criteria === "-" ? "" : appearance?.criteria}</td>
            <td>{appearance?.result || "Conform"}</td>
          </tr>}
          {page.samples.map((item, itemIndex) => item.selectedResultsOnly ? <SelectedCoaRows key={item.itemSeq} sample={item} hideDensity hideAppearance={itemIndex > 0} /> : <Fragment key={item.itemSeq}>
          <tr>
            <td colSpan={2}>BATCH NO.</td>
            <td style={{ whiteSpace: "pre-line" }}>{item.batchLabel === "-" ? "" : item.batchLabel}</td>
          </tr>
          <tr>
            <td>%AI content (W/W)</td>
            <td>{item.aiContentCriteria === "-" ? "" : item.aiContentCriteria}</td>
            <td className="coa-ai-result"><AiResultValue>{item.aiContentResult === "-" ? "" : item.aiContentResult}</AiResultValue></td>
          </tr>
          <tr>
            <td colSpan={2}>Date of analysis</td>
            <td>{item.dateOfAnalysis === "-" ? "" : item.dateOfAnalysis}</td>
          </tr>
          </Fragment>)}
        </tbody>
      </table>

      <div className="coa-special-sign">
        <ApprovalSignature page={page} fallbackUrl={SIRIPICH_SIGNATURE_URL} />
        <span className="coa-line" />
        <div>(สิริพิชญ์ สงสมพันธ์)</div>
        <div>Asst. Quality Control Manager</div>
      </div>
    </section>
  );
}

function LiquidCoaPage({ page, index }: { page: CoaReportPage; index: number }) {
  const sample = page.samples[0];
  const batchText = liquidBatchText(page.samples);
  const densityText = liquidDensityText(page.samples);
  const appearance = sample?.rows.find((row) => /^appearance$/i.test(row.testItem?.trim() ?? ""));

  return (
    <section className="coa-page coa-special-page coa-liquid-page" key={`${page.coaNo}-${index}`}>
      <CoaLetterhead />
      <h1 className="coa-special-title">CERTIFICATE OF ANALYSIS</h1>
      <div className="coa-special-meta">
        <div>NO. {page.coaNo === "-" ? "" : page.coaNo}</div>
        <div>{page.issueDate === "-" ? "" : page.issueDate}</div>
      </div>

      <div className="coa-special-fields">
        <div><span className="coa-special-label">PRODUCT :</span> {sample?.product || "-"}</div>
        <div><span className="coa-special-label">MANUFACTURER :</span> I C P Ladda Company Limited, Thailand</div>
        <div><span className="coa-special-label">MANUFACTURING DATE :</span> {sample?.manufacturingDate || "-"}</div>
        <div><span className="coa-special-label">EXPIRED DATE :</span> {sample?.expiredDate || "-"}</div>
      </div>

      <table className="coa-table coa-special-table">
        <thead>
          <tr>
            <th>TEST ITEM</th>
            <th>Specification</th>
            <th>Result</th>
          </tr>
        </thead>
        <tbody>
          {sample?.selectedResultsOnly ? <SelectedCoaRows sample={sample} /> : <>
          <tr>
            <td>Appearance</td>
            <td>{appearance?.criteria === "-" ? "" : appearance?.criteria}</td>
            <td>{appearance?.result === "-" ? "" : appearance?.result}</td>
          </tr>
          <tr>
            <td colSpan={2}>BATCH NO.</td>
            <td style={{ whiteSpace: "pre-line" }}>{batchText}</td>
          </tr>
          <tr>
            <td>%AI content (W/V)</td>
            <td>{sample?.aiContentCriteria === "-" ? "" : sample?.aiContentCriteria}</td>
            <td className="coa-ai-result"><AiResultValue>{sample?.aiContentResult === "-" ? "" : sample?.aiContentResult}</AiResultValue></td>
          </tr>
          <tr>
            <td colSpan={2}>Density at 30°C (g/cm³)</td>
            <td style={{ whiteSpace: "pre-line" }}>{densityText}</td>
          </tr>
          <tr>
            <td colSpan={2}>Date of analysis</td>
            <td>{sample?.dateOfAnalysis === "-" ? "" : sample?.dateOfAnalysis}</td>
          </tr>
          </>}
        </tbody>
      </table>

      <div className="coa-special-sign">
        <ApprovalSignature page={page} fallbackUrl={SIRIPICH_SIGNATURE_URL} />
        <span className="coa-line" />
        <div>(สิริพิชญ์ สงสมพันธ์)</div>
        <div>Asst. Quality Control Manager</div>
      </div>
    </section>
  );
}

function BromadioloneCoaPage({ page, index }: { page: CoaReportPage; index: number }) {
  const sample = page.samples[0];
  const appearance = sample?.rows.find((row) => /^appearance$/i.test(row.testItem?.trim() ?? ""));
  const multiple = page.samples.length > 1;
  const batchResults = (value: (item: CoaReportSample) => string) => page.samples
    .map((item) => `${item.batchLabel}: ${value(item) === "-" ? "" : value(item)}`)
    .join("\n");

  return (
    <section className="coa-page coa-brom-page" key={page.coaNo + "-" + index}>
      <CoaLetterhead />
      <h1 className="coa-brom-title">CERTIFICATE OF ANALYSIS</h1>
      <div className="coa-brom-meta">
        <div>NO. {page.coaNo === "-" ? "" : page.coaNo}</div>
        <div>{page.issueDate === "-" ? "" : page.issueDate}</div>
      </div>

      <div className="coa-brom-fields">
        <div><span className="coa-brom-label">PRODUCT :</span> {sample?.product || "-"}</div>
        <div><span className="coa-brom-label">MANUFACTURER :</span> I C P Ladda Company Limited, Thailand</div>
        <div><span className="coa-brom-label">MANUFACTURING DATE :</span> {sample?.manufacturingDate || "-"}</div>
        <div><span className="coa-brom-label">EXPIRED DATE :</span> {sample?.expiredDate || "-"}</div>
      </div>

      <table className="coa-table coa-brom-table">
        <thead>
          <tr>
            <th>TEST ITEM</th>
            <th>Specification</th>
            <th>Result</th>
          </tr>
        </thead>
        <tbody>
          <>
          <tr>
            <td>Appearance</td>
            <td>{appearance?.criteria && appearance.criteria !== "-" ? appearance.criteria : "Red wax block"}</td>
            <td>{appearance?.result || "Conform"}</td>
          </tr>
          <tr>
            <td colSpan={2}>BATCH NO.</td>
            <td style={{ whiteSpace: "pre-line" }}>{page.samples.map((item) => item.batchLabel).filter((value) => value !== "-").join(", ")}</td>
          </tr>
          <tr>
            <td>%AI content (W/W)</td>
            <td>{sample?.aiContentCriteria === "-" ? "0.005% ± 0.00125" : sample?.aiContentCriteria}</td>
            <td className="coa-ai-result" style={{ whiteSpace: "pre-line" }}><AiResultValue>{multiple ? batchResults((item) => item.aiContentResult) : sample?.aiContentResult === "-" ? "" : sample?.aiContentResult}</AiResultValue></td>
          </tr>
          <tr>
            <td>Wax block size</td>
            <td>{sample?.waxBlockSizeCriteria || "5.88 gm ± 5%"}</td>
            <td style={{ whiteSpace: "pre-line" }}>{multiple ? batchResults((item) => item.waxBlockSizeResult) : sample?.waxBlockSizeResult === "-" ? "" : sample?.waxBlockSizeResult}</td>
          </tr>
          <tr>
            <td colSpan={2}>Date of analysis</td>
            <td style={{ whiteSpace: "pre-line" }}>{multiple ? batchResults((item) => item.dateOfAnalysis) : sample?.dateOfAnalysis === "-" ? "" : sample?.dateOfAnalysis}</td>
          </tr>
          </>
        </tbody>
      </table>

      <div className="coa-brom-sign">
        <ApprovalSignature page={page} fallbackUrl={SIRIPICH_SIGNATURE_URL} />
        <span className="coa-line" />
        <div>(สิริพิชญ์ สงสมพันธ์)</div>
        <div>Asst. Quality Control Manager</div>
      </div>
    </section>
  );
}

function blankDash(value?: string) {
  return value && value !== "-" ? value : "";
}

/** แบบฟอร์ม FM-QP-07-08-001 ใบรายงานผลการทดสอบ (ใช้กับ Cyper… ที่ไม่มี TECH และ FIPRONIL 5% SC) */
function LabTestReportCoaPage({ page, index, total }: { page: CoaReportPage; index: number; total: number }) {
  const sample = page.samples[0];
  const rows = (sample?.rows || []).filter((row) => !/date\s*of\s*analysis/i.test(row.testItem || ""));
  const approved = page.approvedBy !== "-" ? page.approvedBy : "";
  return (
    <section className="coa-page coa-ltr-page" key={`${page.coaNo}-${index}`}>
      <table className="coa-table">
        <tbody>
          <tr>
            <td style={{ width: "33%" }}>
              <img className="coa-ltr-logo" src={ICP_LADDA_LOGO_URL} alt="ICP Ladda" />
              <div className="coa-ltr-company">บริษัท ไอ ซี พี ลัดดา จำกัด</div>
              <div className="coa-ltr-small">
                <div>151 หมู่ 8 ตำบลสามควายเผือก อำเภอเมือง</div>
                <div>นครปฐม จังหวัดนครปฐม 73000</div>
                <div><b>โทรศัพท์</b> : 034-305281-2</div>
              </div>
            </td>
            <td className="coa-ltr-lab">ห้องปฏิบัติการบริษัท ไอ ซี พี ลัดดา จำกัด</td>
            <td style={{ width: "27%" }}>
              <div className="coa-right">หน้า {index + 1}/{total}</div>
              <div style={{ marginTop: "8mm" }}>เลขที่รายงาน {blankDash(page.coaNo)}</div>
              <div>วันที่ {blankDash(page.issueDate)}</div>
            </td>
          </tr>
          <tr><td colSpan={3} className="coa-ltr-title">รายงานผลการทดสอบ</td></tr>
        </tbody>
      </table>

      <table className="coa-table coa-ltr-info coa-ltr-gap">
        <tbody>
          <tr>
            <td>
              <div className="coa-ltr-src">ข้อมูลจากลูกค้า</div>
              <div>ชื่อ : {page.customer.name || ""}</div>
              <div>บริษัท : {page.customer.company || ""}</div>
              <div>หน่วยงาน : {page.customer.department || ""}</div>
              <div>Email : {page.customer.email || ""}</div>
              <div>โทร : {page.customer.phone || ""}</div>
            </td>
            <td>
              <div className="coa-ltr-src">ข้อมูลจากลูกค้า</div>
              <div>ชื่อตัวอย่าง : {sample?.product && sample.product !== "-" ? sample.product : ""}</div>
              <div style={{ whiteSpace: "pre-line" }}>แบชนัมเบอร์ : {blankDash(sample?.batchLabel)}</div>
              <div>วันที่ผลิต/นำเข้า : {blankDash(sample?.manufacturingDate)}</div>
              <div>เลขที่ใบนำส่ง : {blankDash(page.petitionNo)}</div>
              <div>ผู้ผลิต/ผู้ขาย : {sample?.manufacturer || ""}</div>
            </td>
          </tr>
        </tbody>
      </table>

      <table className="coa-table coa-ltr-info coa-ltr-gap">
        <tbody>
          <tr>
            <td style={{ borderRight: "none" }}>
              <div>เลขที่ตัวอย่าง : {sample?.sampleId || ""}</div>
              <div>วันที่ทดสอบ : {blankDash(sample?.dateOfAnalysis)}</div>
              <div>สภาพตัวอย่าง : {sample?.condition || ""}</div>
            </td>
            <td style={{ borderLeft: "none" }}>
              <div>วันที่รับตัวอย่าง : </div>
              <div>วันที่รายงานผล : {blankDash(page.issueDate)}</div>
            </td>
          </tr>
        </tbody>
      </table>
      <table className="coa-table coa-ltr-results" style={{ borderTop: "none" }}>
        <thead>
          <tr>
            <th style={{ width: "34%" }}>รายการทดสอบ</th>
            <th style={{ width: "18%" }}>ผลการทดสอบ</th>
            <th style={{ width: "30%" }}>เกณฑ์กำหนด</th>
            <th style={{ width: "18%" }}>วิธีทดสอบ</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, rowIndex) => {
            const ai = isAiContentTestItem(row.testItem);
            const unit = !ai && row.unit && !row.result?.endsWith(row.unit) ? ` ${row.unit}` : "";
            return (
              <tr key={rowIndex}>
                <td>{row.testItem || ""}</td>
                <td className={`coa-center${ai ? " coa-ai-result" : ""}`}>{ai
                  ? <AiResultValue><PrintMediaValue value={row.result}>{row.result || ""}</PrintMediaValue></AiResultValue>
                  : <PrintMediaValue value={row.result}>{row.result || ""}{unit}</PrintMediaValue>}</td>
                <td className="coa-center">{blankDash(row.criteria)}</td>
                <td className="coa-center">{blankDash(row.method)}</td>
              </tr>
            );
          })}
          <tr><td /><td /><td /><td /></tr>
        </tbody>
      </table>

      <div className="coa-ltr-remark">หมายเหตุ {page.remark || ""}</div>

      <div className="coa-ltr-signs">
        <div className="coa-ltr-sign-row"><span>ผู้ทดสอบ</span><span className="coa-ltr-dots" /><span>นักเคมี</span></div>
        <div className="coa-ltr-sign-row"><span className="coa-ltr-name">(.......................................................)</span></div>
        <div className="coa-ltr-sign-row"><span>ผู้ตรวจสอบ</span><span className="coa-ltr-dots" /><span>หัวหน้าห้องปฏิบัติการ</span></div>
        <div className="coa-ltr-sign-row"><span className="coa-ltr-name">(.......................................................)</span></div>
        <div className="coa-ltr-sign-row"><span>ผู้อนุมัติ</span><span className="coa-ltr-dots"><ApprovalSignature page={page} /></span><span>ผู้บริหารห้องปฏิบัติการ</span></div>
        <div className="coa-ltr-sign-row"><span className="coa-ltr-name">({approved || "......................................................."})</span></div>
      </div>

      <div className="coa-ltr-small coa-ltr-note">
        <div><b>หมายเหตุ</b>: รายงานนี้มีผลเฉพาะกับตัวอย่างที่นำมาทดสอบเท่านั้น</div>
        <div className="coa-ltr-note-indent">รายงานผลทดสอบต้องไม่ถูกทำสำเนาเฉพาะเพียงบางส่วน โดยได้รับความยินยอมเป็นลายลักษณ์อักษรจากห้องปฏิบัติการ ยกเว้นทำทั้งฉบับ</div>
        <div className="coa-ltr-note-indent">* หมายเหตุ อยู่ในขอบข่ายการรับรองความสามารถห้องปฏิบัติการ</div>
      </div>

      <div className="coa-ltr-footer"><span>FM-QP-07-08-001-R00 (01/06/65) P1/1</span><span>End of Report</span></div>
    </section>
  );
}

function StandardCoaPage({ page, index }: { page: CoaReportPage; index: number }) {
  return (
    <section className="coa-page" key={`${page.coaNo}-${index}`}>
      <table className="coa-table">
        <tbody>
          <tr>
            <td style={{ width: "34%" }}><img className="coa-logo" src={ICP_LADDA_LOGO_URL} alt="ICP Ladda" /></td>
            <td className="coa-title">Certificate of Analysis<br />ใบรับรองผลการวิเคราะห์</td>
            <td style={{ width: "28%" }}>
              <div>COA No. {page.coaNo}</div>
              {page.revision > 0 && <div>Revision {page.revision}</div>}
              <div>Issue date {page.issueDate}</div>
            </td>
          </tr>
        </tbody>
      </table>
      <table className="coa-table">
        <tbody>
          <tr>
            <td>Customer: {page.customer.name || "-"}</td>
            <td>Company: {page.customer.company || "-"}</td>
          </tr>
          <tr>
            <td>Petition No.: {page.petitionNo}</td>
            <td>Approved by: {page.approvedBy}</td>
          </tr>
        </tbody>
      </table>
      {page.samples.map((sample) => (
        <table className="coa-table" key={sample.itemSeq}>
          <thead>
            <tr><th colSpan={4}>Sample: {displayDrugName(sample.sampleName || sample.commonName) || `Sample ${sample.itemSeq}`} / Batch: {sample.batchNo || sample.lotNo || "-"}</th></tr>
            <tr><th>Test item</th><th>Result</th><th>Criteria</th><th>Method</th></tr>
          </thead>
          <tbody>
            {sample.rows.length ? sample.rows.map((row, rowIndex) => (
              <tr key={rowIndex}>
                <td>{row.testItem || "-"}</td>
                <td className={`coa-center${isAiContentTestItem(row.testItem) ? " coa-ai-result" : ""}`}>{isAiContentTestItem(row.testItem) ? <AiResultValue><PrintMediaValue value={row.result}>{row.result || "-"}</PrintMediaValue></AiResultValue> : <PrintMediaValue value={row.result}>{row.result || "-"}{sample.selectedResultsOnly && row.unit && !row.result?.endsWith(row.unit) ? ` ${row.unit}` : ""}</PrintMediaValue>}</td>
                <td className="coa-center">{row.criteria || "-"}</td>
                <td className="coa-center">{row.method || "-"}</td>
              </tr>
            )) : (
              <tr><td colSpan={4} className="coa-center coa-muted">ไม่พบผลทดสอบ</td></tr>
            )}
          </tbody>
        </table>
      ))}
      <div style={{ marginTop: "6mm" }}>Remark: {page.remark || "-"}</div>
      <div className="coa-sign">
        <ApprovalSignature page={page} />
        <span className="coa-line" />
        <div>QC Head</div>
        <div>{page.approvedBy} - {page.approvedAt}</div>
      </div>
    </section>
  );
}

export default function CoaReportTemplate({ pages }: { pages: CoaReportPage[] }) {
  return (
    <div className="coa-root">
      <style>{COA_REPORT_CSS}</style>
      {pages.map((page, index) => (
        page.template === "labTestReport"
          ? <LabTestReportCoaPage page={page} index={index} total={pages.length} key={`${page.coaNo}-${index}`} />
          : page.template === "bromadiolone0005"
          ? <BromadioloneCoaPage page={page} index={index} key={`${page.coaNo}-${index}`} />
          : page.template === "liquid"
            ? <LiquidCoaPage page={page} index={index} key={`${page.coaNo}-${index}`} />
          : page.template === "grWpSp"
            ? <SpecialCoaPage page={page} index={index} key={`${page.coaNo}-${index}`} />
            : <StandardCoaPage page={page} index={index} key={`${page.coaNo}-${index}`} />
      ))}
    </div>
  );
}
