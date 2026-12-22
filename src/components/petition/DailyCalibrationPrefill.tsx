import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { RotateCcw } from "lucide-react";
import { aiSubstanceFromKey, drugNameKey, substanceNameKey, calculateAi, calculateCcsFromValues, controlRangeFor, formatCalculatedAi, CCS_CONC_LABEL, CCS_DIFFERENCE_LABEL, CCS_RESULT_LABEL, CORRELATION_LABEL, MID_LEVEL_STANDARD_LABEL, CONTROL_SAMPLE_LABEL, CONTROL_LOW_LABEL, CONTROL_HIGH_LABEL, STANDARD_NO_LABEL } from "@/lib/aiCalculation";

const AREA_LABELS = ["Area Inj.1", "Area Inj.2", "Area Inj.3"];
const CONTROL_LABELS_LIST = [CONTROL_SAMPLE_LABEL, CONTROL_LOW_LABEL, CONTROL_HIGH_LABEL];
// Area Inj และ Control Sample ต่างกันตามสาร จึงใช้ค่าแรกของวันเฉพาะสารเดียวกันเท่านั้น
const SUBSTANCE_ONLY_LABELS = [STANDARD_NO_LABEL, CORRELATION_LABEL, ...AREA_LABELS, MID_LEVEL_STANDARD_LABEL, CCS_CONC_LABEL, ...CONTROL_LABELS_LIST];
export const DAILY_CALIBRATION_LABELS = [CORRELATION_LABEL, MID_LEVEL_STANDARD_LABEL, CCS_CONC_LABEL, STANDARD_NO_LABEL, ...AREA_LABELS, ...CONTROL_LABELS_LIST];

type Props = {
  keys: string[];
  values: Record<string, unknown>;
  /** ค่าที่โหลดจากใบเดิม: ให้ API ประจำวันตัดสินว่าเป็นต้นทางของวันนี้หรือไม่ */
  savedValues?: Record<string, unknown>;
  onChange: (key: string, value: unknown, options?: { autoFilled?: boolean }) => void;
  /** ชื่อสามัญของรายการ ใช้จับคู่ Area Inj กรณีช่องไม่ได้แยกตามสาร */
  commonName?: string;
  /** key ของ Area Average / Area %RSD ให้คำนวณต่อหลังเติม Area Inj */
  areaDerivedKeys?: { key: string; kind: "areaAverage" | "areaRsd" }[];
  /** id ของก้อนนี้ (คำขอ+รายการ+พารามิเตอร์) ใช้จำช่องที่กดล้างค่า ไม่ให้เติมกลับหลัง refresh */
  storageKey?: string;
};

type Slot = { any?: string; bySubstance?: Record<string, string> };
type Daily = Record<string, Slot>;

// เทียบด้วยชื่อสารอย่างเดียว ไม่สน % / สูตร / สี เช่น "GLUFOSINATE-AMMONIUM 15% W/V SL (GREEN)" = "(BLUE)"
export const drugKey = (name: string) => drugNameKey(name);
const baseLabel = (key: string) => key.split("::", 1)[0];
const suffix = (key: string) => (key.includes("::") ? "::" + key.split("::")[1] : "");
const AUTO = { autoFilled: true };
const todayKey = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" });

// ค่าที่กรอกบนหน้าแล้ว (ยังไม่ต้องบันทึก) แชร์ให้ทุกก้อนบนหน้า เมื่อมีค่าใหม่จะแจ้งทุกก้อนให้เติมช่องที่ยังว่าง
const local: { day: string; slots: Daily; version: number } = { day: "", slots: {}, version: 0 };
const listeners = new Set<(v: number) => void>();
// กดล้างค่าที่ก้อนหนึ่ง → ทุกก้อนในคำขอ/พารามิเตอร์เดียวกันหยุดเติมช่องนั้น (เทียบ storageKey ส่วนคำขอ)
const clearedListeners = new Set<(storageKey: string, keys: string[]) => void>();
const groupOf = (storageKey: string) => storageKey.split(":", 1)[0];
// ค่าจากเซิร์ฟเวอร์ที่ทุกก้อนบนหน้าใช้ร่วมกัน: กดล้างค่าที่ก้อนหนึ่งต้องลบค่านั้นออกจากทุกก้อน
// ไม่งั้นก้อนอื่นยังถือค่าเก่าไว้ แล้วพอพิมพ์ช่องไหน (version เปลี่ยน) จะเติมค่าเดิมกลับมา
const serverListeners = new Set<(update: (current: Daily | null) => Daily | null) => void>();
const updateServer = (update: (current: Daily | null) => Daily | null) => serverListeners.forEach((fn) => fn(update));
// ค่าที่ถูกล้าง/ลบเอง = กรอกผิด ใช้ไม่ได้อีก: บันทึกที่ server (ทุกเครื่อง/ผู้ใช้) และตัดออกจากค่าที่ทุกก้อนบนหน้าโหลดไว้
function forgetOnServer(entries: { key: string; value: string }[], commonName: string, storageKey?: string) {
  if (!entries.length) return;
  const [petitionId, ...rest] = (storageKey ?? "").split(":");
  void api.clearDailyCalibration({ entries, commonName, petitionId: petitionId || undefined, itemSeq: Number(rest[0]) || undefined })
    .then(() => api.getDailyCalibration()).then((d) => updateServer(() => d ?? {})).catch(() => {});
  updateServer((current) => {
    if (!current) return current;
    const next: Daily = { ...current };
    entries.forEach(({ key, value }) => {
      const slot = next[baseLabel(key)];
      if (!slot) return;
      const copy: Slot = { ...slot, bySubstance: Object.fromEntries(Object.entries(slot.bySubstance ?? {}).filter(([, v]) => v !== value)) };
      if (copy.any === value) delete copy.any;
      next[baseLabel(key)] = copy;
    });
    return next;
  });
}
function remember(label: string, substance: string, value: string, isArea: boolean) {
  if (local.day !== todayKey()) { local.day = todayKey(); local.slots = {}; }
  const slot = (local.slots[label] ??= { bySubstance: {} });
  slot.bySubstance ??= {};
  // ใช้ค่าที่กรอกล่าสุด: ค่าใหม่ทับค่าเดิม
  let changed = false;
  if (!isArea && slot.any !== value) { slot.any = value; changed = true; }
  if (substance && slot.bySubstance[substance] !== value) { slot.bySubstance[substance] = value; changed = true; }
  return changed;
}

// ช่องที่ผู้ใช้กดล้างค่าแล้ว จำไว้ในเครื่องเฉพาะวันนี้ เพื่อไม่ให้เติมช่องเดิมของก้อนนี้กลับหลัง refresh
// ส่วน "ค่าที่ถูกล้าง" บันทึกที่ server (POST /qc-results/daily-calibration/clear) → ก้อนอื่น/เครื่องอื่นไม่ได้ค่านั้นอีก
const CLEARABLE_LABELS = [CORRELATION_LABEL, ...AREA_LABELS, MID_LEVEL_STANDARD_LABEL, CCS_CONC_LABEL, CONTROL_SAMPLE_LABEL];
const CLEARED_STORE = "lis.dailyPrefillCleared";
function loadCleared(id: string): string[] {
  try {
    const all = JSON.parse(localStorage.getItem(CLEARED_STORE) || "{}");
    return all.day === todayKey() && Array.isArray(all.ids?.[id]) ? all.ids[id] : [];
  } catch { return []; }
}
function saveCleared(id: string, keys: string[]) {
  try {
    const all = JSON.parse(localStorage.getItem(CLEARED_STORE) || "{}");
    const ids = all.day === todayKey() && all.ids ? all.ids : {};
    ids[id] = [...new Set([...(ids[id] ?? []), ...keys])];
    localStorage.setItem(CLEARED_STORE, JSON.stringify({ day: todayKey(), ids }));
  } catch { /* ignore */ }
}

/** ค่า r / Mid-level Standard / CCS Conc. / Area Inj.1-3 / Control: กรอกครั้งแรกของวันเอง ก้อนหรือสารอื่นดึงค่าที่กรอกแล้ว (วันนี้ ยังไม่ถูกล้าง) มาเติมให้ */
export function DailyCalibrationPrefill({ keys, values, savedValues, onChange, commonName = "", areaDerivedKeys = [], storageKey }: Props) {
  const [server, setServer] = useState<Daily | null>(null);
  const [version, setVersion] = useState(local.version);
  // ช่องที่ก้อนนี้เติมให้ไปแล้ว: ถ้าผู้ใช้ลบทิ้งเองจะไม่เติมซ้ำ
  const filledRef = useRef(new Set<string>(storageKey ? loadCleared(storageKey) : []));
  // ค่าที่เห็นรอบก่อน: จดเฉพาะช่องที่ค่าเปลี่ยน ไม่ให้ค่าเก่าของก้อนอื่นทับค่าล่าสุด
  const seenRef = useRef<Record<string, string>>({});
  // ค่าล่าสุดที่ก้อนนี้เติมให้เองต่อช่อง
  const autoRef = useRef<Record<string, string>>({});
  const name = drugKey(commonName);
  const subKey = (key: string) => (aiSubstanceFromKey(key) ? substanceNameKey(aiSubstanceFromKey(key), commonName) : "");
  const subOf = (key: string, isArea: boolean) => subKey(key) || (isArea ? name : "");

  useEffect(() => {
    listeners.add(setVersion);
    serverListeners.add(setServer);
    const onCleared = (from: string, cleared: string[]) => {
      if (!storageKey || from === storageKey || groupOf(from) !== groupOf(storageKey)) return;
      cleared.forEach((key) => filledRef.current.add(key));
      saveCleared(storageKey, cleared);
    };
    clearedListeners.add(onCleared);
    api.getDailyCalibration().catch(() => ({} as Daily)).then((d) => setServer(d ?? {}));
    return () => { listeners.delete(setVersion); serverListeners.delete(setServer); clearedListeners.delete(onCleared); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // จดค่าที่กรอกไว้แล้วของก้อนนี้ แล้วแจ้งก้อนอื่น
  useEffect(() => {
    let changed = false;
    const removed: { key: string; value: string }[] = [];
    keys.forEach((key) => {
      const base = baseLabel(key);
      const value = String(values[key] ?? "").trim();
      if (seenRef.current[key] === value) return;
      // ช่องที่เคยมีค่าแล้วถูกทำให้ว่าง (ปุ่มล้างค่าผล Lab / ลบเอง) = กรอกผิด → ห้ามเติมกลับ
      // และห้ามดึงค่านั้นไปเติมก้อนอื่น ทั้งบนหน้านี้และเครื่องอื่น (เหมือนกดปุ่มล้างค่า)
      const prev = seenRef.current[key];
      if (!value && prev) {
        filledRef.current.add(key);
        // ลบทีละตัว (backspace) ค่าก่อนว่างเหลือตัวเดียว → ล้างค่าที่บันทึกในใบด้วย
        const gone = [...new Set([prev, String(savedValues?.[key] ?? "").trim()].filter(Boolean))];
        const slot = local.slots[base];
        const sub = subOf(key, SUBSTANCE_ONLY_LABELS.includes(base));
        if (sub && gone.includes(slot?.bySubstance?.[sub] ?? "")) delete slot!.bySubstance![sub];
        if (gone.includes(slot?.any ?? "")) delete slot!.any;
        if (CLEARABLE_LABELS.includes(base)) gone.forEach((v) => removed.push({ key, value: v }));
      }
      seenRef.current[key] = value;
      if (!value || !DAILY_CALIBRATION_LABELS.includes(base)) return;
      if (value === String(savedValues?.[key] ?? "").trim() || value === autoRef.current[key]) return;
      const isArea = SUBSTANCE_ONLY_LABELS.includes(base);
      if (remember(base, subOf(key, isArea), value, isArea)) changed = true;
    });
    forgetOnServer(removed, commonName, storageKey);
    if (changed) { local.version += 1; listeners.forEach((fn) => fn(local.version)); }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keys, values, savedValues, name]);

  // เติมช่องที่ยังว่างจากค่าของวันนี้ (เซิร์ฟเวอร์ก่อน แล้วค่อยค่าที่กรอกบนหน้า)
  useEffect(() => {
    if (!server) return;
    const next = { ...values };
    const filled: string[] = [];
    keys.forEach((key) => {
      const base = baseLabel(key);
      const current = String(values[key] ?? "").trim();
      // ช่องที่ก้อนนี้เติมให้แล้วและผู้ใช้ยังไม่แก้ ตามค่าล่าสุดของต้นทางได้ (ต้นทางบันทึกระหว่างพิมพ์ → ทศนิยมครบ)
      const following = !!current && autoRef.current[key] === current;
      if (!DAILY_CALIBRATION_LABELS.includes(base) || (current ? !following : filledRef.current.has(key))) return;
      const isArea = SUBSTANCE_ONLY_LABELS.includes(base);
      let value: string | undefined;
      const bound = [CONTROL_LOW_LABEL, CONTROL_HIGH_LABEL].indexOf(base);
      // ช่วง Control มาจากตารางเกณฑ์ตามชื่อยา
      const range = bound >= 0 ? controlRangeFor(aiSubstanceFromKey(key) || commonName) : undefined;
      if (range) value = String(range[bound]);
      // สารที่ไม่มีในตารางเกณฑ์ → ปล่อยว่าง (ห้ามดึงค่าที่จำไว้ของสารอื่น/ก้อนอื่น)
      else if (bound >= 0) return;
      else {
        const explicitSubstance = subKey(key);
        const candidates = explicitSubstance ? [explicitSubstance] : (isArea && name ? [name] : []);
        // ช่องที่แยกตามสาร (key มี ::สาร) ใช้ค่าของสารนั้นเท่านั้น ห้ามใช้ค่ารวม (any) ที่อาจมาจากสารอื่น
        const pick = (s?: Slot) => candidates.map((c) => s?.bySubstance?.[c]).find(Boolean) ?? (isArea || aiSubstanceFromKey(key) ? undefined : s?.any);
        // ค่าที่กรอกบนหน้านี้ใหม่กว่าค่าจากเซิร์ฟเวอร์ที่โหลดไว้ตอนเปิดหน้า
        value = (local.day === todayKey() ? pick(local.slots[base]) : undefined) ?? pick(server[base]);
      }
      if (!value || value === current) return;
      filledRef.current.add(key);
      autoRef.current[key] = value;
      next[key] = value;
      filled.push(key);
      onChange(key, value, AUTO);
    });
    if (!filled.length) return;
    // เติม Mid-level / CCS แล้วคำนวณ % Difference และผล CCS ต่อทันที
    new Set(filled.filter((k) => [MID_LEVEL_STANDARD_LABEL, CCS_CONC_LABEL].includes(baseLabel(k))).map(suffix)).forEach((sfx) => {
      const ccs = calculateCcsFromValues(next, sfx.slice(2));
      onChange(CCS_DIFFERENCE_LABEL + sfx, ccs.difference == null ? "" : ccs.difference.toFixed(2), AUTO);
      onChange(CCS_RESULT_LABEL + sfx, ccs.result, AUTO);
    });
    // เติม Area Inj แล้วคำนวณ Area Average / %RSD ต่อทันที
    const areaSuffixes = new Set(filled.filter((k) => AREA_LABELS.includes(baseLabel(k))).map(suffix));
    areaDerivedKeys.filter(({ key }) => areaSuffixes.has(suffix(key))).forEach(({ key, kind }) => {
      onChange(key, formatCalculatedAi(calculateAi(next, 1, aiSubstanceFromKey(key))[kind]), AUTO);
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [server, version, keys, values]);

  // ล้างค่าประจำวันของก้อนนี้ให้กรอกใหม่ (ไม่เติมซ้ำ) ค่าที่กรอกใหม่จะถูกใช้กับก้อนถัดไป
  const allKeys = keys;
  const clear = () => {
    // ล้างเฉพาะช่องที่กรอกเอง — Control ช่วงต่ำสุด/สูงสุด และเลขที่ Standard ห้ามลบ
    const keys = allKeys.filter((key) => CLEARABLE_LABELS.includes(baseLabel(key)));
    // ค่าที่ถูกล้าง = ใช้ครั้งนั้นพอ: บันทึกที่ server ให้ทุกเครื่อง/ผู้ใช้ไม่ได้ค่านี้มาเติมอีก
    const entries = keys.map((key) => ({ key, value: String(values[key] ?? "").trim() })).filter((e) => e.value);
    forgetOnServer(entries, commonName, storageKey);
    keys.forEach((key) => { filledRef.current.add(key); onChange(key, ""); });
    if (storageKey) saveCleared(storageKey, keys);
    // ลืมค่าที่จำไว้บนหน้า (ไม่ให้ดึงค่าเก่ากลับ) แล้วแจ้งก้อนอื่นในคำขอเดียวกันให้ไม่เติมช่องเหล่านี้ซ้ำ
    keys.forEach((key) => {
      const slot = local.slots[baseLabel(key)];
      if (!slot) return;
      const sub = subKey(key);
      if (sub) delete slot.bySubstance?.[sub]; else { slot.bySubstance = {}; }
      delete slot.any;
    });
    if (storageKey) clearedListeners.forEach((fn) => fn(storageKey, keys));
    new Set(keys.filter((k) => [MID_LEVEL_STANDARD_LABEL, CCS_CONC_LABEL].includes(baseLabel(k))).map(suffix)).forEach((sfx) => {
      onChange(CCS_DIFFERENCE_LABEL + sfx, "");
      onChange(CCS_RESULT_LABEL + sfx, "");
    });
    const areaSuffixes = new Set(keys.filter((k) => AREA_LABELS.includes(baseLabel(k))).map(suffix));
    areaDerivedKeys.filter(({ key }) => areaSuffixes.has(suffix(key))).forEach(({ key }) => onChange(key, ""));
  };
  if (!keys.some((key) => CLEARABLE_LABELS.includes(baseLabel(key)) && String(values[key] ?? "").trim())) return null;
  return (
    <div className="flex justify-end">
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={clear}
        className="gap-1.5 border-amber-400 bg-amber-50 font-semibold text-amber-800 shadow-sm hover:bg-amber-100 hover:text-amber-900 dark:border-amber-500/60 dark:bg-amber-500/15 dark:text-amber-200"
      >
        <RotateCcw className="h-3.5 w-3.5" />
        ล้างค่า
      </Button>
    </div>
  );
}
