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
