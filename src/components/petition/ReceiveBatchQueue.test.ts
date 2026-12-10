import { describe, expect, it } from 'vitest';
import { pairBatchResults, type ReceiveBatchDraft } from './ReceiveBatchQueue';

const drafts: ReceiveBatchDraft[] = [
  { key: 'same:label-a', petitionId: 'same', petitionNo: 'P-1', labelKeys: ['A|'] },
  { key: 'same:round-2', petitionId: 'same', petitionNo: 'P-1', additionalSampleCode: 'R2', itemSeq: 2 },
];

describe('pairBatchResults', () => {
  it.each([
    [[{ petitionId: 'same', ok: true }, { petitionId: 'same', ok: false, error: 'รอบสองล้ม' }], [true, false]],
    [[{ petitionId: 'same', ok: false, error: 'ป้ายแรกล้ม' }, { petitionId: 'same', ok: true }], [false, true]],
  ])('ผูกผลตาม index เมื่อ petition เดียวมีคนละ label/round', (results, expected) => {
    const pairs = pairBatchResults(drafts, results);
    expect(pairs.map(({ result }) => result.ok)).toEqual(expected);
    expect(pairs.map(({ draft }) => draft.key)).toEqual(['same:label-a', 'same:round-2']);
  });

  it('ผลขาดไม่ลบ draft ที่ไม่มีผลตอบกลับ', () => {
    const pairs = pairBatchResults(drafts, [{ petitionId: 'same', ok: true }]);
    expect(pairs[0].result.ok).toBe(true);
    expect(pairs[1].result).toMatchObject({ ok: false, error: expect.stringContaining('ไม่ตรง') });
  });

  it('ผลต่าง petition ที่ index เดิมไม่ลบ draft ผิดใบ', () => {
    const pairs = pairBatchResults(drafts, [{ petitionId: 'other', ok: true }, { petitionId: 'same', ok: true }]);
    expect(pairs.map(({ result }) => result.ok)).toEqual([false, true]);
  });
});
