import type { EnvCheckRecord, EnvHoliday } from "@/lib/api";
import { Check } from "lucide-react";
import { ddmmBE } from "@/lib/balanceControlExport";
import { ICP_LADDA_LOGO_URL } from "@/lib/branding";
import { firstNameOnly, fmtTime } from "@/lib/dailyCheckFormat";
import { fmtRange, type EnvRoom } from "@/lib/dailyCheckEnv";
import { getDailyCheckPeriod } from "@/lib/dailyCheckPeriod";
import { A4_PRINT_FONT_FAMILY, A4_PRINT_HEADING_FONT_WEIGHT } from "@/lib/printConfig";

// แบบฟอร์ม FM-QP-06-03-002 บันทึกการตรวจวัดอุณหภูมิและความชื้น (A4 แนวตั้ง) — 1 ห้องต่อฟอร์ม
// ใช้สี/ฟอนต์ตายตัวแทน design token เพราะเป็นเอกสารควบคุมที่ต้องพิมพ์ให้เหมือนฟอร์มกระดาษเดิม

export const ENV_FORM_CODE = "FM-QP-06-03-002-R00 (01/06/65)";
export const ENV_FORM_TITLE = "บันทึกการตรวจวัดอุณหภูมิและความชื้น";
const DAYS_PER_PAGE = 13;

export const ENV_RECORD_FORM_CSS = `
@page { size: A4 portrait; margin: 0; }
body { font-family: ${A4_PRINT_FONT_FAMILY}; margin: 0; color: #000; }
.erf, .erf * { font-family: ${A4_PRINT_FONT_FAMILY}; box-sizing: border-box; }
.erf { color: #000; background: #fff; display: flex; flex-direction: column; width: 196mm; min-height: 281mm; margin: 7mm auto 0; font-size: 12pt; line-height: 1.1; padding: 6px 4px; break-inside: avoid; }
.erf + .erf { break-before: page; }
.erf .erf-head { position: relative; display: flex; align-items: center; justify-content: center; min-height: 56px; }
.erf .erf-logo { position: absolute; left: 0; top: 0; display: flex; flex-direction: column; align-items: center; font-size: 8pt; }
.erf .erf-logo img { height: 46px; width: auto; }
.erf .erf-head h1 { margin: 0; font-size: 17pt; font-weight: ${A4_PRINT_HEADING_FONT_WEIGHT}; }
.erf .erf-info { display: flex; align-items: end; gap: 6px; margin: 14px 0 18px; font-size: 12pt; }
.erf .erf-fill { border-bottom: 1px solid #000; text-align: center; padding: 0 6px; min-width: 70px; }
.erf .erf-place { flex: 1; }
.erf table { width: 100%; border-collapse: collapse; table-layout: fixed; border: 2px solid #000; }
.erf th, .erf td { border: 1px solid #000; text-align: center; vertical-align: middle; padding: 0 2px; font-size: 14pt; height: 26px; overflow-wrap: anywhere; }
.erf th { font-weight: 400; height: 30px; }
.erf tr.erf-day td { border-top: 2px solid #000; }
.erf tr.erf-off td { background: #d9d9d9; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.erf .erf-sign { border: 2px solid #000; border-top: 0; padding: 18px 4px 6px; font-size: 12pt; }
.erf .erf-sign-row { display: flex; justify-content: space-between; }
.erf .erf-sign span.erf-line { display: inline-block; border-bottom: 1px solid #000; min-width: 220px; }
.erf .erf-foot { display: flex; justify-content: space-between; margin-top: auto; padding-top: 10px; font-size: 10pt; }
`;

type DayRow = { date: string; morning?: EnvCheckRecord; afternoon?: EnvCheckRecord; offReason?: string };

/** จัดบันทึกเป็นรายวัน วันละ 2 แถว (เช้า/บ่าย) ใช้ค่าล่าสุดของแต่ละรอบ; วันหยุดเป็นแถวว่างสีเทา */
export function groupEnvByDay(records: EnvCheckRecord[], holidays: Pick<EnvHoliday, "date" | "reason">[] = []): DayRow[] {
  const byDate = new Map<string, DayRow>();
  for (const h of holidays) byDate.set(h.date, { date: h.date, offReason: h.reason });
  const sorted = [...records].sort((a, b) => a.checkedAt.localeCompare(b.checkedAt));
  for (const r of sorted) {
    if (byDate.get(r.date)?.offReason) continue;
    const period = r.period ?? getDailyCheckPeriod(r.checkedAt);
    if (period !== "morning" && period !== "afternoon") continue;
    const row = byDate.get(r.date) ?? { date: r.date };
    row[period] = r;
    byDate.set(r.date, row);
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

const mark = (r: EnvCheckRecord | undefined, s: "pass" | "fail", key: "tempStatus" | "humidityStatus") =>
  r?.[key] === s ? <Check aria-label="✓" className="mx-auto inline-block h-[1.1em] w-[1.1em]" strokeWidth={3} /> : null;

const Cells = ({ r }: { r?: EnvCheckRecord }) => (
  <>
    <td>{r ? fmtTime(r.checkedAt) : ""}</td>
    <td>{r?.temperature?.toFixed(1) ?? ""}</td>
    <td>{mark(r, "pass", "tempStatus")}</td>
    <td>{mark(r, "fail", "tempStatus")}</td>
    <td />
    <td>{r?.humidity?.toFixed(1) ?? ""}</td>
    <td>{mark(r, "pass", "humidityStatus")}</td>
    <td>{mark(r, "fail", "humidityStatus")}</td>
    <td>{r ? firstNameOnly(r.recorder) : ""}</td>
    <td>{r?.note ?? ""}</td>
  </>
);

interface Props {
  room: Pick<EnvRoom, "label" | "tempMin" | "tempMax" | "humidityMin" | "humidityMax">;
  records: EnvCheckRecord[];
  holidays?: Pick<EnvHoliday, "date" | "reason">[];
}

export default function EnvRecordForm({ room, records, holidays }: Props) {
  const days = groupEnvByDay(records, holidays);
  const pages: DayRow[][] = [];
  for (let i = 0; i < days.length; i += DAYS_PER_PAGE) pages.push(days.slice(i, i + DAYS_PER_PAGE));
  if (pages.length === 0) pages.push([]);

  return (
    <>
      {pages.map((page, pageIndex) => {
        const rows = [...page, ...Array<DayRow | null>(DAYS_PER_PAGE - page.length).fill(null)];
        return (
          <section key={pageIndex} className="erf bg-white text-black" style={{ width: "756px" }}>
            <header className="erf-head">
              <div className="erf-logo">
                <img src={ICP_LADDA_LOGO_URL} alt="ICP Ladda" />
                <span>บริษัท ไอ ซี พี ลัดดา จำกัด</span>
              </div>
              <h1>{ENV_FORM_TITLE}</h1>
            </header>
            <div className="erf-info">
              <span>สถานที่ :</span>
              <span className="erf-fill erf-place">{room.label}</span>
              <span>อุณหภูมิที่ควบคุม :</span>
              <span className="erf-fill">{fmtRange(room.tempMin, room.tempMax)}</span>
              <span>°C</span>
              <span>ความชื้นที่ควบคุม :</span>
              <span className="erf-fill">{fmtRange(room.humidityMin, room.humidityMax)}</span>
              <span>%RH</span>
            </div>
            <table>
              <colgroup>
                {[13, 11, 11, 7, 7, 6, 10, 7, 7, 10, 11].map((w, i) => <col key={i} style={{ width: `${w}%` }} />)}
              </colgroup>
              <thead>
                <tr>
                  <th rowSpan={2}>วัน/เดือน/ปี</th>
                  <th rowSpan={2}>เวลา</th>
                  <th rowSpan={2}>อุณหภูมิ<br />(°C)</th>
                  <th colSpan={2}>Result</th>
                  <th rowSpan={2} />
                  <th rowSpan={2}>ความชื้น<br />(%RH)</th>
                  <th colSpan={2}>Result</th>
                  <th rowSpan={2}>ผู้บันทึก</th>
                  <th rowSpan={2}>หมายเหตุ</th>
                </tr>
                <tr><th>Pass</th><th>Fail</th><th>Pass</th><th>Fail</th></tr>
              </thead>
              <tbody>
                {rows.flatMap((day, i) => day?.offReason ? [
                  <tr key={`${i}-m`} className="erf-day erf-off">
                    <td rowSpan={2}>{ddmmBE(day.date)}</td>
                    <td colSpan={9} rowSpan={2} />
                    <td rowSpan={2}>{day.offReason}</td>
                  </tr>,
                  <tr key={`${i}-a`} className="erf-off" />,
                ] : [
                  <tr key={`${i}-m`} className="erf-day">
                    <td rowSpan={2}>{day ? ddmmBE(day.date) : ""}</td>
                    <Cells r={day?.morning} />
                  </tr>,
                  <tr key={`${i}-a`}><Cells r={day?.afternoon} /></tr>,
                ])}
              </tbody>
            </table>
            <div className="erf-sign">
              <div className="erf-sign-row">
                <div>ผู้ตรวจสอบ : <span className="erf-line">&nbsp;</span></div>
                <div>วันที่ : <span className="erf-line">&nbsp;</span></div>
              </div>
              <div style={{ marginTop: 8 }}>ตำแหน่ง : หัวหน้าห้องปฏิบัติการเคมี</div>
            </div>
            <footer className="erf-foot">
              <span>{ENV_FORM_CODE} P{pageIndex + 1}/{pages.length}</span>
            </footer>
          </section>
        );
      })}
    </>
  );
}
