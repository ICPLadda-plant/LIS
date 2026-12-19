'use strict';

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const mongoose = require('mongoose');
const CoaAuditLog = require('../models/CoaAuditLog');
const CoaDocument = require('../models/CoaDocument');

const COMMIT = process.argv.includes('--commit');
const URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/LIS-DB';
const BATCHES = [
  { batchNo: '26S-FPN0.3-225', productionDate: '2026-12-16' },
  { batchNo: '26S-FPN0.3-226', productionDate: '2026-12-17' },
  { batchNo: '26S-FPN0.3-217', productionDate: '2026-12-14' },
];

async function main() {
  await mongoose.connect(URI);
  const document = await CoaDocument.findOne({
    coaNo: '13942026',
    'externalCoaRequest.saleOrderNo': 'SO26120046',
    status: { $in: ['draft', 'pendingApproval', 'revisionDraft', 'pendingRevisionApproval'] },
  });
  if (!document) throw new Error('ไม่พบ COA 13942026 ที่แก้ไขได้');

  const source = document.sampleSnapshots[0]?.toObject?.() || document.sampleSnapshots[0] || {};
  const before = (document.sampleSnapshots || []).map(({ batchNo, productionDate }) => ({ batchNo, productionDate }));
  const samples = BATCHES.map((batch, index) => ({
    ...source, ...batch, itemSeq: 10000 + index, ...(index ? { sourceItemSeq: 10000 } : {}),
    lotNo: batch.batchNo,
  }));
  const result = { mode: COMMIT ? 'commit' : 'dry-run', coaNo: document.coaNo, statusBefore: document.status, before, after: BATCHES };

  if (COMMIT) {
    document.status = 'draft';
    document.selectedItemSeqs = samples.map((sample) => sample.itemSeq);
    document.sampleSnapshots = samples;
    document.resultSnapshots = [];
    document.trendSnapshots = samples.map(({ itemSeq, sampleName, commonName }) => ({ itemSeq, sampleName, commonName }));
    document.formSelections = undefined;
    document.approval = undefined;
    await document.save();
    await CoaAuditLog.create({
      coaId: document._id, coaNo: document.coaNo, petitionNo: document.petitionNoSnapshot, event: 'updated',
      actor: { name: 'LIS repair script', email: 'system@lis.local', role: 'system' },
      note: 'อัปเดต Batch ของ SO26120046 ตามคำขอล่าสุด และล้างผลวิเคราะห์ของ Batch เดิม',
      metadata: { script: 'repair-coa-so26120046', before, after: BATCHES },
    });
  }
  console.log(JSON.stringify(result, null, 2));
  await mongoose.disconnect();
}

main().catch(async (error) => {
  console.error(error.stack || error.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
