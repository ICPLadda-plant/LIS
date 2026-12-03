import { describe, expect, it } from 'vitest';
import type { Petition } from '@/types/petition.types';
import { buildSubstanceGroups } from '@/lib/labSubstanceGroups';
import { unassignedGroups } from '@/lib/substanceAssignment';
import { isLabWorkPendingOnAssignBoard } from '@/lib/substanceAssignment';

// โครงจริงของ P-2612-0003: วัน 02/12 มอบหมายรายสารแล้วและผู้รับหลักเริ่มงานแล้ว
// ใบนำส่ง L175 (batch -150 ส่ง Lab อย่างเดียว) ส่งวัน 03/12 ยังไม่มีผู้รับ
const name = 'CARTAP HYDROCHLORIDE 3% + FENOBUCARB 3% GR';
const base = `${name.toLowerCase()}||${name.toLowerCase()}`;
const petition = {
  _id: 'p3', petitionNo: 'P-2612-0003', status: 'sampleSent', dept: 'production',
  sampleSentAt: '2026-12-02T08:10:57.219Z', qcReceivedAt: '2026-12-02T08:34:51.766Z',
  assignedTo: { employeeId: 'E1', name: 'รัตติยา', acceptedAt: '2026-12-02T08:30:05.604Z' },
  substanceAssignments: [
    { groupKey: `${base}@@2026-12-02$$0`, employeeId: 'E1', name: 'รัตติยา' },
    { groupKey: `${base}@@2026-12-02$$1`, employeeId: 'E2', name: 'นุชจรินทร์', acceptedAt: '2026-12-02T08:28:55.238Z' },
  ],
  items: [
    { seq: 1, sampleName: name, commonName: name, batchNo: '26S-CAH3+FNB3-149', sendToLab: true, sendToQc: true, labelSampledDate: '2026-12-02' },
    { seq: 2, sampleName: name, commonName: name, batchNo: '26S-CAH3+FNB3-150', sendToLab: false, sendToQc: true, labelSampledDate: '2026-12-02' },
    { seq: 3, sampleName: name, commonName: name, batchNo: '26S-CAH3+FNB3-150', sendToLab: true, sendToQc: false, labelSampledDate: '2026-12-03' },
  ],
} as unknown as Petition;

// method ต่อสารต่างกัน → แยกกลุ่มรายสาร ($$0 / $$1) แบบที่บอร์ดจริงสร้าง
const slots = new Map([[name.toLowerCase(), [['HPLC'], ['GC']]]]);

describe('assign board: send day of an already-started petition', () => {
  const groups = buildSubstanceGroups(petition, slots as never, { labOnly: true });

  it('has an unassigned group for the 03/12 send day', () => {
    expect(unassignedGroups(petition, groups).map((g) => g.dayKey)).toEqual(['2026-12-03', '2026-12-03']);
  });

  it('keeps the petition on the board while a send day is still unassigned', () => {
    expect(isLabWorkPendingOnAssignBoard(petition, groups)).toBe(true);
  });

  it('drops the petition once the 03/12 groups are assigned too', () => {
    const done = { ...petition, substanceAssignments: [
      ...petition.substanceAssignments!,
      { groupKey: `${base}@@2026-12-03$$0`, employeeId: 'E3', name: 'คนที่ 3' },
      { groupKey: `${base}@@2026-12-03$$1`, employeeId: 'E3', name: 'คนที่ 3' },
    ] } as Petition;
    expect(isLabWorkPendingOnAssignBoard(done, groups)).toBe(false);
  });

  it('keeps an assigned petition nobody has started yet', () => {
    const notStarted = { ...petition, assignedTo: { employeeId: 'E1', name: 'รัตติยา' }, items: petition.items!.filter((i) => i.seq !== 3) } as Petition;
    expect(isLabWorkPendingOnAssignBoard(notStarted, buildSubstanceGroups(notStarted, slots as never, { labOnly: true }))).toBe(true);
  });
});
