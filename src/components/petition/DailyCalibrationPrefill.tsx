import { useEffect, useRef } from "react";
import { api } from "@/lib/api";
import { aiSubstanceFromKey, calculateAi, calculateCcsFromValues, controlRangeFor, formatCalculatedAi, CCS_CONC_LABEL, CCS_DIFFERENCE_LABEL, CCS_RESULT_LABEL, CORRELATION_LABEL, MID_LEVEL_STANDARD_LABEL, CONTROL_SAMPLE_LABEL, CONTROL_LOW_LABEL, CONTROL_HIGH_LABEL } from "@/lib/aiCalculation";

const AREA_LABELS = ["Area Inj.1", "Area Inj.2", "Area Inj.3"];
const CONTROL_LABELS_LIST = [CONTROL_SAMPLE_LABEL, CONTROL_LOW_LABEL, CONTROL_HIGH_LABEL];
// Area Inj และ Control Sample ต่างกันตามสาร จึงใช้ค่าแรกของวันเฉพาะสารเดียวกันเท่านั้น
const SUBSTANCE_ONLY_LABELS = [...AREA_LABELS, ...CONTROL_LABELS_LIST];
export const DAILY_CALIBRATION_LABELS = [CORRELATION_LABEL, MID_LEVEL_STANDARD_LABEL, CCS_CONC_LABEL, ...AREA_LABELS, ...CONTROL_LABELS_LIST];

type Props = {
  keys: string[];
  values: Record<string, unknown>;
  onChange: (key: string, value: unknown, options?: { autoFilled?: boolean }) => void;
  /** ชื่อสามัญของรายการ ใช้จับคู่ Area Inj กรณีช่องไม่ได้แยกตามสาร */
  commonName?: string;
  /** key ของ Area Average / Area %RSD ให้คำนวณต่อหลังเติม Area Inj */
  areaDerivedKeys?: { key: string; kind: "areaAverage" | "areaRsd" }[];
};

const baseLabel = (key: string) => key.split("::", 1)[0];

type Slot = { any?: string; bySubstance: Record<string, string> };
// ค่าที่กรอกในหน้านี้แล้วแต่ยังไม่ได้บันทึกลงเซิร์ฟเวอร์ ใช้เติมให้ก้อนถัดไปที่เปิดทีหลัง
const localDaily: { day: string; slots: Record<string, Slot> } = { day: "", slots: {} };
const todayKey = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" });
const suffix = (key: string) => (key.includes("::") ? "::" + key.split("::")[1] : "");
const AUTO = { autoFilled: true };

/** ค่า r / Mid-level Standard / CCS Conc. / Area Inj.1-3: ครั้งแรกของวันกรอกเอง รายการหรือสารถัดไปใช้ค่าที่กรอกไว้แล้ววันนี้ */
export function DailyCalibrationPrefill({ keys, values, onChange, commonName = "", areaDerivedKeys = [] }: Props) {
  const done = useRef(false);
  // จดค่าที่มีอยู่แล้วของวันนี้ไว้ (ค่าแรกของแต่ละช่องเท่านั้น)
  useEffect(() => {
    if (localDaily.day !== todayKey()) { localDaily.day = todayKey(); localDaily.slots = {}; }
    keys.forEach((key) => {
      const base = baseLabel(key);
      const value = String(values[key] ?? "").trim();
      if (!DAILY_CALIBRATION_LABELS.includes(base) || !value) return;
      const isArea = SUBSTANCE_ONLY_LABELS.includes(base);
      const slot = (localDaily.slots[base] ??= { bySubstance: {} });
      if (!isArea) slot.any ??= value;
      const sub = (aiSubstanceFromKey(key) || (isArea ? commonName.trim().toLowerCase() : "")).toLowerCase();
      if (sub) slot.bySubstance[sub] ??= value;
    });
  }, [keys, values, commonName]);
  useEffect(() => {
    if (done.current) return;
  // กรอกสารแรกแล้ว สารอื่นในรายการเดียวกันที่ยังว่างให้ใช้ค่าเดียวกัน (r / Mid-level / CCS Conc.)
  useEffect(() => {
    const shared = DAILY_CALIBRATION_LABELS.filter((l) => !SUBSTANCE_ONLY_LABELS.includes(l));
    const touched = new Set<string>();
    const next = { ...values };
    shared.forEach((label) => {
      const labelKeys = keys.filter((k) => baseLabel(k) === label);
      const source = labelKeys.map((k) => String(values[k] ?? "").trim()).find(Boolean);
      if (!source) return;
      labelKeys.forEach((k) => {
        if (String(values[k] ?? "").trim()) return;
        next[k] = source;
        onChange(k, source, AUTO);
        if (label !== CORRELATION_LABEL) touched.add(suffix(k));
      });
    });
    touched.forEach((sfx) => {
      const ccs = calculateCcsFromValues(next, sfx.slice(2));
      onChange(CCS_DIFFERENCE_LABEL + sfx, ccs.difference == null ? "" : ccs.difference.toFixed(2), AUTO);
      onChange(CCS_RESULT_LABEL + sfx, ccs.result, AUTO);
    });
  }, [keys, values, onChange]);
  useEffect(() => {
    if (done.current) return;
    done.current = true;
    // ช่วง Control มาจากตารางเกณฑ์ตามชื่อยา จึงเติมได้ทันทีโดยไม่ต้องรอค่าของวัน
    const missing = keys.filter((key) => {
      if (!DAILY_CALIBRATION_LABELS.includes(baseLabel(key)) || String(values[key] ?? "").trim()) return false;
      const bound = [CONTROL_LOW_LABEL, CONTROL_HIGH_LABEL].indexOf(baseLabel(key));
      const range = bound >= 0 ? controlRangeFor(aiSubstanceFromKey(key) || commonName) : undefined;
      if (!range) return true;
      onChange(key, range[bound], AUTO);
      return false;
    });
    if (!missing.length) return;
    api.getDailyCalibration().catch(() => ({} as Record<string, Slot>)).then((daily) => {
      const next = { ...values };
      const filled = missing.filter((key) => {
        const label = baseLabel(key);
        const local = localDaily.day === todayKey() ? localDaily.slots[label] : undefined;
        const slot = daily?.[label];
        const isArea = SUBSTANCE_ONLY_LABELS.includes(baseLabel(key));
        // ลองชื่อสารจาก key ก่อน แล้วค่อยใช้ชื่อสามัญเต็ม (ผล Lab ที่ไม่ได้แยกช่องตามสารจะถูกเก็บด้วยชื่อสามัญ)
        const candidates = [aiSubstanceFromKey(key), isArea ? commonName.trim().toLowerCase() : ""].filter(Boolean);
        const pick = (s?: Slot) => candidates.map((name) => s?.bySubstance?.[name]).find(Boolean) ?? (isArea ? undefined : s?.any);
        const value = pick(slot) ?? pick(local);
        if (!value) return false;
        next[key] = value;
        onChange(key, value, AUTO);
        return true;
      });
      // เติม Mid-level / CCS แล้วคำนวณ % Difference และผล CCS ต่อทันที
      new Set(filled.filter((key) => baseLabel(key) !== CORRELATION_LABEL && !AREA_LABELS.includes(baseLabel(key))).map(suffix)).forEach((sfx) => {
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
