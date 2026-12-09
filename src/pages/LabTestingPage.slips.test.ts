import { describe, expect, it } from 'vitest';
import type { Petition } from '@/types/petition.types';
import { isCardLabApproved, isCardLabSaved, isCardLabSavedForUser } from './LabTestingPage';

const card = (seq: number, slips: Petition['labCompletedSlips']) => ({
  _id: 'p', status: 'inProgress', items: [{ seq, sendToLab: true }], labCompletedSlips: slips,
}) as unknown as Petition;

describe('LabTestingPage การ์ดตามใบนำส่ง', () => {
  const slips = [{ slip: 'L153/69', itemSeqs: [1], completedAt: '2026-12-01' }];
  it('การ์ด L153 บันทึกแล้ว → ย้ายไปแท็บเสร็จ, การ์ด L154 ยังทำต่อ', () => {
    expect(isCardLabSaved(card(1, slips))).toBe(true);
    expect(isCardLabSaved(card(2, slips))).toBe(false);
  });
  it('ออกผล L153 แล้ว → การ์ด L153 ออกจากหน้า Lab', () => {
    expect(isCardLabApproved(card(1, slips))).toBe(false);
    expect(isCardLabApproved(card(1, [{ ...slips[0], approvedAt: '2026-12-01' }]))).toBe(true);
  });
});

describe('LabTestingPage การ์ดแยกผู้รับผิดชอบสาร', () => {
  const petition = {
    _id: 'split', status: 'inProgress', items: [{ seq: 1, sendToLab: true }],
    substanceAssignments: [
      { groupKey: 'sample||mix$$0', employeeId: 'E1', name: 'Cartap', completedAt: '2026-12-04' },
      { groupKey: 'sample||mix$$1', employeeId: 'E2', name: 'Feno' },
    ],
  } as unknown as Petition;
  it('คนส่ง Cartap เห็นแท็บเสร็จ ส่วนคนทำ Feno ยังเห็นแท็บดำเนินการ', () => {
    expect(isCardLabSavedForUser(petition, { employeeId: 'E1' })).toBe(true);
    expect(isCardLabSavedForUser(petition, { employeeId: 'E2' })).toBe(false);
    expect(isCardLabSaved(petition)).toBe(false);
  });
});

describe('splitPetitionBySendDayAndLabLabel', () => {
  it('L167/L168 ส่งวันเดียวกัน → แยก 2 การ์ด', async () => {
    const { splitPetitionBySendDayAndLabLabel } = await import('@/lib/petitionQueueVisibility');
    const p = {
      _id: 'p', items: [
        { seq: 1, batchNo: 'B-466', labelSampledDate: '2026-12-01T08:00:00+07:00', sendToLab: true },
        { seq: 2, batchNo: 'B-467', labelSampledDate: '2026-12-01T08:00:00+07:00', sendToLab: true },
      ],
      sampleLabelNumbers: { year: 2569, lab: 'L167', groups: [{ key: 'B-466|', lab: 'L167' }, { key: 'B-467|', lab: 'L168' }] },
    } as unknown as Petition;
    const cards = splitPetitionBySendDayAndLabLabel(p);
    expect(cards.map((c) => [c.labLabelKey, c.items.map((i) => i.seq)])).toEqual([['L167/69', [1]], ['L168/69', [2]]]);
  });
  it('149 ส่งวันที่ 2, 150 ส่งวันที่ 3 → การ์ดวันที่ 3 จำ L175 ไว้ (กดแล้วไม่เด้งไป 149)', async () => {
    const { splitPetitionBySendDayAndLabLabel } = await import('@/lib/petitionQueueVisibility');
    const p = {
      _id: 'p', items: [
        { seq: 1, batchNo: 'B-149', labelSampledDate: '2026-12-02', sendToLab: true },
        { seq: 3, batchNo: 'B-150', labelSampledDate: '2026-12-03', sendToLab: true },
      ],
      sampleLabelNumbers: { year: 2569, lab: 'L174', groups: [{ key: 'B-149|', lab: 'L174' }, { key: 'B-150|', lab: 'L175' }] },
    } as unknown as Petition;
    const cards = splitPetitionBySendDayAndLabLabel(p);
    expect(cards.map((c) => [c.labLabelKey, c.items.map((i) => i.seq)])).toEqual([['L174/69', [1]], ['L175/69', [3]]]);
  });
});
