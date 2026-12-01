const test = require('node:test');
const assert = require('node:assert');
const { labApproverGateError, labTesterNames } = require('./labApprover');

test('head-tested work: only lab-approver/admin may approve', () => {
  assert.ok(labApproverGateError({ roles: ['lab-head'] }, true));
  assert.equal(labApproverGateError({ roles: ['lab-approver'] }, true), null);
  assert.equal(labApproverGateError({ roles: ['admin'] }, true), null);
});

test('analyst work: lab-approver alone is blocked, lab-head ok', () => {
  assert.ok(labApproverGateError({ roles: ['lab-approver'] }, false));
  assert.equal(labApproverGateError({ roles: ['lab-head'] }, false), null);
  assert.equal(labApproverGateError({ roles: ['lab-head', 'lab-approver'] }, false), null);
});

test('labTesterNames collects whole + waiting slip testers', () => {
  assert.deepEqual(labTesterNames({ labCompletedBy: 'A', labCompletedSlips: [{ completedBy: 'B' }, { completedBy: 'C', approvedAt: new Date() }] }), ['a', 'b']);
});
