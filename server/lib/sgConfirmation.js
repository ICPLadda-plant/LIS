// กฎ "รอยืนยันค่า ถพ." ของตัวอย่างกลุ่มน้ำ — mirror ของ src/lib/sgConfirmation.ts
// Pure functions: ไม่แตะ DB
const {
  defaultSendItemToLab,
  hasProductionSendTargets,
  isMandatoryLabProduct,
  isResearchAndDevelopmentDepartment,
  requiresQcTrack,
  shouldSendItemToQc,
} = require('./petitionSubmissionRules');

const SG_PENDING_LABEL = 'รอยืนยันค่า ถพ.';
const SG_VALUE_LABEL = 'ค่าถพ.';
const SG_TEMP_LABEL = 'อุณหภูมิ';
const FORM_ENTRY_INDEX_KEY = '__formEntryIndex';

// mirror ของ classificationTypes ใน src/lib/productClassification.ts
const CLASSIFICATION_GROUPS = {
  SG: 'sand', ULV: 'water', EC: 'water', EW: 'water', SC: 'water', SL: 'water', ME: 'water', ZC: 'water',
  'W/V': 'water', 'W/W': 'sand', WP: 'powder', WDG: 'powder', WG: 'powder', GR: 'sand', ST: 'sand', GB: 'sand',
  SP: 'powder', DS: 'powder', DP: 'powder',
};
// W/V และ W/W เป็นหน่วยความเข้มข้นเมื่ออยู่ในชื่อสามัญ (เหมือน getCommonName)
const COMMON_NAME_CODES = Object.keys(CLASSIFICATION_GROUPS)
  .filter((code) => code !== 'W/V' && code !== 'W/W')
  .sort((a, b) => b.length - a.length);

function formulationCodeFromCommonName(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  if (/(^|[^A-Z0-9])SAND\s+GRANULE([^A-Z0-9]|$)/.test(raw.toUpperCase())) return 'SG';
  const compact = raw.toUpperCase().replace(/\s+/g, '');
  if (COMMON_NAME_CODES.includes(compact)) return compact;
  const tokens = raw.replace(/\s*\([^)]*\)\s*$/g, '').trim().toUpperCase().split(/[\s,;|]+/).filter(Boolean);
  for (let i = tokens.length - 1; i >= 0; i -= 1) {
    const cleaned = tokens[i].replace(/^[^A-Z0-9/]+|[^A-Z0-9/]+$/g, '');
    if (cleaned && COMMON_NAME_CODES.includes(cleaned)) return cleaned;
  }
  return '';
}

// ยาที่ไม่มีค่า ถพ. (Density) ให้รายงานผลเป็น %w/w เสมอ (mirror ของ src/lib/sgConfirmation.ts)
const DENSITY_NAMES = require('../data/product-density-ranges.json')
  .map((r) => String(r?.commonName ?? '')).filter(Boolean);
const compactName = (value) => String(value ?? '').toUpperCase().replace(/\s+/g, '');

// mirror src/lib/productClassification.ts formulationCodeFromDensityNames: ยืมรหัสสูตรผสมจากชื่อเต็มเมื่อเจอชื่อเดียว
function formulationCodeFromDensityNames(value, names = DENSITY_NAMES) {
  const target = compactName(value);
  if (!target || formulationCodeFromCommonName(value)) return '';
  const hits = new Map();
  for (const name of names) {
    const code = formulationCodeFromCommonName(name);
    if (!code) continue;
    const escaped = code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(`(^|[^A-Z0-9])${escaped}([^A-Z0-9]|$)`);
    if (compactName(name.toUpperCase().replace(pattern, '$1$2')) === target) hits.set(compactName(name), code);
  }
  return hits.size === 1 ? [...hits.values()][0] : '';
}

function isForcedWwReportingItem(item) {
  const name = String(item?.commonName ?? '').toUpperCase();
  if (!name) return false;
  if (/(^|[^A-Z0-9])SAND([^A-Z0-9]|$)/.test(name)) return true;
  if (/(^|[^A-Z0-9])GR([^A-Z0-9]|$)/.test(name)) return true;
  return name.includes('ANILOFOS 27.84') && name.includes('2,4-D BE 66.55');
}

function isWaterFormulationItem(item) {
  if (!item) return false;
  if (isForcedWwReportingItem(item)) return false;
  const formulation = String(item.formulation ?? '').trim().toUpperCase().replace(/[\s_-]/g, '');
  if (formulation && CLASSIFICATION_GROUPS[formulation]) return CLASSIFICATION_GROUPS[formulation] === 'water';
  const code = formulationCodeFromCommonName(item.commonName) || formulationCodeFromDensityNames(item.commonName);
  return CLASSIFICATION_GROUPS[code] === 'water';
}

function shouldSendItemToLab(item) {
  if (!item) return false;
  if (hasProductionSendTargets(item) && typeof item.sendToLab === 'boolean') return item.sendToLab;
  if (isMandatoryLabProduct(item)) return true;
  return typeof item.sendToLab === 'boolean' ? item.sendToLab : defaultSendItemToLab(item);
}

function sampleKey(item) {
  const batch = String(item.batchNo ?? '').trim().toLowerCase();
  return batch ? `${batch}|${String(item.commonName ?? item.sampleName ?? '').trim().toLowerCase()}` : '';
}
const groupOf = (item) => String(item.labelGroup ?? '').trim();
const isQcOnly = (item) => shouldSendItemToQc(item) && !shouldSendItemToLab(item);
const isLabOnly = (item) => !shouldSendItemToQc(item) && shouldSendItemToLab(item);

// รายการ QC ที่ให้ค่า ถพ. แก่รายการส่ง Lab อย่างเดียว (mirror src sgSourceItem)
function sgSourceItem(item, items) {
  const key = sampleKey(item);
  if (!key || !isLabOnly(item)) return undefined;
  const candidates = items.filter((other) => other.seq !== item.seq && isQcOnly(other) && sampleKey(other) === key);
  return candidates.find((other) => groupOf(item) && groupOf(other) === groupOf(item)) ?? candidates[0];
}

function sgPairedLabItems(item, items) {
  if (!isQcOnly(item)) return [];
  return items.filter((other) => sgSourceItem(other, items) === item);
}

function sameSampleItems(item, items) {
  const key = sampleKey(item);
  return key ? items.filter((other) => sampleKey(other) === key) : [item];
}

function itemNeedsSgConfirmation(item, items = []) {
  if (!item || !isWaterFormulationItem(item)) return false;
  if (shouldSendItemToQc(item)) return true;
  return Boolean(sgSourceItem(item, items)) || sgPairedLabItems(item, items).length > 0;
}

// sgConfirmed* เขียนได้ทางเดียวคือ POST /qc-results/sg-confirm — ตัดค่าจาก body แล้วคงค่าเดิมใน DB ตาม seq
const SG_CONFIRM_FIELDS = ['sgConfirmedAt', 'sgConfirmedBy', 'sgConfirmedValue', 'sgConfirmedTemperature'];
function withServerSgConfirmation(items, previousItems = []) {
  return (items || []).map((item) => {
    const next = { ...item };
    for (const key of SG_CONFIRM_FIELDS) delete next[key];
    const old = (previousItems || []).find((it) => Number(it.seq) === Number(item.seq));
    for (const key of SG_CONFIRM_FIELDS) if (old?.[key] != null) next[key] = old[key];
    return next;
  });
}

function itemAwaitingSgConfirmation(item, items = []) {
  if (!itemNeedsSgConfirmation(item, items)) return false;
  return !(item.sgConfirmedAt || sgSourceItem(item, items)?.sgConfirmedAt);
}

function labTrackStarted(petition) {
  const legacyReceived = !petition.labReceivedAt && !petition.qcReceivedAt && Boolean(petition.receivedAt);
  return Boolean(petition.labReceivedAt || legacyReceived || petition.labCompletedAt || petition.labApprovedAt || petition.assignedTo?.employeeId || petition.assignedTo?.name);
}

// ปิดการรอยืนยันค่า ถพ. — คำร้องที่ส่ง Lab ไป Lab ทันที (mirror ของ src/lib/sgConfirmation.ts)
const LAB_WAITS_FOR_SG_CONFIRMATION = false;

function isLabAwaitingSgConfirmation(petition) {
  if (!LAB_WAITS_FOR_SG_CONFIRMATION) return false;
  if (!petition || !Array.isArray(petition.items)) return false;
  if (isResearchAndDevelopmentDepartment(petition.submittedBy?.department) || !requiresQcTrack(petition)) return false;
  if (labTrackStarted(petition)) return false;
  return petition.items.some((item) => itemAwaitingSgConfirmation(item, petition.items));
}

// ตัวอย่างที่ยังรอ QC ยืนยันค่า ถพ. — Lab ส่งบันทึกผล/พิมพ์ใบคำนวณไม่ได้ (mirror src labSgPendingItems)
function labSgPendingItems(petition, itemSeqs) {
  if (!petition || !Array.isArray(petition.items)) return [];
  if (isResearchAndDevelopmentDepartment(petition.submittedBy?.department) || !requiresQcTrack(petition)) return [];
  return petition.items.filter((item) => (!itemSeqs || itemSeqs.includes(Number(item.seq))) && itemAwaitingSgConfirmation(item, petition.items));
}

function labSgPendingMessage(items) {
  if (!items.length) return '';
  const names = items.map((item) => [item.commonName || item.sampleName, item.batchNo && `(${item.batchNo})`].filter(Boolean).join(' '));
  return `${SG_PENDING_LABEL}: ${[...new Set(names)].join(', ')}`;
}

function isFilled(value) {
  return value != null && String(value).trim() !== '';
}

function isSgValueKey(key) {
  return key === SG_VALUE_LABEL || key.startsWith(`${SG_VALUE_LABEL} —`) || (key.startsWith(`${SG_VALUE_LABEL}::`) && !key.endsWith('__source'));
}

function isSgParameter(parameter) {
  return (parameter?.valueFields ?? []).some((field) => isSgValueKey(String(field.label ?? '').trim()));
}

/** อ่านค่า ถพ. + อุณหภูมิจากผล QC ของพารามิเตอร์ "ค่า ถพ." (รองรับ multiEntry) */
function readSgReading(result) {
  if (!result) return { value: '', temperature: '' };
  const entries = Array.isArray(result.entries) ? result.entries : [];
  let row = result.values || {};
  if (entries.length) {
    let idx = Number(result.values?.[FORM_ENTRY_INDEX_KEY] ?? 0);
    if (!Number.isFinite(idx) || idx < 0 || idx >= entries.length) idx = 0;
    row = entries[idx] || {};
  }
  const valueKey = Object.keys(row).find((key) => isSgValueKey(key) && isFilled(row[key]));
  return {
    value: valueKey ? String(row[valueKey]).trim() : '',
    temperature: isFilled(row[SG_TEMP_LABEL]) ? String(row[SG_TEMP_LABEL]).trim() : '',
  };
}

/** ตรวจค่าที่จะยืนยัน: ถพ. ต้องเป็นตัวเลข > 0, อุณหภูมิต้องเป็นตัวเลข; คืนข้อความไทยเมื่อไม่ผ่าน */
function sgReadingError(reading) {
  if (!reading?.value || !reading?.temperature) return 'กรุณากรอกค่า ถพ. และอุณหภูมิก่อนยืนยัน';
  const value = Number(reading.value);
  if (!Number.isFinite(value) || value <= 0) return 'ค่า ถพ. ต้องเป็นตัวเลขมากกว่า 0';
  if (!Number.isFinite(Number(reading.temperature))) return 'อุณหภูมิต้องเป็นตัวเลข';
  return '';
}

module.exports = {
  SG_PENDING_LABEL,
  SG_VALUE_LABEL,
  SG_TEMP_LABEL,
  isWaterFormulationItem,
  formulationCodeFromDensityNames,
  isForcedWwReportingItem,
  itemNeedsSgConfirmation,
  itemAwaitingSgConfirmation,
  sameSampleItems,
  sgPairedLabItems,
  sgReadingError,
  withServerSgConfirmation,
  isLabAwaitingSgConfirmation,
  labSgPendingItems,
  labSgPendingMessage,
  isSgParameter,
  readSgReading,
};
