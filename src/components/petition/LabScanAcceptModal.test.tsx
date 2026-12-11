import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Petition } from '@/types/petition.types';
import LabScanAcceptModal from './LabScanAcceptModal';

const mocks = vi.hoisted(() => ({
  roles: ['lab-analyze'] as string[],
  get: vi.fn(),
  patch: vi.fn(),
  post: vi.fn(),
  fetchPetition: vi.fn(),
}));

vi.mock('@/lib/api', () => ({ api: { get: mocks.get, patch: mocks.patch, post: mocks.post } }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { name: 'นคร', email: 'n@lab.test', employeeId: 'E1', roles: mocks.roles } }) }));
vi.mock('@/hooks/usePetition', () => ({ fetchLabRequestsByPetition: vi.fn(async () => []), saveLabAgreementReview: vi.fn() }));
vi.mock('@/lib/additionalSampleQr', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/additionalSampleQr')>()),
  fetchPetitionByScannedCode: mocks.fetchPetition,
}));
vi.mock('@/lib/labAgreementReview', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/labAgreementReview')>()), isReadyToReceive: () => true }));
vi.mock('html5-qrcode', () => ({ Html5Qrcode: vi.fn(), Html5QrcodeScannerState: {} }));

const petition = {
  _id: 'p1',
  petitionNo: 'P-2612-0023',
  status: 'sampleSent',
  sampleSentAt: new Date().toISOString(),
  labAgreementReview: { reviewedAt: new Date().toISOString(), acceptable: true },
  items: [{ seq: 1, sampleName: 'ไซเปอร์', commonName: 'CYPERMETHRIN', batchNo: 'B1', sendToLab: true }],
} as unknown as Petition;

function renderModal() {
  return render(<LabScanAcceptModal open manualOnly claimOnReceive initialCode="P-2612-0023" onClose={vi.fn()} onAccepted={vi.fn()} />);
}

describe('LabScanAcceptModal sample numbers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.fetchPetition.mockResolvedValue(petition);
    mocks.get.mockResolvedValue({ data: { data: ['3450', '3451'] } });
    mocks.patch.mockResolvedValue({ data: { data: { ...petition, labReceivedAt: new Date().toISOString(), assignedTo: { employeeId: 'E1', name: 'นคร' } } } });
  });

  it.each([['lab-analyze'], ['lab-head'], ['admin']])('%s must pick a sample number before receiving', async (role) => {
    mocks.roles = [role];
    renderModal();
    expect(await screen.findByText('เลือกเลขตัวอย่าง Lab')).toBeTruthy();
    const button = screen.getAllByRole('button').find((b) => b.className.includes('flex-1') && !/ใหม่/.test(b.textContent ?? ''))!;
    expect((button as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByPlaceholderText('พิมพ์เลขตัวอย่าง'), { target: { value: '3450' } });
    expect((button as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(button);
    await waitFor(() => expect(mocks.patch).toHaveBeenCalled());
    const [url, body] = mocks.patch.mock.calls[0];
    expect(url).toBe('/petitions/p1/receive');
    expect(body.sampleNumbers).toEqual([{ itemSeq: 1, sampleId: '3450' }]);
    expect(screen.queryByText('รายการรอยืนยัน')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /ยืนยันรับทั้งหมด/ })).not.toBeInTheDocument();
    expect(mocks.post.mock.calls.some(([url]) => url === '/petitions/receive-batch')).toBe(false);
  });

  it('fills the next sample number for the next item before receiving', async () => {
    mocks.roles = ['lab-analyze'];
    mocks.fetchPetition.mockResolvedValue({
      ...petition,
      items: [
        { seq: 1, sampleName: 'Clomazone', commonName: 'CLOMAZONE 18% + PROPANIL 36% EC', batchNo: 'B1', sendToLab: true },
        { seq: 2, sampleName: 'Propanil', commonName: 'CLOMAZONE 18% + PROPANIL 36% EC', batchNo: 'B1', sendToLab: true },
      ],
    });
    renderModal();
    const inputs = await screen.findAllByPlaceholderText('พิมพ์เลขตัวอย่าง');
    fireEvent.change(inputs[0], { target: { value: '3665' } });
    expect(inputs[1]).toHaveValue('3666');
    const button = screen.getAllByRole('button').find((b) => b.className.includes('flex-1') && !/ใหม่/.test(b.textContent ?? ''))!;
    fireEvent.click(button);
    await waitFor(() => expect(mocks.patch).toHaveBeenCalled());
    expect(mocks.patch.mock.calls[0][1].sampleNumbers).toEqual([
      { itemSeq: 1, sampleId: '3665' },
      { itemSeq: 2, sampleId: '3666' },
    ]);
  });
});
