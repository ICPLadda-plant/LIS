const express = require('express');
const mongoose = require('mongoose');
const CoaDocument = require('../models/CoaDocument');
const CoaAuditLog = require('../models/CoaAuditLog');
const Petition = require('../models/Petition');
const LabRequest = require('../models/LabRequest');
const QCTestResult = require('../models/QCTestResult');
const ResultDensity = require('../models/ResultDensity');
const LegacyLabResult = require('../models/LegacyLabResult');
const ExternalCoaRequestDismissal = require('../models/ExternalCoaRequestDismissal');
const ExternalCoaRequestCache = require('../models/ExternalCoaRequestCache');
const Parameter = require('../models/Parameter');
const User = require('../models/User');
const Role = require('../models/Role');
const { nextCoaNumber } = require('../lib/coaNumber');
const { withHiddenPetitionsExcluded } = require('../lib/petitionResultVisibility');
const { manualCoaDraftSnapshots, validateManualCoa } = require('../lib/coaManual');
const {
  aiToleranceCriteriaForCommonName,
  isAiContentTestItem,
  resolveAiToleranceCriteria,
} = require('../lib/aiToleranceCriteria');
const { buildCoaFormOptions, buildCoaParameterOptions, applyCoaFormSelections } = require('../lib/coaForm');
const {
  densityBatchFamily,
  densityForBatch,
  fetchErpReferences,
  findBestCoaHistorySample,
  findBestDensityBatch,
  findBestLabItem,
  findLatestAiLabItems,
  findBestLegacyLabResult,
  formKindForCommonName,
  isAfterDryingLabItem,
  latestDensityProductionDate,
  lotSnapshot,
  mergeResultRows,
  normalizeBatch,
  normalizeIsoDate,
  productionDateForDensityBatch,
  resultRowsFromLegacyLab,
  resultRowsFromLegacyLabs,
  resultRowsFromQc,
  sampleFromSources,
} = require('../lib/coaErp');
const { normalizeRoles, primaryRole, unionPermissions } = require('../lib/roles');
const { mergeBaseRolesForFamilies } = require('../lib/roleFamilies');
const {
  actorFromBody,
  applyCoaLifecycleAction,
  applySupersession,
  assertCanTransition,
  buildCoaSnapshots,
  canReviewCoa,
  isQcHead,
  isQcLine,
  selectedItemsFromPetition,
  writeCoaAuditEvent,
} = require('../lib/coaLifecycle');

const router = express.Router();

const DEFAULT_COA_REQUESTS_WEBHOOK_URL = 'https://n8n-plant.icpladda.com/webhook/API/COA';
const COA_REQUESTS_WEBHOOK_URL = process.env.COA_REQUESTS_WEBHOOK_URL || DEFAULT_COA_REQUESTS_WEBHOOK_URL;
const COA_REQUESTS_WEBHOOK_TIMEOUT_MS = Number(process.env.COA_REQUESTS_WEBHOOK_TIMEOUT_MS || 8000);
const EXTERNAL_COA_STATUS = 'requested';
let externalCoaDocumentsCache = null;
const EXTERNAL_COA_CACHE_KEY = 'erp-coa-requests';
const EXTERNAL_COA_SOURCE_CORRECTIONS = new Map([
  ['SO26100120\u000010000', {
    batchNo: '20260912',
    productionDate: '2026-12-19',
  }],
  ['SOI26110024\u000010000', {
    batchNo: '26S-ANF30-028',
    lotNo: '26S-ANF30-028',
    productionDate: '2026-12-09',
  }],
  // ERP COA/MF expose the exact item and production date, but not the finished-product Batch No.
  ['SO26110167\u000010000', {
    batches: [
      { batchNo: '015', productionDate: '2026-12-14' },
      { batchNo: '016', productionDate: '2026-12-14' },
    ],
  }],
  ['SO26120137\u000010000', {
    batches: [
      { batchNo: '26S-CY25-LS-003', productionDate: '2026-12-09' },
      { batchNo: '26S-CY25-LS-004', productionDate: '2026-12-09' },
    ],
  }],
  ['SO26120138\u000010000', {
    batchNo: 'NEW-26S-BRM0.005-GMP(R)-278',
    lotNo: 'NEW-26S-BRM0.005-GMP(R)-278-101269',
    productionDate: '2026-12-10',
  }],
  ['SO26120046\u000010000', {
    batches: [
      { batchNo: '26S-FPN0.3-225', productionDate: '2026-12-16' },
      { batchNo: '26S-FPN0.3-226', productionDate: '2026-12-17' },
      { batchNo: '26S-FPN0.3-217', productionDate: '2026-12-14' },
    ],
  }],
  // Confirmed by the sales allocation table; ERP COA only exposes SO/item and otherwise reuses the latest product batches.
  ['SO26120077\u000010000', {
    batches: [
      { batchNo: '265-FPN0.3-228', productionDate: '2026-12-19' },
      { batchNo: '265-FPN0.3-229', productionDate: '2026-12-19' },
    ],
  }],
]);
let legacyAutoApprovalRepairDone = false;

async function repairLegacyAutoApprovedCoas() {
  if (legacyAutoApprovalRepairDone || mongoose.connection.readyState !== 1) return;
  await CoaDocument.updateMany({
    sourceType: 'erpManual',
    status: 'approved',
    remark: /^สร้างอัตโนมัติจากข้อมูล ERP/,
    'approval.submittedBy.email': { $exists: true, $ne: '' },
    'approval.approvedBy.email': { $exists: true, $ne: '' },
    $expr: {
      $eq: [
        { $toLower: '$approval.submittedBy.email' },
        { $toLower: '$approval.approvedBy.email' },
      ],
    },
  }, {
    $set: { status: 'draft' },
    $unset: {
      'approval.submittedBy': '', 'approval.submittedAt': '',
      'approval.approvedBy': '', 'approval.approvedAt': '',
    },
  });
  legacyAutoApprovalRepairDone = true;
}

function objectId(id) {
  if (!mongoose.Types.ObjectId.isValid(id)) throw new Error('Invalid id');
  return new mongoose.Types.ObjectId(id);
}

function errorWithStatus(message, status) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function errorStatus(error) {
  if (error.status) return error.status;
  return error.message.startsWith('QC Head required') || error.message.startsWith('QC Head or COA creator required') ? 403 : 400;
}

function manualText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function manualPercent(value) {
  const match = manualText(value).replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
  if (!match) return undefined;
  const parsed = Number(match[0]);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function buildManualSnapshots(petition, selectedItemSeqs, body = {}) {
  const selectedItems = selectedItemsFromPetition(petition, selectedItemSeqs);
  const selectedSeqs = selectedItems.map((item) => Number(item.seq));
  const selectedSet = new Set(selectedSeqs);
  const samples = Array.isArray(body.sampleSnapshots) ? body.sampleSnapshots : [];
  if (samples.length !== selectedSeqs.length) throw errorWithStatus('กรุณากรอกข้อมูลตัวอย่างให้ครบทุกตัวอย่าง', 400);

  const sampleBySeq = new Map();
  for (const sample of samples) {
    const itemSeq = Number(sample?.itemSeq);
    if (!selectedSet.has(itemSeq) || sampleBySeq.has(itemSeq)) {
      throw errorWithStatus('ข้อมูลตัวอย่างไม่ตรงกับรายการที่เลือก', 400);
    }
    const normalized = {
      itemSeq,
      sampleName: manualText(sample.sampleName),
      commonName: manualText(sample.commonName),
      batchNo: manualText(sample.batchNo),
      lotNo: manualText(sample.lotNo),
      productionDate: manualText(sample.productionDate),
      sampleId: manualText(sample.sampleId),
      condition: manualText(sample.condition),
      manufacturer: manualText(sample.manufacturer),
    };
    if (!normalized.sampleName || !normalized.commonName || !normalized.batchNo || !normalized.productionDate) {
      throw errorWithStatus('กรุณากรอกชื่อตัวอย่าง ชื่อสามัญ Batch No. และวันที่ผลิตให้ครบ', 400);
    }
    sampleBySeq.set(itemSeq, normalized);
  }
  if (sampleBySeq.size !== selectedSeqs.length) throw errorWithStatus('กรุณากรอกข้อมูลตัวอย่างให้ครบทุกตัวอย่าง', 400);

  const results = Array.isArray(body.resultSnapshots) ? body.resultSnapshots : [];
  if (!results.length) throw errorWithStatus('กรุณากรอกผลทดสอบอย่างน้อยหนึ่งรายการ', 400);
  const resultSnapshots = results.map((row) => {
    const itemSeq = Number(row?.itemSeq);
    const normalized = {
      itemSeq,
      testItem: manualText(row?.testItem),
      result: manualText(row?.result),
      criteria: manualText(row?.criteria),
      method: manualText(row?.method),
      unit: manualText(row?.unit),
    };
    if (!selectedSet.has(itemSeq) || !normalized.testItem || !normalized.result) {
      throw errorWithStatus('รายการผลทดสอบไม่ถูกต้องหรือกรอกไม่ครบ', 400);
    }
    if (isAiContentTestItem(normalized.testItem)) {
      normalized.criteria = resolveAiToleranceCriteria(sampleBySeq.get(itemSeq)?.commonName, normalized.criteria)
        || normalized.criteria;
    }
    return normalized;
  });
  for (const itemSeq of selectedSeqs) {
    if (!resultSnapshots.some((row) => row.itemSeq === itemSeq)) {
      throw errorWithStatus('กรุณากรอกผลทดสอบให้ครบทุกตัวอย่าง', 400);
    }
  }

  const sampleSnapshots = selectedSeqs.map((itemSeq) => sampleBySeq.get(itemSeq));
  const trendSnapshots = sampleSnapshots.map((sample) => {
    const ai = resultSnapshots.find((row) => row.itemSeq === sample.itemSeq && isAiContentTestItem(row.testItem));
    return {
      itemSeq: sample.itemSeq,
      sampleName: sample.sampleName,
      commonName: sample.commonName,
      aiResultText: ai?.result || '',
      aiResultPercent: manualPercent(ai?.result),
    };
  });
  return { sampleSnapshots, resultSnapshots, trendSnapshots };
}

function externalCoaLink(body = {}) {
  const saleOrderNo = manualText(body.externalCoaRequest?.saleOrderNo);
  if (!saleOrderNo) return undefined;
  return {
    saleOrderNo,
    line: Number(body.externalCoaRequest.line) || undefined,
    itemNo: manualText(body.externalCoaRequest.itemNo),
  };
}

function externalCoaKey(link) {
  return `${link?.saleOrderNo || ''}:${link?.line ?? ''}`;
}

function externalRequestMatchesDocument(doc, request) {
  if (externalCoaKey(doc.externalCoaRequest) !== externalCoaKey(request.externalCoaRequest)) return false;
  if (normalizeCoaMatchValue(doc.sampleSnapshots?.[0]?.sampleName)
    !== normalizeCoaMatchValue(request.sampleSnapshots?.[0]?.sampleName)) return false;
  if (normalizeIsoDate(doc.externalCoaRequest?.shipmentDate)
    !== normalizeIsoDate(request.externalCoaRequest?.shipmentDate)) return false;
  if (doc.externalCoaRequest?.outstandingQty != null
    && doc.externalCoaRequest.outstandingQty !== request.externalCoaRequest?.outstandingQty) return false;
  const signature = (samples = []) => samples
    .filter((sample) => sample?.batchNo || sample?.productionDate)
    .map((sample) => [
      normalizeCoaMatchValue(sample.batchNo),
      normalizeIsoDate(sample.productionDate),
    ].join('|'))
    .sort();
  const current = signature(request.sampleSnapshots);
  if (!current.length) return true;
  return JSON.stringify(signature(doc.sampleSnapshots)) === JSON.stringify(current);
}

async function assertExternalCoaRequest(link) {
  if (!link) return;
  const rows = await fetchExternalCoaDocuments();
  if (!rows.some((row) => externalCoaKey(row.externalCoaRequest) === externalCoaKey(link))) {
    throw errorWithStatus('ไม่พบคำขอ COA จาก ERP', 404);
  }
}

function manualCustomerSnapshot(body = {}) {
  return Object.fromEntries(
    ['name', 'company', 'department', 'email', 'phone']
      .map((key) => [key, manualText(body.customerSnapshot?.[key])]),
  );
}

function normalizeCoaMatchValue(value) {
  return String(value || '').trim().toLowerCase();
}

function coaHistoryKey(commonName, batchNo) {
  const normalizedCommonName = normalizeCoaMatchValue(commonName);
  const normalizedBatchNo = normalizeCoaMatchValue(batchNo);
  return normalizedCommonName && normalizedBatchNo
    ? `${normalizedCommonName}\u0000${normalizedBatchNo}`
    : null;
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function exactTrimmedRegex(value) {
  return new RegExp(`^\\s*${escapeRegex(value)}\\s*$`, 'i');
}

function commonNameRegex(value) {
  const tokens = String(value || '').match(/[A-Za-z]+|\d+(?:\.\d+)?|[\u0E00-\u0E7F]+/g) || [];
  return new RegExp(tokens.map(escapeRegex).join('.*'), 'i');
}

function commonNameRegexes(value) {
  const source = String(value || '');
  const parts = source.split('+').map((part) => part.trim()).filter(Boolean);
  const variants = parts.length > 1 ? [source, [...parts].reverse().join(' + ')] : [source];
  return variants.map(commonNameRegex)
    .filter((regex, index, rows) => rows.findIndex((row) => String(row) === String(regex)) === index);
}

function legacyProductSearchRegex(value) {
  const activeIngredient = String(value || '').match(/[A-Za-z]{4,}/)?.[0] || String(value || '');
  // Lab เดิมสะกดสลับ PH/F และ TH/T เช่น Anilophos/ANILOFOS, Fosethyl/FOSETYL
  const pattern = escapeRegex(activeIngredient.toUpperCase().replace(/PH/g, 'F').replace(/TH/g, 'T'))
    .replace(/F/g, '(?:PH|F)').replace(/T/g, 'TH?');
  return new RegExp(pattern, 'i');
}

function aiResultUpdatedTime(results, commonName) {
  return Math.max(0, ...(results || [])
    .filter((result) => resultRowsFromQc([result], commonName).ai)
    .map((result) => Date.parse(result.updatedAt || result.enteredAt) || 0));
}

function aiCandidateMatchRank(candidate) {
  if (candidate.matchKind === 'exact') return 3;
  if (candidate.matchKind === 'previous') return 2;
  if (candidate.matchKind === 'sample') return 1;
  return 0;
}

async function latestAiLabData(petitions, sample) {
  const commonName = manualText(sample?.commonName);
  const selection = findLatestAiLabItems(petitions, sample);
  const hasBatch = Boolean(manualText(sample?.batchNo || sample?.lotNo));
  const allowPreviousBatch = !isGmpCoaSample(sample);
  const batchCandidates = selection.candidates.filter((candidate) => (
    candidate.matchKind === 'exact' || (allowPreviousBatch && candidate.matchKind === 'previous')
  ));
  const candidates = (hasBatch ? batchCandidates : selection.candidates).slice(0, 100);
  if (candidates.length) {
    const petitionIds = [...new Set(candidates.map((candidate) => String(candidate.petition._id)))];
    const itemSeqs = [...new Set(candidates.flatMap((candidate) => candidate.items.map((item) => Number(item.seq))))];
    const results = await QCTestResult.find({
      petitionId: { $in: petitionIds },
      itemSeq: { $in: itemSeqs },
    }).sort({ updatedAt: -1 }).lean();
    const matches = candidates.map((candidate) => {
      const seqs = new Set(candidate.items.map((item) => Number(item.seq)));
      const candidateResults = results.filter((result) => (
        String(result.petitionId) === String(candidate.petition._id)
        && seqs.has(Number(result.itemSeq))
      ));
      const resultData = resultRowsFromQc(candidateResults, commonName);
      if (!resultData.ai) return null;
      return {
        candidate,
        qcResults: candidateResults,
        resultData,
        resultTime: aiResultUpdatedTime(candidateResults, commonName),
      };
    }).filter(Boolean);
    matches.sort((left, right) => (
      aiCandidateMatchRank(right.candidate) - aiCandidateMatchRank(left.candidate)
      || (left.candidate.previousDistance ?? Number.POSITIVE_INFINITY)
        - (right.candidate.previousDistance ?? Number.POSITIVE_INFINITY)
      || right.resultTime - left.resultTime
      || right.candidate.approvedTime - left.candidate.approvedTime
    ));
    if (hasBatch && matches.length) {
      const selectedBatchKey = matches[0].candidate.batchKey;
      const selectedMatches = matches.filter((match) => match.candidate.batchKey === selectedBatchKey);
      const seen = new Set();
      const qcResults = selectedMatches.flatMap((match) => match.qcResults).filter((result) => {
        const key = String(result?._id || [
          result?.petitionId, result?.itemSeq, result?.parameterId || result?.parameterName, result?.sampleRoundId,
        ].join('\u0000'));
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      return {
        ...selection,
        best: selectedMatches[0].candidate,
        qcResults,
        resultData: resultRowsFromQc(qcResults, commonName),
        resultTime: Math.max(...selectedMatches.map((match) => match.resultTime)),
        source: 'petition',
      };
    }
    if (matches[0]) return { ...selection, best: matches[0].candidate, ...matches[0], source: 'petition' };
  }

  if (hasBatch) {
    return { ...selection, best: null, qcResults: [], resultData: resultRowsFromQc([], commonName), source: null };
  }

  const historyResults = await QCTestResult.find({
    $or: [
      { commonName: exactTrimmedRegex(commonName) },
      { sampleName: exactTrimmedRegex(commonName) },
    ],
  }).sort({ updatedAt: -1 }).lean();
  const groups = new Map();
  for (const result of historyResults) {
    if (isAfterDryingLabItem(result)) continue;
    const key = String(result.petitionId || result.petitionNo || result.sampleName || result._id);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(result);
  }
  const historyMatches = [...groups.entries()].map(([key, qcResults]) => {
    const resultData = resultRowsFromQc(qcResults, commonName);
    if (!resultData.ai) return null;
    return {
      key,
      qcResults,
      resultData,
      resultTime: aiResultUpdatedTime(qcResults, commonName),
    };
  }).filter(Boolean).sort((left, right) => right.resultTime - left.resultTime);
  const history = historyMatches[0];
  if (!history) return { ...selection, best: null, qcResults: [], resultData: resultRowsFromQc([], commonName), source: null };
  const first = history.qcResults[0];
  return {
    ...selection,
    best: null,
    ...history,
    source: 'history',
    historyMatch: {
      petitionId: String(first.petitionId || ''),
      petitionNo: first.petitionNo || '',
      itemSeq: Number(first.itemSeq),
      batchNo: first.batchNo || '',
    },
  };
}

function isGmpCoaSample(sample = {}) {
  return /(?:^|[-\s])GMP(?:[-\s]|$)/i.test(manualText(sample.batchNo || sample.lotNo))
    || /\(\s*PUBLIC\s+HEALTH\s*\)/i.test(manualText(sample.commonName));
}

function activeCoaSummary(coa, sample) {
  return {
    coaId: coa._id,
    coaNo: coa.coaNo,
    revision: coa.revision,
    petitionNo: coa.petitionNoSnapshot,
    commonName: sample.commonName,
    batchNo: sample.batchNo,
    productionDate: sample.productionDate,
  };
}

function firstActiveCoaByHistoryKey(coas = []) {
  const activeByHistoryKey = new Map();
  for (const coa of coas) {
    for (const sample of coa.sampleSnapshots || []) {
      const key = coaHistoryKey(sample.commonName, sample.batchNo);
      if (key && !activeByHistoryKey.has(key)) {
        activeByHistoryKey.set(key, activeCoaSummary(coa, sample));
      }
    }
  }
  return activeByHistoryKey;
}

function normalizeExternalPayload(payload) {
  if (typeof payload === 'string') {
    try {
      return normalizeExternalPayload(JSON.parse(payload));
    } catch (_error) {
      return [];
    }
  }
  if (Array.isArray(payload)) return payload.filter((item) => item && typeof item === 'object');
  if (payload && typeof payload === 'object') {
    for (const key of ['items', 'data', 'rows', 'result']) {
      const rows = normalizeExternalPayload(payload[key]);
      if (rows.length) return rows;
    }
  }
  return [];
}

function firstExternalValue(row, keys) {
  for (const key of keys) {
    const value = row && row[key];
    if (value !== undefined && value !== null) {
      const text = String(value).trim();
      if (text) return text;
    }
  }
  return '';
}

function externalNumber(row, keys) {
  const raw = firstExternalValue(row, keys);
  if (!raw) return undefined;
  const value = Number(raw);
  return Number.isFinite(value) ? value : undefined;
}

function externalCoaRemark(row) {
  return firstExternalValue(row, ['remark', 'Remark']);
}

// ponytail: ERP has no appearance field, so read it from the free-text remark; switch to a real field when ERP adds one.
function externalAppearance(remark) {
  return remark.split('/').map((part) => part.trim())
    .filter((part) => /สี|เม็ด|ผง|ของเหลว|เกล็ด|ก้อน/.test(part))
    .join(' ');
}

function isExternalCoaRequest(row) {
  // Public Health / Live Stock / ขนาด 200 ลิตร ต้องมี COA เสมอ แม้ฝ่ายขายไม่ได้มาร์ค
  return /\bcoa\b/i.test(externalCoaRemark(row))
    || /^F(?:C?PH|LS)-/i.test(firstExternalValue(row, ['ItemNo']))
    || /\((?:PUBLIC\s+HEALTH|LIVE\s+STOCK)\)/i.test(firstExternalValue(row, ['CommonName']))
    || /(?:^|[^\d.])200\s*(?:L|LT|LTR|ลิตร)(?![A-Za-z])/i.test(firstExternalValue(row, ['PackingSize', 'ItemNo', 'TradeName']));
}

function externalCoaRequestId(row) {
  const outstandingQty = firstExternalValue(row, ['OutstandingQty']);
  return [
    'external-coa-request',
    firstExternalValue(row, ['SaleOrderNo']) || 'no-order',
    firstExternalValue(row, ['Line']) || firstExternalValue(row, ['ItemNo']) || 'no-line',
    ...(outstandingQty ? ['outstanding', outstandingQty] : []),
  ].map((part) => String(part).replace(/[^A-Za-z0-9_-]+/g, '-')).join('-');
}

function externalCoaDate(row) {
  return firstExternalValue(row, ['UpdateDate', 'SaleOrderDate', 'ShipmentDate', 'ActionDate']);
}

function externalCoaProductionDate(row) {
  return firstExternalValue(row, [
    'registering_date', 'registeringDate',
    'registiondate', 'registion_date', 'registionDate', 'RegistionDate',
    'ProductionDate', 'Production Date', 'production_date', 'productionDate',
    'MfgDate', 'MFGDate', 'Mfg Date', 'MFG Date',
    'ManufactureDate', 'ManufacturingDate', 'manufacture_date',
    'ProdDate', 'Prod Date',
  ]);
}

function externalCoaBatchIdentity(row) {
  return firstExternalValue(row, [
    'BatchNo', 'Batch No.', 'Batch No', 'batch_no', 'Batch',
    'Lot Description', 'LotDescription', 'lot_description', 'lotDescription',
    'LotNo', 'Lot No.', 'lot_no', 'Lot',
  ]).toUpperCase();
}

function externalCoaLotDescription(row) {
  return firstExternalValue(row, [
    'Lot Description', 'LotDescription', 'lot_description', 'lotDescription',
  ]);
}

function externalCoaRowToDocument(row) {
  const itemSeq = externalNumber(row, ['Line']) || 1;
  const saleOrderNo = firstExternalValue(row, ['SaleOrderNo']);
  const itemNo = firstExternalValue(row, ['ItemNo']);
  const tradeName = firstExternalValue(row, ['TradeName']);
  const commonName = firstExternalValue(row, ['CommonName']);
  const correction = EXTERNAL_COA_SOURCE_CORRECTIONS.get(`${saleOrderNo}\u0000${itemSeq}`);
  const lotDescription = externalCoaLotDescription(row);
  const batchNo = correction?.batchNo
    || firstExternalValue(row, ['BatchNo', 'Batch No.', 'Batch No', 'batch_no', 'Batch'])
    || lotDescription.replace(/-[0-3]\d[01]\d\d{2}$/, '');
  const lotNo = firstExternalValue(row, ['LotNo', 'Lot No.', 'lot_no', 'Lot']) || lotDescription;
  const fgLot = /^NEW-26S(?:-|$)/i.test(batchNo) ? '' : [batchNo, lotNo].find((value) => /^FG\d{6}(?:-|$)/i.test(value));
  const productionDate = correction?.productionDate
    || lotSnapshot(fgLot).productionDate
    || externalCoaProductionDate(row)
    || (/^NEW-26S(?:-|$)/i.test(batchNo) ? lotSnapshot(batchNo).productionDate : '')
    || lotSnapshot(lotNo).productionDate
    || lotSnapshot(lotDescription).productionDate
    || '';
  const date = externalCoaDate(row);
  const updatedAt = firstExternalValue(row, ['UpdateDate']) || date;
  const correctedBatches = correction?.batches || [{
    batchNo, lotNo: correction?.lotNo || lotNo, productionDate,
  }];
  const sampleSnapshots = correctedBatches.map((batch, index) => ({
    itemSeq: itemSeq + index,
    ...(index ? { sourceItemSeq: itemSeq } : {}),
    sampleName: tradeName || itemNo || saleOrderNo,
    commonName,
    sampleId: itemNo,
    condition: firstExternalValue(row, ['PackingSize']),
    ...(batch.batchNo ? { batchNo: batch.batchNo } : {}),
    ...(batch.batchNo ? { batchSource: 'so' } : {}),
    ...(batch.lotNo || lotNo ? { lotNo: batch.lotNo || lotNo } : {}),
    ...(batch.productionDate || productionDate ? { productionDate: batch.productionDate || productionDate } : {}),
  }));
  return {
    _id: externalCoaRequestId(row),
    coaNo: null,
    revision: 0,
    status: EXTERNAL_COA_STATUS,
    petitionId: externalCoaRequestId(row),
    petitionNoSnapshot: saleOrderNo,
    selectedItemSeqs: sampleSnapshots.map((sample) => sample.itemSeq),
    customerSnapshot: {
      name: firstExternalValue(row, ['CustomerName']),
      company: firstExternalValue(row, ['CompanySource']),
      department: firstExternalValue(row, ['Zone']),
    },
    sampleSnapshots,
    resultSnapshots: [],
    trendSnapshots: commonName ? sampleSnapshots.map((sample) => ({
      itemSeq: sample.itemSeq, sampleName: tradeName || itemNo, commonName,
    })) : [],
    remark: externalCoaRemark(row),
    print: { printCount: 0 },
    createdAt: date,
    updatedAt,
    externalCoaRequest: {
      companySource: firstExternalValue(row, ['CompanySource']),
      saleName: firstExternalValue(row, ['SaleName']),
      saleOrderNo,
      line: itemSeq,
      saleOrderDate: firstExternalValue(row, ['SaleOrderDate']),
      itemNo,
      appearance: externalAppearance(externalCoaRemark(row)),
      packingSize: firstExternalValue(row, ['PackingSize']),
      quantity: externalNumber(row, ['Quantity']),
      outstandingQty: externalNumber(row, ['OutstandingQty']),
      unit: firstExternalValue(row, ['Unit', 'SaleUnit', 'BaseUnit']),
      pendingStatus: firstExternalValue(row, ['PendingStatus']),
      pendingStatusDetail: firstExternalValue(row, ['PendingStatusDetail']),
      shipmentDate: firstExternalValue(row, ['ShipmentDate']),
      remark: externalCoaRemark(row),
    },
  };
}

function externalCoaRowsToDocuments(payload) {
  const externalRows = normalizeExternalPayload(payload);
  const requestedLinesBySaleOrder = new Map();
  externalRows
    .filter(isExternalCoaRequest)
    .forEach((row) => {
      const saleOrderNo = firstExternalValue(row, ['SaleOrderNo']).toUpperCase();
      if (!saleOrderNo) return;
      const lines = requestedLinesBySaleOrder.get(saleOrderNo) || new Set();
      lines.add(firstExternalValue(row, ['Line']));
      requestedLinesBySaleOrder.set(saleOrderNo, lines);
    });
  const latestById = new Map();
  externalRows
    // ERP may mark only one line of a repeated SO with "COA". Once that SO is
    // a COA request, retain every line so the operator does not re-enter it.
    .filter((row) => {
      if (isExternalCoaRequest(row)) return true;
      const saleOrderNo = firstExternalValue(row, ['SaleOrderNo']).toUpperCase();
      const requestedLines = requestedLinesBySaleOrder.get(saleOrderNo);
      return Boolean(requestedLines) && !requestedLines.has(firstExternalValue(row, ['Line']));
    })
    .forEach((row, index) => {
    const id = [
      externalCoaRequestId(row),
      firstExternalValue(row, ['TradeName']).toLowerCase(),
      normalizeIsoDate(firstExternalValue(row, ['ShipmentDate'])),
      externalCoaBatchIdentity(row),
    ].join('\u0000');
    const timestamp = Date.parse(externalCoaDate(row) || '');
    const current = latestById.get(id);
    if (!current || (Number.isFinite(timestamp) ? timestamp : index) >= current.sortValue) {
      latestById.set(id, { row, sortValue: Number.isFinite(timestamp) ? timestamp : index });
    }
  });
  let documents = [...latestById.values()]
    .map(({ row }) => row)
    .map(externalCoaRowToDocument);
  const duplicateIds = new Set(documents
    .filter((doc, index, rows) => rows.findIndex((row) => row._id === doc._id) !== index)
    .map((doc) => doc._id));
  documents = documents.map((doc, index) => {
    if (!duplicateIds.has(doc._id)) return doc;
    const date = normalizeIsoDate(doc.externalCoaRequest?.shipmentDate) || 'no-date';
    const batch = manualText(doc.sampleSnapshots?.[0]?.batchNo || doc.sampleSnapshots?.[0]?.lotNo)
      .replace(/[^A-Za-z0-9_-]+/g, '-') || `row-${index + 1}`;
    const tradeName = manualText(doc.sampleSnapshots?.[0]?.sampleName)
      .replace(/[^A-Za-z0-9ก-๙_-]+/g, '-') || 'no-trade';
    const id = `${doc._id}-trade-${tradeName}-shipment-${date}-batch-${batch}`;
    return { ...doc, _id: id, petitionId: id };
  });
  const groups = new Map();
  for (const doc of documents) {
    const tradeName = doc.sampleSnapshots?.[0]?.sampleName;
    const key = [doc.petitionNoSnapshot, doc.customerSnapshot?.name, doc.customerSnapshot?.company,
      tradeName, normalizeIsoDate(doc.externalCoaRequest?.shipmentDate)]
      .map((value) => manualText(value).toLowerCase()).join('\u0000');
    if (!groups.has(key)) groups.set(key, [[]]);
    const partitions = groups.get(key);
    const line = doc.selectedItemSeqs[0];
    const partition = partitions.find((rows) => !rows.some((row) => row.selectedItemSeqs.includes(line)));
    if (partition) partition.push(doc);
    else partitions.push([doc]);
  }
  return [...groups.values()].flat().map((rows) => {
    if (rows.length === 1) return rows[0];
    const first = rows[0];
    const id = `external-coa-request-${first.petitionNoSnapshot}-group-${rows.map((row) => row.selectedItemSeqs[0]).join('-')}`;
    return {
      ...first, _id: id, petitionId: id,
      selectedItemSeqs: rows.flatMap((row) => row.selectedItemSeqs),
      sampleSnapshots: rows.flatMap((row) => row.sampleSnapshots),
      trendSnapshots: rows.flatMap((row) => row.trendSnapshots),
      remark: rows.map((row) => row.remark).filter(Boolean).join(' / '),
    };
  });
}

const EXTERNAL_PRODUCTION_GROUP_SEPARATOR = '::production:';

function baseExternalRequestId(value) {
  return String(value || '').split(EXTERNAL_PRODUCTION_GROUP_SEPARATOR)[0];
}

function groupExternalCoaDocumentsByProductionDate(documents) {
  return (documents || []).flatMap((doc) => {
    const groups = new Map();
    for (const sample of doc.sampleSnapshots || []) {
      const productionDate = normalizeIsoDate(sample.productionDate) || '';
      if (!groups.has(productionDate)) groups.set(productionDate, []);
      groups.get(productionDate).push(sample);
    }
    if (groups.size <= 1) return [doc];
    return [...groups.entries()].map(([productionDate, samples]) => ({
      ...doc,
      _id: `${doc._id}${EXTERNAL_PRODUCTION_GROUP_SEPARATOR}${productionDate || 'unknown'}`,
      externalRequestId: doc._id,
      selectedItemSeqs: [...new Set(samples.map((sample) => Number(sample.itemSeq)).filter(Number.isFinite))],
      sampleSnapshots: samples,
      trendSnapshots: (doc.trendSnapshots || []).filter((trend) => samples.some((sample) => (
        Number(sample.itemSeq) === Number(trend.itemSeq)
      ))),
    }));
  });
}

function dedupeExternalCoaSamples(documents) {
  return (documents || []).map((doc) => {
    const seen = new Set();
    const sampleSnapshots = (doc.sampleSnapshots || []).filter((sample) => {
      const key = [sample.sampleId, sample.batchNo || sample.lotNo, normalizeIsoDate(sample.productionDate)]
        .map((value) => manualText(value).toLowerCase()).join('\u0000');
      if (!sample.batchNo || seen.has(key)) return !sample.batchNo;
      seen.add(key);
      return true;
    });
    return sampleSnapshots.length === doc.sampleSnapshots?.length ? doc : { ...doc, sampleSnapshots };
  });
}

function inventoryProductionDateForSample(sample, stockRows) {
  const batchNo = manualText(sample.batchNo || sample.lotNo).toUpperCase();
  const itemNo = manualText(sample.sampleId).toUpperCase();
  if (!batchNo || !itemNo) return '';
  const row = (stockRows || []).find((candidate) => {
    const candidateItemNo = manualText(candidate.item_no || candidate.itemNo || candidate.ItemNo).toUpperCase();
    if (candidateItemNo !== itemNo) return false;
    const description = manualText(
      candidate['Lot Description'] || candidate.LotDescription || candidate.lot_description || candidate.lotDescription,
    );
    const lotNo = manualText(candidate.lot_no || candidate.lotNo || candidate.LotNo || candidate['Lot No.']);
    if (!description && !lotNo) return false;
    const snapshot = lotSnapshot(description || lotNo);
    const descriptionBatch = description.replace(/-[0-3]\d[01]\d\d{2}$/, '');
    return manualText(snapshot.batchNo).toUpperCase() === batchNo
      || descriptionBatch.toUpperCase() === batchNo
      || lotNo.toUpperCase() === batchNo;
  });
  if (!row) return '';
  return normalizeIsoDate(
    row.registiondate || row.registion_date || row.registionDate || row.RegistionDate
    || row.registering_date || row.registeringDate,
  ) || lotSnapshot(
    row['Lot Description'] || row.LotDescription || row.lot_description || row.lotDescription,
  ).productionDate;
}

function refreshPersistedBatchDate(sample, stockRows) {
  const batchNo = manualText(sample.batchNo || sample.lotNo);
  if (!batchNo) return sample;
  const encodedDate = (/^NEW-26S(?:-|$)/i.test(batchNo) ? lotSnapshot(batchNo).productionDate : '')
    || lotSnapshot(sample.lotNo || batchNo).productionDate;
  const productionDate = inventoryProductionDateForSample(sample, stockRows)
    || encodedDate
    || sample.productionDate;
  return productionDate === sample.productionDate ? sample : { ...sample, productionDate };
}

function navLotDescriptionSamples(sample, stockRows) {
  const itemNo = manualText(sample.sampleId).toUpperCase();
  if (!itemNo) return [];
  return (stockRows || []).flatMap((row) => {
    const candidateItemNo = manualText(row.item_no || row.itemNo || row.ItemNo).toUpperCase();
    const lotNo = manualText(
      row['Lot Description'] || row.LotDescription || row.lot_description || row.lotDescription
      || row.lot_no || row.lotNo || row.LotNo || row['Lot No.'],
    );
    const productionDate = normalizeIsoDate(firstExternalValue(row, [
      'registiondate', 'registion_date', 'registionDate', 'RegistionDate',
      'registering_date', 'registeringDate',
      'Product Date', 'ProductDate', 'product_date', 'productDate', 'Prod. Date', 'Prod Date',
    ])) || lotSnapshot(lotNo).productionDate;
    if (candidateItemNo !== itemNo || !lotNo || !productionDate || /^FG/i.test(lotNo)) return [];
    return [{
      lotNo,
      batchNo: lotNo.replace(/-[0-3]\d[01]\d\d{2}$/, ''),
      productionDate,
    }];
  }).filter((entry, index, rows) => rows.findIndex((row) => (
    row.batchNo === entry.batchNo && row.productionDate === entry.productionDate
  )) === index).sort((left, right) => left.productionDate.localeCompare(right.productionDate)
    || left.batchNo.localeCompare(right.batchNo, undefined, { numeric: true }));
}

function enrichExternalCoaDocumentsWithErpLots(documents, references = {}) {
  const stockRows = Array.isArray(references.stockRows) ? references.stockRows : [];
  const mfRows = Array.isArray(references.mfRows) ? references.mfRows : [];

  return documents.map((source) => {
    const samples = source.sampleSnapshots || [];
    if (!samples.length) return source;
    return {
      ...source,
      sampleSnapshots: samples.flatMap((sample) => {
        if (sample.batchNo && sample.productionDate) return [refreshPersistedBatchDate(sample, stockRows)];
        if (source.status === EXTERNAL_COA_STATUS && !sample.batchNo && !sample.lotNo) {
          const navLots = navLotDescriptionSamples(sample, stockRows);
          if (navLots.length) return navLots.map((lot, index) => ({
            ...sample, ...lot, batchSource: 'navLotDescription',
            sourceItemSeq: Number(sample.sourceItemSeq || sample.itemSeq),
            itemSeq: Number(sample.itemSeq) + index,
          }));
        }
        const sampleSource = { ...source, strictLotDescriptionDate: true, selectedItemSeqs: [sample.itemSeq], sampleSnapshots: [sample],
          externalCoaRequest: { ...source.externalCoaRequest, itemNo: sample.sampleId } };
        const mfProduct = mfRows.find((row) => (
          manualText(row.item_no || row.itemNo).toUpperCase() === manualText(sample.sampleId).toUpperCase()
          && manualText(row.common_name || row.commonName)
        ));
        const requestSource = mfProduct
          ? {
            ...sampleSource,
            allowCommonNameBatchFallback: true,
            sampleSnapshots: [{ ...sample, commonName: manualText(mfProduct.common_name || mfProduct.commonName) }],
          }
          : sampleSource;
        const batchStockRows = stockRows.filter((row) => {
          const lotDescription = manualText(
            row['Lot Description'] || row.LotDescription || row.lot_description || row.lotDescription,
          );
          const lotNo = manualText(row.lot_no || row.lotNo || row.LotNo || row['Lot No.']);
          return Boolean(lotDescription) || !/^FG/i.test(lotNo);
        });
        const sourceData = sampleFromSources(requestSource, batchStockRows, mfRows);
        const resolved = sourceData.sample;
        const explicitInventoryBatches = sourceData.stockCandidates
          .filter((candidate) => candidate.lotDescription && candidate.batchNo && candidate.productDate)
          .filter((candidate, index, rows) => rows.findIndex((row) => (
            row.batchNo === candidate.batchNo && row.productionDate === candidate.productionDate
          )) === index);
        const sameProductionBatches = (sourceData.erpLotDescription ? sourceData.stockCandidates : [])
          .filter((candidate) => candidate.productionDate === resolved.productionDate && candidate.batchNo)
          .filter((candidate, index, rows) => rows.findIndex((row) => row.batchNo === candidate.batchNo) === index);
        const inventoryBatches = (explicitInventoryBatches.length ? explicitInventoryBatches : sameProductionBatches)
          .filter((candidate) => candidate.lotDescription && candidate.batchNo && candidate.productionDate)
          .sort((left, right) => left.productionDate.localeCompare(right.productionDate)
            || left.batchNo.localeCompare(right.batchNo, undefined, { numeric: true }));
        if (!inventoryBatches.length) return [{ ...sample, commonName: resolved.commonName || sample.commonName }];
        const batches = inventoryBatches;
        const requestedItemNo = manualText(sample.sampleId).toUpperCase();
        const requestedInventoryDate = source.status === EXTERNAL_COA_STATUS
          && sourceData.stockCandidates.some((candidate) => (
            manualText(candidate.itemNo).toUpperCase() === requestedItemNo
            && candidate.productionDate === resolved.productionDate
          ))
          ? resolved.productionDate
          : '';
        return batches.map((batch, batchIndex) => {
          const batchNo = batch.batchNo || sample.batchNo;
          const inventoryBatch = inventoryBatches.includes(batch);
          return {
            ...sample,
            sourceItemSeq: Number(sample.sourceItemSeq || sample.itemSeq),
            itemSeq: Number(sample.itemSeq) + batchIndex,
            commonName: resolved.commonName || sample.commonName,
            lotNo: batch.lotNo || sample.lotNo,
            batchNo,
            productionDate: batchNo
              ? inventoryBatch
                ? batch.productionDate
                : batch.productionDate || resolved.productionDate || sample.productionDate || requestedInventoryDate
              : undefined,
          };
        });
      }),
    };
  });
}

function attachDensityToExternalCoaDocuments(documents, densityRows = []) {
  return documents.map((doc) => {
    const densityResults = (doc.sampleSnapshots || []).flatMap((sample) => {
      const density = densityForBatch(densityRows, sample.batchNo);
      if (!density) return [];
      return [{
        itemSeq: sample.itemSeq,
        testItem: 'Density at 30°C (g/cm³)',
        criteria: '-',
        result: density,
        unit: 'g/cm³',
        method: 'DMA 501',
      }];
    });
    if (!densityResults.length) return doc;
    return {
      ...doc,
      resultSnapshots: [
        ...(doc.resultSnapshots || []).filter((row) => !/density/i.test(row.testItem || '')),
        ...densityResults,
      ],
    };
  });
}

function enrichExternalCoaDocumentsWithHistory(documents, historyDocuments) {
  return documents.map((doc) => {
    if (!doc.sampleSnapshots?.length) return doc;
    return {
      ...doc,
      sampleSnapshots: doc.sampleSnapshots.map((sample) => {
        if (sample.batchNo || sample.lotNo) return sample;
        const sampleSource = {
          ...doc,
          externalCoaRequest: { ...doc.externalCoaRequest, line: sample.itemSeq, itemNo: sample.sampleId },
          sampleSnapshots: [sample],
        };
        const history = findBestCoaHistorySample(historyDocuments, sampleSource);
        const historyBatch = manualText(history?.sample?.batchNo || history?.sample?.lotNo);
        if (!historyBatch) return sample;
        const historyProductionDate = normalizeIsoDate(history?.sample?.productionDate)
          || lotSnapshot(history?.sample?.lotNo || historyBatch).productionDate;
        return {
          ...sample,
          batchNo: historyBatch,
          ...(historyProductionDate ? { productionDate: historyProductionDate } : {}),
        };
      }),
    };
  });
}

function enrichExternalCoaDocumentsWithHistoricalBatches(documents, references, legacyRows, densityRows) {
  return (documents || []).map((doc) => ({
    ...doc,
    sampleSnapshots: (doc.sampleSnapshots || []).map((sample) => {
      if (sample.batchNo || sample.lotNo) return sample;
      const sampleSource = {
        ...doc,
        selectedItemSeqs: [sample.itemSeq],
        sampleSnapshots: [sample],
        externalCoaRequest: { ...doc.externalCoaRequest, line: sample.itemSeq, itemNo: sample.sampleId },
      };
      const legacy = findBestLegacyLabResult(legacyRows, sampleSource, { ...sample, batchNo: '', lotNo: '' });
      if (legacy?.matchKind !== 'productHistory') return sample;
      const density = findBestDensityBatch(densityRows, sampleSource, legacy.batchNo);
      const batchNo = density?.batchNo || legacy.batchNo;
      if (!batchNo) return sample;
      const resolved = sampleFromSources(
        {
          ...sampleSource,
          sampleSnapshots: [{ ...sample, batchNo, productionDate: '' }],
          externalCoaRequest: {
            ...sampleSource.externalCoaRequest,
            shipmentDate: density?.productionDate || sampleSource.externalCoaRequest?.shipmentDate,
          },
        },
        references.stockRows || [], references.mfRows || [],
      ).sample;
      const densityDate = latestDensityProductionDate(densityRows, batchNo) || density?.productionDate;
      const densityProductionDate = densityDate
        ? productionDateForDensityBatch(references.mfRows, sample.sampleId, densityDate)
        : '';
      return {
        ...sample,
        batchNo,
        ...(densityProductionDate || resolved.productionDate
          ? { productionDate: densityProductionDate || resolved.productionDate } : {}),
      };
    }),
  }));
}

function productionPetitionMatchClausesForExternalRows(rows) {
  return rows.flatMap((row) => (row.sampleSnapshots || []).flatMap((sample) => [
    sample.sampleId ? { 'items.itemNo': exactTrimmedRegex(sample.sampleId) } : null,
    ...(sample.commonName ? commonNameRegexes(sample.commonName).map((regex) => ({ 'items.commonName': regex })) : []),
  ].filter(Boolean)));
}

async function enrichExternalCoaDocumentsWithDensity(documents) {
  if (mongoose.connection.readyState !== 1) return documents;
  const batches = [...new Set(documents.flatMap((doc) => (
    (doc.sampleSnapshots || []).map((sample) => String(sample.batchNo || '').trim()).filter(Boolean)
  )))];
  if (!batches.length) return documents;
  const batchPattern = batches.map(escapeRegex).join('|');
  const densityRows = await ResultDensity.find({
    'Sample name': new RegExp(`(?:^|\\s)(?:B\\.)?(?:${batchPattern})(?:-P\\d+)?$`, 'i'),
  }).sort({ _id: -1 }).limit(Math.min(5000, batches.length * 100)).lean();
  return attachDensityToExternalCoaDocuments(documents, densityRows);
}

async function fetchExternalCoaDocuments() {
  let lastError;
  const attempts = externalCoaDocumentsCache !== null ? 1 : 2;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), COA_REQUESTS_WEBHOOK_TIMEOUT_MS);
    try {
      const response = await fetch(new URL(COA_REQUESTS_WEBHOOK_URL), {
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      const text = await response.text();
      const payload = JSON.parse(text);
      if (!response.ok) {
        const error = new Error('COA requests webhook request failed');
        error.status = response.status;
        throw error;
      }
      externalCoaDocumentsCache = externalCoaRowsToDocuments(payload);
      return externalCoaDocumentsCache;
    } catch (error) {
      lastError = error;
    } finally {
      clearTimeout(timeout);
    }
  }
  if (externalCoaDocumentsCache !== null) return externalCoaDocumentsCache;
  const persisted = await loadPersistedExternalCoaDocuments();
  if (persisted.length) {
    externalCoaDocumentsCache = persisted;
    return persisted;
  }
  throw lastError;
}

async function persistExternalCoaDocuments(documents, model = ExternalCoaRequestCache, connected = mongoose.connection.readyState === 1) {
  if (!connected) return;
  await model.updateOne(
    { key: EXTERNAL_COA_CACHE_KEY },
    { $set: { documents } },
    { upsert: true },
  ).catch((error) => console.warn('[coa-documents] external request cache write failed:', error.message));
}

async function loadPersistedExternalCoaDocuments(model = ExternalCoaRequestCache, connected = mongoose.connection.readyState === 1) {
  if (!connected) return [];
  const cache = await model.findOne({ key: EXTERNAL_COA_CACHE_KEY }).lean()
    .catch((error) => {
      console.warn('[coa-documents] external request cache read failed:', error.message);
      return null;
    });
  if (!Array.isArray(cache?.documents)) return [];
  return cache.documents.map((doc) => {
    const appliedCorrections = new Set();
    return {
      ...doc,
      sampleSnapshots: (doc.sampleSnapshots || []).flatMap((sample) => {
        const sourceItemSeq = Number(sample.sourceItemSeq || sample.itemSeq);
        const correction = EXTERNAL_COA_SOURCE_CORRECTIONS.get(`${doc.petitionNoSnapshot}\u0000${sourceItemSeq}`);
        const verifiedBatches = correction?.batches || (correction?.batchNo ? [correction] : []);
        if (verifiedBatches.length && !appliedCorrections.has(sourceItemSeq)) {
          appliedCorrections.add(sourceItemSeq);
          return verifiedBatches.map((batch, index) => ({
            ...sample,
            ...batch,
            itemSeq: sourceItemSeq + index,
            ...(index ? { sourceItemSeq } : {}),
            batchSource: 'so',
          }));
        }
        if (verifiedBatches.length) return [];
        if (sample.batchSource === 'so') return sample;
        const { batchNo, lotNo, productionDate, analysisBatchNo, ...clean } = sample;
        return clean;
      }),
    };
  });
}

function shouldFetchExternalCoaRequests(query = {}) {
  return query.needsApproval !== '1'
    && !query.coaNo
    && (!query.status || query.status === EXTERNAL_COA_STATUS);
}

function filterExternalCoaDocuments(items, query = {}) {
  const petitionNo = String(query.petitionNo || '').trim().toLowerCase();
  if (!petitionNo) return items;
  return items.filter((item) => String(item.petitionNoSnapshot || '').toLowerCase().includes(petitionNo));
}

async function permissionsForRoles(roles) {
  const roleDocs = roles.length ? await Role.find({ id: { $in: roles } }).lean() : [];
  const permissions = unionPermissions(roles, Object.fromEntries(roleDocs.map((role) => [role.id, role.permissions || []])));
  return permissions;
}

const SYNTHETIC_DEV_EMAIL_SUFFIX = '.dev@icpladda.com';
const SYNTHETIC_DEV_ROLE_IDS = [
  'lab-data-config', 'lab-inventory', 'lab-analyze', 'lab-analyst',
  'qc-data-config', 'qc-reviewer', 'lab-config', 'lab-head',
  'qc-staff', 'qc-head', 'viewer', 'admin', 'lab', 'qc',
].sort((a, b) => b.length - a.length);

function syntheticDevRolesFromEmail(email) {
  if (process.env.ALLOW_DEV_STATUS !== 'true') return [];
  // role จำลองใช้เฉพาะตอน dev เท่านั้น ถ้ารันเป็น production ห้ามเปิดแม้ flag จะถูกตั้งไว้ผิด
  if (process.env.NODE_ENV === 'production') return [];
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized.endsWith(SYNTHETIC_DEV_EMAIL_SUFFIX)) return [];
  const roleSlug = normalized.slice(0, -SYNTHETIC_DEV_EMAIL_SUFFIX.length).split('-dept-')[0];
  if (!/^[a-z0-9][a-z0-9_-]*$/.test(roleSlug)) return [];

  const roleIds = [];
  let remaining = roleSlug;
  while (remaining) {
    const roleId = SYNTHETIC_DEV_ROLE_IDS.find((candidate) => (
      remaining === candidate || remaining.startsWith(`${candidate}-`)
    ));
    if (!roleId) return [];
    roleIds.push(roleId);
    remaining = remaining.length === roleId.length ? '' : remaining.slice(roleId.length + 1);
  }
  return mergeBaseRolesForFamilies(roleIds);
}

function isSyntheticDevActor(actor = {}) {
  return process.env.ALLOW_DEV_STATUS === 'true'
    && process.env.NODE_ENV !== 'production'
    && String(actor.email || '').trim().toLowerCase().endsWith(SYNTHETIC_DEV_EMAIL_SUFFIX);
}

async function actorFromRequest(body = {}) {
  const requested = body._user || body.actor || {};
  const requestedActor = actorFromBody(body);
  const email = String(requestedActor.email || requested.email || '').trim().toLowerCase();
  if (!email) throw errorWithStatus('COA actor email is required', 400);

  let user = await User.findOne({ email }).lean();
  if (!user) {
    const syntheticRoles = syntheticDevRolesFromEmail(email);
    if (syntheticRoles.length === 0) throw errorWithStatus('COA actor must match an active user', 401);
    user = {
      email,
      name: requestedActor.name || requested.name || email,
      roles: syntheticRoles,
      role: primaryRole(syntheticRoles),
      status: 'active',
    };
  }
  if (user.status && user.status !== 'active') throw errorWithStatus('Inactive users cannot issue COA documents', 403);

  const roles = normalizeRoles(user);
  const requestedRole = String(requested.activeRole || requested.role || '').trim();
  const activeRole = roles.includes(requestedRole) ? requestedRole : primaryRole(roles);
  const permissions = await permissionsForRoles(roles);

  return {
    name: String(user.name || requestedActor.name || email).trim(),
    email,
    role: activeRole,
    ...(user.signatureUrl ? { signatureUrl: String(user.signatureUrl).trim() } : {}),
    activeRole,
    roles,
    permissions,
    position: user.position,
  };
}

async function assertLabApprovedPetition(petitionId) {
  const petition = await Petition.findById(petitionId).lean();
  if (!petition) throw errorWithStatus('ไม่พบคำร้อง', 404);
  if (!petition.labApprovedAt) throw errorWithStatus('คำร้องนี้ยังไม่ได้อนุมัติผล Lab', 400);
  return petition;
}

async function labRequestsForPetitionIds(petitionIds) {
  if (!petitionIds.length) return [];
  return LabRequest.find({ petitionId: { $in: petitionIds } }).lean();
}

function labSeqSet(labRequests = []) {
  const seqs = new Set();
  for (const request of labRequests) {
    if (request.sampleSeq != null) seqs.add(Number(request.sampleSeq));
  }
  return seqs;
}

function groupLabRequestsByPetition(labRequests = []) {
  const byPetition = new Map();
  for (const request of labRequests) {
    const key = String(request.petitionId);
    if (!byPetition.has(key)) byPetition.set(key, []);
    byPetition.get(key).push(request);
  }
  return byPetition;
}

function customerSnapshotFromLabRequests(labRequests = [], petition = {}) {
  const first = labRequests.find((request) => request.reportCustomerName || request.requester) || {};
  const requester = first.requester || {};
  return {
    name: requester.fullName || petition.submittedBy?.name || '',
    company: first.reportCustomerName || '',
    department: requester.department || petition.submittedBy?.department || '',
    email: requester.email || petition.submittedBy?.email || '',
    phone: requester.phone || '',
  };
}

function sampleSnapshotFromPetitionItem(item = {}) {
  return {
    itemSeq: Number(item.seq),
    sampleName: item.sampleName,
    commonName: item.commonName,
    batchNo: item.batchNo,
    lotNo: item.lotNo,
    productionDate: item.productionDate || item.labelSampledDate,
    sampleId: item.sampleId || '',
    condition: item.condition || '',
    manufacturer: item.labelManufacturer || '',
  };
}

function coveredSeqsByPetition(coas = []) {
  const covered = new Map();
  for (const coa of coas) {
    const petitionKey = String(coa.petitionId);
    if (!covered.has(petitionKey)) covered.set(petitionKey, new Set());
    const seqs = covered.get(petitionKey);
    for (const seq of coa.selectedItemSeqs || []) seqs.add(Number(seq));
  }
  return covered;
}

function requestedCoaRowsFromPetition(petition, labRequests = [], coveredSeqs = new Set()) {
  const labSeqs = labSeqSet(labRequests);
  const selectedItems = (petition.items || [])
    .filter((item) => labSeqs.size === 0 || labSeqs.has(Number(item.seq)))
    .filter((item) => !coveredSeqs.has(Number(item.seq)));
  if (!selectedItems.length) return [];

  const timestamp = petition.labApprovedAt || petition.updatedAt || petition.createdAt || new Date();
  const groups = new Map();
  for (const item of selectedItems) {
    const itemRequests = labRequests.filter((request) => Number(request.sampleSeq) === Number(item.seq));
    const customer = customerSnapshotFromLabRequests(itemRequests, petition);
    const productionDate = normalizeIsoDate(item.productionDate || item.labelSampledDate) || '';
    const key = `${manualText(customer.company).toLowerCase()}\u0000${productionDate}`;
    if (!groups.has(key)) groups.set(key, { items: [], labRequests: [], customer, productionDate });
    const group = groups.get(key);
    group.items.push(item);
    group.labRequests.push(...itemRequests);
  }

  return [...groups.values()].map((group) => ({
    _id: groups.size === 1
      ? `requested:${petition._id}`
      : `requested:${petition._id}:${group.items.map((item) => Number(item.seq)).join('-')}`,
    coaNo: null,
    revision: 0,
    status: 'requested',
    petitionId: String(petition._id),
    petitionNoSnapshot: petition.petitionNo,
    selectedItemSeqs: group.items.map((item) => Number(item.seq)),
    customerSnapshot: customerSnapshotFromLabRequests(group.labRequests, petition),
    sampleSnapshots: group.items.map(sampleSnapshotFromPetitionItem),
    resultSnapshots: [],
    trendSnapshots: [],
    print: { printCount: 0 },
    createdAt: timestamp,
    updatedAt: timestamp,
  }));
}

async function requestedCoaRows({ petitionNo } = {}) {
  const petitionFilter = { labApprovedAt: { $exists: true, $ne: null } };
  if (petitionNo) petitionFilter.petitionNo = new RegExp(escapeRegex(String(petitionNo).trim()), 'i');
  const petitions = await Petition.find(withHiddenPetitionsExcluded(petitionFilter))
    .sort({ labApprovedAt: -1 })
    .lean();
  const petitionIds = petitions.map((petition) => petition._id);
  if (!petitionIds.length) return [];
  const [labRequests, existingCoas] = await Promise.all([
    labRequestsForPetitionIds(petitionIds),
    CoaDocument.find({
      petitionId: { $in: petitionIds },
      status: { $nin: ['cancelled', 'superseded', 'rejected'] },
    }).sort({ updatedAt: -1 }).lean(),
  ]);
  const labRequestsByPetition = groupLabRequestsByPetition(labRequests);
  const coveredByPetition = coveredSeqsByPetition(existingCoas);
  return petitions
    .flatMap((petition) => requestedCoaRowsFromPetition(
      petition,
      labRequestsByPetition.get(String(petition._id)) || [],
      coveredByPetition.get(String(petition._id)) || new Set(),
    ));
}

function shouldIncludeRequestedRows(query = {}) {
  if (query.needsApproval === '1') return false;
  if (query.coaNo) return false;
  return query.includeLabPetitions === '1' && (!query.status || query.status === 'requested');
}

function sortCoaRows(items = []) {
  return [...items].sort((a, b) => {
    const aShipment = Date.parse(a.externalCoaRequest?.shipmentDate || '');
    const bShipment = Date.parse(b.externalCoaRequest?.shipmentDate || '');
    if (Number.isFinite(aShipment) || Number.isFinite(bShipment)) {
      if (!Number.isFinite(aShipment)) return 1;
      if (!Number.isFinite(bShipment)) return -1;
      if (aShipment !== bShipment) return aShipment - bShipment;
    }
    const aTime = new Date(a.updatedAt || a.createdAt || 0).getTime();
    const bTime = new Date(b.updatedAt || b.createdAt || 0).getTime();
    return bTime - aTime;
  });
}

async function loadCoaSource(petitionId, selectedItemSeqs) {
  const petition = await assertLabApprovedPetition(petitionId);
  selectedItemsFromPetition(petition, selectedItemSeqs);
  const labRequests = await LabRequest.find({ petitionId: petition._id }).lean();
  const labSeqs = labSeqSet(labRequests);
  if (labSeqs.size) {
    const nonLabSeqs = selectedItemSeqs.map(Number).filter((seq) => !labSeqs.has(seq));
    if (nonLabSeqs.length) throw errorWithStatus(`COA can include only Lab-approved samples: ${nonLabSeqs.join(', ')}`, 400);
  }
  const qcResults = await QCTestResult.find({
    petitionId: String(petition._id),
    itemSeq: { $in: selectedItemSeqs.map(Number) },
  }).lean();
  const parameterIds = [...new Set(qcResults.map((result) => String(result.parameterId)))];
  const parameters = parameterIds.length
    ? await Parameter.find({ _id: { $in: parameterIds } }).lean()
    : [];
  return { petition, labRequests, parameters, qcResults, selectedItemSeqs };
}

async function freezeSnapshots(petitionId, selectedItemSeqs, formSelections) {
  const source = await loadCoaSource(petitionId, selectedItemSeqs);
  const snapshots = buildCoaSnapshots(source);
  return formSelections === undefined
    ? snapshots
    : applyCoaFormSelections(snapshots, [...buildCoaFormOptions(source), ...buildCoaParameterOptions(source)], formSelections);
}

async function createCoaDocument(payload, session) {
  if (session) {
    const docs = await CoaDocument.create([payload], { session });
    return docs[0];
  }
  return CoaDocument.create(payload);
}

function supportsCoaTransactions() {
  const topologyType = mongoose.connection.getClient?.()?.topology?.description?.type;
  return !topologyType || topologyType !== 'Single';
}

async function withCoaTransaction(callback) {
  if (mongoose.connection.readyState !== 1) return callback(undefined);
  if (!supportsCoaTransactions()) return callback(undefined);
  if (typeof CoaDocument.startSession !== 'function') return callback(undefined);
  const session = await CoaDocument.startSession();
  if (!session || typeof session.withTransaction !== 'function') {
    if (session && typeof session.endSession === 'function') await session.endSession();
    return callback(undefined);
  }
  try {
    let result;
    await session.withTransaction(async () => {
      result = await callback(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}

router.get('/', async (req, res) => {
  try {
    await repairLegacyAutoApprovedCoas();
    const filter = {};
    if (req.query.status) filter.status = String(req.query.status);
    if (req.query.coaNo) filter.coaNo = new RegExp(escapeRegex(String(req.query.coaNo).trim()), 'i');
    if (req.query.petitionNo) filter.petitionNoSnapshot = new RegExp(escapeRegex(String(req.query.petitionNo).trim()), 'i');
    if (req.query.needsApproval === '1') {
      filter.status = { $in: ['pendingApproval', 'pendingRevisionApproval'] };
    }
    const shouldFetchExternal = shouldFetchExternalCoaRequests(req.query);
    const externalPromise = shouldFetchExternal
      ? fetchExternalCoaDocuments().catch((error) => {
          console.warn('[coa-documents] external COA request sync failed:', error.message);
          return [];
        })
      : Promise.resolve([]);
    const erpReferencesPromise = shouldFetchExternal
      ? fetchErpReferences().catch((error) => {
          console.warn('[coa-documents] ERP Lot sync failed:', error.message);
          return { stockRows: [], mfRows: [] };
        })
      : Promise.resolve({ stockRows: [], mfRows: [] });
    const [documents, requestedRows, externalRows, erpReferences, dismissedExternalRows] = await Promise.all([
      CoaDocument.find(filter).sort({ updatedAt: -1 }).lean(),
      shouldIncludeRequestedRows(req.query)
        ? requestedCoaRows({ petitionNo: req.query.petitionNo })
        : Promise.resolve([]),
      externalPromise,
      erpReferencesPromise,
      shouldFetchExternal ? ExternalCoaRequestDismissal.find({}).select({ externalRequestId: 1 }).lean() : Promise.resolve([]),
    ]);
    const dismissedExternalIds = new Set(dismissedExternalRows.map((row) => row.externalRequestId));
    const erpEnrichedExternalRows = enrichExternalCoaDocumentsWithErpLots(externalRows, erpReferences);
    const externalRowsWithCurrentBatch = groupExternalCoaDocumentsByProductionDate(
      dedupeExternalCoaSamples(erpEnrichedExternalRows),
    );
    const enrichedExternalRows = await enrichExternalCoaDocumentsWithDensity(externalRowsWithCurrentBatch).catch((error) => {
      console.warn('[coa-documents] Density sync failed:', error.message);
      return externalRowsWithCurrentBatch;
    });
    if (enrichedExternalRows.length) await persistExternalCoaDocuments(enrichedExternalRows);
    const linkedExternalRequests = externalRows.length
      ? (await CoaDocument.find({
          'externalCoaRequest.saleOrderNo': { $in: externalRows.map((row) => row.externalCoaRequest.saleOrderNo) },
          status: { $nin: ['cancelled', 'superseded', 'rejected'] },
        }).sort({ updatedAt: -1 }).lean())
      : [];
    res.json({
      items: sortCoaRows([
        ...documents,
        ...requestedRows,
        ...filterExternalCoaDocuments(enrichedExternalRows, req.query)
          .filter((row) => !dismissedExternalIds.has(row._id))
          .filter((row) => !linkedExternalRequests.some((doc) => externalRequestMatchesDocument(doc, row))),
      ]),
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.delete('/external-request/:externalRequestId', async (req, res) => {
  try {
    const actor = await actorFromRequest(req.body);
    if (!isQcHead(actor)) return res.status(403).json({ error: 'ลบคำขอ ERP ได้เฉพาะ QC Head' });
    const externalRequestId = decodeURIComponent(String(req.params.externalRequestId || '')).trim();
    if (!externalRequestId) return res.status(400).json({ error: 'ไม่พบรหัสคำขอ ERP' });
    await ExternalCoaRequestDismissal.findOneAndUpdate(
      { externalRequestId },
      { $set: { dismissedBy: actor } },
      { upsert: true, new: true },
    );
    res.json({ ok: true });
  } catch (error) {
    res.status(errorStatus(error)).json({ error: error.message });
  }
});

router.post('/erp-manual', async (req, res) => {
  try {
    const actor = await actorFromRequest(req.body);
    const externalRequestId = typeof req.body.externalRequestId === 'string' ? req.body.externalRequestId.trim() : '';
    if (!externalRequestId) throw errorWithStatus('ไม่พบรหัสคำขอ ERP', 400);
    // ponytail: covers sequential retries; concurrent writers would need a database constraint.
    const existing = await CoaDocument.findOne({ externalRequestId, status: { $nin: ['cancelled', 'superseded', 'rejected'] } });
    if (existing) return res.status(200).json(existing);
    const requests = await fetchExternalCoaDocuments();
    const source = requests.find((row) => row._id === baseExternalRequestId(externalRequestId));
    if (!source) throw errorWithStatus('ไม่พบคำขอ COA จาก ERP กรุณาโหลดรายการใหม่', 404);
    const snapshots = manualCoaDraftSnapshots(req.body, source.selectedItemSeqs[0]);
    const doc = await withCoaTransaction(async (session) => {
      const created = await createCoaDocument({
        sourceType: 'erpManual', externalRequestId,
        externalCoaRequest: source.externalCoaRequest,
        petitionNoSnapshot: source.petitionNoSnapshot,
        selectedItemSeqs: snapshots.sampleSnapshots.map((sample) => Number(sample.itemSeq)),
        customerSnapshot: source.customerSnapshot, ...snapshots,
        remark: String(req.body.remark || '').slice(0, 3000), status: 'draft',
        createdBy: actor, updatedBy: actor,
      }, session);
      await writeCoaAuditEvent(created, 'created', actor, 'สร้างร่าง COA จาก ERP โดยกรอกผลเอง', {
        externalRequestId: source._id,
      }, CoaAuditLog, session);
      return created;
    });
    res.status(201).json(doc);
  } catch (error) {
    res.status(errorStatus(error)).json({ error: error.message });
  }
});

router.post('/manual-request', async (req, res) => {
  try {
    const actor = await actorFromRequest(req.body);
    const saleOrderNo = manualText(req.body.saleOrderNo);
    const sampleName = manualText(req.body.sampleName);
    const commonName = manualText(req.body.commonName);
    const batchNo = manualText(req.body.batchNo);
    if (!saleOrderNo || !sampleName || !commonName || !batchNo) {
      throw errorWithStatus('กรุณากรอกเลข SO ชื่อการค้า ชื่อสามัญ และ Batch ให้ครบ', 400);
    }
    const externalRequestId = `manual-coa-${saleOrderNo}-${Date.now()}`;
    const doc = await withCoaTransaction(async (session) => {
      const created = await createCoaDocument({
        sourceType: 'erpManual',
        externalRequestId,
        externalCoaRequest: { saleOrderNo },
        petitionNoSnapshot: saleOrderNo,
        selectedItemSeqs: [1],
        sampleSnapshots: [{ itemSeq: 1, sampleName, commonName, batchNo }],
        resultSnapshots: [],
        trendSnapshots: [{ itemSeq: 1, sampleName, commonName }],
        remark: 'สร้างคำขอ COA จากข้อมูลที่กรอกเอง',
        status: 'draft',
        createdBy: actor,
        updatedBy: actor,
      }, session);
      await writeCoaAuditEvent(created, 'created', actor, 'สร้างคำขอ COA จากข้อมูล SO ที่กรอกเอง', {
        saleOrderNo, batchNo,
      }, CoaAuditLog, session);
      return created;
    });
    res.status(201).json(doc);
  } catch (error) {
    res.status(errorStatus(error)).json({ error: error.message });
  }
});

router.get('/erp-autofill/:externalRequestId', async (req, res) => {
  try {
    const externalRequestId = decodeURIComponent(String(req.params.externalRequestId || ''));
    const requests = await fetchExternalCoaDocuments();
    const source = requests.find((row) => row._id === baseExternalRequestId(externalRequestId));
    if (!source) throw errorWithStatus('ไม่พบคำขอ COA จาก ERP กรุณาโหลดรายการใหม่', 404);

    const requestedItemSeq = Number(req.query?.itemSeq);
    const rawSourceSample = Number.isFinite(requestedItemSeq)
      ? source.sampleSnapshots?.find((sample) => Number(sample.itemSeq) === requestedItemSeq) || source.sampleSnapshots?.[0] || {}
      : source.sampleSnapshots?.[0] || {};
    const requestedBatchNo = manualText(req.query?.batchNo);
    const requestedProductionDate = normalizeIsoDate(req.query?.productionDate);
    const sourceSample = {
      ...rawSourceSample,
      ...(requestedBatchNo ? { batchNo: requestedBatchNo } : {}),
      ...(requestedProductionDate ? { productionDate: requestedProductionDate } : {}),
    };
    const sampleSource = {
      ...source,
      strictLotDescriptionDate: true,
      selectedItemSeqs: [Number(sourceSample.itemSeq)].filter(Number.isFinite),
      sampleSnapshots: [sourceSample],
    };
    const petitionMatchClauses = [];
    if (source.externalCoaRequest?.itemNo) {
      petitionMatchClauses.push({
        'items.itemNo': new RegExp(`^${escapeRegex(source.externalCoaRequest.itemNo)}$`, 'i'),
      });
    }
    if (sourceSample.commonName) {
      petitionMatchClauses.push({ 'items.commonName': commonNameRegex(sourceSample.commonName) });
    }
    const [references, petitions, legacyLabRows] = await Promise.all([
      fetchErpReferences(),
      petitionMatchClauses.length
        ? Petition.find({
          ...(petitionMatchClauses.length === 1 ? petitionMatchClauses[0] : { $or: petitionMatchClauses }),
          status: { $ne: 'rejected' },
        })
          .sort({ updatedAt: -1 }).limit(200).lean()
        : Promise.resolve([]),
      LegacyLabResult.find({}).lean(),
    ]);
    const sourceData = sampleFromSources(
      sampleSource,
      references.stockRows,
      references.mfRows,
    );
    const hasLinkedErpLot = sourceData.stockCandidates.some((candidate) => candidate.lotDescription && candidate.batchNo);
    const sample = hasLinkedErpLot ? sourceData.sample : {
      ...sourceData.sample,
      batchNo: sourceSample.batchNo || '',
      lotNo: sourceSample.lotNo || '',
      productionDate: sourceSample.productionDate || '',
    };
    let authoritativeBatch = manualText(
      sourceSample.batchNo || sourceSample.lotNo
      || (hasLinkedErpLot ? sample.batchNo : ''),
    );
    let legacyLookupSample = authoritativeBatch
      ? sample
      : { ...sample, batchNo: '', lotNo: '' };
    let legacyMatch = authoritativeBatch ? findBestLegacyLabResult(legacyLabRows, sampleSource, legacyLookupSample) : null;
    let legacyAiMatch = authoritativeBatch ? findBestLegacyLabResult(legacyLabRows, sampleSource, legacyLookupSample, {
      requireAi: true, allowPreviousBatch: true,
    }) : null;
    const legacyHistoryMatch = authoritativeBatch
      ? findBestLegacyLabResult(legacyLabRows, sampleSource, { ...sample, batchNo: '', lotNo: '' })
      : null;
    let densityBatchMatch = null;
    let densityIdentityRows = [];
    if ((!authoritativeBatch || /^FG\d/i.test(authoritativeBatch)) && legacyHistoryMatch?.matchKind === 'productHistory') {
      const family = densityBatchFamily(legacyHistoryMatch.batchNo);
      const identityPatterns = family
        ? [new RegExp(`^${escapeRegex(family)}-\\d+(?:-P\\d+)?$`, 'i')]
        : commonNameRegexes(sample.commonName);
      if (identityPatterns.length) {
        densityIdentityRows = await ResultDensity.find({
          $or: identityPatterns.map((pattern) => ({ 'Sample name': pattern })),
        })
          .sort({ _id: -1 }).limit(5000).lean();
        densityBatchMatch = findBestDensityBatch(densityIdentityRows, sampleSource, legacyHistoryMatch.batchNo);
        if (densityBatchMatch) {
          sample.batchNo = densityBatchMatch.batchNo;
          const resolvedProductionDate = sampleFromSources({
            ...sampleSource,
            sampleSnapshots: [{ ...sample, productionDate: '' }],
            externalCoaRequest: {
              ...sampleSource.externalCoaRequest,
              shipmentDate: densityBatchMatch.productionDate,
            },
          }, references.stockRows, references.mfRows).sample.productionDate;
          sample.productionDate = productionDateForDensityBatch(
            references.mfRows, sample.sampleId,
            latestDensityProductionDate(densityIdentityRows, densityBatchMatch.sourceBatchNo)
              || densityBatchMatch.productionDate,
          ) || resolvedProductionDate;
          authoritativeBatch = densityBatchMatch.batchNo;
          legacyLookupSample = sample;
          legacyMatch = findBestLegacyLabResult(legacyLabRows, sampleSource, legacyLookupSample);
          legacyAiMatch = findBestLegacyLabResult(legacyLabRows, sampleSource, legacyLookupSample, {
            requireAi: true, allowPreviousBatch: true,
          });
        }
      }
    }
    if (legacyMatch) {
      if (!sample.batchNo) sample.batchNo = authoritativeBatch;
    }
    const lab = authoritativeBatch ? findBestLabItem(petitions, sample) : { best: null, candidates: [] };
    const emptyAiLabData = { best: null, resultData: resultRowsFromQc([], sample.commonName) };
    const [qcResults, aiLabData] = await Promise.all([
      lab.best
        ? QCTestResult.find({ petitionId: String(lab.best.petition._id), itemSeq: Number(lab.best.item.seq) })
          .sort({ updatedAt: -1 }).lean()
        : Promise.resolve([]),
      authoritativeBatch ? latestAiLabData(petitions, sample) : Promise.resolve(emptyAiLabData),
    ]);
    const resultData = resultRowsFromQc(qcResults, sample.commonName, { includeAi: false });
    const legacyResultData = resultRowsFromLegacyLab(legacyMatch?.row, sample.commonName);
    const legacyBatchResultData = resultRowsFromLegacyLabs(
      (legacyAiMatch || legacyMatch)?.matchingRows, sample.commonName,
    );
    const legacyAiMatchKind = legacyAiMatch?.matchKind === 'exactBatch' ? 'exact' : legacyAiMatch ? 'previous' : null;
    const useLegacyAi = Boolean(legacyBatchResultData.ai
      && aiCandidateMatchRank({ matchKind: legacyAiMatchKind }) > aiCandidateMatchRank(aiLabData.best || {}));
    const aiResultData = useLegacyAi ? legacyBatchResultData : aiLabData.resultData;
    resultData.rows = mergeResultRows(
      resultData.rows,
      legacyResultData.rows.filter((row) => !isAiContentTestItem(row.testItem)),
    );
    resultData.density ||= legacyBatchResultData.density
      || (legacyResultData.density === '-' ? '' : legacyResultData.density);
    resultData.analysisDate ||= legacyResultData.analysisDate;
    const aiRow = aiResultData.rows.find((row) => isAiContentTestItem(row.testItem));
    if (aiRow) {
      const insertAt = resultData.rows.findIndex((row) => /density|date\s*of\s*analysis/i.test(row.testItem || ''));
      resultData.rows.splice(insertAt < 0 ? resultData.rows.length : insertAt, 0, aiRow);
      resultData.ai = aiResultData.ai;
      resultData.analysisDate = aiResultData.analysisDate
        || normalizeIsoDate(aiLabData.best?.petition?.approvedAt || aiLabData.best?.petition?.labApprovedAt)
        || resultData.analysisDate;
      const analysisDateRow = resultData.rows.find((row) => /date\s*of\s*analysis/i.test(row.testItem || ''));
      if (analysisDateRow && resultData.analysisDate) analysisDateRow.result = resultData.analysisDate;
      else if (resultData.analysisDate) resultData.rows.push({
        testItem: 'Date of analysis', criteria: '-', result: resultData.analysisDate, unit: '', method: '',
      });
    }
    const analysisMatch = useLegacyAi ? null : aiLabData.best;
    if (analysisMatch && analysisMatch.matchKind !== 'exact') {
      sample.analysisBatchNo = manualText(analysisMatch.item?.batchNo || analysisMatch.item?.lotNo);
    } else if (useLegacyAi && legacyAiMatch?.matchKind !== 'exactBatch') {
      sample.analysisBatchNo = legacyAiMatch.batchNo;
    }
    let density = resultData.density;
    if (sample.batchNo) {
      const densityBatchFromLot = manualText(sample.lotNo).match(/^(.+)-[0-3]\d[01]\d\d{2}$/)?.[1] || '';
      const densityLookupBatch = densityBatchMatch?.sourceBatchNo || densityBatchFromLot || sample.batchNo;
      const pattern = new RegExp(escapeRegex(densityLookupBatch), 'i');
      const densityRows = densityIdentityRows.length
        ? densityIdentityRows
        : await ResultDensity.find({ 'Sample name': pattern }).sort({ _id: -1 }).limit(100).lean();
      density = densityForBatch(densityRows, densityLookupBatch) || density;
    }
    if (density) {
      const densityRow = resultData.rows.find((row) => /density/i.test(row.testItem || ''));
      if (densityRow) densityRow.result = density;
      else if (!densityRow) resultData.rows.push({
        testItem: 'Density at 30°C (g/cm³)', criteria: '-', result: density, unit: 'g/cm³', method: 'DMA 501',
      });
    }
    if (!authoritativeBatch) {
      sample.batchNo = '';
      sample.lotNo = '';
      sample.productionDate = '';
    }

    const candidates = lab.candidates.slice(0, 10).map((candidate) => ({
      petitionId: String(candidate.petition._id),
      petitionNo: candidate.petition.petitionNo,
      itemSeq: Number(candidate.item.seq),
      sampleName: candidate.item.sampleName || '',
      commonName: candidate.item.commonName || '',
      batchNo: candidate.item.batchNo || candidate.item.lotNo || '',
      batchScore: candidate.batchScore,
      matchKind: candidate.matchKind,
      labApprovedAt: candidate.petition.labApprovedAt || null,
    }));
    const needsDensity = /\b(?:SC|SL|EC|EW|ZC|ME)\b/i.test(sample.commonName || '');
    const warnings = [];
    if (densityBatchMatch) {
      warnings.push('ERP Stock ปัจจุบันไม่มี Lot นี้ ระบบจึงใช้ Batch จากประวัติ Density ที่ใกล้วันส่งสินค้ามากที่สุด แต่ไม่นำวันที่ผลิตมาใช้');
    }
    if (!sample.batchNo || !sample.productionDate) {
      warnings.push('ไม่พบ Batch No. หรือวันที่ผลิตจริงจาก ERP (คำขอ COA, Stock หรือ MF)');
    }
    if (!lab.best && !legacyMatch && !aiResultData.ai) warnings.push('ไม่พบผล Lab ที่ชื่อสามัญและ Batch No. ตรงกัน');
    else if (!lab.best && legacyMatch?.matchKind === 'productHistory') {
      warnings.push('ระบบเลือก Batch จากผล Lab เดิมที่สูตรตรงกันและใกล้วันส่งสินค้า กรุณาตรวจสอบ Batch ก่อนบันทึก');
    }
    else if (lab.best && lab.best.matchKind !== 'exact') warnings.push('พบผล Lab จากเลขแบชที่ใกล้เคียง กรุณาตรวจสอบก่อนบันทึก');
    const missingResultFields = [
      !resultData.rows.some((row) => /^appearance$/i.test(row.testItem || '') && row.result && row.result !== '-') && 'Appearance',
      !resultData.rows.some((row) => isAiContentTestItem(row.testItem) && row.result && row.result !== '-') && '%AI',
      needsDensity && !resultData.rows.some((row) => /density/i.test(row.testItem || '') && row.result && row.result !== '-') && 'Density',
      !resultData.analysisDate && 'Date of analysis',
    ].filter(Boolean);
    if (missingResultFields.length) {
      warnings.push(`ยังไม่พบข้อมูล ${missingResultFields.join(', ')} สำหรับ Batch นี้ในฐานข้อมูล`);
    }
    if (resultData.physical?.raw && !resultData.physical.complete) warnings.push('ผลกายภาพบางคำยังไม่มีคำแปลภาษาอังกฤษ กรุณาตรวจสอบ');
    res.json({
      externalRequestId,
      source: {
        petitionNo: source.petitionNoSnapshot,
        customerSnapshot: source.customerSnapshot,
        externalCoaRequest: source.externalCoaRequest,
      },
      sample,
      results: resultData.rows,
      match: lab.best ? {
        petitionId: String(lab.best.petition._id),
        petitionNo: lab.best.petition.petitionNo,
        itemSeq: Number(lab.best.item.seq),
        batchNo: lab.best.item.batchNo || lab.best.item.lotNo || '',
        matchKind: lab.best.matchKind,
        batchScore: lab.best.batchScore,
      } : null,
      legacyMatch: legacyMatch ? {
        id: String(legacyMatch.row?._id || ''),
        sampleName: legacyMatch.row?.sample_name || '',
        batchNo: legacyMatch.batchNo,
        productionDate: legacyMatch.productionDate,
        analysisDate: legacyMatch.analysisDate,
        matchKind: legacyMatch.matchKind,
        score: legacyMatch.score,
      } : null,
      candidates,
      stockCandidates: sourceData.stockCandidates,
      mfCandidates: sourceData.mfCandidates,
      form: {
        template: formKindForCommonName(sample.commonName),
        aiCriteria: aiToleranceCriteriaForCommonName(sample.commonName) || '',
        needsDensity,
      },
      warnings,
      dataSources: {
        erp: true,
        stock: sourceData.stockCandidates.length > 0,
        mf: sourceData.mfCandidates.length > 0,
        lab: Boolean(lab.best || aiResultData.ai),
        coaHistory: false,
        legacyLab: Boolean(legacyMatch),
        density: Boolean(density),
      },
    });
  } catch (error) {
    res.status(errorStatus(error)).json({ error: error.message });
  }
});

router.get('/lab-ai-lookup', async (req, res) => {
  try {
    const batchNo = manualText(req.query.batchNo);
    const commonName = manualText(req.query.commonName);
    const sampleName = manualText(req.query.sampleName);
    if (!batchNo || !commonName) {
      throw errorWithStatus('กรุณาระบุ Batch No. และชื่อสามัญเพื่อค้นหาผล %AI', 400);
    }

    const productSearch = legacyProductSearchRegex(commonName);
    const [petitions, legacyRows] = await Promise.all([
      Petition.find({
        $or: [
          { 'items.commonName': commonNameRegex(commonName) },
          { 'items.commonName': productSearch },
          { 'items.sampleName': productSearch },
        ],
        status: { $ne: 'rejected' },
      }).sort({ updatedAt: -1 }).limit(200).lean(),
      LegacyLabResult.find({
        $or: [
          { batch_no: exactTrimmedRegex(batchNo) },
          { sample_name: commonNameRegex(commonName) },
          { sample_name: productSearch },
        ],
      }).lean(),
    ]);
    const sample = { batchNo, commonName, sampleName };
    const lab = await latestAiLabData(petitions, sample);
    const fullLabSelection = findBestLabItem(petitions, sample);
    const allowPreviousBatch = !isGmpCoaSample(sample);
    const fullLab = {
      ...fullLabSelection,
      best: fullLabSelection.candidates.find((candidate) => (
        candidate.matchKind === 'exact' || (allowPreviousBatch && candidate.matchKind === 'previous')
      )) || null,
    };
    const fullQcResults = lab.qcResults?.length
      ? lab.qcResults
      : fullLab.best
        ? await QCTestResult.find({
          petitionId: String(fullLab.best.petition._id), itemSeq: Number(fullLab.best.item.seq),
        }).sort({ updatedAt: -1 }).lean()
        : [];
    const fullResultData = resultRowsFromQc(fullQcResults, commonName);
    const legacySource = {
      sampleSnapshots: [{ sampleName, commonName }],
      externalCoaRequest: {},
    };
    const legacyMatch = findBestLegacyLabResult(legacyRows, legacySource, { batchNo, commonName, sampleName }, {
      requireAi: true, allowPreviousBatch,
    });
    const legacyAggregate = resultRowsFromLegacyLabs(legacyMatch?.matchingRows, commonName);
    const legacySingle = resultRowsFromLegacyLab(legacyMatch?.row, commonName);
    const legacyResultData = {
      ...legacyAggregate,
      rows: legacySingle.rows.map((row) => {
        if (isAiContentTestItem(row.testItem)) return legacyAggregate.rows[0] || row;
        if (/density/i.test(row.testItem || '') && legacyAggregate.density) {
          return { ...row, result: legacyAggregate.density };
        }
        if (/date\s*of\s*analysis/i.test(row.testItem || '') && legacyAggregate.analysisDate) {
          return { ...row, result: legacyAggregate.analysisDate };
        }
        return row;
      }),
    };
    const legacyMatchKind = legacyMatch?.matchKind === 'exactBatch' ? 'exact' : legacyMatch ? 'previous' : null;
    const labMatchRank = aiCandidateMatchRank(lab.best || {});
    const legacyMatchRank = aiCandidateMatchRank({ matchKind: legacyMatchKind });
    const useLegacy = Boolean(legacyResultData.ai && legacyMatchRank > labMatchRank);
    const resultData = useLegacy ? legacyResultData : lab.resultData;
    const ai = resultData.rows.find((row) => isAiContentTestItem(row.testItem)) || null;
    const resultBatchNo = useLegacy ? legacyMatch?.batchNo : (lab.best?.item?.batchNo || lab.best?.item?.lotNo);
    const fullBatchNo = fullLab.best?.item?.batchNo || fullLab.best?.item?.lotNo;
    const sameBatchSource = Boolean(resultBatchNo) && Boolean(fullBatchNo)
      && normalizeBatch(resultBatchNo) === normalizeBatch(fullBatchNo);
    // ไม่ผสมผลจากคนละ Batch: ถ้า fullLab กับ resultData จับคนละ Batch ให้ใช้ resultData (Batch ที่ตรงกับ match/ai) เพียงแหล่งเดียว
    const results = sameBatchSource
      ? mergeResultRows(fullResultData.rows, resultData.rows)
      : (resultData.rows.length ? resultData.rows : fullResultData.rows);
    // Density วัดจาก DMA 501 ตาม Batch ที่กรอกตรงตัว ใช้แทนค่าจาก Batch อื่นเสมอ
    const densityRows = mongoose.connection.readyState === 1
      ? await ResultDensity.find({ 'Sample name': new RegExp(escapeRegex(batchNo), 'i') }).sort({ _id: -1 }).limit(100).lean()
      : [];
    const exactDensity = densityForBatch(densityRows, batchNo);
    if (exactDensity && formKindForCommonName(commonName) !== 'grWpSp') {
      const densityRow = results.find((row) => /density/i.test(row.testItem || ''));
      if (densityRow) densityRow.result = exactDensity;
      else results.push({ testItem: 'Density at 30°C (g/cm³)', criteria: '-', result: exactDensity, unit: 'g/cm³', method: 'DMA 501' });
    }
    const match = useLegacy ? {
      petitionId: `legacy:${legacyMatch?.row?._id || ''}`,
      petitionNo: 'ผล Lab เดิม',
      itemSeq: 1,
      batchNo: legacyMatch.batchNo,
      matchKind: legacyMatch.matchKind === 'exactBatch' ? 'exact' : 'previous',
    } : lab.best ? {
      petitionId: String(lab.best.petition._id),
      petitionNo: lab.best.petition.petitionNo,
      itemSeq: Number(lab.best.item.seq),
      batchNo: lab.best.item.batchNo || lab.best.item.lotNo || batchNo,
      matchKind: lab.best.matchKind,
    } : fullLab.best ? {
      petitionId: String(fullLab.best.petition._id),
      petitionNo: fullLab.best.petition.petitionNo,
      itemSeq: Number(fullLab.best.item.seq),
      batchNo: fullLab.best.item.batchNo || fullLab.best.item.lotNo || batchNo,
      matchKind: fullLab.best.matchKind,
    } : lab.historyMatch;
    return res.json({
      batchNo,
      commonName,
      ai,
      results,
      analysisDate: resultData.analysisDate
        || fullResultData.analysisDate
        || normalizeIsoDate(lab.best?.petition?.approvedAt || lab.best?.petition?.labApprovedAt)
        || '',
      match: match || null,
    });
  } catch (error) {
    res.status(errorStatus(error)).json({ error: error.message });
  }
});

router.get('/eligible-petitions', async (_req, res) => {
  try {
    const petitions = await Petition.find(withHiddenPetitionsExcluded({ labApprovedAt: { $exists: true, $ne: null } }))
      .sort({ labApprovedAt: -1 })
      .limit(100)
      .lean();
    const petitionIds = petitions.map((petition) => petition._id);
    const historyPairs = petitions.flatMap((petition) => (petition.items || [])
      .map((item) => ({ commonName: item.commonName, batchNo: item.batchNo }))
      .filter((item) => coaHistoryKey(item.commonName, item.batchNo)));
    const [coas, labRequests] = await Promise.all([
      CoaDocument.find({
        $or: [
          { petitionId: { $in: petitionIds } },
          ...historyPairs.map((item) => ({
            sampleSnapshots: {
              $elemMatch: {
                commonName: exactTrimmedRegex(item.commonName),
                batchNo: exactTrimmedRegex(item.batchNo),
              },
            },
          })),
        ],
        status: { $in: ['approved', 'printed', 'reissued'] },
      }).sort({ updatedAt: -1 }).lean(),
      labRequestsForPetitionIds(petitionIds),
    ]);
    const activeByHistoryKey = firstActiveCoaByHistoryKey(coas);
    const activeByPetitionSeq = new Map();
    for (const coa of coas) {
      for (const seq of coa.selectedItemSeqs || []) {
        const key = `${coa.petitionId}:${seq}`;
        if (!activeByPetitionSeq.has(key)) {
          const sample = (coa.sampleSnapshots || []).find((item) => Number(item.itemSeq) === Number(seq)) || {};
          activeByPetitionSeq.set(key, activeCoaSummary(coa, sample));
        }
      }
    }
    const labSeqsByPetition = new Map();
    for (const labRequest of labRequests) {
      const key = String(labRequest.petitionId);
      if (!labSeqsByPetition.has(key)) labSeqsByPetition.set(key, new Set());
      if (labRequest.sampleSeq != null) labSeqsByPetition.get(key).add(Number(labRequest.sampleSeq));
    }
    res.json({
      items: petitions.map((petition) => {
        const labSeqs = labSeqsByPetition.get(String(petition._id)) || new Set();
        return {
          _id: petition._id,
          petitionNo: petition.petitionNo,
          labApprovedAt: petition.labApprovedAt,
          submittedBy: petition.submittedBy,
          items: (petition.items || [])
            .filter((item) => labSeqs.size === 0 || labSeqs.has(Number(item.seq)))
            .map((item) => ({
              seq: item.seq,
              sampleName: item.sampleName,
              commonName: item.commonName,
              batchNo: item.batchNo,
              lotNo: item.lotNo,
              productionDate: item.productionDate || item.labelSampledDate,
              activeCoa: activeByPetitionSeq.get(`${petition._id}:${item.seq}`)
                || activeByHistoryKey.get(coaHistoryKey(item.commonName, item.batchNo))
                || null,
            })),
        };
      }),
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/source-data/:petitionId', async (req, res) => {
  try {
    const selectedItemSeqs = String(req.query.itemSeqs || '').split(',').filter(Boolean).map(Number);
    const source = await loadCoaSource(req.params.petitionId, selectedItemSeqs);
    const { customerSnapshot, sampleSnapshots } = buildCoaSnapshots(source);
    res.json({ results: [...buildCoaFormOptions(source), ...buildCoaParameterOptions(source)], customerSnapshot, sampleSnapshots });
  } catch (error) {
    res.status(errorStatus(error)).json({ error: error.message });
  }
});

router.post('/manual', async (req, res) => {
  try {
    const actor = await actorFromRequest(req.body);
    const externalLink = externalCoaLink(req.body);
    await assertExternalCoaRequest(externalLink);
    const petition = req.body.petitionId || !externalLink
      ? await assertLabApprovedPetition(req.body.petitionId)
      : { petitionNo: externalLink.saleOrderNo, items: [{ seq: externalLink.line || 1 }] };
    const selectedItems = selectedItemsFromPetition(petition, req.body.selectedItemSeqs);
    const selectedItemSeqs = selectedItems.map((item) => item.seq);
    const snapshots = buildManualSnapshots(petition, selectedItemSeqs, req.body);
    const customerSnapshot = manualCustomerSnapshot(req.body);
    const doc = await withCoaTransaction(async (session) => {
      const created = await createCoaDocument({
        entryMode: 'manual',
        petitionId: petition._id,
        petitionNoSnapshot: petition.petitionNo,
        externalCoaRequest: externalLink,
        selectedItemSeqs,
        customerSnapshot,
        ...snapshots,
        remark: manualText(req.body.remark),
        status: 'draft',
        createdBy: actor,
        updatedBy: actor,
      }, session);
      await writeCoaAuditEvent(created, 'created', actor, 'สร้างร่าง COA จากแบบกรอกข้อมูล', {
        selectedItemSeqs: created.selectedItemSeqs,
        entryMode: 'manual',
      }, CoaAuditLog, session);
      return created;
    });
    res.status(201).json(doc);
  } catch (error) {
    res.status(errorStatus(error)).json({ error: error.message });
  }
});

router.post('/', async (req, res) => {
  try {
    const actor = await actorFromRequest(req.body);
    const petition = await assertLabApprovedPetition(req.body.petitionId);
    const selectedItems = selectedItemsFromPetition(petition, req.body.selectedItemSeqs);
    const selectedItemSeqs = selectedItems.map((item) => item.seq);
    const snapshots = await freezeSnapshots(petition._id, selectedItemSeqs, req.body.formSelections);
    const doc = await withCoaTransaction(async (session) => {
      const created = await createCoaDocument({
        entryMode: 'source',
        petitionId: petition._id,
        petitionNoSnapshot: petition.petitionNo,
        selectedItemSeqs,
        ...snapshots,
        remark: String(req.body.remark || ''),
        status: 'draft',
        createdBy: actor,
        updatedBy: actor,
      }, session);
      await writeCoaAuditEvent(created, 'created', actor, 'สร้างร่าง COA', {
        selectedItemSeqs: created.selectedItemSeqs,
      }, CoaAuditLog, session);
      return created;
    });
    res.status(201).json(doc);
  } catch (error) {
    res.status(errorStatus(error)).json({ error: error.message });
  }
});

router.get('/:id', async (req, res) => {
  try {
    const doc = await CoaDocument.findById(objectId(req.params.id)).lean();
    if (!doc) return res.status(404).json({ error: 'ไม่พบ COA' });
    const audit = await CoaAuditLog.find({ coaId: doc._id }).sort({ createdAt: -1 }).lean();
    res.json({ ...doc, audit });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

router.patch('/:id', async (req, res) => {
  try {
    const actor = await actorFromRequest(req.body);
    const doc = await CoaDocument.findById(objectId(req.params.id));
    if (!doc) return res.status(404).json({ error: 'ไม่พบ COA' });
    assertCanTransition(doc.status, 'update', actor);
    if (doc.sourceType === 'erpManual' && (req.body.sample || req.body.samples)) {
      doc.set(manualCoaDraftSnapshots(req.body, doc.selectedItemSeqs[0]));
    }
    if (req.body.selectedItemSeqs && doc.sourceType !== 'erpManual') {
      const petition = await assertLabApprovedPetition(doc.petitionId);
      doc.selectedItemSeqs = selectedItemsFromPetition(petition, req.body.selectedItemSeqs)
        .map((item) => item.seq);
      const snapshots = await freezeSnapshots(doc.petitionId, doc.selectedItemSeqs, req.body.formSelections ?? doc.formSelections);
      doc.set(snapshots);
    }
    if (typeof req.body.remark === 'string') doc.remark = req.body.remark;
    doc.updatedBy = actor;
    const updated = await withCoaTransaction(async (session) => {
      await doc.save(session ? { session } : undefined);
      await writeCoaAuditEvent(doc, 'updated', actor, 'แก้ไขร่าง COA', {}, CoaAuditLog, session);
      return doc;
    });
    res.json(updated);
  } catch (error) {
    res.status(errorStatus(error)).json({ error: error.message });
  }
});

router.post('/:id/submit', async (req, res) => {
  try {
    const actor = await actorFromRequest(req.body);
    const doc = await CoaDocument.findById(objectId(req.params.id));
    if (!doc) return res.status(404).json({ error: 'ไม่พบ COA' });
    if (doc.sourceType === 'erpManual' && !isQcLine(actor) && !isSyntheticDevActor(actor)) {
      return res.status(403).json({ error: 'COA จาก ERP ต้องผ่านการตรวจสอบและกดเสร็จสิ้นโดย QC Line' });
    }
    const snapshots = doc.sourceType === 'erpManual' ? validateManualCoa(doc)
      : doc.entryMode === 'manual' ? {}
      : await freezeSnapshots(doc.petitionId, doc.selectedItemSeqs, doc.formSelections);
    doc.$locals.allowIssuedSnapshotMutation = true;
    const { doc: updated } = await withCoaTransaction((session) => applyCoaLifecycleAction({
      doc,
      action: 'submit',
      actor,
      note: 'ส่งอนุมัติ COA',
      CoaAuditLogModel: CoaAuditLog,
      session,
      update: { ...snapshots, approval: { ...doc.approval, submittedBy: actor, submittedAt: new Date() } },
    }));
    res.json(updated);
  } catch (error) {
    res.status(errorStatus(error)).json({ error: error.message });
  }
});

router.post('/:id/approve', async (req, res) => {
  try {
    const actor = await actorFromRequest(req.body);
    const doc = await CoaDocument.findById(objectId(req.params.id));
    if (!doc) return res.status(404).json({ error: 'ไม่พบ COA' });
    if (!canReviewCoa(actor, doc)) return res.status(403).json({ error: 'อนุมัติ COA ได้เฉพาะ QC Head หรือ Admin' });
    if (doc.sourceType === 'erpManual') {
      const submittedEmail = String(doc.approval?.submittedBy?.email || '').trim().toLowerCase();
      if (!doc.approval?.submittedAt || !submittedEmail) {
        return res.status(409).json({ error: 'COA จาก ERP ต้องผ่าน QC Line ก่อนอนุมัติ' });
      }
    }
    assertCanTransition(doc.status, 'approve', actor, doc);
    if (doc.sourceType !== 'erpManual' && doc.petitionId) await assertLabApprovedPetition(doc.petitionId);
    const missingSnapshots = !doc.sampleSnapshots?.length || !doc.resultSnapshots?.length || !doc.trendSnapshots?.length;
    const snapshots = doc.sourceType === 'erpManual' ? validateManualCoa(doc)
      : doc.entryMode === 'manual' || !missingSnapshots ? {}
      : await freezeSnapshots(doc.petitionId, doc.selectedItemSeqs, doc.formSelections);
    const update = {
      ...snapshots,
      approval: { ...doc.approval, approvedBy: actor, approvedAt: new Date() },
    };
    // เลข/แฟ้มยึดปีที่สร้างเอกสาร: งานค้างปี 2569 ที่อนุมัติในปี 2570 ยังอยู่แฟ้ม 2569 ไม่ปนกับเลข 0001 ของปีใหม่
    if (!doc.coaNo) Object.assign(update, await nextCoaNumber(doc.createdAt ? new Date(doc.createdAt) : new Date()));
    doc.$locals.allowIssuedSnapshotMutation = true;
    const action = {
      doc,
      action: 'approve',
      actor,
      note: 'อนุมัติ COA',
      CoaAuditLogModel: CoaAuditLog,
      update,
    };
    let updated;
    if (doc.sourceCoaId && supportsCoaTransactions()) {
      const session = await CoaDocument.startSession();
      try {
        await session.withTransaction(async () => {
          if (typeof doc.$session === 'function') doc.$session(session);
          ({ doc: updated } = await applyCoaLifecycleAction({ ...action, session }));
          await applySupersession({
            sourceCoaId: updated.sourceCoaId,
            revisionCoaId: updated._id,
            CoaDocumentModel: CoaDocument,
            CoaAuditLogModel: CoaAuditLog,
            actor,
            note: 'แทนที่ด้วย COA ฉบับแก้ไข',
            session,
          });
        });
      } finally {
        await session.endSession();
      }
    } else if (doc.sourceCoaId) {
      // ponytail: MongoDB เครื่องเดี่ยวไม่มี transaction อัปเดตทีละขั้น; เปลี่ยนเป็น replica set เพื่อให้ atomic
      ({ doc: updated } = await applyCoaLifecycleAction(action));
      await applySupersession({
        sourceCoaId: updated.sourceCoaId,
        revisionCoaId: updated._id,
        CoaDocumentModel: CoaDocument,
        CoaAuditLogModel: CoaAuditLog,
        actor,
        note: 'แทนที่ด้วย COA ฉบับแก้ไข',
        allowWithoutTransaction: true,
      });
    } else {
      ({ doc: updated } = await withCoaTransaction((session) => applyCoaLifecycleAction({ ...action, session })));
    }
    res.json(updated);
  } catch (error) {
    res.status(errorStatus(error)).json({ error: error.message });
  }
});

router.post('/:id/reject', async (req, res) => {
  try {
    const actor = await actorFromRequest(req.body);
    const reason = String(req.body.reason || '').trim();
    if (!reason) return res.status(400).json({ error: 'ต้องระบุเหตุผลการปฏิเสธ' });
    const doc = await CoaDocument.findById(objectId(req.params.id));
    if (!doc) return res.status(404).json({ error: 'ไม่พบ COA' });
    if (!canReviewCoa(actor, doc)) return res.status(403).json({ error: 'ปฏิเสธ COA ได้เฉพาะ QC Head หรือ Admin' });
    const { doc: updated } = await withCoaTransaction((session) => applyCoaLifecycleAction({
      doc,
      action: 'reject',
      actor,
      note: reason,
      CoaAuditLogModel: CoaAuditLog,
      session,
      update: { approval: { ...doc.approval, rejectedBy: actor, rejectedAt: new Date(), rejectReason: reason } },
    }));
    res.json(updated);
  } catch (error) {
    res.status(errorStatus(error)).json({ error: error.message });
  }
});

router.post('/:id/revise', async (req, res) => {
  try {
    const actor = await actorFromRequest(req.body);
    const source = await CoaDocument.findById(objectId(req.params.id)).lean();
    if (!source) return res.status(404).json({ error: 'ไม่พบ COA' });
    assertCanTransition(source.status, 'revise', actor);
    const doc = await withCoaTransaction(async (session) => {
      const created = await createCoaDocument({
        entryMode: source.entryMode || 'source',
        coaNo: source.coaNo,
        coaYear: source.coaYear,
        sequence: source.sequence,
        revision: Number(source.revision || 0) + 1,
        status: 'revisionDraft',
        petitionId: source.petitionId,
        sourceType: source.sourceType,
        externalRequestId: source.externalRequestId,
        petitionNoSnapshot: source.petitionNoSnapshot,
        externalCoaRequest: source.externalCoaRequest,
        selectedItemSeqs: source.selectedItemSeqs,
        customerSnapshot: source.customerSnapshot,
        sampleSnapshots: source.sampleSnapshots,
        resultSnapshots: source.resultSnapshots,
        trendSnapshots: source.trendSnapshots,
        formSelections: source.formSelections,
        sourceCoaId: source._id,
        remark: source.remark,
        createdBy: actor,
        updatedBy: actor,
      }, session);
      await writeCoaAuditEvent(created, 'revisionCreated', actor, 'สร้างร่างแก้ไข COA', {
        sourceCoaId: source._id,
      }, CoaAuditLog, session);
      return created;
    });
    res.status(201).json(doc);
  } catch (error) {
    res.status(errorStatus(error)).json({ error: error.message });
  }
});

router.post('/:id/cancel', async (req, res) => {
  try {
    const actor = await actorFromRequest(req.body);
    if (!isQcHead(actor)) return res.status(403).json({ error: 'ยกเลิก COA ได้เฉพาะ QC Head' });
    const reason = String(req.body.reason || '').trim();
    if (!reason) return res.status(400).json({ error: 'ต้องระบุเหตุผลการยกเลิก' });
    const doc = await CoaDocument.findById(objectId(req.params.id));
    if (!doc) return res.status(404).json({ error: 'ไม่พบ COA' });
    const { doc: updated } = await withCoaTransaction((session) => applyCoaLifecycleAction({
      doc,
      action: 'cancel',
      actor,
      note: reason,
      CoaAuditLogModel: CoaAuditLog,
      session,
      update: { cancel: { cancelledBy: actor, cancelledAt: new Date(), reason } },
    }));
    res.json(updated);
  } catch (error) {
    res.status(errorStatus(error)).json({ error: error.message });
  }
});

router.post('/:id/print-event', async (req, res) => {
  try {
    const actor = await actorFromRequest(req.body);
    const doc = await CoaDocument.findById(objectId(req.params.id));
    if (!doc) return res.status(404).json({ error: 'ไม่พบ COA' });
    const printedAt = new Date();
    const { doc: updated } = await withCoaTransaction((session) => applyCoaLifecycleAction({
      doc,
      action: 'print',
      actor,
      note: 'บันทึกการพิมพ์ COA',
      CoaAuditLogModel: CoaAuditLog,
      session,
      metadata: { copies: req.body.copies, outputMode: req.body.outputMode },
      update: {
        print: {
          ...doc.print,
          printCount: Number(doc.print?.printCount || 0) + 1,
          lastPrintedAt: printedAt,
          lastPrintedBy: actor,
          printEvents: [
            ...(doc.print?.printEvents || []),
            {
              event: req.body.event || 'printDialogOpened',
              printedAt,
              printedBy: actor,
              copies: Number(req.body.copies || 1),
              outputMode: req.body.outputMode || 'local',
            },
          ],
        },
      },
    }));
    res.json(updated);
  } catch (error) {
    res.status(errorStatus(error)).json({ error: error.message });
  }
});

router.delete('/:id', async (req, res) => {
  try {
    const actor = await actorFromRequest(req.body);
    const coaId = objectId(req.params.id);
    const doc = await CoaDocument.findById(coaId);
    if (!doc) return res.status(404).json({ error: 'ไม่พบ COA' });
    const isDraftCreator = doc.status === 'draft'
      && actor.email
      && String(doc.createdBy?.email || '').trim().toLowerCase() === actor.email.trim().toLowerCase();
    if (!isQcHead(actor) && !isDraftCreator) {
      return res.status(403).json({ error: 'ลบร่าง COA ได้เฉพาะผู้สร้างหรือ QC Head' });
    }
    await withCoaTransaction(async (session) => {
      await CoaAuditLog.deleteMany({ coaId }, session ? { session } : undefined);
      await CoaDocument.deleteOne({ _id: coaId }, session ? { session } : undefined);
    });
    res.json({ ok: true });
  } catch (error) {
    res.status(errorStatus(error)).json({ error: error.message });
  }
});

module.exports = router;
module.exports.freezeSnapshots = freezeSnapshots;
module.exports.actorFromRequest = actorFromRequest;
module.exports.isSyntheticDevActor = isSyntheticDevActor;
module.exports.withCoaTransaction = withCoaTransaction;
module.exports.externalCoaRowsToDocuments = externalCoaRowsToDocuments;
module.exports.groupExternalCoaDocumentsByProductionDate = groupExternalCoaDocumentsByProductionDate;
module.exports.dedupeExternalCoaSamples = dedupeExternalCoaSamples;
module.exports.enrichExternalCoaDocumentsWithErpLots = enrichExternalCoaDocumentsWithErpLots;
module.exports.attachDensityToExternalCoaDocuments = attachDensityToExternalCoaDocuments;
module.exports.enrichExternalCoaDocumentsWithHistory = enrichExternalCoaDocumentsWithHistory;
module.exports.enrichExternalCoaDocumentsWithHistoricalBatches = enrichExternalCoaDocumentsWithHistoricalBatches;
module.exports.productionPetitionMatchClausesForExternalRows = productionPetitionMatchClausesForExternalRows;
module.exports.legacyProductSearchRegex = legacyProductSearchRegex;
module.exports.requestedCoaRowsFromPetition = requestedCoaRowsFromPetition;
module.exports.sortCoaRows = sortCoaRows;
module.exports.fetchExternalCoaDocuments = fetchExternalCoaDocuments;
module.exports.persistExternalCoaDocuments = persistExternalCoaDocuments;
module.exports.loadPersistedExternalCoaDocuments = loadPersistedExternalCoaDocuments;
module.exports.externalRequestMatchesDocument = externalRequestMatchesDocument;
module.exports.clearExternalCoaDocumentsCache = () => { externalCoaDocumentsCache = null; };
