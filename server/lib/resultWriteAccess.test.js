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

test('ชื่อสารซ้ำต่างชุด: มอบหมายชุดอื่นไม่ให้สิทธิ์ และใช้ผู้รับชุดก่อน assignedTo', () => {
  const { slipAssigneeForItem } = require('./resultWriteAccess');
  const a = { seq: 1, sampleName: 'X', commonName: 'X', batchNo: 'B1', part: 'ผลิต 2' };
  const b = { seq: 2, sampleName: 'X', commonName: 'X', batchNo: 'B2', part: 'ผลิต 2' };
  const petition = {
    items: [a, b], assignedTo: { employeeId: '1' },
    sampleLabelNumbers: { year: 2569, groups: [{ key: 'B1|ผลิต 2', lab: 317 }, { key: 'B2|ผลิต 2', lab: 318 }] },
    substanceAssignments: [{ groupKey: 'x||x##317/69', employeeId: '5' }],
    slipStates: [{ key: 'B2|ผลิต 2', assignee: { employeeId: '9' } }],
  };
  const lab = (id) => ({ roles: ['lab-analyze'], employeeId: id });
  assert.ok(canWriteLabResult(lab('5'), petition, a, 'x||x##317/69'));
  assert.ok(!canWriteLabResult(lab('5'), petition, b, 'x||x'));
  assert.strictEqual(slipAssigneeForItem(petition, b).employeeId, '9');
  assert.ok(canWriteLabResult(lab('9'), petition, b, 'x||x'));
  assert.ok(!canWriteLabResult(lab('1'), petition, b, 'x||x'));
});

test('labResultLock: ชุดออก Final = closed, ใบ L ออกผลแล้ว = edit', () => {
  const { labResultLock } = require('./resultWriteAccess');
  const item = { seq: 1 };
  assert.strictEqual(labResultLock({ finalResultSets: [{ itemSeqs: [1] }] }, item), 'closed');
  assert.strictEqual(labResultLock({ labCompletedSlips: [{ itemSeqs: [1] }] }, item), 'edit');
  assert.strictEqual(labResultLock({ labCompletedSlips: [{ itemSeqs: [2] }] }, item), null);
});

