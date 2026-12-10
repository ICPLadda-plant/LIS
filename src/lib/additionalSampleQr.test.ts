import { describe, expect, it } from 'vitest';
import type { Petition } from '@/types/petition.types';
import { additionalSampleQrValue, canPrintAdditionalSamples, extractScannedCode, getScannedAdditionalSample, resolvedScannedItemSeq } from './additionalSampleQr';

const request = {
  _id: 'round-1', qrCode: 'LIS-EXTRA-11111111-1111-4111-8111-111111111111', side: 'qc',
  reason: 'ตรวจซ้ำ', items: [{ itemSeq: 1, quantity: 2 }], status: 'requested',
  requestedAt: '2026-09-19T01:00:00Z', requestedBy: { name: 'QC' },
};
const petition = {
  _id: 'petition-1', petitionNo: 'P-2609-0001', submittedBy: { employeeId: 'EMP-1', name: 'Same name' },
  additionalSampleRequests: [request], scannedAdditionalSampleId: request._id,
  scannedAdditionalSampleCode: request.qrCode,
} as Petition;

describe('additional sample QR boundaries', () => {
  it('keeps plain round code and uses round code when a legacy payload has no label', () => {
    expect(extractScannedCode(request.qrCode)).toBe(request.qrCode);
    expect(extractScannedCode(JSON.stringify({ id: petition._id, additionalSampleCode: request.qrCode }))).toBe(request.qrCode);
    expect(extractScannedCode('https://example.test/LIS/petition/old-id')).toBe('old-id');
  });

  it('uses the delivery label over a stale petition id', () => {
    expect(extractScannedCode(JSON.stringify({ id: 'stale-petition', label: 'P451/69', itemSeq: 1 }))).toBe('P451/69');
  });

  it('uses exact item metadata from a batch lookup but keeps QR itemSeq priority', () => {
    expect(resolvedScannedItemSeq({ ...petition, scannedItemSeq: 2 }, '26S-ANF1.5+24D3.76-B-137')).toBe(2);
    expect(resolvedScannedItemSeq({ ...petition, scannedItemSeq: 2 }, JSON.stringify({ itemSeq: 1 }))).toBe(1);
  });

  it('creates additional-sample QR with the real label and required round compatibility fields', () => {
    const payload = JSON.parse(additionalSampleQrValue({
      ...petition,
      sampleLabelNumbers: { year: 2569, qc: 'P451' },
      items: [{ seq: 1, sampleName: 'Sample', sampleQuantity: 1 }],
    } as Petition, request, 1));
    expect(payload).toMatchObject({ label: 'P451/69', additionalSampleCode: request.qrCode, petitionNo: petition.petitionNo, itemSeq: 1 });
    expect(payload).not.toHaveProperty('id');
    expect(extractScannedCode(JSON.stringify({ ...payload, id: 'stale-petition' }))).toBe('P451/69');
    expect(extractScannedCode(additionalSampleQrValue({
      ...petition,
      items: [{ seq: 1, sampleName: 'Sample', sampleQuantity: 1 }],
    } as Petition, request, 1))).toBe(request.qrCode);
  });

  it('resolves only matching server round metadata', () => {
    expect(getScannedAdditionalSample(petition, request.qrCode, 'qc')).toEqual(request);
    expect(() => getScannedAdditionalSample({ ...petition, scannedAdditionalSampleCode: 'other' }, request.qrCode, 'qc')).toThrow(/ไม่ตรง/);
    expect(() => getScannedAdditionalSample({ ...petition, scannedAdditionalSampleId: undefined }, request.qrCode, 'qc')).toThrow(/ไม่ตรง/);
  });

  it('keeps additional-round identity when the printed QR looks up by delivery label', () => {
    const printed = JSON.stringify({ label: 'P451/69', additionalSampleCode: request.qrCode, petitionNo: petition.petitionNo, itemSeq: 1 });
    const lookedUpByLabel = { ...petition, scannedAdditionalSampleId: undefined, scannedAdditionalSampleCode: undefined };
    expect(getScannedAdditionalSample(lookedUpByLabel, printed, 'qc')).toEqual(request);
    expect(() => getScannedAdditionalSample({
      ...lookedUpByLabel,
      additionalSampleRequests: [{ ...request, status: 'received' }],
    } as Petition, printed, 'qc')).toThrow('ตัวอย่างเพิ่มรอบนี้รับแล้ว ไม่สามารถรับซ้ำได้');
  });

  it('rejects wrong side, received rounds, and original QR while an extra round is pending', () => {
    expect(() => getScannedAdditionalSample(petition, request.qrCode, 'lab')).toThrow(/QC/);
    expect(() => getScannedAdditionalSample({ ...petition, additionalSampleRequests: [{ ...request, status: 'received' }] } as Petition, request.qrCode, 'qc')).toThrow(/รับ.*แล้ว/);
    const oldScan = { ...petition, scannedAdditionalSampleId: undefined, scannedAdditionalSampleCode: undefined };
    expect(() => getScannedAdditionalSample(oldScan, petition._id, 'qc')).toThrow(/QR รอบเพิ่ม/);
    expect(getScannedAdditionalSample(oldScan, petition._id, 'lab')).toBeUndefined();
    expect(() => getScannedAdditionalSample(oldScan, petition._id)).toThrow(/QR รอบเพิ่ม/);
  });

  it('allows print by employee ID, workflow email or admin, never by matching name alone', () => {
    expect(canPrintAdditionalSamples(petition, { name: 'Same name', email: 'other@test' })).toBe(false);
    expect(canPrintAdditionalSamples(petition, { employeeId: 'EMP-1' })).toBe(true);
    expect(canPrintAdditionalSamples(petition, { roles: ['admin'] })).toBe(true);
    expect(canPrintAdditionalSamples({ ...petition, productionWorkflow: { requesterEmail: 'Owner@Test' } }, { email: 'owner@test' })).toBe(true);
    expect(canPrintAdditionalSamples(petition, undefined)).toBe(false);
  });
});
