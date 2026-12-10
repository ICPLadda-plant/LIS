import { describe, expect, it } from 'vitest';
import { assignmentKeyCovers, assignmentsForGroup } from '@/lib/labSubstanceGroups';
import { groupsForEmployee, isInAssignPool, unassignedGroups } from '@/lib/substanceAssignment';

const base = 'a + b gr||a + b gr';

describe('assignment key ของกลุ่มที่ถูกแยกวันภายหลัง', () => {
  it('key แบบเก่า (ไม่มีวัน) ครอบกลุ่มที่แยกวันแล้ว สารเดียวกันเท่านั้น', () => {
    expect(assignmentKeyCovers(`${base}$$0`, `${base}@@2026-12-02$$0`)).toBe(true);
    expect(assignmentKeyCovers(`${base}$$0`, `${base}@@2026-12-02$$1`)).toBe(false);
    expect(assignmentKeyCovers(`${base}@@2026-12-02$$0`, `${base}@@2026-12-03$$0`)).toBe(false);
  });

  it('key ตรงพอดีมาก่อน key แบบเก่า', () => {
    const entries = [{ groupKey: `${base}$$0`, employeeId: 'A' }, { groupKey: `${base}@@2026-12-03$$0`, employeeId: 'B' }];
    expect(assignmentsForGroup(entries, `${base}@@2026-12-03$$0`).map((e) => e.employeeId)).toEqual(['B']);
    expect(assignmentsForGroup(entries, `${base}@@2026-12-02$$0`).map((e) => e.employeeId)).toEqual(['A']);
  });

  it('exact key ของ batch ที่เปลี่ยนผู้รับชนะ legacy key โดยงาน batch เดิมยังอ่านได้', () => {
    const entries = [
      { groupKey: base, employeeId: 'KED', acceptedAt: '2026-12-10' },
      { groupKey: `${base}##B-486|`, employeeId: 'NEW' },
    ];
    expect(assignmentsForGroup(entries, `${base}##B-486|`).map((e) => e.employeeId)).toEqual(['NEW']);
    expect(assignmentsForGroup(entries, `${base}##B-484|`).map((e) => e.employeeId)).toEqual(['KED']);
  });

  it('สารที่ assign แยกคนไว้แล้วไม่เด้งกลับไปรอ assign เมื่อกลุ่มถูกแยกวัน', () => {
    const petition = {
      assignedTo: { employeeId: 'A', name: 'A' },
      substanceAssignments: [
        { groupKey: `${base}$$0`, employeeId: 'A', name: 'A' },
        { groupKey: `${base}$$1`, employeeId: 'B', name: 'B' },
      ],
    } as never;
    const groups = ['2026-12-02', '2026-12-03'].flatMap((d) => [0, 1].map((i) => ({ groupKey: `${base}@@${d}$$${i}` })));
    expect(unassignedGroups(petition, groups)).toEqual([]);
    expect(isInAssignPool(petition, groups)).toBe(false);
    expect(groupsForEmployee(petition, groups, 'B').map((g) => g.groupKey)).toEqual([`${base}@@2026-12-02$$1`, `${base}@@2026-12-03$$1`]);
  });
});
