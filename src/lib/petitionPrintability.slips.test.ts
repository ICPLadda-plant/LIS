import { expect, it } from 'vitest';
import { withApprovedLabItems } from './petitionPrintability';

it('พิมพ์เฉพาะรายการในใบ L ที่ออกผลแล้ว', () => {
  const p = { status: 'lab_testing' as never, items: [{ seq: 1 }, { seq: 2 }], labCompletedSlips: [{ approvedAt: 'x', itemSeqs: [1] }, { itemSeqs: [2] }] };
  expect(withApprovedLabItems(p).items).toEqual([{ seq: 1 }]);
  expect(withApprovedLabItems({ ...p, labApprovedAt: 'x' }).items).toHaveLength(2);
  expect(withApprovedLabItems({ ...p, status: 'approved' as never }).items).toHaveLength(2);
});
