import { expect, it } from 'vitest';
import { isLabWorkPendingOnAssignBoard } from './substanceAssignment';

const owner = { employeeId: 'e1', name: 'A', assignedAt: '2026-12-16T02:00:00Z', acceptedAt: '2026-12-16T03:00:00Z' };

it('ใบนำส่งวันใหม่ที่ผู้รับเดิมถือจาก assign วันก่อน กลับขึ้นบอร์ด', () => {
  const p = { assignedTo: owner, substanceAssignments: [{ ...owner, groupKey: 'a||b' }] } as never;
  expect(isLabWorkPendingOnAssignBoard(p, [{ groupKey: 'a||b@@2026-12-16', dayKey: '2026-12-16' }])).toBe(false);
  expect(isLabWorkPendingOnAssignBoard(p, [{ groupKey: 'a||b@@2026-12-19', dayKey: '2026-12-19' }])).toBe(true);
  const re = { ...owner, groupKey: 'a||b@@2026-12-19', assignedAt: '2026-12-19T02:00:00Z' };
  const p2 = { assignedTo: owner, substanceAssignments: [{ ...owner, groupKey: 'a||b@@2026-12-16' }, re] } as never;
  expect(isLabWorkPendingOnAssignBoard(p2, [{ groupKey: 'a||b@@2026-12-19', dayKey: '2026-12-19' }])).toBe(false);
});
