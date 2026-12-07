// Backfill: send per-label status (labels) of open Production petitions to Production once.
// Usage: node server/scripts/backfill-production-labels.js [--send] [P-2612-0031 ...]
// Default is dry-run (lists petitions only). Re-run safe: syncPetition skips petitions whose lastSyncKey is unchanged.
const OPEN_QUERY = {
  'productionWorkflow.requestNo': { $exists: true, $ne: '' },
  'sampleLabelNumbers.groups.0': { $exists: true },
  status: { $nin: ['approved', 'rejected'] },
  deletedAt: null,
  'cancellation.at': { $exists: false },
};

function buildQuery(petitionNos = []) {
  return petitionNos.length ? { ...OPEN_QUERY, petitionNo: { $in: petitionNos } } : { ...OPEN_QUERY };
}

async function run({ argv, Petition, syncPetition, buildCallbackBody, log = console.log }) {
  const send = argv.includes('--send');
  const nos = argv.filter((a) => !a.startsWith('--'));
  const docs = await Petition.find(buildQuery(nos)).lean();
  const counts = { total: docs.length, sent: 0, unchanged: 0, skipped: 0, failed: 0 };
  for (const doc of docs) {
    const labels = buildCallbackBody(doc)?.labels || [];
    const summary = labels.map((l) => `${l.label_no}:${l.status}`).join(', ');
    if (!send) { log(`[dry-run] ${doc.petitionNo} ${doc.productionWorkflow.requestNo} ${summary}`); continue; }
    try {
      const r = await syncPetition(doc._id);
      if (r?.unchanged) counts.unchanged++; else if (r?.skipped) counts.skipped++; else counts.sent++;
      log(`${doc.petitionNo} ${r?.unchanged ? 'unchanged' : r?.skipped ? 'skipped' : 'sent'} ${summary}`);
    } catch (e) {
      counts.failed++;
      log(`${doc.petitionNo} FAILED ${e.message}`);
    }
  }
  log(`${send ? 'done' : 'dry-run'}: ${JSON.stringify(counts)}`);
  return counts;
}

if (require.main === module) {
  require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
  const mongoose = require('mongoose');
  (async () => {
    await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/LIS-DB');
    const { syncPetition, buildCallbackBody } = require('../lib/productionCallback');
    const counts = await run({ argv: process.argv.slice(2), Petition: require('../models/Petition'), syncPetition, buildCallbackBody });
    await mongoose.disconnect();
    process.exitCode = counts.failed ? 1 : 0;
  })();
}

module.exports = { buildQuery, run };
