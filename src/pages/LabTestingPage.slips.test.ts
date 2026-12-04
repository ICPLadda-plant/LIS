import { describe, expect, it } from 'vitest';
import type { Petition } from '@/types/petition.types';
import { isCardLabApproved, isCardLabSaved } from './LabTestingPage';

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
  it('labelGroup ต่างกัน (ตัวอย่างบน/ล่าง) แต่ใช้เลข L เดิมร่วมกัน → แยก 2 การ์ด', async () => {
    const { splitPetitionBySendDayAndLabLabel } = await import('@/lib/petitionQueueVisibility');
    const p = {
      _id: 'p', items: [
        { seq: 1, batchNo: 'B-1', labelGroup: '1', note: 'ตัวอย่างบน', labelSampledDate: '2026-12-03', sendToLab: true },
        { seq: 2, batchNo: 'B-1', labelGroup: '2', note: 'ตัวอย่างล่าง', labelSampledDate: '2026-12-03', sendToLab: true },
      ],
      sampleLabelNumbers: { year: 2569, lab: 'L179', groups: [{ key: 'B-1||#1', lab: 'L179' }, { key: 'B-1||#2', lab: 'L179' }] },
    } as unknown as Petition;
    const cards = splitPetitionBySendDayAndLabLabel(p);
    expect(cards.map((c) => [c.labGroupKey, c.items.map((i) => i.seq)])).toEqual([['B-1||#1', [1]], ['B-1||#2', [2]]]);
    expect(cards.every((c) => c.labLabelKey?.startsWith('L179/69 ('))).toBe(true);
    expect(new Set(cards.map((c) => c.labLabelKey)).size).toBe(2);
  });
  it('ไม่มี labelGroup และเลข L เดียว → การ์ดเดียวเหมือนเดิม', async () => {
    const { splitPetitionBySendDayAndLabLabel } = await import('@/lib/petitionQueueVisibility');
    const p = {
      _id: 'p', items: [
        { seq: 1, batchNo: 'B-1', labelSampledDate: '2026-12-03', sendToLab: true },
        { seq: 2, batchNo: 'B-1', labelSampledDate: '2026-12-03', sendToLab: true },
      ],
      sampleLabelNumbers: { year: 2569, lab: 'L180', groups: [{ key: 'B-1|', lab: 'L180' }] },
    } as unknown as Petition;
    const cards = splitPetitionBySendDayAndLabLabel(p);
    expect(cards.map((c) => [c.labGroupKey, c.items.map((i) => i.seq)])).toEqual([[undefined, [1, 2]]]);

  });
  it('labelGroup ต่างกันและเลข L ต่างกันจริง → แยกตามเลข L เหมือนเดิม (ไม่ต่อท้ายหมายเหตุ)', async () => {
    const { splitPetitionBySendDayAndLabLabel } = await import('@/lib/petitionQueueVisibility');
    const p = {
      _id: 'p', items: [
        { seq: 1, batchNo: 'B-1', labelGroup: '1', note: 'ตัวอย่างบน', labelSampledDate: '2026-12-03', sendToLab: true },
        { seq: 2, batchNo: 'B-1', labelGroup: '2', note: 'ตัวอย่างล่าง', labelSampledDate: '2026-12-03', sendToLab: true },
      ],
      sampleLabelNumbers: { year: 2569, lab: 'L181', groups: [{ key: 'B-1||#1', lab: 'L181' }, { key: 'B-1||#2', lab: 'L182' }] },
    } as unknown as Petition;
    const cards = splitPetitionBySendDayAndLabLabel(p);
    expect(cards.map((c) => [c.labLabelKey, c.labGroupKey, c.items.map((i) => i.seq)])).toEqual([['L181/69', undefined, [1]], ['L182/69', undefined, [2]]]);
  });
  it('labSlipLabel: เลข L ร่วมกัน คนละชุด → คนละใบนำส่ง (บันทึก/ออกผลแยก); เลข L ไม่ซ้ำ → เลขเดิม', async () => {
    const { labSlipLabel } = await import('@/lib/petitionQueueVisibility');
    const shared = {
      _id: 'p', items: [
        { seq: 1, batchNo: 'B-1', labelGroup: '1', note: 'ตัวอย่างบน', sendToLab: true },
        { seq: 2, batchNo: 'B-1', labelGroup: '2', note: 'ตัวอย่างล่าง', sendToLab: true },
      ],
      sampleLabelNumbers: { year: 2569, lab: 'L179', groups: [{ key: 'B-1||#1', lab: 'L179' }, { key: 'B-1||#2', lab: 'L179' }] },
    } as unknown as Petition;
    const a = labSlipLabel(shared, shared.items[0]);
    const b = labSlipLabel(shared, shared.items[1]);
    expect(a).not.toBe(b);
    expect(a.startsWith('L179/69 (')).toBe(true);
    const distinct = { ...shared, sampleLabelNumbers: { year: 2569, lab: 'L181', groups: [{ key: 'B-1||#1', lab: 'L181' }, { key: 'B-1||#2', lab: 'L182' }] } } as unknown as Petition;
    expect([labSlipLabel(distinct, distinct.items[0]), labSlipLabel(distinct, distinct.items[1])]).toEqual(['L181/69', 'L182/69']);
    // เลขที่ผู้ใช้กรอกเอง (submissionNo) ไม่ถูกต่อท้าย
    expect(labSlipLabel(shared, shared.items[0], 'S-001')).toBe('S-001');
  });
});
