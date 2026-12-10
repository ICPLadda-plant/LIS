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

describe('buildSubstanceGroups แยกตามเลข L', () => {
  const it2 = (seq: number, batchNo: string, day: string) => ({
    seq, batchNo, sampleName: 'S', commonName: 'X', labelSampledDate: `${day}T08:00:00+07:00`, sendToLab: true,
  });
  const labels = (groups: { key: string; lab?: string }[]) => ({ year: 2569, lab: 'L167', groups });

  it('วันเดียวกันแต่คนละเลข L → แยกกลุ่ม', () => {
    const petition = {
      _id: 'p2',
      sampleLabelNumbers: labels([{ key: 'B-466|', lab: 'L167' }, { key: 'B-467|', lab: 'L168' }]),
      items: [it2(1, 'B-466', '2026-12-01'), it2(2, 'B-467', '2026-12-01')],
    } as unknown as Petition;
    const groups = buildSubstanceGroups(petition, new Map(), { labOnly: true });
    expect(groups.map((g) => g.labLabel)).toEqual(['L167/69', 'L168/69']);
    expect(groups.map((g) => g.items.map((i) => i.seq))).toEqual([[1], [2]]);
  });

  it('วันเดียวกันหลาย batch แม้ยังไม่มีเลข L → แยก assignment ตาม batch', () => {
    const petition = {
      _id: 'p2b',
      items: [it2(1, 'B-484', '2026-12-10'), it2(2, 'B-485', '2026-12-10'), it2(3, 'B-486', '2026-12-10')],
    } as unknown as Petition;
    const groups = buildSubstanceGroups(petition, new Map(), { labOnly: true });
    expect(groups.map((g) => g.groupKey)).toEqual(['s||x##B-484|', 's||x##B-485|', 's||x##B-486|']);
    expect(groups.map((g) => g.items.map((i) => i.seq))).toEqual([[1], [2], [3]]);
  });

  it('วันละเลข L เดียว → groupKey เหมือนเดิม (ไม่กระทบงานที่ assign ไว้)', () => {
    const petition = {
      _id: 'p3',
      sampleLabelNumbers: labels([{ key: 'B-115|', lab: 'L153' }, { key: 'B-116|', lab: 'L154' }]),
      items: [it2(1, 'B-115', '2026-11-30'), it2(2, 'B-116', '2026-12-01')],
    } as unknown as Petition;
    const groups = buildSubstanceGroups(petition, new Map(), { labOnly: true });
    expect(groups.map((g) => g.groupKey)).toEqual(['s||x@@2026-11-30', 's||x@@2026-12-01']);
    expect(groups.every((g) => !g.labLabel)).toBe(true);
  });
});

describe('ยาสูตรผสมที่สารใช้คนละ method', () => {
  const petition = {
    _id: 'p4',
    items: [{ seq: 1, sampleName: 'S', commonName: 'A 10% + B 5%', sendToLab: true }],
  } as unknown as Petition;

  it('A ใช้ GC, B ใช้ HPLC → แยกเป็นกลุ่มละสาร', () => {
    const groups = buildSubstanceGroups(petition, new Map([['a 10% + b 5%', [['GC'], ['HPLC']]]]), { labOnly: true });
    expect(groups.map((g) => g.substanceName)).toEqual(['A 10%', 'B 5%']);
    expect(groups.map((g) => g.slots.map((s) => s.methods))).toEqual([[['GC']], [['HPLC']]]);
    expect(new Set(groups.map((g) => g.groupKey)).size).toBe(2);
  });

  it('ทั้งสองสารใช้ method เดียวกัน → การ์ดเดียวเหมือนเดิม', () => {
    const groups = buildSubstanceGroups(petition, new Map([['a 10% + b 5%', [['GC'], ['GC']]]]), { labOnly: true });
    expect(groups).toHaveLength(1);
    expect(groups[0].groupKey).toBe('s||a 10% + b 5%');
  });
});
