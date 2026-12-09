'use strict';

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const mongoose = require('mongoose');
const CoaAuditLog = require('../models/CoaAuditLog');
const CoaDocument = require('../models/CoaDocument');
const Petition = require('../models/Petition');
const QCTestResult = require('../models/QCTestResult');
const { batchSimilarity, normalizeText, resultRowsFromQc } = require('../lib/coaErp');

const COMMIT = process.argv.includes('--commit');
const URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/LIS-DB';
const BROMADIOLONE = /^BROMADIOLONE\s+0\.005%(?:\s|$)/i;

async function exactQcRows(petitions, sample) {
  const matches = [];
  for (const petition of petitions) for (const item of petition.items || []) {
    if (normalizeText(item.commonName) !== normalizeText(sample.commonName)) continue;
    if (batchSimilarity(sample.batchNo, item.batchNo || item.lotNo) !== 1) continue;
    const results = await QCTestResult.find({ petitionId: String(petition._id), itemSeq: Number(item.seq) }).lean();
    const data = resultRowsFromQc(results, sample.commonName);
    if (!data.waxBlockWeight) continue;
    matches.push({ petition, data, approvedTime: Date.parse(petition.approvedAt || petition.labApprovedAt) || 0 });
  }
  return matches.sort((left, right) => right.approvedTime - left.approvedTime)[0] || null;
}

async function main() {
  await mongoose.connect(URI);
  const [documents, petitions] = await Promise.all([
    CoaDocument.find({
      status: { $in: ['draft', 'pendingApproval', 'revisionDraft'] },
      'sampleSnapshots.commonName': BROMADIOLONE,
    }),
    Petition.find({
      $or: [{ approvedAt: { $exists: true, $ne: null } }, { labApprovedAt: { $exists: true, $ne: null } }],
      status: { $ne: 'rejected' }, 'items.commonName': BROMADIOLONE,
    }).lean(),
  ]);
  const changed = [];
  for (const document of documents) {
    const seen = new Set();
    const samples = [];
    const removedSeqs = new Set();
    for (const sample of document.sampleSnapshots || []) {
      const key = [normalizeText(sample.commonName), normalizeText(sample.batchNo), String(sample.productionDate || '').slice(0, 10)].join('|');
      if (seen.has(key)) removedSeqs.add(Number(sample.itemSeq));
      else { seen.add(key); samples.push(sample); }
    }
    const results = (document.resultSnapshots || []).filter((row) => !removedSeqs.has(Number(row.itemSeq)));
    const changes = [];
    for (const sample of samples) {
      const exact = await exactQcRows(petitions, sample);
      if (!exact) continue;
      const sourceRow = exact.data.rows.find((row) => /wax\s*block\s*size/i.test(row.testItem || ''));
      const storedRow = results.find((row) => Number(row.itemSeq) === Number(sample.itemSeq) && /wax\s*block\s*size/i.test(row.testItem || ''));
      if (storedRow?.result === sourceRow.result && storedRow?.unit === sourceRow.unit) continue;
      changes.push({ itemSeq: sample.itemSeq, batchNo: sample.batchNo, previous: storedRow?.result || '', result: sourceRow.result, petitionNo: exact.petition.petitionNo });
      if (!COMMIT) continue;
      if (storedRow) Object.assign(storedRow, sourceRow, { itemSeq: sample.itemSeq });
      else results.push({ ...sourceRow, itemSeq: sample.itemSeq });
    }
    if (!changes.length && !removedSeqs.size) continue;
    changed.push({ coaNo: document.coaNo || '(draft)', removedDuplicates: removedSeqs.size, changes });
    if (!COMMIT) continue;
    document.sampleSnapshots = samples;
    document.selectedItemSeqs = samples.map((sample) => Number(sample.itemSeq));
    document.resultSnapshots = results;
    await document.save();
    await CoaAuditLog.create({
      coaId: document._id, coaNo: document.coaNo, petitionId: document.petitionId, petitionNo: document.petitionNoSnapshot,
      event: 'updated', actor: { name: 'LIS repair script', email: 'system@lis.local', role: 'system' },
      note: 'เติมน้ำหนักก้อน Bromadiolone จากผล QC และลบ Batch ซ้ำใน COA',
      metadata: { script: 'repair-coa-bromadiolone-weight', removedItemSeqs: [...removedSeqs], changes },
    });
  }
  console.log(JSON.stringify({ mode: COMMIT ? 'commit' : 'dry-run', documents: changed.length, changed }, null, 2));
  await mongoose.disconnect();
}

main().catch(async (error) => {
  console.error(error.stack || error.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
