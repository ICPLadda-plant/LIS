'use strict';
const assert = require('node:assert');
const test = require('node:test');
const { canWriteLabResult } = require('./resultWriteAccess');

test('มอบหมายแบบเก่า: ผู้รับงานบันทึกผลได้แม้หน้าเว็บส่ง groupKey มา', () => {
  const item = { seq: 1, sampleName: 'X', commonName: 'X' };
  const petition = { substanceAssignments: [], assignedTo: { employeeId: '1' }, items: [item] };
  assert.ok(canWriteLabResult({ roles: ['lab-analyze'], employeeId: '1' }, petition, item, 'x||x'));
  assert.ok(!canWriteLabResult({ roles: ['lab-analyze'], employeeId: '2' }, petition, item, 'x||x'));
});
