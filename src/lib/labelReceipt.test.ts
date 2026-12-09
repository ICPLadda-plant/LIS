import { describe, expect, it } from 'vitest';
import { earliestDayPendingKeys, pickScannedLabels, type SideLabel } from '@/lib/labelReceipt';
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

describe('pickScannedLabels: คำขอส่งทีละใบนำส่ง', () => {
  // P-2612-0031: batch 154 (P409 + L202) ส่งแล้ว, batch 155 (P410) ยังไม่ส่ง; sampleSentAt ถูกตั้งแล้ว
  const k154 = sampleLabelGroupKey({ batchNo: '154' } as never);
  const k155 = sampleLabelGroupKey({ batchNo: '155' } as never);
  const base = {
    status: 'inProgress',
    sampleSentAt: '2026-12-04T04:00:00Z',
    routeTargets: ['qc', 'lab'],
    sampleLabelNumbers: { year: 2569, groups: [{ key: k154, qc: 'P409', lab: 'L202' }, { key: k155, qc: 'P410' }] },
    items: [
      { seq: 1, batchNo: '154', sendToQc: true, sendToLab: false, labelQuantitySides: ['qc'] },
      { seq: 2, batchNo: '154', sendToQc: false, sendToLab: true, labelQuantitySides: ['lab'] },
      { seq: 3, batchNo: '155', sendToQc: true, sendToLab: false, labelQuantitySides: ['qc'] },
    ],
  };
  const sent = { ...base, labelDeliveries: [{ key: k154 }] } as unknown as Petition;

  it('สแกน QR คำร้อง (ไม่มี itemSeq) ไม่เลือกใบที่ยังไม่ส่ง และใบนั้นมี sent=false', () => {
    const pick = pickScannedLabels(sent, 'qc', null) as { labels: SideLabel[]; keys: string[] };
    expect(pick.keys).toEqual([k154]);
    expect(pick.labels.find((l) => l.key === k155)?.sent).toBe(false);
  });

  it('สแกนเลข P410/69 หรือ QR รายการของใบที่ยังไม่ส่ง = error', () => {
    expect(pickScannedLabels(sent, 'qc', null, 'P410/69')).toHaveProperty('error');
    expect(pickScannedLabels(sent, 'qc', 3)).toHaveProperty('error');
    expect((pickScannedLabels(sent, 'qc', null, 'P409/69') as { keys: string[] }).keys).toEqual([k154]);
  });

  it('คำขอส่งทั้งคำร้อง (ไม่มี labelDeliveries) เลือกทุกใบที่ยังไม่รับเหมือนเดิม', () => {
    const pick = pickScannedLabels(base as unknown as Petition, 'qc', null) as { labels: SideLabel[]; keys: string[] };
    expect(pick.keys).toEqual([k154, k155]);
    expect(pick.labels.every((l) => l.sent === undefined)).toBe(true);
  });
});
