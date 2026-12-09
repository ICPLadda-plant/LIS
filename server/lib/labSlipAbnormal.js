// ผล Lab ของรายการในใบนำส่งผิดปกติ/นอกเกณฑ์หรือไม่ — หัวหน้า Lab ต้องเลือก "ตรวจซ้ำ" หรือ "อนุมัติตามค่า"
const QCTestResult = require('../models/QCTestResult');
const Parameter = require('../models/Parameter');
const { computeAbnormalFlags } = require('./abnormalFlags');
const { requiredSampleRoundId } = require('./additionalSamples');

async function isLabSlipAbnormal(petition, itemSeqs) {
  const seqs = new Set((itemSeqs || []).map(Number));
  if (!seqs.size || !(petition.items || []).some((item) => seqs.has(Number(item.seq)))) return false;
  const docs = await QCTestResult.find({ petitionId: String(petition._id), itemSeq: { $in: [...seqs] } }).lean();
  if (!docs.length) return false;
  const params = await Parameter.find({ _id: { $in: [...new Set(docs.map((d) => String(d.parameterId)))] }, scope: 'lab' }).lean();
  const labIds = new Set(params.map((p) => String(p._id)));
  const current = docs.filter((d) => labIds.has(String(d.parameterId))
    && String(d.sampleRoundId || '') === requiredSampleRoundId(petition, 'lab', d.itemSeq));
  const plain = typeof petition.toObject === 'function' ? petition.toObject() : petition;
  return Boolean(computeAbnormalFlags({ docs: current, params, petitions: [plain], includeRestricted: true })[String(petition._id)]);
}

module.exports = { isLabSlipAbnormal };
