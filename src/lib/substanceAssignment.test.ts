import { describe, it, expect } from 'vitest';
import { groupsForEmployee, hasPendingOwnAccept, isInAssignPool, isPetitionAssignee, isSecondaryAssignee, unassignedGroups } from './substanceAssignment';

const A = { groupKey: 'a' };
const B = { groupKey: 'b' };
const groups = [A, B];
const who = (employeeId: string) => ({ employeeId, name: employeeId });

describe('substanceAssignment', () => {
  it('ผู้รับคนเดียวถือทุกสารและไม่เหลือในช่องรอ', () => {
    const p = { assignedTo: who('E1') };
    expect(groupsForEmployee(p, groups, 'E1')).toEqual(groups);
    expect(isInAssignPool(p, groups)).toBe(false);
  });

  it('แยกสาร A ให้ E1 และ B ให้ E2', () => {
    const p = { assignedTo: who('E1'), substanceAssignments: [{ ...who('E1'), groupKey: 'a' }, { ...who('E2'), groupKey: 'b' }] };
    expect(groupsForEmployee(p, groups, 'E1')).toEqual([A]);
    expect(groupsForEmployee(p, groups, 'E2')).toEqual([B]);
    expect(isPetitionAssignee(p, who('E2'))).toBe(true);
    expect(isInAssignPool(p, groups)).toBe(false);
  });

  it('assign แค่สาร A สาร B ยังรออยู่ในช่องรอมอบหมาย', () => {
    const p = { assignedTo: who('E1'), substanceAssignments: [{ ...who('E1'), groupKey: 'a' }] };
    expect(unassignedGroups(p, groups)).toEqual([B]);
    expect(isInAssignPool(p, groups)).toBe(true);
  });

  it('ผู้รับรายสารเริ่มงานแล้ว แม้ผู้รับหลักยังไม่เริ่ม ก็ไม่ต้องกดเริ่มงานซ้ำ', () => {
    const p = { assignedTo: who('E1'), substanceAssignments: [{ ...who('E1'), groupKey: 'a' }, { ...who('E2'), groupKey: 'b', acceptedAt: '2026-12-01T02:48:11Z' }] };
    expect(isSecondaryAssignee(p, who('E2'))).toBe(true);
    expect(isSecondaryAssignee(p, who('E1'))).toBe(false);
    expect(hasPendingOwnAccept(p, who('E2'))).toBe(false);
  });
});
