'use strict';

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const mongoose = require('mongoose');
const CoaDocument = require('../models/CoaDocument');
const CoaAuditLog = require('../models/CoaAuditLog');
const Petition = require('../models/Petition');
const QCTestResult = require('../models/QCTestResult');
const { batchSimilarity, normalizeText, resultRowsFromQc } = require('../lib/coaErp');
const { isAiContentTestItem } = require('../lib/aiToleranceCriteria');

const COMMIT = process.argv.includes('--commit');
const URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/LIS-DB';
const EDITABLE_STATUSES = ['draft', 'pendingApproval', 'revisionDraft'];

async function exactApprovedResult(petitions, sample) {
  const candidates = [];
  for (const petition of petitions) {
    for (const item of petition.items || []) {
      if (normalizeText(item.commonName) !== normalizeText(sample.commonName)) continue;
      if (batchSimilarity(sample.batchNo, item.batchNo || item.lotNo) !== 1) continue;
      const results = await QCTestResult.find({
        petitionId: String(petition._id), itemSeq: Number(item.seq),
      }).lean();
      const data = resultRowsFromQc(results, sample.commonName);
      if (!data.ai) continue;
      candidates.push({
        petition, item, data,
        approvedTime: Date.parse(petition.labApprovedAt || petition.approvedAt) || 0,
      });
    }
  }
  return candidates.sort((left, right) => right.approvedTime - left.approvedTime)[0] || null;
}

async function main() {
  await mongoose.connect(URI);
  const [documents, petitions] = await Promise.all([
    CoaDocument.find({
      status: { $in: EDITABLE_STATUSES },
      'sampleSnapshots.analysisBatchNo': { $exists: true, $nin: ['', null] },
    }),
    Petition.find({
      $or: [{ labApprovedAt: { $exists: true, $ne: null } }, { approvedAt: { $exists: true, $ne: null } }],
      status: { $ne: 'rejected' },
    }).lean(),
  ]);
  const changes = [];
  for (const document of documents) {
    const documentChanges = [];
    for (const sample of document.sampleSnapshots || []) {
      if (!sample.analysisBatchNo || sample.analysisBatchNo.trim() === (sample.batchNo || '').trim()) continue;
      const exact = await exactApprovedResult(petitions, sample);
      if (!exact) continue;
      const aiRow = (document.resultSnapshots || []).find((row) => (
        Number(row.itemSeq) === Number(sample.itemSeq) && isAiContentTestItem(row.testItem)
      ));
      if (!aiRow) continue;
      const exactAiRow = exact.data.rows.find((row) => isAiContentTestItem(row.testItem));
      const dateRow = (document.resultSnapshots || []).find((row) => (
        Number(row.itemSeq) === Number(sample.itemSeq) && /date\s*of\s*analysis/i.test(row.testItem || '')
      ));
      const change = {
        itemSeq: sample.itemSeq, batchNo: sample.batchNo, previousBatchNo: sample.analysisBatchNo,
        previousResult: aiRow.result, result: exact.data.ai.result,
        analysisDate: exact.data.analysisDate, petitionNo: exact.petition.petitionNo,
      };
      documentChanges.push(change);
      if (!COMMIT) continue;
      sample.analysisBatchNo = undefined;
      aiRow.result = exactAiRow.result;
      aiRow.criteria = exactAiRow.criteria;
      aiRow.unit = exactAiRow.unit;
      aiRow.method = exactAiRow.method;
      if (dateRow && exact.data.analysisDate) dateRow.result = exact.data.analysisDate;
    }
    if (!documentChanges.length) continue;
    changes.push({ coaNo: document.coaNo || '(draft)', status: document.status, changes: documentChanges });
    if (!COMMIT) continue;
    document.markModified('sampleSnapshots');
    document.markModified('resultSnapshots');
    await document.save();
    await CoaAuditLog.create({
      coaId: document._id, coaNo: document.coaNo, petitionId: document.petitionId,
      petitionNo: document.petitionNoSnapshot, event: 'updated',
      actor: { name: 'LIS repair script', email: 'system@lis.local', role: 'system' },
      note: 'แก้ผล %AI ให้ใช้ Batch ตรงที่อนุมัติแล้ว',
      metadata: { script: 'repair-coa-exact-ai', changes: documentChanges },
    });
  }
  console.log(JSON.stringify({ mode: COMMIT ? 'commit' : 'dry-run', documents: changes.length, changes }, null, 2));
  await mongoose.disconnect();
}

main().catch(async (error) => {
  console.error(error.stack || error.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
