const {
  aiToleranceCriteriaForCommonName,
  isAiContentTestItem,
  resolveAiToleranceCriteria,
} = require('./aiToleranceCriteria');
const { batchMatches, densityBatchForRow } = require('./densityBatch');

const MF_URLS = [
  'https://n8n-plant.icpladda.com/webhook/api/item-MF',
  'https://n8n-plant.icpladda.com/webhook/item-MF-CLOSE',
];
const STOCK_URL = 'https://n8n-plant.icpladda.com/webhook/api/stock-all-item';
const EXCLUDED_RESULT_SUBMITTER = '\u0e27\u0e18\u0e32\u0e18\u0e23';
const GR_WP_SP_FORMULATIONS = new Set(['WG', 'WP', 'ST', 'GR', 'DS', 'SP', 'SG', 'GB']);
const LEGACY_FORMULATIONS = new Set(['EC', 'SC', 'SL', 'WG', 'WP', 'GR', 'SP', 'ME', 'EW', 'ZC']);
const LEGACY_IGNORED_TOKENS = new Set([
  ...LEGACY_FORMULATIONS,
  'WV', 'WW', 'W', 'V', 'LIVE', 'STOCK', 'PUBLIC', 'HEALTH', 'BIO', 'GREEN', 'BROWN',
  'WAX', 'BLOCK', 'SAND', 'GRANULE', 'GRANULES', 'TECH', 'AI', 'ACTIVE', 'INGREDIENT', 'CONTENT',
]);
const PHYSICAL_ENGLISH = {
  'ของเหลวใส': 'Clear liquid', 'ของเหลวขุ่น': 'Cloudy liquid', 'ของเหลวหนืด': 'Viscous liquid',
  'เม็ดทรงกระบอก': 'Cylindrical granules', 'เกล็ด': 'Flakes', 'ผงละเอียด': 'Fine powder',
  'ผงละเอียดสีเหลือง': 'Fine yellow powder',
  'ผงละเอียดสีขาว': 'Fine white powder',
  'ผงละเลียด': 'Fine powder', 'เม็ดทราย': 'Sand granules', 'เม็ดหยาบ': 'Coarse granules',
  'เม็ด': 'Granules', 'ก้อนเล็ก': 'Small blocks', 'ก้อนใหญ่': 'Large blocks',
  'ใส': 'Clear', 'ไม่มีสี': 'Colorless', 'ใสไม่มีสี': 'Colorless', 'ขาว': 'White',
  'ดำ': 'Black', 'แดง': 'Red', 'ส้ม': 'Orange', 'เหลือง': 'Yellow', 'เขียว': 'Green',
  'ฟ้า': 'Light blue', 'น้ำเงิน': 'Blue', 'ม่วง': 'Purple', 'ชมพู': 'Pink',
  'น้ำตาล': 'Brown', 'เทา': 'Gray', 'เหลืองอ่อน': 'Pale yellow', 'ขาวนวล': 'Off white',
};

function text(value) {
  return value === undefined || value === null ? '' : String(value).trim();
}

function normalizeText(value) {
  return text(value).toLowerCase().replace(/\s*%\s*/g, '%').replace(/\s+/g, ' ');
}

function normalizeProductIdentity(value) {
  return normalizeText(value)
    .replace(/\s*\((?:public health|live stock)\)\s*/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeBatch(value) {
  return text(value).toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function lisBatchMatches(left, right) {
  const source = normalizeBatch(left);
  const candidate = normalizeBatch(right);
  if (!source || !candidate) return false;
  return source === candidate
    || (source.length >= 3 && candidate.endsWith(source))
    || (candidate.length >= 3 && source.endsWith(candidate));
}

function isExcludedResultSubmitter(value) {
  return normalizeText(value).replace(/\s+/g, '').includes(EXCLUDED_RESULT_SUBMITTER);
}

function isExcludedQcResult(result) {
  return [result?.enteredBy, result?.updatedBy, result?.remarkBy]
    .flatMap((actor) => [actor?.name, actor?.email, typeof actor === 'string' ? actor : ''])
    .some(isExcludedResultSubmitter);
}

function isAfterDryingLegacyResult(row) {
  return /หลังอบ|after\s*dry/i.test(text(row?.note));
}

function rowsFromPayload(payload) {
  if (Array.isArray(payload)) return payload.filter((row) => row && typeof row === 'object');
  if (!payload || typeof payload !== 'object') return [];
  for (const key of ['data', 'items', 'rows', 'result', 'value']) {
    if (Array.isArray(payload[key])) return rowsFromPayload(payload[key]);
  }
  return [];
}

function pick(row, keys) {
  for (const key of keys) {
    const value = text(row?.[key]);
    if (value) return value;
  }
  if (!row || typeof row !== 'object' || Array.isArray(row)) return '';
  const aliases = new Map(Object.keys(row).map((key) => [key.toLowerCase().replace(/[^a-z0-9]/g, ''), key]));
  for (const key of keys) {
    const actualKey = aliases.get(String(key).toLowerCase().replace(/[^a-z0-9]/g, ''));
    const value = text(actualKey ? row[actualKey] : '');
    if (value) return value;
  }
  return '';
}

function itemCode(value) {
  return text(value).toUpperCase();
}

function rowValues(row) {
  if (Array.isArray(row)) return row;
  if (Array.isArray(row?.values)) return row.values;
  if (!row || typeof row !== 'object') return [];
  const keys = Object.keys(row);
  if (keys.length && keys.every((key) => /^\d+$/.test(key))) {
    return keys.sort((left, right) => Number(left) - Number(right)).map((key) => row[key]);
  }
  return Object.values(row);
}

function isDateValue(value) {
  const source = text(value);
  return /^\d{4}[-/]\d{1,2}[-/]\d{1,2}(?:[T\s]|$)/.test(source)
    || /^\d{1,2}[-/]\d{1,2}[-/]\d{4}(?:[T\s]|$)/.test(source);
}

function positionalDateFromRow(row) {
  return rowValues(row).map((value) => text(value)).find(isDateValue) || '';
}

function positionalDateAfterBatch(row) {
  const values = rowValues(row);
  const batchNo = batchFromRow(row);
  const batchIndex = batchNo
    ? values.findIndex((value) => normalizeBatch(value) === normalizeBatch(batchNo))
    : -1;
  return batchIndex < 0
    ? ''
    : text(values.slice(batchIndex + 1).find(isDateValue));
}

function positionalBatchFromRow(row) {
  const values = rowValues(row);
  if (!values.length) return '';
  const productName = pick(row, [
    'prod_descript', 'product_name', 'item_name', 'trade_name', 'name',
    'description', 'prod_descript2', 'TradeName', 'Trade Name',
  ]);
  let productIndex = productName ? values.findIndex((value) => text(value) === productName) : -1;
  if (productIndex < 0) {
    productIndex = values.findIndex((value) => /[^\x00-\x7F]/.test(text(value)));
  }
  const dateIndex = values.findIndex((value, index) => index > productIndex && isDateValue(value));
  if (productIndex < 0 || productIndex >= dateIndex - 1) return '';

  // The source contract places Batch immediately after the product name and
  // before the production date. Keep leading zeroes such as 080 and 081.
  const candidate = text(values[productIndex + 1]);
  if (!candidate || isDateValue(candidate) || /^MF[A-Z0-9-]+$/i.test(candidate)) return '';
  if (/^\d+(?:\.\d+)?$/.test(candidate) && !/^0\d{2,}$/.test(candidate)) return '';
  return candidate;
}

// MF rows expose the production order separately from the finished-product
// batch. Never use prod_order_no as the COA Batch No. fallback.
function batchFromRow(row) {
  return pick(row, [
    'batch_no', 'batchNo', 'BatchNo', 'Batch No.', 'Batch No',
    'batch', 'Batch', 'batch_number', 'batchNumber',
    'lot_no', 'lotNo', 'LotNo', 'Lot No.', 'Lot No', 'lot', 'Lot',
    'production_batch_no', 'productionBatchNo', 'prod_batch_no', 'prodBatchNo',
  ]) || positionalBatchFromRow(row);
}

function itemCodeFromRow(row) {
  return pick(row, ['item_no', 'itemNo', 'code', 'short_dm1_code'])
    || rowValues(row).map(text).find((value) => /^[A-Z][A-Z0-9]*-[A-Z0-9-]+$/i.test(value))
    || '';
}

function explicitProductionDateFromRow(row) {
  return normalizeIsoDate(pick(row, [
    'production_date', 'productionDate',
    'mfg_date', 'manufacture_date',
    'Product Date', 'ProductDate', 'product_date', 'productDate',
    'Prod. Date', 'Prod Date', 'prod_date', 'prodDate',
  ]));
}

function productionDateFromRow(row, fallback = '') {
  const registeringDate = pick(row, [
    'registering_date', 'registeringDate',
    'registiondate', 'registion_date', 'registionDate', 'RegistionDate',
  ]);
  const actualProductionDate = explicitProductionDateFromRow(row);
  const batchProductionDate = positionalDateAfterBatch(row);
  const createdDate = pick(row, ['create_date', 'createDate']);
  let productionDate = normalizeIsoDate(registeringDate || actualProductionDate || batchProductionDate || createdDate || positionalDateFromRow(row) || fallback);
  if (row?.__mfClosed && !registeringDate && !actualProductionDate && !batchProductionDate && !batchFromRow(row) && createdDate && productionDate) {
    productionDate = new Date(Date.parse(`${productionDate}T00:00:00.000Z`) - 24 * 60 * 60 * 1000)
      .toISOString().slice(0, 10);
  }
  // ponytail: LIS production data is modern; widen this if pre-2000 records are imported intentionally.
  return productionDate && Number(productionDate.slice(0, 4)) >= 2000 ? productionDate : '';
}

function bestMfProductionDate(rows, targetDate, requestedBatch = '') {
  const targetTime = targetDate ? Date.parse(`${targetDate}T00:00:00.000Z`) : Number.NaN;
  const normalizedRequestedBatch = normalizeBatch(requestedBatch);
  const candidates = (rows || []).map((row, index) => {
    const productionDate = productionDateFromRow(row);
    const productionTime = productionDate ? Date.parse(`${productionDate}T00:00:00.000Z`) : Number.NaN;
    const batchNo = batchFromRow(row);
    const hasTarget = Number.isFinite(targetTime) && Number.isFinite(productionTime);
    return {
      row,
      index,
      productionDate,
      productionTime,
      exactBatch: Boolean(normalizedRequestedBatch && normalizeBatch(batchNo) === normalizedRequestedBatch),
      dateDistance: hasTarget ? Math.abs(targetTime - productionTime) : -productionTime,
    };
  }).filter((candidate) => candidate.productionDate && Number.isFinite(candidate.productionTime));

  const selectable = candidates.some((candidate) => candidate.row?.__mfClosed)
    ? candidates.filter((candidate) => candidate.row?.__mfClosed)
    : candidates;
  selectable.sort((left, right) => Number(right.exactBatch) - Number(left.exactBatch)
    || left.dateDistance - right.dateDistance
    || right.productionDate.localeCompare(left.productionDate)
    || left.index - right.index);
  return selectable[0] || null;
}

function productionDateForDensityBatch(rows, itemNo, targetDate) {
  const normalizedItemNo = itemCode(itemNo);
  const match = bestMfProductionDate(
    (rows || []).filter((row) => rowMatchesItem(row, normalizedItemNo)), targetDate,
  );
  if (!match) return '';
  return match.productionDate;
}

function suffixDatedLotFromRow(row) {
  const keys = [
    'Lot Description', 'LotDescription', 'lot_description', 'lotDescription',
    'lot_no', 'lotNo', 'LotNo', 'Lot No.', 'Lot No', 'lot', 'Lot',
  ];
  for (const key of keys) {
    const value = text(row?.[key]);
    if (/([0-3]\d)([01]\d)(\d{2})$/.test(value) && lotDate(value)) return value;
  }
  return '';
}

function lotDescriptionFromRow(row) {
  for (const key of ['Lot Description', 'LotDescription', 'lot_description', 'lotDescription']) {
    const value = text(row?.[key]);
    if (/([0-3]\d)([01]\d)(\d{2})$/.test(value) && lotDate(value)) return value;
  }
  return '';
}

function lotDescriptionMatchesBatch(description, batchNo) {
  const lot = text(description).replace(/-[0-3]\d[01]\d\d{2}$/, '');
  const batch = text(batchNo);
  return Boolean(lot && batch && normalizeBatch(lot) === normalizeBatch(batch));
}

function lotFromRow(row) {
  return suffixDatedLotFromRow(row) || pick(row, [
    'Lot Description', 'LotDescription', 'lot_description', 'lotDescription',
    'lot_no', 'lotNo', 'LotNo', 'Lot No.', 'Lot No', 'lot', 'Lot',
    'batch_no', 'batchNo', 'BatchNo', 'Batch No.', 'Batch No',
  ]) || batchFromRow(row);
}

function inventoryLotSnapshot(row) {
  const snapshot = lotSnapshot(lotFromRow(row), productionDateFromRow(row));
  const registeringDate = normalizeIsoDate(pick(row, [
    'registiondate', 'registion_date', 'registionDate', 'RegistionDate',
    'registering_date', 'registeringDate',
  ]));
  return { ...snapshot, productionDate: registeringDate || explicitProductionDateFromRow(row) || snapshot.productionDate };
}

function rowMatchesItem(row, normalizedItemNo) {
  if (!normalizedItemNo) return false;
  const explicit = itemCodeFromRow(row);
  return itemCode(explicit) === normalizedItemNo;
}

function normalizeIsoDate(value) {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime())
      ? ''
      : new Date(value.getTime() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
  }
  const source = text(value);
  const zonedIso = source.match(/^(\d{4})-(\d{2})-(\d{2})T.*(?:Z|[+-]\d{2}:?\d{2})$/i);
  if (zonedIso) {
    const parsed = new Date(source);
    if (!Number.isNaN(parsed.getTime())) {
      // ERP timestamps are UTC instants; labels use Thailand's calendar date (UTC+7).
      return new Date(parsed.getTime() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
    }
  }
  const iso = source.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (iso) return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
  const dmy = source.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (dmy) {
    const year = Number(dmy[3]) >= 2400 ? Number(dmy[3]) - 543 : Number(dmy[3]);
    const month = Number(dmy[2]);
    const day = Number(dmy[1]);
    const parsed = new Date(Date.UTC(year, month - 1, day));
    if (parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
    return '';
  }
  return '';
}

function lotDate(lotNo) {
  const value = text(lotNo);
  const fgDate = value.match(/^(?:[A-Z]{2})?(\d{2})(\d{2})(\d{2})(?:-|$)/i);
  if (fgDate) {
    const year = 2000 + Number(fgDate[1]);
    const month = Number(fgDate[2]);
    const day = Number(fgDate[3]);
    const parsed = new Date(Date.UTC(year, month - 1, day));
    if (parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }
  const labeledDate = value.match(/(?:^|\D)([0-3]\d)([01]\d)(\d{2})$/);
  if (labeledDate) {
    const day = Number(labeledDate[1]);
    const month = Number(labeledDate[2]);
    const year = 2500 + Number(labeledDate[3]) - 543;
    const parsed = new Date(Date.UTC(year, month - 1, day));
    if (parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }
  return '';
}

function isFgLotDescription(lotNo) {
  return /^FG\d{6}(?:-|$)/i.test(text(lotNo));
}

function lotSnapshot(lotNo, fallbackDate = '') {
  const value = text(lotNo);
  const labeledLot = value.match(/^(?:.+)-([^-]+)-[0-3]\d[01]\d\d{2}$/);
  const batchWithDate = value.match(/^(.+)-[0-3]\d[01]\d\d{2}$/);
  return {
    lotNo: value,
    batchNo: labeledLot ? labeledLot[1] : batchWithDate ? batchWithDate[1] : value,
    productionDate: lotDate(value) || normalizeIsoDate(fallbackDate),
  };
}

function densityBatchFamily(value) {
  const batch = text(value).replace(/(?:\s+|-)?P\d+$/i, '');
  return (batch.match(/^(.+)-\d+$/) || [])[1] || '';
}

function densityProductMatches(row, source) {
  const expected = text(source?.sampleSnapshots?.[0]?.commonName || source?.externalCoaRequest?.commonName);
  const actual = text(row?.['Sample name']);
  if (!expected || !actual) return false;
  const tokenKey = (token) => /^\d+(?:\.\d+)?$/.test(token) ? String(Number(token)) : token.toLowerCase();
  const expectedTokens = (expected.match(/[A-Za-z]+|\d+(?:\.\d+)?/g) || [])
    .filter((token) => !/^(?:w|v)$/i.test(token)).map(tokenKey);
  const actualTokens = new Set((actual.match(/[A-Za-z]+|\d+(?:\.\d+)?/g) || []).map(tokenKey));
  return expectedTokens.every((token) => actualTokens.has(token));
}

function densityProductionDate(row) {
  const value = text(row?.['Date & time'] || row?.['Date & time of report']);
  const match = value.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s|$)/);
  if (!match) return '';
  const year = Number(match[3]);
  const month = Number(match[1]);
  const day = Number(match[2]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) return '';
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function latestDensityProductionDate(rows, batchNo) {
  return (rows || []).filter((row) => batchMatches(batchNo, row))
    .map(densityProductionDate).filter(Boolean).sort().at(-1) || '';
}

function findBestDensityBatch(rows, source, seedBatch) {
  const family = densityBatchFamily(seedBatch);
  const normalizedFamily = normalizeBatch(family);
  const seedBatchValue = (text(seedBatch).match(/-([^-]+)$/) || [])[1] || text(seedBatch);
  const seedDigitSignature = seedBatchValue.replace(/\D/g, '').split('').sort().join('');
  const targetDate = normalizeIsoDate(
    source?.externalCoaRequest?.shipmentDate || source?.externalCoaRequest?.saleOrderDate,
  );
  const targetTime = targetDate ? Date.parse(`${targetDate}T00:00:00.000Z`) : Number.NaN;
  const seen = new Set();
  const candidates = [];
  for (const row of rows || []) {
    const batchNo = text(densityBatchForRow(row));
    const productionDate = densityProductionDate(row);
    const sameFamily = normalizedFamily && normalizeBatch(densityBatchFamily(batchNo)) === normalizedFamily;
    if (!batchNo || !productionDate || (!sameFamily && !densityProductMatches(row, source))) continue;
    const key = `${normalizeBatch(batchNo)}|${productionDate}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const parsedBatch = (batchNo.match(/-([^-]+)$/) || [])[1] || batchNo;
    candidates.push({
      batchNo: parsedBatch,
      sourceBatchNo: batchNo,
      productionDate,
      productionTime: Date.parse(`${productionDate}T00:00:00.000Z`),
      digitSignature: parsedBatch.replace(/\D/g, '').split('').sort().join(''),
    });
  }
  candidates.sort((left, right) => {
    const permutationDifference = Number(right.digitSignature === seedDigitSignature)
      - Number(left.digitSignature === seedDigitSignature);
    if (!Number.isFinite(targetTime)) {
      return right.productionTime - left.productionTime || permutationDifference;
    }
    const leftBucket = left.productionTime <= targetTime ? 0 : 1;
    const rightBucket = right.productionTime <= targetTime ? 0 : 1;
    return leftBucket - rightBucket
      || Math.abs(targetTime - left.productionTime) - Math.abs(targetTime - right.productionTime)
      || permutationDifference
      || right.productionTime - left.productionTime;
  });
  if (!candidates[0]) return null;
  const { digitSignature, ...selected } = candidates[0];
  return selected;
}

function commonPrefix(left, right) {
  const a = normalizeBatch(left);
  const b = normalizeBatch(right);
  let index = 0;
  while (index < a.length && index < b.length && a[index] === b[index]) index += 1;
  return index;
}

function batchSimilarity(requested, candidate) {
  const left = normalizeBatch(requested);
  const right = normalizeBatch(candidate);
  if (!left || !right) return 0;
  if (left === right) return 1;
  const prefix = commonPrefix(left, right);
  const prefixRatio = prefix / Math.max(left.length, right.length);
  const leftNumber = Number((left.match(/\d+$/) || [])[0]);
  const rightNumber = Number((right.match(/\d+$/) || [])[0]);
  const numericBonus = Number.isFinite(leftNumber) && Number.isFinite(rightNumber)
    ? Math.max(0, 0.2 - Math.min(Math.abs(leftNumber - rightNumber), 1000) / 5000)
    : 0;
  return Math.min(0.99, prefixRatio * 0.8 + numericBonus);
}

function previousBatchDistance(requested, candidate) {
  const parse = (value) => {
    const match = text(value).toUpperCase().match(/^(.*?)(\d+)\s*$/);
    return match ? { prefix: normalizeBatch(match[1]), number: Number(match[2]) } : null;
  };
  const left = parse(requested);
  const right = parse(candidate);
  // Batch ก่อนหน้าต้องเป็นตระกูลเดียวกัน เช่น 26S-ANF30-024 ก่อน 26S-ANF30-028 ไม่ใช่ 25S-ANF30-026
  // ยอมให้กรอกแค่เลขท้าย (081) หรือพิมพ์ prefix ผิด 1 ตัว (265- แทน 26S-)
  if (!left || !right || !compatibleBatchPrefix(left.prefix, right.prefix) || right.number >= left.number) return null;
  return left.number - right.number;
}

function compatibleBatchPrefix(left, right) {
  if (!left || !right || left === right) return true;
  if (left.length !== right.length) return left.endsWith(right) || right.endsWith(left);
  let diff = 0;
  for (let index = 0; index < left.length; index += 1) if (left[index] !== right[index]) diff += 1;
  return diff <= 1 && left[0] === right[0] && left[1] === right[1];
}

function translatePhysicalValue(value) {
  const source = text(value).replace(/^สี/, '');
  if (PHYSICAL_ENGLISH[source]) return PHYSICAL_ENGLISH[source];
  if (/^[\x20-\x7E]+$/.test(source)) return source;
  // ข้อความรวม "<ลักษณะ>สี<สี>" เช่น ของเหลวใสสีฟ้า -> Light blue clear liquid
  const [form, color] = source.split('สี');
  const formEn = PHYSICAL_ENGLISH[text(form)];
  const colorEn = PHYSICAL_ENGLISH[text(color)];
  if (formEn && colorEn) return `${colorEn} ${formEn.charAt(0).toLowerCase()}${formEn.slice(1)}`;
  return '';
}

function physicalFromQc(result) {
  const rows = Array.isArray(result?.entries) && result.entries.length ? result.entries : [result?.values || {}];
  const values = [];
  for (const row of rows) {
    for (const key of ['ลักษณะ', 'สี', 'appearance', 'color']) {
      const value = text(row?.[key]);
      if (value) values.push(value);
    }
  }
  const unique = [...new Set(values)];
  const sources = unique.map((value) => value.replace(/^สี/, ''));
  if (sources.includes('ผงละเอียด') && sources.includes('ขาวนวล')) {
    return { raw: unique.join(' '), english: 'Off white powder', complete: true };
  }
  const english = unique.map(translatePhysicalValue).filter(Boolean);
  return {
    raw: unique.join(' '),
    english: english.join(', '),
    complete: unique.length > 0 && english.length === unique.length,
  };
}

function aiValuesFromRow(row) {
  const values = [];
  for (const [key, value] of Object.entries(row || {})) {
    if (isAiContentTestItem(key) && text(value)) {
      values.push({ key, value });
    }
  }
  const specific = values.filter((entry) => normalizeText(entry.key).includes('::'));
  return (specific.length ? specific : values.slice(0, 1)).map((entry) => {
    const raw = text(entry.value);
    const numericText = raw.replace(/,/g, '').match(/[-+]?(?:\d+(?:\.\d+)?|\.\d+)/)?.[0] || '';
    const numeric = Number(numericText);
    return {
      key: entry.key,
      raw,
      numeric: Number.isFinite(numeric) ? numeric : null,
      decimals: numericText.includes('.') ? numericText.split('.')[1].length : 0,
    };
  });
}

function aiFromQcResults(qcResults, commonName) {
  const values = [];
  for (const result of qcResults || []) {
    const rows = Array.isArray(result?.entries) && result.entries.length
      ? result.entries
      : [result?.values || {}];
    for (const row of rows) {
      values.push(...aiValuesFromRow(row));
    }
  }
  if (!values.length) return null;
  const groups = new Map();
  for (const value of values) {
    const key = normalizeText(value.key);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(value);
  }
  const formatted = [...groups.values()].map((group) => {
    const numericValues = group.filter((entry) => entry.numeric !== null);
    if (numericValues.length <= 1) {
      const selected = numericValues[0] || group[0];
      return selected.raw.includes('%') ? selected.raw : `${selected.raw}%`;
    }
    const average = numericValues.reduce((sum, entry) => sum + entry.numeric, 0) / numericValues.length;
    const maxDecimals = Math.max(...numericValues.map((entry) => entry.decimals));
    const precision = Math.min(10, maxDecimals + Math.ceil(Math.log10(numericValues.length)));
    return `${average.toFixed(precision).replace(/(\.\d*?[1-9])0+$|\.0+$/, '$1')}%`;
  });
  return {
    result: formatted.join(' + '),
    key: [...groups.keys()].join(' + '),
    valueCount: values.length,
  };
}

// %AI ตรวจหลายวัน: ใช้เฉพาะวันวิเคราะห์ล่าสุด (วันเดียวกันค่อยเฉลี่ย) ผลอื่นที่ไม่ใช่ %AI ไม่ถูกตัด
function latestAnalysisDayResults(results, commonName) {
  const day = (result) => normalizeIsoDate(result?.updatedAt || result?.enteredAt);
  const aiDays = results.filter((result) => aiFromQcResults([result], commonName)).map(day).filter(Boolean);
  if (aiDays.length < 2) return results;
  const latest = aiDays.sort().at(-1);
  return results.filter((result) => !aiFromQcResults([result], commonName) || day(result) === latest);
}

function densityReadingsFromQc(result) {
  const rows = Array.isArray(result?.entries) && result.entries.length ? result.entries : [result?.values || {}];
  const readings = [];
  for (const row of rows) {
    for (const [key, value] of Object.entries(row || {})) {
      if (/(?:density|ถพ)/i.test(key) && !/source|note/i.test(key) && text(value)) {
        const reading = densityReading(value);
        if (reading) readings.push(reading);
      }
    }
  }
  return readings;
}

function waxBlockWeightFromQc(results) {
  for (const result of results || []) {
    if (!/ชั่ง\s*น้ำหนักยาหนู|wax\s*block/i.test(text(result?.parameterName))) continue;
    const rows = Array.isArray(result?.entries) && result.entries.length ? result.entries : [result?.values || {}];
    for (const row of rows) {
      const value = Object.entries(row || {}).find(([key, entry]) => /น้ำหนัก|weight/i.test(key) && text(entry));
      if (value) return text(value[1]).replace(/\s*(?:g|gm|กรัม)\s*$/i, '');
    }
  }
  return '';
}

function findBestLabItem(petitions, sample) {
  const commonName = normalizeProductIdentity(sample?.commonName);
  const batchNo = text(sample?.batchNo || sample?.lotNo);
  const tradeName = normalizeText(sample?.sampleName);
  const candidates = [];
  for (const petition of petitions || []) {
    if (isExcludedResultSubmitter(petition?.submittedBy?.name)) continue;
    for (const item of petition.items || []) {
      const itemCommonName = normalizeProductIdentity(item.commonName);
      if (!commonName || itemCommonName !== commonName) continue;
      const candidateBatch = item.batchNo || item.lotNo;
      const batchScore = lisBatchMatches(batchNo, candidateBatch) ? 1 : batchSimilarity(batchNo, candidateBatch);
      const previousDistance = previousBatchDistance(batchNo, candidateBatch);
      const tradeScore = tradeName && normalizeText(item.sampleName) === tradeName ? 0.15 : 0;
      const approvedScore = petition.labApprovedAt ? 0.1 : 0;
      candidates.push({
        petition,
        item,
        batchScore,
        previousDistance,
        score: batchScore * 0.75 + tradeScore + approvedScore,
        matchKind: batchScore === 1 ? 'exact' : previousDistance !== null ? 'previous' : batchScore >= 0.45 ? 'close' : 'none',
      });
    }
  }
  const matchRank = { exact: 3, previous: 2, close: 1, none: 0 };
  candidates.sort((left, right) => matchRank[right.matchKind] - matchRank[left.matchKind]
    || (left.previousDistance ?? Number.POSITIVE_INFINITY) - (right.previousDistance ?? Number.POSITIVE_INFINITY)
    || right.score - left.score
    || String(right.petition.updatedAt || '').localeCompare(String(left.petition.updatedAt || '')));
  return { best: candidates.find((candidate) => ['exact', 'previous'].includes(candidate.matchKind)) || null, candidates };
}

function isAfterDryingLabItem(item) {
  const source = [item?.sampleName, item?.note, item?.testItems].map(text).join(' ');
  return /(?:ยา\s*)?หลัง\s*อบ|after[\s-]*dry(?:ing)?|post[\s-]*dry/i.test(source);
}

function findLatestAiLabItems(petitions, sample) {
  const commonName = normalizeProductIdentity(sample?.commonName);
  const batchNo = text(sample?.batchNo || sample?.lotNo);
  const sampleName = normalizeText(sample?.sampleName);
  if (!commonName) return { best: null, candidates: [] };
  const candidates = [];
  for (const petition of petitions || []) {
    if (petition?.status === 'rejected' || (!petition?.labApprovedAt && !petition?.approvedAt) || isExcludedResultSubmitter(petition?.submittedBy?.name)) continue;
    const eligibleItems = (petition.items || []).filter((item) => (
      normalizeProductIdentity(item.commonName) === commonName
      && !isAfterDryingLabItem(item)
    ));
    const itemGroups = new Map();
    for (const item of eligibleItems) {
      const normalizedSampleName = normalizeText(item.sampleName);
      const key = normalizedSampleName || `seq:${Number(item.seq)}`;
      if (!itemGroups.has(key)) itemGroups.set(key, []);
      itemGroups.get(key).push(item);
    }
    for (const items of itemGroups.values()) {
      const exactItems = batchNo
        ? items.filter((item) => lisBatchMatches(batchNo, item.batchNo || item.lotNo))
        : [];
      const exactItem = exactItems[0] || null;
      const previousGroups = new Map();
      for (const item of items) {
        const distance = previousBatchDistance(batchNo, item.batchNo || item.lotNo);
        if (distance === null) continue;
        if (!previousGroups.has(distance)) previousGroups.set(distance, []);
        previousGroups.get(distance).push(item);
      }
      const sameSample = Boolean(sampleName && items.some((item) => normalizeText(item.sampleName) === sampleName));
      const referenceAt = petition?.approvedAt || petition?.labApprovedAt || petition?.updatedAt || petition?.createdAt;
      const candidateGroups = [
        exactItems.length && { items: exactItems, matchKind: 'exact', distance: null },
        ...[...previousGroups.entries()].map(([distance, previousItems]) => ({
          items: previousItems, matchKind: 'previous', distance,
        })),
        !exactItems.length && !previousGroups.size && { items, matchKind: sameSample ? 'sample' : 'commonName', distance: null },
      ].filter(Boolean);
      for (const group of candidateGroups) {
        const item = group.items[0];
        candidates.push({
          petition,
          item,
          items: group.items,
          batchScore: group.matchKind === 'exact' ? 1 : 0,
          batchKey: normalizeBatch(item?.batchNo || item?.lotNo),
          previousDistance: group.distance,
          matchKind: group.matchKind,
          approvedTime: Date.parse(referenceAt) || 0,
          updatedTime: Date.parse(petition.updatedAt) || 0,
        });
      }
    }
  }
  const matchRank = { exact: 3, previous: 2, sample: 1, commonName: 0 };
  candidates.sort((left, right) => (
    matchRank[right.matchKind] - matchRank[left.matchKind]
    || (left.previousDistance ?? Number.POSITIVE_INFINITY) - (right.previousDistance ?? Number.POSITIVE_INFINITY)
    || right.approvedTime - left.approvedTime
    || right.updatedTime - left.updatedTime
  ));
  return { best: candidates[0] || null, candidates };
}

function labRequestBatch(labRequests, petition, item) {
  const petitionId = String(petition?._id || '');
  const itemSeq = Number(item?.seq);
  return text((labRequests || []).find((request) => (
    String(request?.petitionId || '') === petitionId && Number(request?.sampleSeq) === itemSeq
  ))?.batchNo);
}

function findBestRequestItem(petitions, source, labRequests = []) {
  const sourceItemNo = itemCode(source?.externalCoaRequest?.itemNo || source?.sampleSnapshots?.[0]?.sampleId);
  const sourceCommonNameValue = text(source?.sampleSnapshots?.[0]?.commonName);
  const sourceCommonName = normalizeText(sourceCommonNameValue);
  const sourceSampleName = normalizeText(source?.sampleSnapshots?.[0]?.sampleName);
  if (!sourceItemNo && !sourceCommonName && !sourceSampleName) return null;
  const targetDate = normalizeIsoDate(
    source?.externalCoaRequest?.shipmentDate || source?.externalCoaRequest?.saleOrderDate,
  );
  const targetTime = targetDate ? Date.parse(`${targetDate}T00:00:00.000Z`) : Number.NaN;
  const candidates = [];

  for (const petition of petitions || []) {
    for (const item of petition.items || []) {
      const itemNoMatch = Boolean(sourceItemNo) && itemCode(item.itemNo) === sourceItemNo;
      const commonNameMatch = Boolean(sourceCommonName) && (
        normalizeText(item.commonName) === sourceCommonName
        || legacyProductMatchScore(sourceCommonNameValue, item.commonName) >= 0.75
      );
      const nameMatch = commonNameMatch && Boolean(sourceSampleName)
        && normalizeText(item.sampleName) === sourceSampleName;
      if (!itemNoMatch && !commonNameMatch) continue;
      const batchNo = text(item.batchNo || item.lotNo || labRequestBatch(labRequests, petition, item));
      if (!batchNo) continue;
      const productionDate = normalizeIsoDate(item.productionDate)
        || lotSnapshot(item.lotNo).productionDate;
      const productionTime = productionDate ? Date.parse(`${productionDate}T00:00:00.000Z`) : Number.NaN;
      const hasTargetAndProduction = Number.isFinite(targetTime) && Number.isFinite(productionTime);
      candidates.push({
        petition,
        item: { ...(item.batchNo || item.lotNo ? item : { ...item, batchNo }), productionDate },
        identityTier: itemNoMatch ? 3 : nameMatch ? 2 : 1,
        identityScore: Number(Boolean(sourceCommonName) && normalizeText(item.commonName) === sourceCommonName) * 2
          + Number(Boolean(sourceSampleName) && normalizeText(item.sampleName) === sourceSampleName),
        dateDistance: hasTargetAndProduction
          ? Math.abs(targetTime - productionTime)
          : (Number.isFinite(productionTime) ? -productionTime : Number.POSITIVE_INFINITY),
      });
    }
  }

  const exactItemCandidates = sourceItemNo
    ? candidates.filter((candidate) => candidate.identityTier === 3)
    : [];
  const eligibleCandidates = exactItemCandidates.length || !source?.allowCommonNameBatchFallback
    ? exactItemCandidates
    : candidates;
  eligibleCandidates.sort((left, right) => right.identityTier - left.identityTier
    || right.identityScore - left.identityScore
    || left.dateDistance - right.dateDistance
    || String(right.petition.updatedAt || '').localeCompare(String(left.petition.updatedAt || '')));
  const best = eligibleCandidates[0];
  if (!best) return null;
  const bestProductionDate = normalizeIsoDate(best.item.productionDate)
    || lotSnapshot(best.item.lotNo).productionDate;
  const items = eligibleCandidates
    .filter((candidate) => candidate.petition === best.petition
      && candidate.identityTier === best.identityTier
      && candidate.identityScore === best.identityScore
      && (normalizeIsoDate(candidate.item.productionDate)
        || lotSnapshot(candidate.item.lotNo).productionDate) === bestProductionDate)
    .map((candidate) => candidate.item)
    .filter((item, index, rows) => rows.findIndex((row) => text(row.batchNo || row.lotNo) === text(item.batchNo || item.lotNo)) === index);
  return { ...best, items };
}

function findBestCoaHistorySample(coas, source) {
  const sourceSample = source?.sampleSnapshots?.[0] || {};
  const sourceSaleOrderNo = text(source?.externalCoaRequest?.saleOrderNo).toUpperCase();
  const sourceLine = Number(source?.externalCoaRequest?.line || sourceSample.itemSeq);
  const sourceItemNo = itemCode(source?.externalCoaRequest?.itemNo || sourceSample.sampleId);
  const sourceSampleName = normalizeText(sourceSample.sampleName);
  const sourceCommonNameValue = text(sourceSample.commonName);
  const sourceCommonName = normalizeText(sourceCommonNameValue);
  const targetDate = normalizeIsoDate(
    source?.externalCoaRequest?.shipmentDate || source?.externalCoaRequest?.saleOrderDate,
  );
  const targetTime = targetDate ? Date.parse(`${targetDate}T00:00:00.000Z`) : Number.NaN;
  const candidates = [];

  for (const coa of coas || []) {
    for (const sample of coa.sampleSnapshots || []) {
      const batchNo = text(sample.batchNo || sample.lotNo);
      if (!batchNo) continue;
      const saleOrderMatch = Boolean(sourceSaleOrderNo)
        && text(coa?.externalCoaRequest?.saleOrderNo).toUpperCase() === sourceSaleOrderNo
        && (!Number.isFinite(sourceLine) || Number(sample.itemSeq) === sourceLine);
      const itemNoMatch = Boolean(sourceItemNo) && itemCode(sample.sampleId) === sourceItemNo;
      const nameMatch = Boolean(sourceSampleName && sourceCommonName)
        && normalizeText(sample.sampleName) === sourceSampleName
        && (normalizeText(sample.commonName) === sourceCommonName
          || legacyProductMatchScore(sourceCommonNameValue, sample.commonName) >= 0.75);
      if (!saleOrderMatch && !itemNoMatch && !nameMatch) continue;
      const productionDate = normalizeIsoDate(sample.productionDate)
        || lotSnapshot(sample.lotNo || sample.batchNo).productionDate;
      const productionTime = productionDate ? Date.parse(`${productionDate}T00:00:00.000Z`) : Number.NaN;
      const hasDates = Number.isFinite(targetTime) && Number.isFinite(productionTime);
      candidates.push({
        coa,
        sample,
        identityTier: saleOrderMatch ? 3 : itemNoMatch ? 2 : 1,
        dateDistance: hasDates ? Math.abs(targetTime - productionTime) : Number.POSITIVE_INFINITY,
      });
    }
  }

  const eligibleCandidates = sourceItemNo
    ? candidates.filter((candidate) => candidate.identityTier >= 2)
    : candidates;
  eligibleCandidates.sort((left, right) => right.identityTier - left.identityTier
    || left.dateDistance - right.dateDistance
    || String(right.coa.updatedAt || '').localeCompare(String(left.coa.updatedAt || '')));
  return eligibleCandidates[0] || null;
}

function cleanLegacyBatch(value) {
  return text(value).replace(/(?:\s+|-)P\d+$/i, '').trim();
}

function legacyIdentityText(value) {
  return text(value).toUpperCase()
    .replace(/\bAZOZYSTROBIN\b/g, 'AZOXYSTROBIN')
    .replace(/\bTRIFLOXYSTRONIN\b/g, 'TRIFLOXYSTROBIN')
    .replace(/\bBENSOATE\b/g, 'BENZOATE')
    .replace(/\bANILOPHOS\b/g, 'ANILOFOS')
    .replace(/\bHYDROCHLORIDE\b/g, 'HCL')
    .replace(/\bFOSETHYL\b/g, 'FOSETYL')
    .replace(/\bPROFENOPHOS\b/g, 'PROFENOFOS')
    .replace(/\bPACLOBUTRAZOLE\b/g, 'PACLOBUTRAZOL')
    .replace(/\bBISPYRIBAC[\s-]+SODIUM\b/g, 'BISPYRIBAC')
    .replace(/2\s*,?\s*4\s*[- ]?D\s*[- ]?(?:BUTYL|B\.?E\.?)(?=\s|\d|%|$)/g, '24D BE')
    .replace(/W\s*\/\s*V/g, 'WV')
    .replace(/W\s*\/\s*W/g, 'WW');
}

function legacyIdentity(value) {
  const normalized = legacyIdentityText(value);
  const strengthValues = [
    ...[...normalized.matchAll(/(\d+(?:\.\d+)?)\s*%/g)].map((match) => Number(match[1])),
    ...[...normalized.matchAll(/(\d+(?:\.\d+)?)\s*(?=\+)/g)].map((match) => Number(match[1])),
  ].filter(Number.isFinite).sort((left, right) => left - right);
  const withoutStrengths = normalized
    .replace(/\d+(?:\.\d+)?\s*%/g, ' ')
    .replace(/\d+(?:\.\d+)?\s*(?=\+)/g, ' ');
  const tokens = [...new Set((withoutStrengths.match(/[A-Z0-9]+/g) || [])
    .filter((token) => /[A-Z]/.test(token) && !LEGACY_IGNORED_TOKENS.has(token)))];
  const formulation = (normalized.match(/\b(EC|SC|SL|WG|WP|GR|SP|ME|EW|ZC)\b/) || [])[1] || '';
  return { tokens, strengthValues, formulation };
}

function sameNumberList(left, right) {
  return left.length === right.length && left.every((value, index) => Math.abs(value - right[index]) < 0.000001);
}

function legacyProductMatchScore(commonName, legacySampleName) {
  const source = legacyIdentity(commonName);
  const candidate = legacyIdentity(legacySampleName);
  if (!source.tokens.length || !candidate.tokens.length) return 0;
  if (!source.tokens.every((token) => candidate.tokens.includes(token))) return 0;
  if (source.strengthValues.length && !sameNumberList(source.strengthValues, candidate.strengthValues)) return 0;
  if (source.formulation && candidate.formulation && source.formulation !== candidate.formulation) return 0;

  const tokenPrecision = source.tokens.length / candidate.tokens.length;
  const strengthScore = source.strengthValues.length ? 0.12 : 0.04;
  const formulationScore = source.formulation ? 0.08 : 0.03;
  return Math.min(1, 0.62 + tokenPrecision * 0.18 + strengthScore + formulationScore);
}

function legacyRowMatchesTests(row, commonName) {
  const sourceTokens = legacyIdentity(commonName).tokens;
  const testTokenGroups = (row?.tests || [])
    .filter((test) => !/(?:density|appearance)/i.test(text(test?.test_name)))
    .map((test) => legacyIdentity(test?.test_name).tokens)
    .filter((tokens) => tokens.length);
  return !testTokenGroups.length || testTokenGroups.every((tokens) => (
    tokens.some((token) => sourceTokens.includes(token))
  ));
}

function legacyBatchMatches(left, right) {
  const source = normalizeBatch(cleanLegacyBatch(left));
  const candidate = normalizeBatch(cleanLegacyBatch(right));
  if (!source || !candidate) return false;
  return source === candidate
    || (source.length >= 3 && candidate.endsWith(source))
    || (candidate.length >= 3 && source.endsWith(candidate));
}

function legacyPackingScore(packingSize, formulation) {
  const packing = text(packingSize).toUpperCase();
  if (!packing || !formulation) return 0;
  const dry = /(?:^|\s)(?:KG|G)(?:\s|$)/.test(packing);
  const liquid = /(?:^|\s)(?:L|ML|CC)(?:\s|$)/.test(packing);
  if (dry && GR_WP_SP_FORMULATIONS.has(formulation)) return 1;
  if (liquid && ['EC', 'SC', 'SL', 'ME', 'EW', 'ZC'].includes(formulation)) return 1;
  return 0;
}

function legacyQualifierScore(source, batchNo) {
  const commonName = text(source?.sampleSnapshots?.[0]?.commonName).toUpperCase();
  const itemNo = itemCode(source?.externalCoaRequest?.itemNo || source?.sampleSnapshots?.[0]?.sampleId);
  const batch = text(batchNo).toUpperCase();
  if ((commonName.includes('LIVE STOCK') || itemNo.startsWith('FLS-')) && /(?:^|-)LS(?:-|$)/.test(batch)) return 1;
  if ((commonName.includes('PUBLIC HEALTH') || /^FC?PH-/.test(itemNo)) && batch.includes('GMP')) return 1;
  if (commonName.includes('BIO') && /(?:^|-)B(?:-|$)/.test(batch)) return 1;
  return 0;
}

function legacyTestConformanceBucket(row) {
  let parsedAny = false;
  for (const test of row?.tests || []) {
    const result = Number((text(test?.result).replace(/,/g, '').match(/-?\d+(?:\.\d+)?/) || [])[0]);
    if (!Number.isFinite(result)) continue;
    const criteria = text(test?.criteria).replace(/,/g, '');
    const range = criteria.match(/(-?\d+(?:\.\d+)?)\s*[-–]\s*(-?\d+(?:\.\d+)?)/);
    if (range) {
      parsedAny = true;
      if (result < Number(range[1]) || result > Number(range[2])) return 1;
      continue;
    }
    const minimum = criteria.match(/(?:>=|≥)\s*(-?\d+(?:\.\d+)?)/);
    if (minimum) {
      parsedAny = true;
      if (result < Number(minimum[1])) return 1;
    }
  }
  return parsedAny ? 0 : 2;
}

function findBestLegacyLabResult(rows, source, sample = {}, options = {}) {
  const commonName = text(sample.commonName || source?.sampleSnapshots?.[0]?.commonName);
  const requestedBatch = text(sample.batchNo || sample.lotNo);
  const targetDate = normalizeIsoDate(
    source?.externalCoaRequest?.shipmentDate || source?.externalCoaRequest?.saleOrderDate,
  );
  const targetTime = targetDate ? Date.parse(`${targetDate}T00:00:00.000Z`) : Number.NaN;
  let candidates = (rows || []).filter((row) => (
    !isExcludedResultSubmitter(row?.customer_name) && !isAfterDryingLegacyResult(row)
  )).map((row) => {
    const score = legacyProductMatchScore(commonName, row?.sample_name);
    const productionDate = normalizeIsoDate(row?.production_date);
    const productionTime = productionDate ? Date.parse(`${productionDate}T00:00:00.000Z`) : Number.NaN;
    const hasDates = Number.isFinite(targetTime) && Number.isFinite(productionTime);
    const batchNo = cleanLegacyBatch(row?.batch_no);
    return {
      row,
      batchNo,
      productionDate,
      analysisDate: normalizeIsoDate(row?.test_date || row?.report_date),
      score,
      batchMatch: legacyBatchMatches(requestedBatch, batchNo),
      previousDistance: previousBatchDistance(requestedBatch, batchNo),
      packingScore: legacyPackingScore(source?.externalCoaRequest?.packingSize, legacyIdentity(row?.sample_name).formulation),
      qualifierScore: legacyQualifierScore(source, batchNo),
      conformanceBucket: legacyTestConformanceBucket(row),
      dateBucket: hasDates ? (productionTime <= targetTime ? 0 : 1) : 2,
      dateDistance: hasDates ? Math.abs(targetTime - productionTime) : Number.POSITIVE_INFINITY,
    };
  }).filter((candidate) => (
    candidate.batchNo && candidate.productionDate && candidate.score >= 0.75
      && legacyRowMatchesTests(candidate.row, commonName)
  ));
  if (options.requireAi) {
    candidates = candidates.filter((candidate) => resultRowsFromLegacyLab(candidate.row, commonName).rows
      .some((row) => isAiContentTestItem(row.testItem) && text(row.result) && text(row.result) !== '-'));
  }

  if (requestedBatch) {
    const exact = candidates.filter((candidate) => candidate.batchMatch);
    if (exact.length) candidates = exact;
    else if (options.allowPreviousBatch) {
      const distance = Math.min(...candidates
        .map((candidate) => candidate.previousDistance)
        .filter((value) => value !== null));
      candidates = Number.isFinite(distance)
        ? candidates.filter((candidate) => candidate.previousDistance === distance)
        : [];
    } else candidates = [];
  }
  candidates.sort((left, right) => right.score - left.score
    || right.packingScore - left.packingScore
    || right.qualifierScore - left.qualifierScore
    || left.conformanceBucket - right.conformanceBucket
    || left.dateBucket - right.dateBucket
    || left.dateDistance - right.dateDistance
    || right.analysisDate.localeCompare(left.analysisDate));
  const best = candidates[0];
  if (!best) return null;
  const bestBatch = normalizeBatch(best.batchNo);
  return {
    ...best,
    matchKind: requestedBatch
      ? (best.batchMatch ? 'exactBatch' : 'previousBatch')
      : 'productHistory',
    candidates: candidates.slice(0, 10),
    matchingRows: candidates
      .filter((candidate) => normalizeBatch(candidate.batchNo) === bestBatch)
      .map((candidate) => candidate.row),
  };
}

function densityValueFromLegacyTest(result) {
  return text(result).replace(/\s*g\s*\/\s*cm(?:ยณ|³|3).*$/i, '').trim();
}

function densityReading(value) {
  const raw = densityValueFromLegacyTest(value).replace(/,/g, '');
  const numeric = Number(raw);
  return raw && Number.isFinite(numeric) ? { raw, numeric } : null;
}

function averagedDensity(readings) {
  if (!readings.length) return '';
  if (readings.length === 1) return readings[0].raw;
  return (readings.reduce((sum, reading) => sum + reading.numeric, 0) / readings.length).toFixed(3);
}

function resultRowsFromLegacyLab(row, commonName) {
  if (!row) return { rows: [], density: '', analysisDate: '' };
  const tests = Array.isArray(row.tests) ? row.tests : [];
  const densityTest = tests.find((test) => /density/i.test(text(test?.test_name)));
  const activeTests = tests.filter((test) => !/(?:density|appearance)/i.test(text(test?.test_name)));
  const joinActive = (key) => activeTests.map((test) => {
    const value = text(test?.[key]);
    if (!value) return '';
    return activeTests.length > 1 ? `${text(test?.test_name)}: ${value}` : value;
  }).filter(Boolean).join(' / ');
  const density = densityValueFromLegacyTest(densityTest?.result) || '-';
  const analysisDate = normalizeIsoDate(row.test_date || row.report_date);
  const rows = [
    {
      testItem: 'Appearance', criteria: translatePhysicalValue(row.sample_condition) || text(row.sample_condition) || '-', result: 'Conform', method: 'Visual', unit: '',
    },
    {
      testItem: '%AI content',
      criteria: resolveAiToleranceCriteria(commonName, joinActive('criteria')) || '-',
      result: joinActive('result') || '-',
      method: joinActive('method'),
      unit: '%',
    },
    {
      testItem: 'Density at 30°C (g/cm³)', criteria: '-', result: density, unit: 'g/cm³', method: densityTest?.method || 'DMA 501',
    },
    {
      testItem: 'Date of analysis', criteria: '-', result: analysisDate || '-', unit: '', method: '',
    },
  ];
  return { rows, density, analysisDate };
}

function legacyResultValue(result) {
  const raw = text(result);
  const match = raw.match(/[-+]?(?:\d[\d,]*(?:\.\d+)?|\.\d+)/);
  if (!match) return { raw, numeric: null, decimals: 0, suffix: '' };
  const numericText = match[0].replace(/,/g, '');
  const numeric = Number(numericText);
  return {
    raw,
    numeric: Number.isFinite(numeric) ? numeric : null,
    decimals: numericText.includes('.') ? numericText.split('.')[1].length : 0,
    suffix: raw.slice((match.index || 0) + match[0].length).trim(),
  };
}

function averagedLegacyResult(entries) {
  if (!entries.length) return '';
  if (entries.length === 1 || entries.some((entry) => entry.numeric === null)) return entries[0].raw;
  const average = entries.reduce((sum, entry) => sum + entry.numeric, 0) / entries.length;
  const formatted = (Math.round(average * 100 + 1e-9) / 100).toFixed(2);
  const suffix = entries.map((entry) => entry.suffix).find(Boolean) || '%';
  return `${formatted}${suffix ? ` ${suffix}` : ''}`;
}

function resultRowsFromLegacyLabs(rows, commonName) {
  const allEligible = (rows || []).filter((row) => (
    !isExcludedResultSubmitter(row?.customer_name) && !isAfterDryingLegacyResult(row)
  ));
  // ตรวจหลายวัน: ใช้วันวิเคราะห์ล่าสุด วันเดียวกันค่อยเฉลี่ย
  const legacyDay = (row) => normalizeIsoDate(row?.test_date || row?.report_date);
  const latestDay = allEligible.map(legacyDay).filter(Boolean).sort().at(-1);
  const eligibleRows = latestDay ? allEligible.filter((row) => legacyDay(row) === latestDay) : allEligible;
  const testGroups = new Map();
  const densityReadings = [];
  for (const row of eligibleRows) {
    for (const test of row?.tests || []) {
      const testName = text(test?.test_name);
      if (!testName) continue;
      if (/density/i.test(testName)) {
        const reading = densityReading(test?.result);
        if (reading) densityReadings.push(reading);
        continue;
      }
      if (/appearance/i.test(testName)) continue;
      const key = normalizeText(testName);
      if (!testGroups.has(key)) testGroups.set(key, []);
      testGroups.get(key).push({ test, value: legacyResultValue(test?.result) });
    }
  }
  const density = averagedDensity(densityReadings);
  const analysisDate = eligibleRows
    .map((row) => normalizeIsoDate(row?.test_date || row?.report_date))
    .filter(Boolean)
    .sort()
    .at(-1) || '';
  if (!testGroups.size) return { rows: [], ai: null, density, analysisDate, sourceRows: eligibleRows };

  const groups = [...testGroups.values()];
  const joinGroups = (selector) => groups.map((entries) => {
    const value = selector(entries);
    if (!value) return '';
    return groups.length > 1 ? `${text(entries[0].test?.test_name)}: ${value}` : value;
  }).filter(Boolean).join(' / ');
  const result = groups
    .map((entries) => averagedLegacyResult(entries.map((entry) => entry.value)))
    .filter(Boolean)
    .join(' + ');
  const criteria = joinGroups((entries) => text(entries.find((entry) => text(entry.test?.criteria))?.test?.criteria));
  const method = joinGroups((entries) => text(entries.find((entry) => text(entry.test?.method))?.test?.method));
  const valueCount = groups.reduce((sum, entries) => sum + entries.length, 0);
  const ai = { result, key: 'legacyLab', valueCount };
  const aiRow = {
    testItem: '%AI content',
    criteria: resolveAiToleranceCriteria(commonName, criteria) || '-',
    result,
    method,
    unit: '%',
  };
  return { rows: [aiRow], ai, density, analysisDate, sourceRows: eligibleRows };
}

function resultRowKind(row) {
  if (/^appearance$/i.test(text(row?.testItem))) return 'appearance';
  if (isAiContentTestItem(row?.testItem)) return 'ai';
  if (/density/i.test(text(row?.testItem))) return 'density';
  if (/date\s*of\s*analysis/i.test(text(row?.testItem))) return 'analysisDate';
  return normalizeText(row?.testItem);
}

function mergeResultRows(primaryRows, fallbackRows) {
  const rows = [...(primaryRows || [])];
  for (const row of fallbackRows || []) {
    const kind = resultRowKind(row);
    const existing = rows.find((candidate) => resultRowKind(candidate) === kind);
    if (!existing) {
      rows.push(row);
      continue;
    }
    for (const field of ['criteria', 'result', 'method', 'unit']) {
      if ((!text(existing[field]) || text(existing[field]) === '-') && text(row[field])) {
        existing[field] = row[field];
      }
    }
  }
  return rows;
}

function sampleFromSources(source, stockRows, mfRows, petitionItem = null) {
  const strictLotDescriptionDate = source?.strictLotDescriptionDate === true;
  const itemNo = text(source?.externalCoaRequest?.itemNo || source?.sampleSnapshots?.[0]?.sampleId);
  const commonName = text(source?.sampleSnapshots?.[0]?.commonName);
  const normalizedItemNo = itemCode(itemNo);
  const normalizedPetitionItemNo = itemCode(petitionItem?.itemNo);
  const productRows = stockRows.filter((row) => (
    rowMatchesItem(row, normalizedItemNo)
    || rowMatchesItem(row, normalizedPetitionItemNo)
  ));
  const commonRows = stockRows.filter((row) => !normalizedItemNo && normalizeText(row.common_name || row.commonName) === normalizeText(commonName));
  const stockCandidates = [...productRows, ...commonRows]
    .filter((row) => Number(row.stock_qty_base ?? row.stock_qty ?? row.quantity ?? row.qty ?? 0) > 0)
    .filter((row) => lotFromRow(row))
    .sort((left, right) => {
      const rightLot = lotFromRow(right);
      const leftLot = lotFromRow(left);
      const rightDate = inventoryLotSnapshot(right).productionDate;
      const leftDate = inventoryLotSnapshot(left).productionDate;
      return rightDate.localeCompare(leftDate)
        || productionDateFromRow(right).localeCompare(productionDateFromRow(left))
        || Number(right.stock_qty_base || right.stock_qty || 0) - Number(left.stock_qty_base || left.stock_qty || 0);
    });
  const matchingMfRows = mfRows.filter((row) => {
    return normalizedItemNo
      ? rowMatchesItem(row, normalizedItemNo)
      : normalizeText(row.common_name || row.commonName) === normalizeText(commonName);
  });
  const sourceSample = source?.sampleSnapshots?.[0] || {};
  const erpRequestLot = text(sourceSample.lotNo);
  const requestedBatch = text(sourceSample.batchNo || petitionItem?.batchNo);
  const requestedLot = text(erpRequestLot || petitionItem?.lotNo);
  const sourceBatch = requestedBatch || requestedLot;
  const requestedFgDate = isFgLotDescription(sourceBatch) ? lotDate(sourceBatch) : '';
  const targetDate = normalizeIsoDate(
    source?.externalCoaRequest?.shipmentDate || source?.externalCoaRequest?.saleOrderDate,
  );
  const mfDateMatch = bestMfProductionDate(matchingMfRows, targetDate, requestedBatch);
  const mfBatchRows = matchingMfRows.filter((row) => batchFromRow(row));
  const mf = mfBatchRows.find((row) => (
    requestedBatch && normalizeBatch(batchFromRow(row)) === normalizeBatch(requestedBatch)
  )) || mfBatchRows[0];
  const erpRequestProductionDate = normalizeIsoDate(sourceSample.productionDate)
    || normalizeIsoDate(petitionItem?.productionDate)
    || lotSnapshot(requestedLot || requestedBatch).productionDate;
  const mfBatch = batchFromRow(mf);
  const mfDate = mfDateMatch?.productionDate || productionDateFromRow(mf);
  const matchingStock = stockCandidates.find((row) => {
    const snapshot = inventoryLotSnapshot(row);
    return (requestedLot && normalizeBatch(snapshot.lotNo) === normalizeBatch(requestedLot))
      || (requestedBatch && normalizeBatch(snapshot.batchNo) === normalizeBatch(requestedBatch));
  });
  const datedStock = stockCandidates.find((row) => suffixDatedLotFromRow(row));
  const newestFgStock = stockCandidates.find((row) => isFgLotDescription(lotFromRow(row)));
  const stock = matchingStock || datedStock || newestFgStock || stockCandidates[0];
  const newestFgLot = newestFgStock
    ? inventoryLotSnapshot(newestFgStock)
    : null;
  const matchingStockLot = matchingStock
    ? inventoryLotSnapshot(matchingStock)
    : null;
  const requestedFgInventoryDate = /^FG/i.test(requestedBatch)
    ? matchingStockLot?.productionDate || ''
    : '';
  const lotDescriptionCandidates = stockCandidates.map((row) => {
    const description = lotDescriptionFromRow(row);
    if (!description) return null;
    const snapshot = lotSnapshot(description);
    return { ...snapshot, productionDate: productionDateFromRow(row) || snapshot.productionDate };
  }).filter(Boolean);
  const lotDescriptionErpLot = lotDescriptionCandidates.find((snapshot) => (
    requestedBatch && lotDescriptionMatchesBatch(snapshot.lotNo, requestedBatch)
  )) || lotDescriptionCandidates[0] || null;
  const stockErpLot = stock && suffixDatedLotFromRow(stock)
    ? inventoryLotSnapshot(stock)
    : null;
  const authoritativeErpLot = strictLotDescriptionDate ? lotDescriptionErpLot || stockErpLot : stockErpLot;
  const erpStockProductionDate = stock
    ? inventoryLotSnapshot(stock).productionDate
    : '';
  const petitionStock = normalizedPetitionItemNo && normalizedPetitionItemNo !== normalizedItemNo
    ? stockCandidates.find((row) => rowMatchesItem(row, normalizedPetitionItemNo))
    : null;
  const petitionStockProductionDate = petitionStock
    ? inventoryLotSnapshot(petitionStock).productionDate
    : '';
  const strictFgProductionDate = !requestedBatch || /^FG/i.test(requestedBatch)
    ? matchingStockLot?.productionDate || newestFgLot?.productionDate || ''
    : '';
  const erpProductionDate = strictLotDescriptionDate
    ? lotDescriptionErpLot?.productionDate || requestedFgDate || strictFgProductionDate || normalizeIsoDate(mfDate) || erpRequestProductionDate
    : erpRequestLot
      ? erpRequestProductionDate || normalizeIsoDate(mfDate)
      : authoritativeErpLot?.productionDate
        || requestedFgInventoryDate
        || requestedFgDate
        || erpRequestProductionDate
        || petitionStockProductionDate
        || normalizeIsoDate(mfDate)
        || matchingStockLot?.productionDate
        || erpStockProductionDate;
  const sourceLot = sourceBatch ? lotSnapshot(requestedLot || sourceBatch) : null;
  const requestedBatchLot = requestedBatch ? lotSnapshot(requestedBatch) : null;
  const requestedLotSnapshot = requestedLot ? lotSnapshot(requestedLot) : null;
  let selectedSourceLot;
  if (erpRequestLot) selectedSourceLot = requestedLotSnapshot;
  else if (requestedLot) {
    selectedSourceLot = requestedLotSnapshot?.productionDate
      ? requestedLotSnapshot
      : authoritativeErpLot || requestedLotSnapshot;
  } else {
    selectedSourceLot = authoritativeErpLot
      || (requestedBatchLot?.productionDate
        ? requestedBatchLot
        : matchingStockLot || newestFgLot || sourceLot);
  }
  const useAuthoritativeErpLot = Boolean(authoritativeErpLot && selectedSourceLot === authoritativeErpLot);
  const lot = sourceLot
    ? {
      lotNo: selectedSourceLot?.lotNo || sourceLot.lotNo,
      batchNo: useAuthoritativeErpLot
        ? authoritativeErpLot.batchNo
        : requestedBatch || selectedSourceLot?.batchNo || sourceLot.batchNo,
      productionDate: erpProductionDate,
    }
    : stock
      ? inventoryLotSnapshot(stock)
      : mfBatch
        ? lotSnapshot(mfBatch, mfDate)
        : { lotNo: '', batchNo: '', productionDate: '' };
  return {
    erpLotDescription: authoritativeErpLot?.lotNo || '',
    sample: {
      itemSeq: Number(source.selectedItemSeqs?.[0] || 1),
      sampleName: text(source.sampleSnapshots?.[0]?.sampleName),
      commonName,
      batchNo: lot.batchNo,
      lotNo: lot.lotNo,
      productionDate: erpProductionDate,
      sampleId: itemNo,
      condition: text(source.externalCoaRequest?.packingSize || source.sampleSnapshots?.[0]?.condition),
    },
    stockCandidates: stockCandidates.slice(0, 10).map((row) => {
      const snapshot = inventoryLotSnapshot(row);
      return {
        lotNo: snapshot.lotNo,
        batchNo: snapshot.batchNo,
        productionDate: snapshot.productionDate,
        productDate: explicitProductionDateFromRow(row),
        quantity: Number(row.stock_qty_base || row.stock_qty || 0),
        itemNo: itemCodeFromRow(row),
        lotDescription: lotDescriptionFromRow(row),
      };
    }),
    mfCandidates: [
      ...(mfDateMatch ? [mfDateMatch.row] : []),
      ...matchingMfRows.filter((row) => row !== mfDateMatch?.row),
    ].slice(0, 10).map((row) => ({
      batchNo: batchFromRow(row),
      productionDate: productionDateFromRow(row),
      itemNo: itemCodeFromRow(row),
    })),
  };
}

function resultRowsFromQc(qcResults, commonName, options = {}) {
  const eligibleResults = latestAnalysisDayResults((qcResults || []).filter((result) => !isExcludedQcResult(result)), commonName);
  const physical = eligibleResults.map(physicalFromQc).find((entry) => entry.raw);
  const ai = options.includeAi === false ? null : aiFromQcResults(eligibleResults, commonName);
  const density = averagedDensity(eligibleResults.flatMap(densityReadingsFromQc));
  const waxBlockWeight = /^BROMADIOLONE\s+0\.005%(?:\s|$)/i.test(text(commonName))
    ? waxBlockWeightFromQc(eligibleResults)
    : '';
  const rows = [];
  if (physical?.raw) rows.push({
    testItem: 'Appearance', criteria: physical.english || physical.raw, result: 'Conform', method: 'Visual', unit: '',
  });
  if (ai) rows.push({
    testItem: '%AI content', criteria: aiToleranceCriteriaForCommonName(commonName) || '', result: ai.result, unit: '%', method: '',
  });
  if (density) rows.push({
    testItem: 'Density at 30°C (g/cm³)', criteria: '-', result: density, unit: 'g/cm³', method: 'DMA 501',
  });
  if (waxBlockWeight) rows.push({
    testItem: 'Wax block size', criteria: '5.88 gm ± 5%', result: waxBlockWeight, unit: 'g', method: '',
  });
  const analysisDate = eligibleResults
    .map((entry) => normalizeIsoDate(entry.updatedAt || entry.enteredAt))
    .filter(Boolean)
    .sort()
    .at(-1) || '';
  if (analysisDate) rows.push({ testItem: 'Date of analysis', criteria: '-', result: analysisDate, unit: '', method: '' });
  return { rows, physical, ai, density, waxBlockWeight, analysisDate };
}

function formKindForCommonName(commonName) {
  const value = text(commonName).toUpperCase();
  const formulation = value.match(/\b([A-Z]{2,3})$/)?.[1] || '';
  if (GR_WP_SP_FORMULATIONS.has(formulation)) return 'grWpSp';
  if (/^BROMADIOLONE\s+0\.005%(?:\s|$)/.test(value)) return 'bromadiolone0005';
  if (/\b(SL|EC|EW|SC|ME|ZC)$/.test(value)) return 'liquid';
  return 'standard';
}

async function fetchJson(url, timeoutMs = 8000) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { headers: { accept: 'application/json' }, signal: controller.signal });
    if (!response.ok) throw new Error(`${url} returned ${response.status}`);
    return response.json();
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchErpReferences() {
  const [mfResults, stockPayload] = await Promise.all([
    Promise.all(MF_URLS.map((url) => fetchJson(url))),
    fetchJson(STOCK_URL),
  ]);
  return {
    mfRows: mfResults.flatMap((payload, index) => rowsFromPayload(payload)
      .map((row) => ({ ...row, __mfClosed: index === 1 }))),
    stockRows: rowsFromPayload(stockPayload),
  };
}

function densityForBatch(rows, batchNo) {
  const readings = [...(rows || [])]
    .filter((row) => batchMatches(batchNo, row))
    .sort((left, right) => String(right['Date & time'] || '').localeCompare(String(left['Date & time'] || '')))
    .map((row) => {
      const status = text(row['Measurement status']).toLowerCase();
      const reading = densityReading(row['Density [g/cm³]'] || row.density);
      return { reading, usable: (!status || status === 'valid') && Boolean(reading) };
    })
    .filter((entry) => entry.usable)
    .map((entry) => entry.reading);

  return averagedDensity(readings);
}

module.exports = {
  aiFromQcResults,
  batchSimilarity,
  cleanLegacyBatch,
  densityBatchFamily,
  densityForBatch,
  fetchErpReferences,
  findBestCoaHistorySample,
  findBestDensityBatch,
  findBestLabItem,
  findLatestAiLabItems,
  findBestLegacyLabResult,
  findBestRequestItem,
  formKindForCommonName,
  legacyProductMatchScore,
  latestDensityProductionDate,
  lotSnapshot,
  mergeResultRows,
  normalizeBatch,
  normalizeIsoDate,
  normalizeText,
  physicalFromQc,
  productionDateForDensityBatch,
  isAfterDryingLabItem,
  isExcludedAiSubmitter: isExcludedResultSubmitter,
  isExcludedResultSubmitter,
  resultRowsFromLegacyLab,
  resultRowsFromLegacyLabs,
  resultRowsFromQc,
  rowsFromPayload,
  sampleFromSources,
  batchFromRow,
};
