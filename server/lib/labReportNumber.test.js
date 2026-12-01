const test = require('node:test');
const assert = require('node:assert/strict');
const { bangkokDateKey, formatLabReportNo, planLabDailyRunNos } = require('./labReportNumber');

test('lab report no = 2-digit daily run + ddmmyyyy (BE, Bangkok)', () => {
  assert.equal(formatLabReportNo(1, '27102569'), '0127102569');
  assert.equal(bangkokDateKey(new Date('2026-10-26T17:30:00Z')), '27102569');
});

test('backfill run no restarts per Bangkok day and continues after existing counter', () => {
  const counters = { 'run-02122569': 3 };
  const plan = planLabDailyRunNos([
    { id: 'a', receivedAt: '2026-11-30T17:10:00Z' }, // 01/12 เวลาไทย
    { id: 'b', receivedAt: '2026-12-01T09:00:00Z' }, // 01/12
    { id: 'c', receivedAt: '2026-12-02T01:00:00Z' }, // 02/12 ต่อจาก 03
  ], counters);
  assert.deepEqual(plan.map((r) => r.runNo), ['01', '02', '04']);
  assert.deepEqual(counters, { 'run-02122569': 4, 'run-01122569': 2 });
});
