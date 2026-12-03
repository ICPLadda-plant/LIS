import { describe, it, expect } from 'vitest';
import { displayBatchNo } from './batchDisplay';

describe('displayBatchNo', () => {
  it('เรียงสารใน batch ตามลำดับในชื่อ', () => {
    expect(displayBatchNo('26S-ANF1.5+24D3.76-472', '2,4-D-BUTYL 3.76% + ANILOFOS 1.5% GR')).toBe('26S-24D3.76+ANF1.5-472');
  });
  it('ลำดับตรงอยู่แล้ว คงเดิม', () => {
    expect(displayBatchNo('26S-24D3.76+ANF1.5-472', '2,4-D-BUTYL 3.76% + ANILOFOS 1.5% GR')).toBe('26S-24D3.76+ANF1.5-472');
  });
  it('สารเดี่ยว / จับคู่ไม่ได้ / ไม่มีชื่อ คงเดิม', () => {
    expect(displayBatchNo('26S-CMZ12-016', 'CLOMAZONE 12% EC')).toBe('26S-CMZ12-016');
    expect(displayBatchNo('26S-ANF1.5+24D3.76-472', 'X 9% + Y 8%')).toBe('26S-ANF1.5+24D3.76-472');
    expect(displayBatchNo('26S-ANF1.5+24D3.76-472', '')).toBe('26S-ANF1.5+24D3.76-472');
  });
});
