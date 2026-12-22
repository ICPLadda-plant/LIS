// ค่าประจำวัน (%AI): r / Mid-level / CCS Conc. / Area Inj.1-3 / Control Sample / เลขที่ Standard
// กฎ (ผู้ใช้):
// - ใช้เฉพาะค่าที่ "คนกรอก" ในวันเดียวกัน (เวลาไทย) ห้ามข้ามวัน; ค่าที่ระบบเติมให้ (calibStamps.auto) ไม่นับเป็นต้นทาง
// - ค่าที่ถูกกด "ล้างค่า" ใช้ครั้งนั้นพอ ห้ามเติมให้ก้อนอื่นอีก → ใช้ค่าล่าสุดของวันที่ยังไม่ถูกล้าง
// Pure functions: ไม่แตะ DB (route เป็นคนอ่านข้อมูลมาส่ง)
'use strict';

const AREA_LABELS = ['Area Inj.1', 'Area Inj.2', 'Area Inj.3'];
const CONTROL_LABELS = ['Control Sample', 'Control ช่วงต่ำสุด', 'Control ช่วงสูงสุด'];
const STANDARD_NO_LABEL = 'เลขที่ Standard';
// ช่วง Control ต่ำสุด/สูงสุด มาจากตารางเกณฑ์ตามชื่อยาเท่านั้น ไม่ใช่ค่าประจำวัน
const DAILY_LABELS = ['ค่า Correlation coefficient ( r ) ที่ได้', 'Mid-level Standard Conc. (mg/mL)', 'CCS Conc. (mg/mL)', STANDARD_NO_LABEL, ...AREA_LABELS, 'Control Sample'];
// ช่องที่ปุ่ม "ล้างค่า" ล้างได้ (ช่วง Control / เลขที่ Standard ไม่ล้าง)
const CLEARABLE_LABELS = ['ค่า Correlation coefficient ( r ) ที่ได้', ...AREA_LABELS, 'Mid-level Standard Conc. (mg/mL)', 'CCS Conc. (mg/mL)', 'Control Sample'];
// r เป็นค่าตามสาร (เหมือน Area Inj) — ไม่มีค่ารวม any ข้ามสาร
const CORRELATION_LABEL = DAILY_LABELS[0];
// mirror SUBSTANCE_ONLY_LABELS ฝั่ง client (DailyCalibrationPrefill.tsx): Mid-level / CCS ก็ตามสาร
const SUBSTANCE_ONLY = [STANDARD_NO_LABEL, CORRELATION_LABEL, ...AREA_LABELS, DAILY_LABELS[1], DAILY_LABELS[2], ...CONTROL_LABELS];

function bkkDayStart(now = new Date()) {
  const bkk = new Date(now.getTime() + 7 * 3600 * 1000);
  return new Date(Date.UTC(bkk.getUTCFullYear(), bkk.getUTCMonth(), bkk.getUTCDate()) - 7 * 3600 * 1000);
}

// เทียบชื่อสารอย่างเดียว (ตัด % / สูตร / สี) — mirror drugKey ใน DailyCalibrationPrefill.tsx
// คงตัวเลขที่เป็นส่วนของชื่อสาร (2,4-D-BUTYL → 24dbutyl) ตัดความเข้มข้น % และสูตร/สีที่ตามหลัง
function drugKey(name) {
  const text = String(name ?? '');
  const percent = text.search(/\d+(?:[.,]\d+)?\s*%/);
  const head = percent >= 0 ? text.slice(0, percent) : text.split(/\s\d/, 1)[0];
  const key = head.split('(', 1)[0].toLowerCase().replace(/[^a-z0-9]/g, '');
  // 2,4-D BE = 2,4-D butyl ester = 2,4-D-BUTYL
  return key === '24dbe' ? '24dbutyl' : key;
}

// mirror substanceNameKey (src/lib/aiCalculation.ts): สารใน key ("2,4-d") → ชื่อเต็มจากชื่อสามัญ ("2,4-D BE 66.55%")
function substanceNameKey(substance, commonName = '') {
  const sub = drugKey(substance);
  const part = String(commonName ?? '').split('+').find((p) => drugKey(p.trim().split(/\s+/)[0]) === sub);
  return part ? drugKey(part) : sub;
}

function canonicalLabel(base) {
  return DAILY_LABELS.find((label) => label.toLowerCase() === String(base).trim().toLowerCase());
}

// key ช่อง → { label, substance } (substance = drugKey; ช่อง Area/Control ที่ไม่มี ::สาร ใช้ชื่อสามัญของรายการ)
function slotOf(key, commonName) {
  const [base, substance = ''] = String(key).split('::');
  const label = canonicalLabel(base);
  if (!label) return null;
  const isArea = SUBSTANCE_ONLY.includes(label);
  return { label, isArea, substance: substance.trim() ? substanceNameKey(substance.trim(), commonName) : (isArea ? drugKey(commonName) : '') };
}

/**
 * docs: ผล QCTestResult (values, calibStamps, enteredAt, commonName)
 * clears: [{ label, substance, value, clearedAt }] ของวันนี้ — value ที่ถูกล้างของสารนั้น (substance '' = ค่ารวม)
 * คืน { [label]: { any?, bySubstance } } จากค่าล่าสุดของวันนี้ที่ยังไม่ถูกล้าง
 */
function pickDailyCalibration(docs, clears = [], now = new Date()) {
  const dayStart = bkkDayStart(now).getTime();
  const entries = [];
  for (const doc of docs) {
    // ตัวอย่างเก่าที่ถูกแก้วันนี้ ไม่ใช่ค่ารอบวันนี้ (P-2612-0145 แก้ Area แล้วไปเติมให้ 0161)
    if (doc.enteredAt && new Date(doc.enteredAt).getTime() < dayStart) continue;
    for (const [key, raw] of Object.entries(doc.values || {})) {
      const value = String(raw ?? '').trim();
      if (!value) continue;
      const slot = slotOf(key, doc.commonName);
      if (!slot) continue;
      const stamp = (doc.calibStamps || []).find((s) => s.label === key);
      // ค่าที่ระบบเติมให้เองไม่ใช่ต้นทาง (กันค่าเมื่อวาน/ค่าที่ล้างแล้วถูกต่ออายุ)
      if (stamp?.auto) continue;
      const at = new Date(stamp?.at ?? doc.enteredAt ?? 0).getTime();
      if (!(at >= dayStart)) continue;
      entries.push({ ...slot, value, at });
    }
  }
  entries.sort((a, b) => a.at - b.at);
  // ล้างแล้ว = ค่านั้น (ที่กรอกก่อนเวลาล้าง) ของช่อง+สารนั้นใช้ไม่ได้อีก; ค่าที่กรอกหลังล้างใช้ได้ตามปกติ
  const isCleared = (entry, substance) => clears.some((c) => c.label === entry.label
    && (c.substance || '') === substance
    && String(c.value ?? '').trim() === entry.value
    && new Date(c.clearedAt).getTime() >= entry.at);
  const out = {};
  for (const entry of entries) {
    const slot = (out[entry.label] ??= { bySubstance: {} });
    if (!entry.isArea && !isCleared(entry, '')) slot.any = entry.value;
    if (entry.substance && !isCleared(entry, entry.substance)) slot.bySubstance[entry.substance] = entry.value;
  }
  return out;
}

module.exports = { AREA_LABELS, CONTROL_LABELS, DAILY_LABELS, CLEARABLE_LABELS, SUBSTANCE_ONLY, bkkDayStart, drugKey, substanceNameKey, pickDailyCalibration };
