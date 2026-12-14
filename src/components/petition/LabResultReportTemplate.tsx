import { ICP_LADDA_LOGO_URL } from "@/lib/branding";
import LAB_ACCREDITATION_URL from "@/assets/lab-accreditation-testing-0341.jpeg";
import type { LabReportPage } from "@/lib/labReport";
import { isLabTestReportCommonName } from "@/lib/coaReport";
import { PrintMediaValue } from "@/components/lis/PrintMediaValue";
import FitToBox from "@/components/petition/FitToBox";
import { A4_PRINT_FONT_FAMILY, A4_PRINT_FONT_SIZE, A4_PRINT_HEADING_FONT_WEIGHT } from "@/lib/printConfig";

import { displayDrugName } from '@/lib/drugDisplayName';
// "Density (T30°C)" พิมพ์อุณหภูมิเป็นตัวห้อยตามตัวอย่างใบรายงาน

function TestItem({ text }: { text: string }) {
  const m = /^(Density) \(T(.+)\)$/.exec(text);
  return m ? <>{m[1]} (T<sub>{m[2]}</sub>)</> : <>{text}</>;
}

/** CYPERMETHRIN ที่ไม่มี TECH / FIPRONIL 5% SC: ฟอร์ม FM-QP-07-08-001 แบบเก่า ไม่มีโลโก้ ilac-MRA / Testing No.0341 */
export function isLabTestReportPage(page: LabReportPage): boolean {
  return [page.sample.name, page.sample.fullName].some((n) => isLabTestReportCommonName(n));
}

/** ใบรายงานแบบ FM-QP-07-08-001 (มีโลโก้ ilac-MRA / BLA-DSS Testing No.0341) ใช้กับ ACETOCHLOR 50%, CYPERMETHRIN ที่ไม่มี TECH และ FIPRONIL 5% SC */
export function isAcetochlor50Page(page: LabReportPage): boolean {
  return [page.sample.name, page.sample.fullName].some((n) => (
    (/acetochlor/i.test(n || "") && /(^|[^\d.])50\s*%/.test(n || "")) || isLabTestReportCommonName(n)
  ));
}

export const LAB_REPORT_CSS = `
.lr-root, .lr-root * { box-sizing: border-box; color: #000; font-family: ${A4_PRINT_FONT_FAMILY}; font-size: ${A4_PRINT_FONT_SIZE}; }
/* 283mm = A4 297mm ลบขอบกระดาษ default ของ print dialog (~6.35mm x2); ความสูงตายตัว + FitToBox ย่อเนื้อหาที่ยาวเกินให้จบใน 1 หน้า */
.lr-page { width: 210mm; max-width: 100%; height: 283mm; padding: 10mm 12mm; background: #fff; display: flex; flex-direction: column; overflow: hidden; }
.lr-fit { flex: 1; min-height: 0; overflow: hidden; }
.lr-fit-col { display: flex; flex-direction: column; }
.lr-fit-col > .lr-results { flex: 1; }
.lr-results thead tr { height: 1px; }
.lr-dates { border: 0.8pt solid #000; }
.lr-tbl.lr-dates td { border: 0; padding-top: 1.2mm; padding-bottom: 1.2mm; }
.lr-page + .lr-page { margin-top: 6mm; page-break-before: always; break-before: page; }
.lr-tbl { width: 100%; border-collapse: collapse; table-layout: fixed; }
.lr-tbl td, .lr-tbl th { border: 0.8pt solid #000; padding: 1.6mm 2.4mm; vertical-align: top; word-break: break-word; line-height: 1.25; }
.lr-nt { border-top: 0; }
.lr-gap { margin-top: 1.5mm; }
.lr-strong { font-weight: 700; }
.lr-small { font-size: 9.5pt; line-height: 1.35; }
.lr-center { text-align: center; }
.lr-right { text-align: right; }
.lr-italic { font-style: italic; }
.lr-method { text-align: left; text-wrap: balance; }
.lr-method-tech { text-align: left; }
.lr-half { width: 50%; }
.lr-logo { height: 16mm; margin-bottom: 1.5mm; }
.lr-tbl td.lr-hd-mid { text-align: center; vertical-align: middle; font-weight: 700; font-size: 13pt; }
.lr-title { text-align: center; font-weight: 700; font-size: 14pt; }
.lr-results th { text-align: center; background: #f3f3f3; }
.lr-muted { color: #555; }
.lr-remark { margin-top: 3mm; font-size: 11pt; display: flex; gap: 1mm; }
  .lr-remark-fill { flex: 1; border-bottom: 1px dotted #000; min-height: 1em; }
  .lr-res { white-space: pre-line; }
.lr-sign { margin-top: 6mm; text-align: center; font-size: 11pt; }
.lr-sigline { display: inline-block; border-bottom: 0.8pt dotted #000; width: 62mm; max-width: 45%; margin: 0 2mm; }
.lr-sign-name { margin-top: 1mm; }
.lr-sign-gap { margin-top: 5mm; }
.lr-note { margin-top: 5mm; font-size: 9.5pt; overflow-wrap: anywhere; }
.lr-note-ind { margin-left: 12mm; }
.lr-foot { display: flex; justify-content: space-between; max-width: 100%; margin-top: 4mm; font-size: 9.5pt; color: #444; }
@media screen { .lr-page { margin: 0 auto; box-shadow: 0 0 0 1px #ddd; } }
/* ponytail: ย่อตัวอักษรให้ใบปกติจบใน 1 หน้า A4 — ถ้าวิธีทดสอบยาวมากจนยังล้น ค่อยทำ auto-fit ตามความสูงจริง */
.lr-root, .lr-root * { font-size: 13pt !important; }
.lr-root .lr-small, .lr-root .lr-small *, .lr-root .lr-note, .lr-root .lr-note * { font-size: 11.5pt !important; }
.lr-root .lr-header, .lr-root .lr-header * { font-size: 11pt !important; }
.lr-root .lr-header td.lr-hd-mid { font-size: 12.5pt !important; }
.lr-root td.lr-title { font-size: 14pt !important; padding-top: 2.4mm; padding-bottom: 2.4mm; }
.lr-tbl td.lr-hd-no { position: relative; vertical-align: bottom; padding-top: 8mm; }
.lr-hd-page { position: absolute; top: 2.4mm; right: 2.4mm; }
/* ขนาดรูปตรงตามแม่แบบ Excel: 2004060 x 1234440 EMU = 55.67 x 34.29 mm, ตัดขอบบน 4.546% */
.lr-accr { width: 55.67mm; height: 34.29mm; overflow: hidden; margin-left: auto; }
.lr-accr img { display: block; width: 55.67mm; height: 35.92mm; max-width: none; margin-top: -1.63mm; }
.lr-hd-accr { position: relative; vertical-align: bottom; padding-top: 6mm !important; }
/* End of Report กึ่งกลางหน้ากระดาษ ไม่ขึ้นกับความยาวเลขฟอร์มด้านซ้าย */
.lr-foot { position: relative; }
.lr-foot-c { position: absolute; left: 0; right: 0; text-align: center; }
/* ฟอร์ม FM-QP-07-08-001 มีผู้ลงนาม 3 คน + โลโก้รับรองสูง จึงบีบระยะให้เหลือที่ว่างกันล้นไปหน้า 2 */
.lr-page-fm { padding-top: 8mm; padding-bottom: 8mm; }
.lr-page-fm .lr-sign { margin-top: 4mm; }
.lr-page-fm .lr-sign-gap { margin-top: 3mm; }
.lr-page-fm .lr-note { margin-top: 3mm; }
.lr-page-fm .lr-foot { margin-top: 2mm; }
.lr-root h1,
.lr-root h2,
.lr-root h3,
.lr-root h4,
.lr-root h5,
.lr-root h6,
.lr-root th,
.lr-title,
.lr-hd-mid,
.lr-strong,
.print-heading {
  font-weight: ${A4_PRINT_HEADING_FONT_WEIGHT} !important;
}
`;

export default function LabResultReportTemplate({ pages }: { pages: LabReportPage[] }) {
  return (
    <div className="lr-root">
      <style>{LAB_REPORT_CSS}</style>
      {pages.map((page, i) => isAcetochlor50Page(page) ? <AccreditedPage page={page} accredited={!isLabTestReportPage(page)} key={i} /> : (
        <section className="lr-page" key={i}>
          <FitToBox className="lr-fit" contentClassName="lr-fit-col">
          {/* Header */}
          <table className="lr-tbl">
            <tbody className="lr-header">
              <tr>
                <td style={{ width: "34%" }}>
                  <img className="lr-logo" src={ICP_LADDA_LOGO_URL} alt="ICP Ladda" />
                  <div className="lr-strong lr-small">บริษัท ไอ ซี พี ลัดดา จำกัด</div>
                  <div className="lr-small">
                    151 หมู่ 8 ตำบลสามควายเผือก อำเภอเมือง<br />
                    นครปฐม จังหวัดนครปฐม 73000<br />
                    โทรศัพท์ : 034-305281-2
                  </div>
                </td>
                <td className="lr-hd-mid">ห้องปฏิบัติการบริษัท ไอ ซี พี ลัดดา จำกัด</td>
                <td className="lr-hd-no" style={{ width: "27%" }}>
                  {/* 1 ใบต่อ 1 ตัวอย่าง จึงเป็น 1/1 เสมอ */}
                  <div className="lr-hd-page lr-small">หน้า 1/1</div>
                  <div className="lr-small">เลขที่รายงาน {page.reportNo}</div>
                  {/* วันที่ออกรายงาน = วันที่ทดสอบ */}
                  <div className="lr-small">วันที่ {page.sample.testedDate || page.reportDate || "-"}</div>
                </td>
              </tr>
            </tbody>
          </table>

          <table className="lr-tbl lr-gap">
            <tbody>
              <tr>
                <td className="lr-title">รายงานผลการทดสอบ</td>
              </tr>
            </tbody>
          </table>

          {/* Customer + sample */}
          <table className="lr-tbl lr-gap">
            <tbody>
              <tr>
                <td className="lr-half">
                  <div className="lr-right lr-italic lr-small">ข้อมูลจากลูกค้า</div>
                  <div>ชื่อ : {page.customer.name}</div>
                  <div>บริษัท : {page.customer.company}</div>
                  <div>หน่วยงาน : {page.customer.department}</div>
                  <div>Email : {page.customer.email}</div>
                  <div>โทร : {page.customer.phone}</div>
                </td>
                <td className="lr-half">
                  <div className="lr-right lr-italic lr-small">ข้อมูลจากลูกค้า</div>
                  <div>ชื่อตัวอย่าง : {displayDrugName(page.sample.name)}</div>
                  <div>แบชนัมเบอร์ : {page.sample.batchNo}</div>
                  <div>วันที่ผลิต/นำเข้า : {page.sample.productionDate}</div>
                  <div>เลขที่ใบนำส่ง : {page.sample.submissionNo}</div>
                  <div>ผู้ผลิต/ผู้ขาย : {page.sample.manufacturer}</div>
                </td>
              </tr>
            </tbody>
          </table>

          {/* Sample dates */}
          <table className="lr-tbl lr-gap lr-dates">
            <tbody>
              <tr>
                <td className="lr-half">เลขที่ตัวอย่าง : {page.sample.sampleNo}</td>
                <td className="lr-half">วันที่รับตัวอย่าง : {page.sample.receivedDate}</td>
              </tr>
              <tr>
                <td>วันที่ทดสอบ : {page.sample.testedDate}</td>
                <td>วันที่รายงานผล : {page.sample.reportedDate}</td>
              </tr>
              <tr>
                <td colSpan={2}>สภาพตัวอย่าง : {page.sample.condition}</td>
              </tr>
            </tbody>
          </table>

          {/* Results */}
          <table className="lr-tbl lr-results lr-nt">
            <thead>
              <tr>
                <th style={{ width: "32%" }}>รายการทดสอบ</th>
                <th style={{ width: "22%" }}>ผลการทดสอบ</th>
                <th style={{ width: "24%" }}>เกณฑ์กำหนด</th>
                <th style={{ width: "22%" }}>วิธีทดสอบ</th>
              </tr>
            </thead>
            <tbody>
              {page.rows.length ? (
                // ทุกสาร (ยาผสม +) และ Density พิมพ์ต่อบรรทัดในแถวเดียวกัน ไม่ขีดเส้นแบ่ง; วิธีทดสอบซ้ำแสดงครั้งเดียว
                <tr>
                  <td className="lr-center">{page.rows.map((r, ri) => <div key={ri}><TestItem text={r.testItem} /></div>)}</td>
                  <td className="lr-center lr-res">{page.rows.map((r, ri) => <div key={ri}><PrintMediaValue value={r.result} /></div>)}</td>
                  <td className="lr-center">{page.rows.map((r, ri) => <div key={ri}>{r.criteria || "\u00a0"}</div>)}</td>
                  {/* ponytail: บรรทัดแรก = เทคนิค (GC/HPLC) จัดกลาง ที่เหลือ = อ้างอิง จัดเต็มบรรทัด; ถ้าสารเดียวมีหลายวิธีให้แยก technique/reference ใน data */}
                  <td className="lr-method">{[...new Set(page.rows.map((r) => r.method).filter(Boolean))].map((m) => {
                    const [tech, ...ref] = m.split("\n");
                    return <div key={m}><div className="lr-method-tech">{tech}</div>{ref.length > 0 && <div>{ref.join(" ")}</div>}</div>;
                  })}</td>
                </tr>
              ) : (
                <tr>
                  <td colSpan={4} className="lr-center lr-muted">ไม่พบผลทดสอบฝั่ง Lab</td>
                </tr>
              )}
            </tbody>
          </table>

          <div className="lr-remark"><span>หมายเหตุ :</span><span className="lr-remark-fill">{page.remark}</span></div>

          {/* Signatures */}
          <div className="lr-sign">
            <div>ผู้ทดสอบ <span className="lr-sigline" /> นักเคมี</div>
            <div className="lr-sign-name">( {page.analystName} )</div>
            <div className="lr-sign-gap">ผู้อนุมัติ / ผู้ตรวจสอบ <span className="lr-sigline" /> หัวหน้าห้องปฏิบัติการ</div>
            <div className="lr-sign-name">( {page.labHeadName} )</div>
          </div>

          <div className="lr-note">
            <div><strong>หมายเหตุ</strong> รายงานนี้มีผลเฉพาะกับตัวอย่างที่นำมาทดสอบเท่านั้น</div>
            <div className="lr-note-ind">
              รายงานผลทดสอบต้องไม่ถูกทำสำเนาเฉพาะเพียงบางส่วน โดยได้รับความยินยอมเป็นลายลักษณ์อักษรจากห้องปฏิบัติการ ยกเว้นทำทั้งฉบับ
            </div>
          </div>

          <div className="lr-foot">
            <span>F-CHM-01-03 Rev 00 16/01/69</span>
            <span className="lr-foot-c">End of Report</span>
          </div>
          </FitToBox>
        </section>
      ))}
    </div>
  );
}

function AccreditedPage({ page, accredited = true }: { page: LabReportPage; accredited?: boolean }) {
  return (
    <section className="lr-page lr-page-fm">
      <FitToBox className="lr-fit" contentClassName="lr-fit-col">
      {/* Header */}
      <table className="lr-tbl">
        <tbody className="lr-header">
          <tr>
            <td style={{ width: "34%" }}>
              <img className="lr-logo" src={ICP_LADDA_LOGO_URL} alt="ICP Ladda" />
              <div className="lr-strong lr-small">บริษัท ไอ ซี พี ลัดดา จำกัด</div>
              <div className="lr-small">
                151 หมู่ 8 ตำบลสามควายเผือก อำเภอเมือง<br />
                นครปฐม จังหวัดนครปฐม 73000<br />
                โทรศัพท์ : 034-305281-2
              </div>
            </td>
            <td className="lr-hd-mid">ห้องปฏิบัติการบริษัท ไอ ซี พี ลัดดา จำกัด</td>
            {accredited ? (
              <td className="lr-hd-accr" style={{ width: "32%" }}>
                <div className="lr-hd-page lr-small">หน้า 1/1</div>
                <div className="lr-accr"><img src={LAB_ACCREDITATION_URL} alt="ilac-MRA / BLA-DSS Testing No.0341" /></div>
                <div className="lr-small lr-center lr-gap">เลขที่รายงาน {page.reportNo}</div>
                <div className="lr-small lr-center">วันที่ {page.sample.testedDate || page.reportDate || "-"}</div>
              </td>
            ) : (
              // ฟอร์มเก่า: หัวกระดาษช่องขวาเหมือนฟอร์มปกติ
              <td className="lr-hd-no" style={{ width: "27%" }}>
                <div className="lr-hd-page lr-small">หน้า 1/1</div>
                <div className="lr-small">เลขที่รายงาน {page.reportNo}</div>
                <div className="lr-small">วันที่ {page.sample.testedDate || page.reportDate || "-"}</div>
              </td>
            )}
          </tr>
        </tbody>
      </table>

      <table className="lr-tbl lr-gap">
        <tbody>
          <tr>
            <td className="lr-title">รายงานผลการทดสอบ</td>
          </tr>
        </tbody>
      </table>

      {/* Customer + sample */}
      <table className="lr-tbl lr-gap">
        <tbody>
          <tr>
            <td className="lr-half">
              <div className="lr-right lr-italic lr-small">ข้อมูลจากลูกค้า</div>
              <div>ชื่อ : {page.customer.name}</div>
              <div>บริษัท : {page.customer.company}</div>
              <div>หน่วยงาน : {page.customer.department}</div>
              <div>Email : {page.customer.email}</div>
              <div>โทร : {page.customer.phone}</div>
            </td>
            <td className="lr-half">
              <div className="lr-right lr-italic lr-small">ข้อมูลจากลูกค้า</div>
              <div>ชื่อตัวอย่าง : {displayDrugName(page.sample.name)}</div>
              <div>แบชนัมเบอร์ : {page.sample.batchNo}</div>
              <div>วันที่ผลิต/นำเข้า : {page.sample.productionDate}</div>
              <div>เลขที่ใบนำส่ง : {page.sample.submissionNo}</div>
              <div>ผู้ผลิต/ผู้ขาย : {page.sample.manufacturer}</div>
            </td>
          </tr>
        </tbody>
      </table>

      {/* Sample dates */}
      <table className="lr-tbl lr-gap lr-dates">
        <tbody>
          <tr>
            <td className="lr-half">เลขที่ตัวอย่าง : {page.sample.sampleNo}</td>
            <td className="lr-half">วันที่รับตัวอย่าง : {page.sample.receivedDate}</td>
          </tr>
          <tr>
            <td>วันที่ทดสอบ : {page.sample.testedDate}</td>
            <td>วันที่รายงานผล : {page.sample.reportedDate}</td>
          </tr>
          <tr>
            <td colSpan={2}>สภาพตัวอย่าง : {page.sample.condition}</td>
          </tr>
        </tbody>
      </table>

      {/* Results */}
      <table className="lr-tbl lr-results lr-nt">
        <thead>
          <tr>
            <th style={{ width: "32%" }}>รายการทดสอบ</th>
            <th style={{ width: "22%" }}>ผลการทดสอบ</th>
            <th style={{ width: "24%" }}>เกณฑ์กำหนด</th>
            <th style={{ width: "22%" }}>วิธีทดสอบ</th>
          </tr>
        </thead>
        <tbody>
          {page.rows.length ? (
            // ทุกสาร (ยาผสม +) และ Density พิมพ์ต่อบรรทัดในแถวเดียวกัน ไม่ขีดเส้นแบ่ง; วิธีทดสอบซ้ำแสดงครั้งเดียว
            <tr>
              <td className="lr-center">
                {page.rows.map((r, ri) => <div key={ri}><TestItem text={r.testItem} /></div>)}
              </td>
              <td className="lr-center lr-res">{page.rows.map((r, ri) => <div key={ri}><PrintMediaValue value={r.result} /></div>)}</td>
              <td className="lr-center">{page.rows.map((r, ri) => <div key={ri}>{r.criteria || "\u00a0"}</div>)}</td>
              {/* ponytail: บรรทัดแรก = เทคนิค (GC/HPLC) จัดกลาง ที่เหลือ = อ้างอิง จัดเต็มบรรทัด; ถ้าสารเดียวมีหลายวิธีให้แยก technique/reference ใน data */}
              <td className="lr-method">{[...new Set(page.rows.map((r) => r.method).filter(Boolean))].map((m) => {
                const [tech, ...ref] = m.split("\n");
                return <div key={m}><div className="lr-method-tech">{tech}</div>{ref.length > 0 && <div>{ref.join(" ")}</div>}</div>;
              })}</td>
            </tr>
          ) : (
            <tr>
              <td colSpan={4} className="lr-center lr-muted">ไม่พบผลทดสอบฝั่ง Lab</td>
            </tr>
          )}
        </tbody>
      </table>

      <div className="lr-remark"><span>หมายเหตุ :</span><span className="lr-remark-fill">{page.remark}</span></div>

      {/* Signatures */}
      <div className="lr-sign">
        <div>ผู้ทดสอบ <span className="lr-sigline" /> นักเคมี</div>
        <div className="lr-sign-name">( {page.analystName} )</div>
        <div className="lr-sign-gap">ผู้ตรวจสอบ <span className="lr-sigline" /> หัวหน้าห้องปฏิบัติการ</div>
        <div className="lr-sign-name">( {page.labHeadName} )</div>
        <div className="lr-sign-gap">ผู้อนุมัติ <span className="lr-sigline" /> ผู้บริหารห้องปฏิบัติการ</div>
        <div className="lr-sign-name">( นางสาวสิริพิชญ์ สงสมพันธ์ )</div>
      </div>

      <div className="lr-note">
        <div><strong>หมายเหตุ</strong> รายงานนี้มีผลเฉพาะกับตัวอย่างที่นำมาทดสอบเท่านั้น</div>
        <div className="lr-note-ind">*หมายเหตุ อยู่ในขอบข่ายการรับรองความสามารถห้องปฏิบัติการ</div>
        <div className="lr-note-ind">
          รายงานผลทดสอบต้องไม่ถูกทำสำเนาเฉพาะเพียงบางส่วน โดยได้รับความยินยอมเป็นลายลักษณ์อักษรจากห้องปฏิบัติการ ยกเว้นทำทั้งฉบับ
        </div>
      </div>

      <div className="lr-foot">
        <span>FM-QP-07-08-001-R00 (01/06/65) P1/1</span>
        <span className="lr-foot-c">End of Report</span>
      </div>
      </FitToBox>
    </section>
  );
}
