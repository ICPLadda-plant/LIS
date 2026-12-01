import { describe, expect, it } from 'vitest';
import { earliestDayPendingKeys, type SideLabel } from '@/lib/labelReceipt';
import { sampleLabelGroupKey } from '@/lib/petitionSampler';
import type { Petition } from '@/types/petition.types';

const item = (seq: number, batchNo: string, day?: string) => ({
  seq,
  batchNo,
  labelSampledDate: day ? `${day}T08:00:00+07:00` : undefined,
});

const petitionOf = (items: ReturnType<typeof item>[]) => ({ items } as unknown as Petition);
const labelOf = (batchNo: string, label: string, received = false): SideLabel => ({
  key: sampleLabelGroupKey({ batchNo } as never),
  label,
  received,
});

describe('earliestDayPendingKeys', () => {
  it('ส่งคนละวัน → เลือกไว้เฉพาะป้ายของวันส่งแรก', () => {
    const petition = petitionOf([item(1, 'B-115', '2026-11-30'), item(2, 'B-116', '2026-12-01')]);
    const labels = [labelOf('B-115', 'L153/69'), labelOf('B-116', 'L154/69')];
    expect(earliestDayPendingKeys(petition, labels)).toEqual([labels[0].key]);
  });

  it('วันแรกรับแล้ว → เลือกป้ายของวันถัดไป', () => {
    const petition = petitionOf([item(1, 'B-115', '2026-11-30'), item(2, 'B-116', '2026-12-01')]);
    const labels = [labelOf('B-115', 'L153/69', true), labelOf('B-116', 'L154/69')];
    expect(earliestDayPendingKeys(petition, labels)).toEqual([labels[1].key]);
  });

  it('ส่งวันเดียวกัน → เลือกทุกป้ายที่ยังไม่รับ', () => {
    const petition = petitionOf([item(1, 'B-115', '2026-12-01'), item(2, 'B-116', '2026-12-01')]);
    const labels = [labelOf('B-115', 'L153/69'), labelOf('B-116', 'L154/69')];
    expect(earliestDayPendingKeys(petition, labels)).toEqual(labels.map((l) => l.key));
  });

  it('ไม่มีวันส่ง → เลือกทุกป้ายที่ยังไม่รับเหมือนเดิม', () => {
    const petition = petitionOf([item(1, 'B-115'), item(2, 'B-116')]);
    const labels = [labelOf('B-115', 'L153/69'), labelOf('B-116', 'L154/69')];
    expect(earliestDayPendingKeys(petition, labels)).toEqual(labels.map((l) => l.key));
  });
});
