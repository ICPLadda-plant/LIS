import { calculatePaclobutrazol } from './paclobutrazolFields';
import { calculateMancozeb } from './mancozebFields';
export type AiCalculationResult = {
  areaAverage: number | null;
  sampleAverage: number | null;
  areaRsd: number | null;
  sampleRsd: number | null;
  ai: number | null;
};

export type CcsCalculationResult = {
  difference: number | null;
  result: '' | 'Pass' | 'No pass';
};

export const CCS_DIFFERENCE_LIMIT = 10;
export const STANDARD_NO_LABEL = 'เลขที่ Standard';
export const CORRELATION_LABEL = 'ค่า Correlation coefficient ( r ) ที่ได้';
// r: พิมพ์ตัวเลขล้วน → ใส่ . หลังหลักแรกให้เอง (099999 → 0.99999); done=true ตอนออกจากช่อง → เติมให้ครบ 5 ตำแหน่ง (1 → 1.00000)
export const formatCorrelationInput = (raw: string, done = false) => {
  const v = /^\d{2,}$/.test(raw.trim()) ? raw.trim()[0] + '.' + raw.trim().slice(1) : raw;
  const n = Number(v);
  return done && v.trim() !== '' && Number.isFinite(n) ? n.toFixed(5) : v;
};
export const MID_LEVEL_STANDARD_LABEL = 'Mid-level Standard Conc. (mg/mL)';
export const CCS_CONC_LABEL = 'CCS Conc. (mg/mL)';
export const CCS_DIFFERENCE_LABEL = '% Difference';
export const CCS_RESULT_LABEL = 'CCS Result';

const numberValues = (values: Record<string, unknown>, matcher: RegExp) =>
  Object.entries(values)
    .filter(([label]) => matcher.test(label))
    .filter(([, value]) => value != null && String(value).trim() !== '')
    .map(([, value]) => (typeof value === 'number' ? value : Number(String(value).trim())))
    .filter((value) => Number.isFinite(value));

const average = (values: number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;

const finiteNumber = (value: unknown) => {
  if (value == null || value === '') return null;
  const number = Number(String(value).replace(/,/g, '').trim());
  return Number.isFinite(number) ? number : null;
};

const sampleStandardDeviation = (values: number[], mean: number | null) => {
  if (mean == null || values.length < 2) return null;
  return Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (values.length - 1));
};

const rsd = (values: number[], mean: number | null) => {
  const sd = sampleStandardDeviation(values, mean);
  return sd != null && mean !== 0 ? (sd * 100) / mean : null;
};

// รองรับ "Density", "ค่าถพ.", "ค่า ถพ.", "ค่า ถ.พ." และแบบรายสาร เช่น `ค่าถพ.::OMETHOATE`
const DENSITY_LABEL = /^(?:density|ค่า\s*ถ\.?\s*พ\.?)\s*(?:::(.*))?$/i;

const keySubstance = (label: string) => {
  const index = label.indexOf('::');
  return index >= 0 ? label.slice(index + 2).trim().toLowerCase() : '';
};

export function isDensityLabel(label: string) {
  return DENSITY_LABEL.test(label.trim()) && !/__source$/i.test(label);
}

// เลือกค่า ถพ. ของสารนั้นก่อน ถ้าไม่มีใช้ค่า ถพ. รวมของตัวอย่าง แล้วค่าที่ผูกกับสารอื่น
// (ถพ. เป็นค่าของตัวอย่างทั้งขวด — ยาผสมเก่าที่บันทึกช่องเดียวผูกสารแรกต้องใช้กับทุกสาร); ไม่พบเลยคืน null
export function findAiDensity(records: Record<string, unknown>[], substance = ''): number | null {
  const wanted = substance.trim().toLowerCase();
  let unscoped: number | null = null;
  let anyScoped: number | null = null;
  for (const record of records) {
    for (const [label, rawValue] of Object.entries(record ?? {})) {
      if (!isDensityLabel(label)) continue;
      const value = Number(rawValue);
      if (rawValue === '' || rawValue == null || !Number.isFinite(value) || value <= 0) continue;
      const scoped = keySubstance(label);
      if (wanted && scoped === wanted) return value;
      if (!scoped) unscoped ??= value;
      else anyScoped ??= value;
    }
  }
  return unscoped ?? anyScoped;
}

// ใช้เฉพาะช่องของสารที่ระบุ ถ้าช่องไม่ได้แยกรายสารให้ใช้ช่องรวม
const valuesForSubstance = (values: Record<string, unknown>, substance: string) => {
  const wanted = substance.trim().toLowerCase();
  const inputs = Object.entries(values).filter(([label]) => /(area\s*inj|sample\s*[1-3])/i.test(label));
  const scoped = inputs.filter(([label]) => wanted && keySubstance(label) === wanted);
  if (scoped.length) return Object.fromEntries(scoped);
  const plain = inputs.filter(([label]) => !keySubstance(label));
  return Object.fromEntries(plain.length || wanted ? plain : inputs);
};

/** GLYPHOSATE ทุกชนิด รายงาน %W/V = % Sample Average × ถพ. × ค่าคงที่นี้ — mirror: server/lib/aiResultBackfill.js */
export const GLYPHOSATE_FACTOR = 1.3496;

const isGlyphosate = (name: string) => String(name ?? '').toLowerCase().replace(/[^a-z0-9]/g, '').includes('glyphosate');

/** ตัวคูณ %AI ของสาร: ช่องแยกรายสาร (%AI::สาร) ใช้ชื่อสารนั้น; ช่องรวมใช้ชื่อสามัญของรายการ ยกเว้นยาผสม (มี +) */
export function aiSubstanceFactor(substance = '', commonName = ''): number {
  const name = substance.trim() || (String(commonName ?? '').includes('+') ? '' : String(commonName ?? ''));
  return isGlyphosate(name) ? GLYPHOSATE_FACTOR : 1;
}

export function calculateAi(values: Record<string, unknown>, density: number | null = null, substance = '', commonName = ''): AiCalculationResult {
  // MANCOZEB (ไทเทรต 0.1 N I2): %AI = Report จากใบคำนวณ
  if (Object.keys(values).some((key) => key.startsWith('MCZ '))) {
    const mcz = calculateMancozeb(values, density != null && Number(density) > 0 ? Number(density) : null);
    return { areaAverage: null, sampleAverage: mcz.average, areaRsd: null, sampleRsd: null, ai: mcz.report == null ? null : Number(mcz.report.toFixed(2)) };
  }
  // PACLOBUTRAZOL (Internal standard): %AI = Report %W/V จากใบคำนวณ
  // ใช้ค่าทั้งหมด (Std / %Std / Dilution) — valuesForSubstance เก็บไว้เฉพาะคีย์ Area Inj / Sample
  if (Object.keys(values).some((key) => key.startsWith('PBZ '))) {
    const pbz = calculatePaclobutrazol(values, density != null && Number(density) > 0 ? Number(density) : null);
    const pbzAreas = numberValues(valuesForSubstance(values, substance), /area\s*inj\.?\s*[1-3]/i);
    const pbzAreaAverage = average(pbzAreas);
    return { areaAverage: pbzAreaAverage, sampleAverage: pbz.average, areaRsd: rsd(pbzAreas, pbzAreaAverage), sampleRsd: null, ai: pbz.report == null ? null : Number(pbz.report.toFixed(2)) };
  }
  const own = valuesForSubstance(values, substance);
  const areas = numberValues(own, /area\s*inj\.?\s*[1-3]/i);
  // % Sample = 0 ถือว่ายังไม่ได้กรอก (ค่าจริงของตัวอย่างไม่เป็น 0) จึงไม่นับเป็นตัวหาร
  const samples = numberValues(own, /%?\s*sample\s*[1-3]/i).filter((value) => value !== 0);
  const areaAverage = average(areas);
  const sampleAverage = average(samples);
  const safeDensity = density != null && Number.isFinite(Number(density)) && Number(density) > 0 ? Number(density) : null;
  return {
    areaAverage,
    sampleAverage,
    areaRsd: rsd(areas, areaAverage),
    sampleRsd: rsd(samples, sampleAverage),
    ai: sampleAverage == null || safeDensity == null ? null : sampleAverage * safeDensity * aiSubstanceFactor(substance, commonName),
  };
}

const valueByLabel = (values: Record<string, unknown>, label: string) =>
  Object.entries(values).find(([key]) => key.trim().toLowerCase() === label.toLowerCase())?.[1];

export function calculateCcs(mid: unknown, ccs: unknown): CcsCalculationResult {
  const midValue = finiteNumber(mid);
  const ccsValue = finiteNumber(ccs);
  if (midValue == null || ccsValue == null || midValue === 0) return { difference: null, result: '' };
  const difference = ((ccsValue - midValue) / midValue) * 100;
  return { difference, result: Math.abs(difference) <= CCS_DIFFERENCE_LIMIT ? 'Pass' : 'No pass' };
}

export function calculateCcsFromValues(values: Record<string, unknown>, substance = '') {
  const k = (label: string) => (substance ? label + '::' + substance : label);
  const value = (label: string) => valueByLabel(values, k(label)) ?? valueByLabel(values, label);
  return calculateCcs(value(MID_LEVEL_STANDARD_LABEL), value(CCS_CONC_LABEL));
}

export function ccsDifference(mid: unknown, ccs: unknown) {
  const difference = calculateCcs(mid, ccs).difference;
  return difference == null ? '' : difference.toFixed(2);
}

export function calculatedCcsFieldKind(label: string): keyof CcsCalculationResult | null {
  const normalized = label.trim().toLowerCase();
  if (normalized === CCS_DIFFERENCE_LABEL.toLowerCase()) return 'difference';
  if (normalized === CCS_RESULT_LABEL.toLowerCase()) return 'result';
  return null;
}

export function aiSubstanceFromKey(key: string) {
  return keySubstance(key);
}

// ช่อง Control Sample ของ parameter %AI (ผู้ใช้กรอกในหน้าการทดสอบ Lab; ใบคำนวณอ่านไปแสดง)
export const CONTROL_SAMPLE_LABEL = 'Control Sample';
export const CONTROL_LOW_LABEL = 'Control ช่วงต่ำสุด';
export const CONTROL_HIGH_LABEL = 'Control ช่วงสูงสุด';
export const CONTROL_LABELS = new Set<string>([CONTROL_SAMPLE_LABEL, CONTROL_LOW_LABEL, CONTROL_HIGH_LABEL]);
const SHARED_DAILY_AI_LABELS = new Set([
  STANDARD_NO_LABEL, CORRELATION_LABEL,
  'Area Inj.1', 'Area Inj.2', 'Area Inj.3',
  MID_LEVEL_STANDARD_LABEL, CCS_CONC_LABEL,
  CONTROL_SAMPLE_LABEL, CONTROL_LOW_LABEL, CONTROL_HIGH_LABEL,
].map((label) => label.toLowerCase()));

export function isSharedDailyAiField(label: string) {
  const key = label.split('::', 1)[0].trim();
  // ตาราง Std ของ PACLOBUTRAZOL ใช้ร่วมกันในวันเดียวกัน (แถว Sample เป็นค่ารายตัวอย่าง)
  return SHARED_DAILY_AI_LABELS.has(key.toLowerCase()) || /^PBZ (Std [12] .+|%Std|Dilution Std)$/.test(key);
}

export function isControlSampleLabel(label: string) {
  return CONTROL_LABELS.has(label.trim());
}

// เกณฑ์ต่ำสุด-สูงสุดของ Control sample ตามชื่อยา (ไม่สน % / สูตร)
const CONTROL_RANGES: Record<string, [string, string]> = {
  acetochlor: ['49.51', '52.60'], ametryn: ['42.58', '46.27'], anilofos: ['30.41', '33.33'],
  bifenthrin: ['10.89', '11.34'], bromadiolone: ['0.24692', '0.27363'], butachlor: ['53.71', '60.90'],
  cartap: ['3.62', '4.51'], cartaphcl: ['3.62', '4.51'], cartaphydrochloride: ['3.62', '4.51'], cypermethrin: ['10.81', '13.09'], fenobucarb: ['49.51', '52.60'],
  fipronil: ['4.68', '5.08'], glufosinateammonium: ['14.32', '14.82'], glyphosate: ['28.92', '32.39'],
  omethoate: ['46.46', '50.85'], oxadiazon: ['25.60', '27.53'], propanil: ['34.10', '35.83'],
};

/** "ACETOCHLOR 50% EC" / "acetochlor" → ['49.51', '52.60'] */
/**
 * key ชื่อสารสำหรับจับคู่ค่าประจำวัน/ช่วง Control: ตัดความเข้มข้น (ตัวเลขที่ตามด้วย %) และสูตร/สีที่ตามหลังทิ้ง
 * แต่คงตัวเลขที่เป็นส่วนหนึ่งของชื่อสาร เช่น "2,4-D-BUTYL 60% EC" → "24dbutyl", "GLUFOSINATE-AMMONIUM 15% W/V SL (GREEN)" → "glufosinateammonium"
 * ไม่มี % → ตัดที่ตัวเลขแรกที่ตามหลังช่องว่าง (เช่น "CARTAP HCL 4 GR")
 * mirror: server/lib/dailyCalibration.js drugKey
 */
export function drugNameKey(name: string): string {
  const text = String(name ?? '');
  const percent = text.search(/\d+(?:[.,]\d+)?\s*%/);
  const head = percent >= 0 ? text.slice(0, percent) : text.split(/\s\d/, 1)[0];
  const key = head.split('(', 1)[0].toLowerCase().replace(/[^a-z0-9]/g, '');
  // 2,4-D BE = 2,4-D butyl ester = 2,4-D-BUTYL
  return key === '24dbe' ? '24dbutyl' : key;
}

/** สารใน key ("2,4-d") → key ชื่อเต็มจากชื่อสามัญของรายการ ("2,4-D BE 66.55%" → "24dbutyl") ให้ยาต่างชื่อสารเดียวกันจับคู่กันได้ */
export function substanceNameKey(substance: string, commonName = ''): string {
  const sub = drugNameKey(substance);
  const part = String(commonName).split('+').find((p) => drugNameKey(p.trim().split(/\s+/)[0]) === sub);
  return part ? drugNameKey(part) : sub;
}

export function controlRangeFor(name: string): [string, string] | undefined {
  const key = drugNameKey(name);
  const custom = customControlRanges[key] ?? (key.startsWith('glyphosate') ? customControlRanges.glyphosate : undefined);
  if (custom) return custom;
  // glyphosate ทุกชนิด (IPA/AM/potassium) ใช้ช่วง Control เดียวกัน
  return CONTROL_RANGES[key] ?? (key.startsWith('glyphosate') ? CONTROL_RANGES.glyphosate : undefined);
}

/** ชื่อ parameter สงวน: ตั้งช่วง Control ต่อสารในหน้าตั้งค่า (substanceMode, between) — ไม่แสดงเป็นงานตรวจ */
export const CONTROL_RANGE_PARAMETER_NAME = 'ช่วง Control';
let customControlRanges: Record<string, [string, string]> = {};

// ponytail: state ระดับ module, โหลดครั้งเดียวจากหน้า Lab; ย้ายเป็น context ถ้ามีหลายหน้าที่ใช้
export function setControlRangesFromParameters(params: { name?: string; valueFields?: { substanceStandards?: { substance?: string; value?: number | null; value2?: number | null }[] }[] }[]): void {
  const next: Record<string, [string, string]> = {};
  const param = params.find((p) => p.name?.trim() === CONTROL_RANGE_PARAMETER_NAME);
  for (const s of param?.valueFields?.flatMap((f) => f.substanceStandards ?? []) ?? []) {
    if (s.substance && s.value != null && s.value2 != null) next[drugNameKey(s.substance)] = [String(s.value), String(s.value2)];
  }
  customControlRanges = next;
}

export function calculatedAiFieldKind(label: string): keyof AiCalculationResult | null {
  const normalized = label.trim().toLowerCase();
  if (/^%?ai(?:\s*[-—:]|$)|%ai\s*(result|ผลลัพธ์)/i.test(normalized)) return 'ai';
  if (/(area.*(average|avg|mean|เฉลี่ย))|((average|avg|mean|เฉลี่ย).*area)/i.test(normalized)) return 'areaAverage';
  if (/(sample.*(average|avg|mean|เฉลี่ย))|((average|avg|mean|เฉลี่ย).*sample)/i.test(normalized)) return 'sampleAverage';
  if (/area.*rsd|rsd.*area/i.test(normalized)) return 'areaRsd';
  if (/sample.*rsd|rsd.*sample/i.test(normalized)) return 'sampleRsd';
  return null;
}

/** ผล %AI รายงานทศนิยม 2 ตำแหน่งทุกสาร ยกเว้น BROMADIOLONE (ค่าน้อยมาก ใช้เลขนัยสำคัญ) */
export function aiReportsTwoDecimals(commonName?: string | null) {
  return !/BROMADIOLONE/i.test(commonName ?? '');
}

export function formatCalculatedAi(value: number | null, options: { twoDecimals?: boolean } = {}) {
  if (value == null) return '';
  if (options.twoDecimals) return value.toFixed(2);
  const absolute = Math.abs(value);
  if (absolute === 0 || absolute >= 1) return value.toFixed(2);
  const leadingDecimalZeros = Math.max(0, Math.ceil(-Math.log10(absolute)) - 1);
  return value.toFixed(leadingDecimalZeros + 3);
}

export function aiGridClass(label: string) {
  const kind = calculatedAiFieldKind(label);
  if (kind === 'ai') return 'sm:col-span-6';
  if (isControlSampleLabel(label)) return 'sm:col-span-2';
  if ([STANDARD_NO_LABEL, CORRELATION_LABEL].includes(label)) return 'sm:col-span-3';
  // แถว CCS: ชิดล่าง ให้กรอบกรอกตรงกันแม้ป้ายของช่องแคบ (CCS Result) ขึ้นสองบรรทัด
  if ([MID_LEVEL_STANDARD_LABEL, CCS_CONC_LABEL].includes(label)) return 'sm:col-span-2 sm:self-end';
  if (label === CCS_RESULT_LABEL) return 'sm:col-span-1 sm:self-end sm:[&_.flex-wrap]:flex-nowrap sm:[&_label]:whitespace-nowrap';
  if (label === CCS_DIFFERENCE_LABEL) return 'sm:col-span-1 sm:self-end';
  if (kind === 'areaAverage' || kind === 'areaRsd' || kind === 'sampleAverage' || kind === 'sampleRsd') return 'sm:col-span-3';
  if (/^(area\s*inj\.?|%\s*sample)/i.test(label.trim())) return 'sm:col-span-2';
  return '';
}
