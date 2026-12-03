import { describe, expect, it } from 'vitest';
import type { Petition } from '@/types/petition.types';
import { qcSlipKeyOf, splitPetitionByQcSlip } from './petitionQueueVisibility';

const item = (seq: number, batchNo: string, part = '', extra: Record<string, unknown> = {}) =>
  ({ seq, sampleName: 'PACLO', commonName: 'paclobutrazol', batchNo, part, ...extra });
const petition = (items: ReturnType<typeof item>[], groups?: { key: string; qc?: string; lab?: string }[]) =>
  ({ _id: 'p1', petitionNo: 'P-2612-0001', items, sampleLabelNumbers: groups ? { year: 2569, groups } : undefined } as unknown as Petition);

describe('splitPetitionByQcSlip', () => {
  it('1 card ต่อใบนำส่ง P; ส่วนบน/ล่างคนละใบ เรียงตามเลข P', () => {
    const cards = splitPetitionByQcSlip(petition(
      [item(1, 'B1', 'ล่าง'), item(2, 'B1', 'บน'), item(3, 'B1', 'บน')],
      [{ key: 'B1|บน', qc: 'P391' }, { key: 'B1|ล่าง', qc: 'P392' }],
    ));
    expect(cards.map((c) => c.qcSlipLabel)).toEqual(['P391/69', 'P392/69']);
    expect(cards[0].items.map((i) => i.seq)).toEqual([2, 3]);
    expect(cards[0].qcSlipKey).toBe('B1|บน');
    expect(cards[1].items.map((i) => i.seq)).toEqual([1]);
  });

  it('รายการที่ส่ง Lab อย่างเดียวไม่ขึ้นใน card QC และรายการ QC ที่ไม่มีเลข P อยู่กับใบแรก', () => {
    const cards = splitPetitionByQcSlip(petition(
      [item(1, 'B1'), item(2, 'B1', '', { sendToQc: false }), item(3, 'B2'), item(4, 'B3')],
      [{ key: 'B1|', qc: 'P10', lab: 'L5' }, { key: 'B2|', qc: 'P11' }, { key: 'B3|', lab: 'L6' }],
    ));
    expect(cards.map((c) => c.qcSlipLabel)).toEqual(['P10/69', 'P11/69']);
    expect(cards[0].items.map((i) => i.seq)).toEqual([1, 4]);
  });

  it('คำร้องเก่าไม่มีเลขกลุ่ม = card เดียวแบบเดิม', () => {
    const p = petition([item(1, 'B1'), item(2, 'B2')]);
    const cards = splitPetitionByQcSlip(p);
    expect(cards).toEqual([p]);
    expect(qcSlipKeyOf(p, p.items[0])).toBe('');
  });
});
