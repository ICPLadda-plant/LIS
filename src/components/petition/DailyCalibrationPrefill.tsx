import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { aiSubstanceFromKey, calculateAi, calculateCcsFromValues, controlRangeFor, formatCalculatedAi, CCS_CONC_LABEL, CCS_DIFFERENCE_LABEL, CCS_RESULT_LABEL, CORRELATION_LABEL, MID_LEVEL_STANDARD_LABEL, CONTROL_SAMPLE_LABEL, CONTROL_LOW_LABEL, CONTROL_HIGH_LABEL, STANDARD_NO_LABEL } from "@/lib/aiCalculation";

const AREA_LABELS = ["Area Inj.1", "Area Inj.2", "Area Inj.3"];
const CONTROL_LABELS_LIST = [CONTROL_SAMPLE_LABEL, CONTROL_LOW_LABEL, CONTROL_HIGH_LABEL];
// Area Inj และ Control Sample ต่างกันตามสาร จึงใช้ค่าแรกของวันเฉพาะสารเดียวกันเท่านั้น
const SUBSTANCE_ONLY_LABELS = [STANDARD_NO_LABEL, ...AREA_LABELS, ...CONTROL_LABELS_LIST];
export const DAILY_CALIBRATION_LABELS = [CORRELATION_LABEL, MID_LEVEL_STANDARD_LABEL, CCS_CONC_LABEL, STANDARD_NO_LABEL, ...AREA_LABELS, ...CONTROL_LABELS_LIST];

type Props = {
  keys: string[];
  values: Record<string, unknown>;
  onChange: (key: string, value: unknown, options?: { autoFilled?: boolean }) => void;
  /** ชื่อสามัญของรายการ ใช้จับคู่ Area Inj กรณีช่องไม่ได้แยกตามสาร */
  commonName?: string;
  /** key ของ Area Average / Area %RSD ให้คำนวณต่อหลังเติม Area Inj */
  areaDerivedKeys?: { key: string; kind: "areaAverage" | "areaRsd" }[];
};

type Slot = { any?: string; bySubstance: Record<string, string> };
type Daily = Record<string, Slot>;

const baseLabel = (key: string) => key.split("::", 1)[0];
const suffix = (key: string) => (key.includes("::") ? "::" + key.split("::")[1] : "");
const AUTO = { autoFilled: true };
const todayKey = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" });

// ค่าที่กรอกบนหน้าแล้ว (ยังไม่ต้องบันทึก) แชร์ให้ทุกก้อนบนหน้า เมื่อมีค่าใหม่จะแจ้งทุกก้อนให้เติมช่องที่ยังว่าง
const local: { day: string; slots: Daily; version: number } = { day: "", slots: {}, version: 0 };
const listeners = new Set<(v: number) => void>();
function remember(label: string, substance: string, value: string, isArea: boolean) {
  if (local.day !== todayKey()) { local.day = todayKey(); local.slots = {}; }
  const slot = (local.slots[label] ??= { bySubstance: {} });
  let changed = false;
  if (!isArea && !slot.any) { slot.any = value; changed = true; }
  if (substance && !slot.bySubstance[substance]) { slot.bySubstance[substance] = value; changed = true; }
  return changed;
}

/** ค่า r / Mid-level Standard / CCS Conc. / Area Inj.1-3 / Control: กรอกครั้งแรกของวันเอง ก้อนหรือสารอื่นดึงค่าที่กรอกแล้วมาเติมให้ */
export function DailyCalibrationPrefill({ keys, values, onChange, commonName = "", areaDerivedKeys = [] }: Props) {
  const [server, setServer] = useState<Daily | null>(null);
  const [version, setVersion] = useState(local.version);
  // ช่องที่ก้อนนี้เติมให้ไปแล้ว: ถ้าผู้ใช้ลบทิ้งเองจะไม่เติมซ้ำ
  const filledRef = useRef(new Set<string>());
  const name = commonName.trim().toLowerCase();
  const subOf = (key: string, isArea: boolean) => (aiSubstanceFromKey(key) || (isArea ? name : "")).toLowerCase();

  useEffect(() => {
    listeners.add(setVersion);
    api.getDailyCalibration().catch(() => ({} as Daily)).then((d) => setServer(d ?? {}));
    return () => { listeners.delete(setVersion); };
  }, []);

  // จดค่าที่กรอกไว้แล้วของก้อนนี้ แล้วแจ้งก้อนอื่น
  useEffect(() => {
    let changed = false;
    keys.forEach((key) => {
      const base = baseLabel(key);
      const value = String(values[key] ?? "").trim();
      if (!value || !DAILY_CALIBRATION_LABELS.includes(base)) return;
      const isArea = SUBSTANCE_ONLY_LABELS.includes(base);
      if (remember(base, subOf(key, isArea), value, isArea)) changed = true;
    });
    if (!missing.length) return;
    api.getDailyCalibration().then((daily) => {
      const next = { ...values };
      const filled = missing.filter((key) => {
        const slot = daily?.[baseLabel(key)];
        const isArea = SUBSTANCE_ONLY_LABELS.includes(baseLabel(key));
        // ลองชื่อสารจาก key ก่อน แล้วค่อยใช้ชื่อสามัญเต็ม (ผล Lab ที่ไม่ได้แยกช่องตามสารจะถูกเก็บด้วยชื่อสามัญ)
        const candidates = [aiSubstanceFromKey(key), isArea ? commonName.trim().toLowerCase() : ""].filter(Boolean);
        const value = candidates.map((name) => slot?.bySubstance?.[name]).find(Boolean) ?? (isArea ? undefined : slot?.any);
        if (!value) return false;
        next[key] = value;
        onChange(key, value, AUTO);
        return true;
      });
      // เติม Mid-level / CCS แล้วคำนวณ % Difference และผล CCS ต่อทันที
      new Set(filled.filter((key) => ![CORRELATION_LABEL, STANDARD_NO_LABEL, ...AREA_LABELS].includes(baseLabel(key))).map(suffix)).forEach((sfx) => {
        const ccs = calculateCcsFromValues(next, sfx.slice(2));
        onChange(CCS_DIFFERENCE_LABEL + sfx, ccs.difference == null ? "" : ccs.difference.toFixed(2), AUTO);
        onChange(CCS_RESULT_LABEL + sfx, ccs.result, AUTO);
      });
      // เติม Area Inj แล้วคำนวณ Area Average / %RSD ต่อทันที
      const areaSuffixes = new Set(filled.filter((key) => AREA_LABELS.includes(baseLabel(key))).map(suffix));
      areaDerivedKeys.filter(({ key }) => areaSuffixes.has(suffix(key))).forEach(({ key, kind }) => {
        const substance = aiSubstanceFromKey(key);
        onChange(key, formatCalculatedAi(calculateAi(next, 1, substance)[kind]), AUTO);
      });
    }).catch(() => undefined);
  }, [keys, values, onChange, commonName, areaDerivedKeys]);
  return null;
}
