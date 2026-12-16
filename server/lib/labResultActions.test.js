const test = require('node:test');
const assert = require('node:assert/strict');
const QCTestResult = require('../models/QCTestResult');
const Parameter = require('../models/Parameter');
const { labResultDocs, clearLabResults, restoreLabResults } = require('./labResultActions');

test('Lab result actions จำกัด snapshot/clear/restore เฉพาะ itemSeq ที่เลือก', async () => {
  const originals = { find: QCTestResult.find, params: Parameter.find, remove: QCTestResult.deleteMany, insert: QCTestResult.insertMany };
  const docs = [
    { _id: 'r1', petitionId: 'p1', parameterId: 'lab', itemSeq: 1, values: { result: 'old-1' } },
    { _id: 'r2', petitionId: 'p1', parameterId: 'lab', itemSeq: 2, values: { result: 'keep-2' } },
    { _id: 'r3', petitionId: 'p1', parameterId: 'qc', itemSeq: 1, values: { result: 'keep-qc' } },
  ];
  const removed = []; const inserted = [];
  QCTestResult.find = () => ({ lean: async () => docs });
  Parameter.find = () => ({ lean: async () => [{ _id: 'lab' }] });
  QCTestResult.deleteMany = async (filter) => { removed.push(filter); };
  QCTestResult.insertMany = async (rows) => { inserted.push(...rows); };
  try {
    assert.deepEqual((await labResultDocs('p1', [1])).map((row) => row._id), ['r1']);
    const snapshot = await clearLabResults('p1', [1]);
    assert.deepEqual(snapshot.map((row) => row._id), ['r1']);
    assert.deepEqual(removed.at(-1), { _id: { $in: ['r1'] } });
    await restoreLabResults('p1', snapshot, [1]);
    assert.deepEqual(inserted.map((row) => row._id), ['r1']);
    assert.ok(removed.every((filter) => filter._id.$in.length === 1 && filter._id.$in[0] === 'r1'));
  } finally {
    QCTestResult.find = originals.find; Parameter.find = originals.params;
    QCTestResult.deleteMany = originals.remove; QCTestResult.insertMany = originals.insert;
  }
});
