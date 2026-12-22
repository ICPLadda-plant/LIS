const test = require('node:test');
const assert = require('node:assert/strict');
const { manualCoaSnapshots, manualCoaDraftSnapshots, validateManualCoa } = require('./coaManual');
const CoaDocument = require('../models/CoaDocument');

const input = () => ({
  sample: { sampleName: ' Product ', commonName: 'Chemical 24%', batchNo: 'B1', productionDate: '2026-10-01' },
  results: [{ testItem: 'Appearance', criteria: 'Clear liquid', result: 'Conform', unit: '', method: 'Visual' }],
});

test('manual snapshots use the ERP line and preserve entered test results', () => {
  const snapshots = manualCoaSnapshots(input(), 10000);
  assert.equal(snapshots.sampleSnapshots[0].sampleName, 'Product');
  assert.equal(snapshots.resultSnapshots[0].itemSeq, 10000);
  assert.equal(snapshots.resultSnapshots[0].method, 'Visual');
  assert.deepEqual(validateManualCoa({ ...snapshots, selectedItemSeqs: [10000] }), snapshots);
});

test('manual snapshots replace a stale production date with the six-digit Lot No. date', () => {
  const data = input();
  data.sample.lotNo = '26S-PCB25-480-091069';
  data.sample.productionDate = '2026-06-18';

  const snapshots = manualCoaSnapshots(data, 10000);

  assert.equal(snapshots.sampleSnapshots[0].productionDate, '2026-10-09');
});

test('manual snapshots prefer the date encoded in Batch No.', () => {
  const data = input();
  data.sample.batchNo = 'FG260505-002';
  data.sample.productionDate = '2026-04-01';

  const snapshots = manualCoaSnapshots(data, 10000);

  assert.equal(snapshots.sampleSnapshots[0].productionDate, '2026-05-05');
});

test('manual snapshots save AI criteria as center plus-minus values', () => {
  const data = input();
  data.sample.commonName = 'Acetamiprid SP';
  data.results.push({
    testItem: '%AI content (W/W)', criteria: '18.80-21.20', result: '20.53%', unit: '%', method: '',
  });

  const snapshots = manualCoaSnapshots(data, 10000);

  assert.equal(snapshots.resultSnapshots[1].criteria, '20% ± 1.20');
});

test('manual snapshots preserve separate results for every Batch', () => {
  const first = input();
  const second = input();
  second.sample = { ...second.sample, itemSeq: 10001, batchNo: 'B2', productionDate: '2026-10-02' };
  second.results = second.results.map((row) => ({ ...row, itemSeq: 10001, result: 'Blue liquid' }));

  const snapshots = manualCoaSnapshots({
    samples: [{ ...first.sample, itemSeq: 10000 }, second.sample],
    results: [{ ...first.results[0], itemSeq: 10000 }, ...second.results],
  }, 10000);

  assert.deepEqual(snapshots.sampleSnapshots.map((sample) => sample.batchNo), ['B1', 'B2']);
  assert.deepEqual(snapshots.resultSnapshots.map((row) => row.itemSeq), [10000, 10001]);
});

test('manual snapshots reject missing fields, invalid dates and empty results', () => {
  for (const mutate of [
    (data) => { data.sample.batchNo = ' '; },
    (data) => { data.sample.productionDate = '2026-02-30'; },
    (data) => { data.results = []; },
    (data) => { data.results[0].result = ''; },
    (data) => { data.results[0].criteria = ''; },
  ]) {
    const data = input(); mutate(data);
    assert.throws(() => manualCoaSnapshots(data, 1), /กรุณาระบุ/);
  }
});

test('manual draft snapshots preserve incomplete Batch data for later editing', () => {
  const data = input();
  data.sample.productionDate = '';
  data.results[0].result = '';

  const snapshots = manualCoaDraftSnapshots(data, 1);

  assert.equal(snapshots.sampleSnapshots[0].productionDate, '');
  assert.equal(snapshots.resultSnapshots[0].result, '');
  assert.throws(() => validateManualCoa({ ...snapshots, selectedItemSeqs: [1] }), /กรุณาระบุ/);
});

test('ERP manual documents validate without a petition while lab documents require one', () => {
  const manual = new CoaDocument({ sourceType: 'erpManual', externalRequestId: 'erp-line-1', ...manualCoaSnapshots(input(), 1) });
  assert.equal(manual.validateSync(), undefined);
  assert.ok(new CoaDocument({ sourceType: 'lab' }).validateSync().errors.petitionId);
});
