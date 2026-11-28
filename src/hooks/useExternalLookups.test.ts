import { describe, expect, it } from 'vitest';
import { productionDateAfterBatch } from './useExternalLookups';

describe('productionDateAfterBatch', () => {
  it('ดึงวันที่ผลิตจากตำแหน่งหลัง Batch แทนวันที่เปิด MF', () => {
    expect(productionDateAfterBatch({
      values: ['MF26110061', '2026-11-27', 'เชลดอน 4 จี', 'B26112701', '2026-11-25'],
    }, 'B26112701')).toBe('2026-11-25');
  });

  it('ไม่ใช้วันที่ก่อน Batch', () => {
    expect(productionDateAfterBatch({
      values: ['MF26110061', '2026-11-27', 'สินค้า', 'B26112701'],
    }, 'B26112701')).toBeNull();
  });
});
