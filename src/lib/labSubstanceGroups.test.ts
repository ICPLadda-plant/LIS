import { describe, expect, it } from 'vitest';
import { buildSubstanceGroups } from '@/lib/labSubstanceGroups';
import type { Petition } from '@/types/petition.types';

const item = (seq: number, day: string, sendToLab: boolean) => ({
  seq,
  sampleName: 'S',
  commonName: '2,4-D-BUTYL 3.76% + ANILOFOS 1.5% GR (RED)',
  labelSampledDate: `${day}T08:00:00+07:00`,
  sendToQc: true,
  sendToLab,
});

describe('buildSubstanceGroups labOnly', () => {
  // #1+2 ส่ง Lab วันที่ 1, #3 ส่ง QC อย่างเดียววันที่ 2 → บอร์ด Lab ต้องไม่มีการ์ดของ #3
  const petition = {
    _id: 'p1',
    items: [item(1, '2026-12-01', true), item(2, '2026-12-01', true), item(3, '2026-12-02', false)],
  } as unknown as Petition;

  it('ตัดตัวอย่างที่ไม่ส่ง Lab ออก แต่ groupKey ยังมีวันที่เหมือนเดิม', () => {
    const groups = buildSubstanceGroups(petition, new Map(), { labOnly: true });
    expect(groups).toHaveLength(1);
    expect(groups[0].items.map((i) => i.seq)).toEqual([1, 2]);
    expect(groups[0].groupKey.endsWith('@@2026-12-01')).toBe(true);
  });

  it('ค่าเริ่มต้นยังรวมทุกตัวอย่าง', () => {
    expect(buildSubstanceGroups(petition, new Map())).toHaveLength(2);
  });
});
