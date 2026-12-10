const test = require('node:test');
const assert = require('node:assert/strict');
const { groupDayKey, bangkokDayKey, isGroupStarted, anyGroupStarted, assignmentKeyCovers } = require('./assignmentStart');

const base = 's||anilofos 1.5%';

test('groupDayKey / bangkokDayKey', () => {
  assert.equal(groupDayKey(`${base}@@2026-12-04##L189/69$$0`), '2026-12-04');
  assert.equal(groupDayKey(base), null);
  assert.equal(bangkokDayKey('2026-12-03T18:30:00.000Z'), '2026-12-04');
});

test('ผู้รับหลักเริ่มงานวันนี้ → กลุ่มวันนี้เริ่มแล้ว, กลุ่มพรุ่งนี้ที่ assign ล่วงหน้ายังไม่เริ่ม, กลุ่มคนอื่นไม่เริ่ม', () => {
  const doc = {
    assignedTo: { employeeId: 'E1', name: 'A', acceptedAt: new Date('2026-12-03T02:00:00Z') },
    substanceAssignments: [
      { groupKey: `${base}@@2026-12-03`, employeeId: 'E1', name: 'A' },
      { groupKey: `${base}@@2026-12-04`, employeeId: 'E1', name: 'A' },
      { groupKey: `${base}@@2026-12-03$$1`, employeeId: 'E2', name: 'B' },
    ],
  };
  assert.equal(isGroupStarted(doc, `${base}@@2026-12-03`), true);
  assert.equal(isGroupStarted(doc, `${base}@@2026-12-04`), false);
  assert.equal(isGroupStarted(doc, `${base}@@2026-12-03$$1`), false);
});

test('entry acceptedAt / มอบหมายทั้งใบ / ยังไม่ assign', () => {
  assert.equal(isGroupStarted({ substanceAssignments: [{ groupKey: 'k', employeeId: 'E2', name: 'B', acceptedAt: new Date() }] }, 'k'), true);
  assert.equal(isGroupStarted({ assignedTo: { employeeId: 'E1', name: 'A', acceptedAt: new Date() }, substanceAssignments: [] }, base), true);
  assert.equal(isGroupStarted({ assignedTo: { employeeId: 'E1', name: 'A' } }, base), false);
  assert.equal(isGroupStarted({}, base), false);
});

test('F4: key เก่าที่ครอบกลุ่มและเริ่มแล้ว → กลุ่มใหม่ (แยกวัน/สาร) ถือว่าเริ่มแล้ว; cover rule ตรงกับแอป', () => {
  assert.equal(assignmentKeyCovers(base, `${base}@@2026-12-03`), true);
  assert.equal(assignmentKeyCovers(base, `${base}@@2026-12-03$$0`), false, 'เหมือนแอป: key ไม่มีสารไม่ครอบกลุ่มที่แยกสาร');
  assert.equal(assignmentKeyCovers(`${base}@@2026-12-03`, `${base}@@2026-12-04`), false);
  const doc = { substanceAssignments: [{ groupKey: base, employeeId: 'E2', name: 'B', acceptedAt: new Date() }] };
  assert.equal(isGroupStarted(doc, `${base}@@2026-12-03`), true);
});

test('exact key ของ batch ที่เปลี่ยนผู้รับไม่รับ acceptedAt จาก legacy key', () => {
  const doc = { substanceAssignments: [
    { groupKey: base, employeeId: 'KED', acceptedAt: new Date() },
    { groupKey: `${base}##B-486|`, employeeId: 'NEW' },
  ] };
  assert.equal(isGroupStarted(doc, `${base}##B-484|`), true);
  assert.equal(isGroupStarted(doc, `${base}##B-486|`), false);
});

test('anyGroupStarted นับผู้รับรองที่เริ่มแล้ว', () => {
  assert.equal(anyGroupStarted({ assignedTo: { employeeId: 'E1' }, substanceAssignments: [{ groupKey: 'k', employeeId: 'E2', acceptedAt: new Date() }] }), true);
  assert.equal(anyGroupStarted({ assignedTo: { employeeId: 'E1' }, substanceAssignments: [] }), false);
});
