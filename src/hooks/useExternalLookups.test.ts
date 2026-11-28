import { describe, expect, it } from 'vitest';
import { batchNumber, productionDateAfterBatch } from './useExternalLookups';

describe('batchNumber', () => {
  it('คงเลข MF เป็น Batch สำรองเมื่อ API ไม่มีคอลัมน์ Batch', () => {
    expect(batchNumber({ prod_order_no: 'MF26120003' })).toBe('MF26120003');
  });

  it('เลือก Batch จริงก่อนเลข MF', () => {
    expect(batchNumber({ Batch: 'B26112701', prod_order_no: 'MF26120003' })).toBe('B26112701');
  });
});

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
