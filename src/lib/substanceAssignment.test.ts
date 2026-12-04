import { describe, it, expect } from 'vitest';
import { assignmentGroupKeysForUser, groupsForEmployee, hasPendingOwnAccept, hasUserCompletedAssignments, isItemAssignee, itemAssignees, itemSubstanceKeysForAssignee, isInAssignPool, isPetitionAssignee, isSecondaryAssignee, unassignedGroups } from './substanceAssignment';

const A = { groupKey: 'a' };
const B = { groupKey: 'b' };
const groups = [A, B];
const who = (employeeId: string) => ({ employeeId, name: employeeId });

describe('substanceAssignment', () => {
  it('ติดตามการส่งผลแยกตามผู้รับผิดชอบสาร', () => {
    const petition = {
      substanceAssignments: [
        { groupKey: 'sample||mix$$0', employeeId: 'E1', name: 'A', completedAt: '2026-12-04T00:00:00.000Z' },
        { groupKey: 'sample||mix$$1', employeeId: 'E2', name: 'B' },
      ],
    } as Petition;
    expect(assignmentGroupKeysForUser(petition, who('E1'))).toEqual(['sample||mix$$0']);
    expect(hasUserCompletedAssignments(petition, who('E1'))).toBe(true);
    expect(hasUserCompletedAssignments(petition, who('E2'))).toBe(false);
  });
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

  it('มอบหมายแยกวันที่ส่ง: L154 (ส่ง 1 ธ.ค.) เป็นของรัต ไม่ใช่เกศกนก', () => {
    const name = 'X 1% GR';
    const base = `${name.toLowerCase()}||${name.toLowerCase()}`;
    const p = {
      _id: 'p1', petitionNo: 'P1', status: 'inProgress',
      items: [
        { seq: 1, sampleName: name, commonName: name, sendToLab: true, labelSampledDate: '2026-11-30' },
        { seq: 2, sampleName: name, commonName: name, sendToLab: true, labelSampledDate: '2026-12-01' },
      ],
      assignedTo: who('RAT'),
      substanceAssignments: [
        { ...who('RAT'), groupKey: `${base}@@2026-12-01` },
        { ...who('KED'), groupKey: `${base}@@2026-11-30` },
      ],
    } as never;
    expect(itemAssignees(p, { seq: 2 }).map((e) => e.employeeId)).toEqual(['RAT']);
    expect(isItemAssignee(p, { seq: 2 }, who('KED'))).toBe(false);
    expect(isItemAssignee(p, { seq: 1 }, who('KED'))).toBe(true);
    expect(isItemAssignee(p, { seq: 1 }, who('RAT'))).toBe(false);
  });

  it('คืนเฉพาะสารที่ผู้ใช้รับผิดชอบเมื่อแยก Cartap และ Feno คนละคน', () => {
    const name = 'CARTAP HYDROCHLORIDE 3% + FENOBUCARB 3% GR';
    const base = `${name.toLowerCase()}||${name.toLowerCase()}`;
    const p = {
      _id: 'p2', petitionNo: 'P2', status: 'inProgress', assignedTo: who('E1'),
      items: [{ seq: 1, sampleName: name, commonName: name, sendToLab: true }],
      substanceAssignments: [
        { ...who('E1'), groupKey: `${base}$$0` },
        { ...who('E2'), groupKey: `${base}$$1` },
      ],
    } as never;
    expect([...itemSubstanceKeysForAssignee(p, p.items[0], who('E1'))!]).toEqual(['cartap']);
    expect([...itemSubstanceKeysForAssignee(p, p.items[0], who('E2'))!]).toEqual(['fenobucarb']);
  });

  it('ไม่เปิดเผยสารเมื่อหา item หรือ index ที่มอบหมายไม่ถูกต้อง', () => {
    const name = 'CARTAP 3% + FENOBUCARB 3% GR';
    const base = `${name.toLowerCase()}||${name.toLowerCase()}`;
    const p = {
      assignedTo: who('E1'),
      items: [{ seq: 1, sampleName: name, commonName: name, sendToLab: true }],
      substanceAssignments: [{ ...who('E1'), groupKey: `${base}$$9` }],
    } as never;
    expect(itemSubstanceKeysForAssignee(p, { seq: 99, commonName: name }, who('E1'))).toEqual(new Set());
    expect(itemSubstanceKeysForAssignee(p, p.items[0], who('E1'))).toEqual(new Set());
  });

  it('assignment แบบเดิมที่ไม่แยกสารยังถือทั้งรายการ', () => {
    const name = 'CARTAP 3% + FENOBUCARB 3% GR';
    const base = `${name.toLowerCase()}||${name.toLowerCase()}`;
    const p = {
      assignedTo: who('E1'),
      items: [{ seq: 1, sampleName: name, commonName: name, sendToLab: true }],
      substanceAssignments: [{ ...who('E1'), groupKey: base }],
    } as never;
    expect(itemSubstanceKeysForAssignee(p, p.items[0], who('E1'))).toBeNull();
  });
});

describe('assign แยกสารแล้ว แต่ยังโหลด method ไม่ได้', () => {
  it('กลุ่มไม่มีส่วนสาร ไม่เด้งกลับไปงานรอมอบหมาย', async () => {
    const { unassignedGroups, groupsForEmployee } = await import('@/lib/substanceAssignment');
    const base = 'a + b||a + b';
    const petition = {
      assignedTo: { employeeId: '1', name: 'x' },
      substanceAssignments: [
        { groupKey: `${base}$$0`, employeeId: '1', name: 'x' },
        { groupKey: `${base}$$1`, employeeId: '2', name: 'y' },
      ],
    } as never;
    const groups = [{ groupKey: `${base}@@2026-12-02` }, { groupKey: `${base}@@2026-12-03` }];
    expect(unassignedGroups(petition, groups)).toEqual([]);
    expect(groupsForEmployee(petition, groups, '2')).toHaveLength(2);
  });
});
