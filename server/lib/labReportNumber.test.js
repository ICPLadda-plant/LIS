const test = require('node:test');
const assert = require('node:assert/strict');
const { bangkokDateKey, formatLabReportNo } = require('./labReportNumber');

test('lab report no = 2-digit daily run + ddmmyyyy (BE, Bangkok)', () => {
  assert.equal(formatLabReportNo(1, '27102569'), '0127102569');
  assert.equal(bangkokDateKey(new Date('2026-10-26T17:30:00Z')), '27102569');
});
