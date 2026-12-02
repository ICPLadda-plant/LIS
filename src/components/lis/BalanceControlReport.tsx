import BalanceControlChart from "@/components/lis/BalanceControlChart";
import { Check, X } from "lucide-react";
import type { DailyCheckRecord } from "@/lib/api";
import {
  formatControlNumber,
  type BalanceControlConfig,
  type BalanceScale,
  type ControlLimits,
  type MonthlyPoint,
} from "@/lib/balanceControlChart";
import { BALANCE_CHART_TITLE, BALANCE_FORM_CODE, BALANCE_FORM_TITLE, ddmmBE } from "@/lib/balanceControlExport";
import { ICP_LADDA_LOGO_URL } from "@/lib/branding";
import { firstNameOnly, fmtDate, fmtTime, isSunday } from "@/lib/dailyCheckFormat";
import { A4_PRINT_FONT_FAMILY, A4_PRINT_HEADING_FONT_WEIGHT } from "@/lib/printConfig";

// รายงานพิมพ์ Daily check เครื่องชั่ง ตามแบบฟอร์ม FM-WI-06-04-001-R00 (A4 แนวตั้ง)
// ใช้สี/ฟอนต์ตายตัวแทน design token เพราะเป็นเอกสารควบคุมที่ต้องพิมพ์ออกมาเหมือนฟอร์มกระดาษเดิม

export const BALANCE_CONTROL_REPORT_CSS = `
@page { size: A4 portrait; margin: 0; }
body { font-family: ${A4_PRINT_FONT_FAMILY}; margin: 0; color: #000; }
.bcr, .bcr * { font-family: ${A4_PRINT_FONT_FAMILY}; box-sizing: border-box; }
/* ขอบกระดาษคุมที่ตัวฟอร์มเอง เพราะ print.ts ต่อท้าย @page margin:0 ทับเสมอ และเครื่องพิมพ์พิมพ์ชิดขอบไม่ได้ (~4-5mm)
   กว้าง 210−2×7 = 196mm, สูง 281mm + บน 7mm = 288mm < 297mm ไม่ล้นไปหน้า 2 */
.bcr { color: #000; background: #fff; border: 2px solid #000; display: flex; flex-direction: column; width: 196mm; min-height: 281mm; margin: 7mm auto 0; font-size: 11pt; line-height: 1.1; padding: 8px 8px 6px; break-inside: avoid; }
.bcr + .bcr { break-before: page; }
.bcr h1, .bcr h2, .bcr .bcr-strong { font-weight: ${A4_PRINT_HEADING_FONT_WEIGHT}; }
.bcr .bcr-head { position: relative; display: flex; align-items: center; justify-content: center; min-height: 48px; }
.bcr .bcr-head img { position: absolute; left: 0; top: 0; height: 44px; width: auto; }
.bcr .bcr-head h1 { margin: 0; font-size: 16pt; }
.bcr .bcr-info { display: grid; grid-template-columns: auto 105px auto 1fr auto 115px; column-gap: 6px; row-gap: 4px; margin: 2px 0 8px; font-weight: ${A4_PRINT_HEADING_FONT_WEIGHT}; font-size: 13pt; align-items: end; }
.bcr .bcr-fill { border-bottom: 1px solid #000; text-align: center; min-height: 1.2em; padding: 0 4px; }
.bcr .bcr-info-pair { grid-column: span 2; display: flex; align-items: end; gap: 6px; }
.bcr .bcr-brand-value { flex: 1; text-align: center; }
.bcr .bcr-daily-group { display: flex; align-items: end; gap: 4px; justify-self: start; }
.bcr .bcr-daily-value { width: 70px; }
.bcr table { width: 100%; border-collapse: collapse; table-layout: fixed; }
.bcr .bcr-tables { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.bcr .bcr-table { border: 2px solid #000; }
.bcr .bcr-table th, .bcr .bcr-table td { border: 1px solid #000; text-align: center; vertical-align: middle; padding: 0 1px; font-size: 10pt; line-height: 1; height: 25px; white-space: normal; overflow-wrap: anywhere; }
.bcr .bcr-table tr.bcr-off td { background: #e5e5e5; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.bcr .bcr-table tr.bcr-off td.bcr-off-note { text-align: left; padding-left: 6px; font-size: 11pt; }
.bcr .bcr-table th { font-size: 10pt; font-weight: 400; white-space: normal; overflow: hidden; text-overflow: clip; }
.bcr .bcr-table th.bcr-nowrap { white-space: nowrap; }
.bcr .bcr-table thead tr:first-child th { border-top: 2px solid #000; }
.bcr .bcr-note { display: flex; gap: 22px; margin: 6px 0 4px 28px; font-size: 11pt; }
.bcr .bcr-chart { border: 1px solid #000; flex: 1; min-height: 420px; padding: 6px 4px 4px; }
.bcr .bcr-chart h2 { margin: 0 0 2px; text-align: center; font-size: 17pt; }
.bcr .bcr-empty { border: 1px dashed #000; display: flex; min-height: 330px; align-items: center; justify-content: center; text-align: center; font-size: 12pt; }
.bcr .bcr-sign { display: flex; justify-content: space-around; gap: 24px; margin-top: 10px; font-size: 10pt; }
.bcr .bcr-sign span { display: inline-block; border-bottom: 1px solid #000; min-width: 220px; }
.bcr .bcr-sign .bcr-date { min-width: 160px; }
.bcr .bcr-foot { display: flex; justify-content: space-between; align-items: flex-end; margin-top: 8px; font-size: 10pt; }
.bcr .bcr-printed { font-size: 10.5pt; color: #333; }
`;

export interface BalanceControlReportProps {
  scale: BalanceScale;
  config: BalanceControlConfig;
  limits: ControlLimits | null;
  series: MonthlyPoint<DailyCheckRecord>[];
  domain: [number, number] | null;
  digits: number;
  month: string;
  printedBy: string;
  printedAt: string;
  pageNumber?: number;
  totalPages?: number;
  /** วันหยุดอื่นนอกจากวันอาทิตย์ → เหตุผล (YYYY-MM-DD) — ระบายสีเทาเพราะไม่ได้ทำงาน */
  holidayNotes?: ReadonlyMap<string, string>;
}

const resultMark = (record: DailyCheckRecord | null, controlWeight: number) => {
  const status = controlWeight === 10 ? record?.status10 ?? record?.status : record?.status100 ?? record?.status;
  if (status === "pass") return <CheckMark />;
  if (status === "fail") return <FailMark />;
  return "";
};

const markClass = "inline-block h-[1em] w-[1em] align-[-0.125em]";
const CheckMark = () => <Check aria-label="ผ่าน" className={markClass} strokeWidth={2} />;
const FailMark = () => <X aria-label="ไม่ผ่าน" className={markClass} strokeWidth={2} />;

const weightText = (weights: DailyCheckRecord["weights100"] | undefined, index: number, decimals: number) => {
  const raw = weights?.[index];
  if (raw === undefined || raw === null || raw === "") return "";
  const value = Number(raw);
  return Number.isFinite(value) ? formatControlNumber(value, decimals) : String(raw);
};

export default function BalanceControlReport({
  scale,
  config,
  limits,
  series,
  domain,
  digits,
  month,
  printedBy,
  printedAt,
  pageNumber = 1,
  totalPages = 1,
  holidayNotes,
}: BalanceControlReportProps) {
  const printedDate = printedAt ? `${fmtDate(printedAt.slice(0, 10))} ${fmtTime(printedAt)}` : "";
  const weightDecimals = config.nominal === 10 ? scale.decimals : scale.weights100Decimals ?? scale.decimals;
  const table = (points: MonthlyPoint<DailyCheckRecord>[]) => (
    <table className="bcr-table">
      <colgroup>
        <col style={{ width: "15%" }} />
        <col style={{ width: "13%" }} />
        <col style={{ width: "13%" }} />
        <col style={{ width: "13%" }} />
        <col style={{ width: "14%" }} />
        <col style={{ width: "8%" }} />
        <col style={{ width: "10%" }} />
        <col style={{ width: "14%" }} />
      </colgroup>
      <thead>
        <tr>
          <th rowSpan={2}>ว/ด/ป</th>
          <th colSpan={3}>ครั้งที่</th>
          <th rowSpan={2}>Mean</th>
          <th rowSpan={2}>Result *</th>
          <th className="bcr-nowrap" rowSpan={2}>หมายเหตุ</th>
          <th rowSpan={2}>ผู้บันทึก</th>
        </tr>
        <tr><th>1</th><th>2</th><th>3</th></tr>
      </thead>
      <tbody>
        {points.map((point) => {
          const record = point.record;
          const weights = config.nominal === 10 ? record?.weights10 : record?.weights100;
          const off = isSunday(point.date) || holidayNotes?.has(point.date);
          if (off) {
            // วันไม่ได้ทำงาน: ช่องเทายาวช่องเดียว ไม่แบ่งคอลัมน์
            return (
              <tr key={point.date} className="bcr-off">
                <td>{ddmmBE(point.date)}</td>
                <td className="bcr-off-note" colSpan={7}>
                  {holidayNotes?.get(point.date)?.trim() || (isSunday(point.date) ? "วันอาทิตย์" : "วันหยุด — ไม่ได้ทำงาน")}
                </td>
              </tr>
            );
          }
          return (
            <tr key={point.date}>
              <td>{ddmmBE(point.date)}</td>
              <td>{weightText(weights, 0, weightDecimals)}</td>
              <td>{weightText(weights, 1, weightDecimals)}</td>
              <td>{weightText(weights, 2, weightDecimals)}</td>
              <td>{record ? formatControlNumber(config.nominal === 10 ? record.avg10 : record.avg100, weightDecimals) : ""}</td>
              <td>{resultMark(record, config.nominal)}</td>
              <td />
              <td>{firstNameOnly(record?.recorder ?? "")}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );

  return (
    <section className="bcr bg-white text-black" style={{ width: "756px" }} data-month={month}>
      <header className="bcr-head">
        <img src={ICP_LADDA_LOGO_URL} alt="ICP Ladda" />
        <h1>{BALANCE_FORM_TITLE}</h1>
      </header>

      <div className="bcr-info">
        <span>รหัสเครื่องมือ :</span>
        <span className="bcr-fill">{scale.code}</span>
        <span className="bcr-info-pair">
          <span>ยี่ห้อ :</span>
          <span className="bcr-fill bcr-brand-value">{config.brand}</span>
        </span>
        <span>รุ่น :</span>
        <span className="bcr-fill">{config.model || scale.model}</span>
        <span>รหัสตุ้มน้ำหนัก :</span>
        <span className="bcr-fill">{config.weightCode}</span>
        <span className="bcr-info-pair">
          <span>น้ำหนักตุ้ม Daily check :</span>
          <span className="bcr-daily-group">
            <span className="bcr-fill bcr-daily-value">{config.nominal}</span>
            <span>g</span>
          </span>
        </span>
      </div>

      <div className="bcr-tables">
        {table(series.slice(0, 15))}
        {table(series.slice(15))}
      </div>

      <div className="bcr-note">
        <span className="bcr-strong">หมายเหตุ :</span>
        <span>* Result :</span>
        <span>
          <CheckMark /> = <span className="bcr-strong">ผ่าน</span>
        </span>
        <span>
          <FailMark /> = <span className="bcr-strong">ไม่ผ่าน</span>
        </span>
      </div>

      <div className="bcr-chart">
        <h2>{BALANCE_CHART_TITLE}</h2>
        {limits && domain ? (
          <>
            <BalanceControlChart
              fixed
              width={724}
              height={395}
              series={series}
              limits={limits}
              domain={domain}
              digits={digits}
            />
          </>
        ) : (
          <div className="bcr-empty">ยังไม่ได้ตั้งค่า Control (Mean/STD) จึงยังไม่มีกราฟ</div>
        )}
      </div>
      <div className="bcr-sign">
        <div>
          ผู้ตรวจสอบ : <span>&nbsp;</span>
        </div>
        <div>
          วันที่ : <span className="bcr-date">&nbsp;</span>
        </div>
      </div>

      <footer className="bcr-foot">
        <span>{BALANCE_FORM_CODE}</span>
        <span className="bcr-printed">
          {printedBy ? `พิมพ์โดย ${printedBy} ` : ""}
          {printedDate}
        </span>
        <span>P{pageNumber}/{totalPages}</span>
      </footer>
    </section>
  );
}
