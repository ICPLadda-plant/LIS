import { describe, expect, it } from 'vitest';
import type { Petition } from '@/types/petition.types';
import { anyGroupStarted, bangkokDayKey, groupDayKey, isGroupStarted } from './assignmentStart';

const base = 's||anilofos 1.5%';
const doc = (over: Partial<Petition>) => over as Pick<Petition, 'assignedTo' | 'substanceAssignments'>;

describe('assignmentStart (mirror server/lib/assignmentStart.js)', () => {
  it('อ่านวันส่งจาก groupKey และวัน Bangkok', () => {
    expect(groupDayKey(`${base}@@2026-12-04##L189/69$$0`)).toBe('2026-12-04');
    expect(groupDayKey(base)).toBeNull();
    expect(bangkokDayKey('2026-12-03T18:30:00.000Z')).toBe('2026-12-04');
  });
  it('ผู้รับหลักเริ่มงานวันนี้: กลุ่มวันนี้เริ่มแล้ว กลุ่มพรุ่งนี้ (assign ล่วงหน้า) ยังไม่เริ่ม', () => {
    const d = doc({
      assignedTo: { employeeId: 'E1', name: 'A', acceptedAt: '2026-12-03T02:00:00.000Z' } as Petition['assignedTo'],
      substanceAssignments: [
        { groupKey: `${base}@@2026-12-03`, employeeId: 'E1', name: 'A' },
        { groupKey: `${base}@@2026-12-04`, employeeId: 'E1', name: 'A' },
        { groupKey: `${base}@@2026-12-03$$1`, employeeId: 'E2', name: 'B' },
      ] as Petition['substanceAssignments'],
    });
    expect(isGroupStarted(d, `${base}@@2026-12-03`)).toBe(true);
    expect(isGroupStarted(d, `${base}@@2026-12-04`)).toBe(false);
    expect(isGroupStarted(d, `${base}@@2026-12-03$$1`)).toBe(false);
  });
  it('entry มี acceptedAt = เริ่มแล้ว; มอบหมายทั้งใบใช้ผู้รับหลัก; ยังไม่ assign = ไม่เริ่ม', () => {
    expect(isGroupStarted(doc({ substanceAssignments: [{ groupKey: 'k', employeeId: 'E2', name: 'B', acceptedAt: '2026-12-03T01:00:00Z' }] as Petition['substanceAssignments'] }), 'k')).toBe(true);
    expect(isGroupStarted(doc({ assignedTo: { employeeId: 'E1', name: 'A', acceptedAt: '2026-12-03T01:00:00Z' } as Petition['assignedTo'] }), base)).toBe(true);
    expect(isGroupStarted(doc({ assignedTo: { employeeId: 'E1', name: 'A' } as Petition['assignedTo'] }), base)).toBe(false);
    expect(isGroupStarted(doc({}), base)).toBe(false);
  });
  it('key เก่าที่ครอบกลุ่ม (assignmentKeyCovers) ที่เริ่มแล้ว → กลุ่มใหม่ที่แยกวัน/สารถือว่าเริ่มแล้ว', () => {
    const d = doc({ substanceAssignments: [{ groupKey: base, employeeId: 'E2', name: 'B', acceptedAt: '2026-12-03T01:00:00Z' }] as Petition['substanceAssignments'] });
    expect(isGroupStarted(d, `${base}@@2026-12-03`)).toBe(true);
  });
  it('anyGroupStarted นับผู้รับรองที่เริ่มแล้ว', () => {
    expect(anyGroupStarted(doc({ assignedTo: { employeeId: 'E1', name: 'A' } as Petition['assignedTo'], substanceAssignments: [{ groupKey: 'k', employeeId: 'E2', name: 'B', acceptedAt: '2026-12-03T01:00:00Z' }] as Petition['substanceAssignments'] }))).toBe(true);
    expect(anyGroupStarted(doc({ assignedTo: { employeeId: 'E1', name: 'A' } as Petition['assignedTo'] }))).toBe(false);
  });
});
