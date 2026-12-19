'use strict';

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const mongoose = require('mongoose');
const CoaAuditLog = require('../models/CoaAuditLog');
const CoaDocument = require('../models/CoaDocument');
const LabRequest = require('../models/LabRequest');
const Petition = require('../models/Petition');
const { fetchErpReferences, normalizeIsoDate } = require('../lib/coaErp');
const coaRoutes = require('../routes/coaDocuments');

const COMMIT = process.argv.includes('--commit');
const URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/LIS-DB';
const EDITABLE_STATUSES = ['draft', 'pendingApproval', 'revisionDraft', 'pendingRevisionApproval'];

function batchSignature(samples = []) {
  return samples.map((sample) => [
    String(sample.batchNo || '').trim().toUpperCase(),
    normalizeIsoDate(sample.productionDate),
  ].join('|')).sort().join(',');
}

function sourceLine(sample) {
  return Number(sample.sourceItemSeq || sample.itemSeq);
}

function samplesForDocument(document, requests) {
  const saleOrderNo = String(document.externalCoaRequest?.saleOrderNo || '').trim().toUpperCase();
  const lines = new Set((document.sampleSnapshots || []).map(sourceLine).filter(Number.isFinite));
  const externalLine = Number(document.externalCoaRequest?.line);
  if (Number.isFinite(externalLine)) lines.add(externalLine);
  const matches = requests.filter((request) => (
    String(request.externalCoaRequest?.saleOrderNo || '').trim().toUpperCase() === saleOrderNo
  )).flatMap((request) => request.sampleSnapshots || []).filter((sample) => lines.has(sourceLine(sample)));
  return matches.map((sample, index) => ({ ...sample, itemSeq: sourceLine(sample) + index }));
}

async function main() {
  await mongoose.connect(URI);
  coaRoutes.clearExternalCoaDocumentsCache();
  const [requests, references] = await Promise.all([
    coaRoutes.fetchExternalCoaDocuments(),
    fetchErpReferences(),
  ]);
  const clauses = coaRoutes.productionPetitionMatchClausesForExternalRows(requests);
  const petitions = clauses.length ? await Petition.find({
    status: { $ne: 'rejected' }, $or: clauses,
  }).sort({ updatedAt: -1 }).lean() : [];
  const labRequests = petitions.length ? await LabRequest.find({
    petitionId: { $in: petitions.map((petition) => petition._id) },
  }).lean() : [];
  const refreshed = coaRoutes.dedupeExternalCoaSamples(
    coaRoutes.enrichExternalCoaDocumentsWithErpLots(requests, references, petitions, labRequests),
  );
  const grouped = coaRoutes.groupExternalCoaDocumentsByProductionDate(refreshed);
  const samples = refreshed.flatMap((request) => request.sampleSnapshots || []);
  const saleOrderNos = [...new Set(requests.map((request) => request.externalCoaRequest?.saleOrderNo).filter(Boolean))];
  const documents = await CoaDocument.find({
    status: { $in: EDITABLE_STATUSES },
    'externalCoaRequest.saleOrderNo': { $in: saleOrderNos },
  });
  const changes = [];

  for (const document of documents) {
    const nextSamples = samplesForDocument(document, refreshed);
    if (!nextSamples.length) continue;
    const before = batchSignature(document.sampleSnapshots);
    const after = batchSignature(nextSamples);
    if (before === after) continue;
    changes.push({
      coaNo: document.coaNo, saleOrderNo: document.externalCoaRequest?.saleOrderNo,
      status: document.status, before, after,
    });
    if (!COMMIT) continue;
    const wasRevision = ['revisionDraft', 'pendingRevisionApproval'].includes(document.status);
    document.status = wasRevision ? 'revisionDraft' : 'draft';
    document.sampleSnapshots = nextSamples;
    document.selectedItemSeqs = nextSamples.map((sample) => Number(sample.itemSeq));
    document.resultSnapshots = [];
    document.trendSnapshots = nextSamples.map(({ itemSeq, sampleName, commonName }) => ({ itemSeq, sampleName, commonName }));
    document.formSelections = undefined;
    document.approval = undefined;
    await document.save();
    await CoaAuditLog.create({
      coaId: document._id, coaNo: document.coaNo, petitionNo: document.petitionNoSnapshot, event: 'updated',
      actor: { name: 'LIS ERP COA refresh', email: 'system@lis.local', role: 'system' },
      note: 'รีเฟรช Batch และวันที่ผลิตจาก ERP, MF และใบตรวจ Lab ล่าสุด',
      metadata: { script: 'refresh-all-erp-coa-batches', before, after },
    });
  }

  if (COMMIT) await coaRoutes.persistExternalCoaDocuments(grouped);
  console.log(JSON.stringify({
    mode: COMMIT ? 'commit' : 'dry-run',
    requests: requests.length, samples: samples.length,
    resolved: samples.filter((sample) => sample.batchNo && sample.productionDate).length,
    unresolved: samples.filter((sample) => !sample.batchNo || !sample.productionDate).length,
    editableDocuments: documents.length, changedDocuments: changes.length, changes,
  }, null, 2));
  await mongoose.disconnect();
}

main().catch(async (error) => {
  console.error(error.stack || error.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
