import { render, screen, fireEvent } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { Petition } from '@/types/petition.types';
import PendingPetitionSelect from './PendingPetitionSelect';

function multi(extra: Partial<Petition> = {}): Petition {
  return {
    _id: 'p1', petitionNo: 'P-2612-0003', dept: 'production', status: 'deliveringQC', createdAt: '2026-12-01',
    submittedBy: { name: 'x', submittedAt: '' }, routeTargets: ['lab'],
    items: [
      { seq: 1, sampleName: 'A', batchNo: 'B1', sendToQc: false, sendToLab: true },
      { seq: 2, sampleName: 'B', batchNo: 'B2', sendToQc: false, sendToLab: true },
    ],
    sampleLabelNumbers: { year: 2569, lab: 'L174', groups: [{ key: 'B1|', lab: 'L174' }, { key: 'B2|', lab: 'L175' }] },
    ...extra,
  } as Petition;
}

function optionsText(petitions: Petition[]) {
  render(<PendingPetitionSelect petitions={petitions} onPick={() => {}} side="lab" />);
  const trigger = screen.getByRole('combobox');
  if ((trigger as HTMLButtonElement).disabled) return [];
  fireEvent.click(trigger);
  return screen.queryAllByRole('option').map((o) => o.textContent ?? '');
}

describe('PendingPetitionSelect ใบนำส่ง', () => {
  it('ยังไม่สแกนส่งใบไหนเลย ไม่ขึ้นใน dropdown', () => {
    expect(optionsText([multi()])).toEqual([]);
  });

  it('แสดงเฉพาะใบนำส่งที่สแกนส่งแล้ว แม้คำร้องยังส่งไม่ครบ', () => {
    const opts = optionsText([multi({ labelDeliveries: [{ key: 'B1|' }] })]);
    expect(opts).toHaveLength(1);
    expect(opts[0]).toContain('L174/69');
  });

  // ส่งทีละใบ: ฝั่งหนึ่งรับครบแล้ว server ตั้ง sampleSentAt ทั้งที่ใบอื่นยังไม่สแกนส่ง
  it('มี sampleSentAt แต่ใบนำส่งยังไม่สแกนส่ง ไม่ขึ้นและไม่นับ', () => {
    const p = multi({ status: 'inProgress', sampleSentAt: '2026-12-01', labelDeliveries: [{ key: 'B1|' }] });
    const { unmount } = render(<PendingPetitionSelect petitions={[p]} onPick={() => {}} side="lab" />);
    expect(screen.getByRole('combobox').textContent).toContain('(1)');
    unmount();
    expect(optionsText([p]).map((o) => o.split(' ')[0])).toEqual(['L174/69']);
  });

  it('ใบที่ยังไม่ส่งไม่ถูกนับใน tab มาก่อนกำหนด', () => {
    const later = (seq: number, batchNo: string) => ({ seq, sampleName: batchNo, batchNo, sendToQc: false, sendToLab: true, labelSampledDate: '2099-01-01' });
    render(<PendingPetitionSelect side="lab" onPick={() => {}} petitions={[multi({
      status: 'inProgress', sampleSentAt: '2026-12-01', labelDeliveries: [{ key: 'B1|' }],
      items: [later(1, 'B1'), later(2, 'B2')],
    })]} />);
    expect(screen.getByRole('tab', { name: /มาก่อนกำหนด/ }).textContent).toContain('(1)');
  });

  it('ส่งครบแล้วแสดงทุกใบที่ยังไม่รับ', () => {
    const opts = optionsText([multi({ status: 'sampleSent', sampleSentAt: '2026-12-01' })]);
    expect(opts.map((o) => o.split(' ')[0])).toEqual(['L174/69', 'L175/69']);
  });
});
