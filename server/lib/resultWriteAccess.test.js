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

test('งานพ่วง: ผู้รับรายชุดใน slipStates บันทึกผลและนับเริ่มงานได้', () => {
  const { isGroupStarted } = require('./assignmentStart');
  const item = { seq: 1, sampleName: 'X', commonName: 'X' };
  const petition = { substanceAssignments: [], items: [item], slipStates: [{ key: '', assignee: { employeeId: '9', acceptedAt: new Date() } }] };
  assert.ok(canWriteLabResult({ roles: ['lab-analyze'], employeeId: '9' }, petition, item, 'x||x'));
  assert.ok(!canWriteLabResult({ roles: ['lab-analyze'], employeeId: '2' }, petition, item, 'x||x'));
  assert.ok(isGroupStarted(petition, 'x||x'));
});
