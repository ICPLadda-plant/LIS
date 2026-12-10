import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import LabScanAcceptModal from '../LabScanAcceptModal';

// กันเปิดกล้องจริง: start reject + ไม่มีกล้อง → phase 'no-camera'
vi.mock('html5-qrcode', () => ({
  Html5Qrcode: class {
    start = vi.fn().mockRejectedValue(new Error('no camera'));
    stop = vi.fn().mockResolvedValue(undefined);
    getState = vi.fn().mockReturnValue(2);
    static getCameras = vi.fn().mockResolvedValue([]);
  },
  Html5QrcodeScannerState: { SCANNING: 2, PAUSED: 3 },
}));

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { name: 'Tester', email: 't@t.com' } }),
}));

vi.mock('@/lib/api', () => ({
  api: { get: vi.fn(), patch: vi.fn(), post: vi.fn() },
}));

import { api } from '@/lib/api';
import { Html5Qrcode } from 'html5-qrcode';

const labPetition = {
  _id: 'pet1',
  petitionNo: 'P-2506-0001',
  dept: 'production',
  status: 'sampleSent',
  assignedTo: { name: 'Tester' },
  items: [{ seq: 1, sampleName: 'ตัวอย่าง A', batchNo: 'B1' }],
};

const rdLabPetition = {
  _id: 'pet-rd1',
  petitionNo: 'P-2609-0003',
  dept: 'production',
  status: 'sampleSent',
  submittedBy: { name: 'RD User', department: 'R&D' },
  assignedTo: { name: 'Tester' },
  items: [{ seq: 1, sampleName: 'R&D sample', batchNo: '' }],
};

function renderModal() {
  return render(
    <MemoryRouter>
      <LabScanAcceptModal open onClose={() => {}} onAccepted={() => {}} />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('LabScanAcceptModal batch queue', () => {
  const reviewed = { ...labPetition, labAgreementReview: { reviewedBy: 'Head', reviewedAt: '2026-12-01T00:00:00Z', acceptable: true } };
  const second = { ...reviewed, _id: 'pet2', petitionNo: 'P-2506-0002' };
  function renderBatch() {
    return render(<MemoryRouter><LabScanAcceptModal open manualOnly batchQueue onClose={() => {}} onAccepted={() => {}} /></MemoryRouter>);
  }
  async function add(code: string) {
    fireEvent.change(screen.getByPlaceholderText(/พิมพ์เลขนำส่ง/), { target: { value: code } });
    fireEvent.click(screen.getByRole('button', { name: 'รับงาน' }));
    fireEvent.click(await screen.findByRole('button', { name: 'เพิ่มเข้ารายการรอยืนยัน' }));
  }

  it('rejects Thai scanner input', async () => {
    renderBatch();
    fireEvent.change(screen.getByPlaceholderText(/พิมพ์เลขนำส่ง/), { target: { value: 'ทดสอบ' } });
    fireEvent.click(screen.getByRole('button', { name: 'รับงาน' }));
    expect(await screen.findByText('QR ต้องมีเฉพาะอักขระ ASCII')).toBeInTheDocument();
  });

  it('shows duplicate and supports removing a queued draft', async () => {
    (api.get as ReturnType<typeof vi.fn>).mockImplementation((url: string) => Promise.resolve({ data: { data: url.includes('/lab-requests') ? [] : reviewed } }));
    renderBatch(); await add('P-2506-0001');
    expect(screen.getByRole('button', { name: 'ยืนยันรับทั้งหมด (1)' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'นำ P-2506-0001 ออกจากรายการ' }));
    expect(screen.queryByText('รายการรอยืนยัน')).not.toBeInTheDocument();
  });

  it('keeps failed Lab draft then retries successfully', async () => {
    (api.get as ReturnType<typeof vi.fn>).mockImplementation((url: string) => Promise.resolve({ data: { data: url.includes('/lab-requests') ? [] : second } }));
    (api.post as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ data: { data: { results: [{ petitionId: 'pet2', ok: false, error: 'เลขซ้ำ' }] } } }).mockResolvedValueOnce({ data: { data: { results: [{ petitionId: 'pet2', ok: true, petition: { ...second, labReceivedAt: 'now' } }] } } });
    renderBatch(); await add('P-2506-0002');
    fireEvent.click(screen.getByRole('button', { name: 'ยืนยันรับทั้งหมด (1)' }));
    expect(await screen.findByText('เลขซ้ำ')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'ยืนยันรับทั้งหมด (1)' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(2));
  });

  it('receive สำเร็จแต่ claim ล้ม แล้ว retry เฉพาะ claim ไม่ receive ซ้ำ', async () => {
    const unassigned = { ...reviewed, assignedTo: undefined };
    (api.get as ReturnType<typeof vi.fn>).mockImplementation((url: string) => Promise.resolve({ data: { data: url.includes('/lab-requests') ? [] : unassigned } }));
    (api.post as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({ data: { data: { results: [{ petitionId: 'pet1', ok: true, petition: { ...unassigned, labReceivedAt: 'now' } }] } } })
      .mockRejectedValueOnce(new Error('claim failed'))
      .mockResolvedValueOnce({ data: { data: { ...unassigned, assignedTo: { employeeId: 'E1' } } } });
    render(<MemoryRouter><LabScanAcceptModal open manualOnly batchQueue claimOnReceive onClose={() => {}} onAccepted={() => {}} /></MemoryRouter>);
    await add('P-2506-0001');
    fireEvent.click(screen.getByRole('button', { name: 'ยืนยันรับทั้งหมด (1)' }));
    expect(await screen.findByText('รับตัวอย่างแล้ว แต่รับงานไม่สำเร็จ')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'ยืนยันรับทั้งหมด (1)' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(3));
    expect((api.post as ReturnType<typeof vi.fn>).mock.calls.filter(([url]) => url === '/petitions/receive-batch')).toHaveLength(1);
    expect((api.post as ReturnType<typeof vi.fn>).mock.calls.filter(([url]) => url === '/petitions/pet1/claim')).toHaveLength(2);
    await waitFor(() => expect(screen.queryByText('รายการรอยืนยัน')).not.toBeInTheDocument());
  });
});

describe('LabScanAcceptModal manual entry', () => {
  it('แสดงช่องกรอกเลขที่คำร้องเมื่อไม่มีกล้อง', async () => {
    renderModal();
    expect(
      await screen.findByPlaceholderText(/พิมพ์เลขนำส่ง/),
    ).toBeInTheDocument();
  });

  it('พิมพ์เลขที่คำร้องแล้ว submit → เข้าจอ confirm', async () => {
    (api.get as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { data: labPetition },
    });
    renderModal();

    const input = await screen.findByPlaceholderText(/พิมพ์เลขนำส่ง/);
    fireEvent.change(input, { target: { value: 'P-2506-0001' } });
    fireEvent.click(screen.getByRole('button', { name: 'รับงาน' }));

    await waitFor(() =>
      expect(api.get).toHaveBeenCalledWith(
        expect.stringContaining('/petitions/scan/P-2506-0001'),
      ),
    );
    expect(await screen.findByText('P-2506-0001')).toBeInTheDocument();
  });
});

describe('LabScanAcceptModal camera failure fallback', () => {
  it('เปิดกล้องไม่ได้ (getCameras throw) → ยังมีช่องกรอกเลขให้รับงานต่อได้', async () => {
    (Html5Qrcode as unknown as { getCameras: ReturnType<typeof vi.fn> }).getCameras =
      vi.fn().mockRejectedValue(new Error('enumerate failed'));
    renderModal();

    // ต้อง fallback ไปกรอกเอง ไม่ใช่ค้างที่หน้า error
    expect(
      await screen.findByPlaceholderText(/พิมพ์เลขนำส่ง/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/ไม่สามารถเปิดกล้องได้/)).not.toBeInTheDocument();
  });
});

describe('LabScanAcceptModal manualOnly mode', () => {
  function renderManual() {
    return render(
      <MemoryRouter>
        <LabScanAcceptModal open manualOnly onClose={() => {}} onAccepted={() => {}} />
      </MemoryRouter>,
    );
  }

  it('โชว์หัวข้อ "กรอกเลขรับงาน" + ช่องกรอกทันที ไม่ต้องรอกล้อง', async () => {
    renderManual();
    expect(screen.getByText('กรอกเลขรับงาน Lab')).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/พิมพ์เลขนำส่ง/)).toBeInTheDocument();
    // โหมดนี้ไม่เปิดกล้อง → ไม่มีข้อความ "ไม่พบกล้อง"
    expect(screen.queryByText(/ไม่พบกล้อง/)).not.toBeInTheDocument();
  });

  it('submit เลขคำร้อง → เข้า confirm เหมือนโหมดสแกน', async () => {
    (api.get as ReturnType<typeof vi.fn>).mockResolvedValue({ data: { data: labPetition } });
    renderManual();
    const input = screen.getByPlaceholderText(/พิมพ์เลขนำส่ง/);
    fireEvent.change(input, { target: { value: 'P-2506-0001' } });
    fireEvent.click(screen.getByRole('button', { name: 'รับงาน' }));
    expect(await screen.findByText('P-2506-0001')).toBeInTheDocument();
  });

  it('รับคำร้อง R&D ที่ไม่มีเลขแบช Lab ได้หลัง assign แล้ว', async () => {
    (api.get as ReturnType<typeof vi.fn>).mockResolvedValue({ data: { data: rdLabPetition } });
    renderManual();
    const input = screen.getByPlaceholderText(/พิมพ์เลขนำส่ง/);
    fireEvent.change(input, { target: { value: 'P-2609-0003' } });
    fireEvent.click(screen.getByRole('button', { name: 'รับงาน' }));
    expect(await screen.findByText('P-2609-0003')).toBeInTheDocument();
    expect(screen.getByText('1 รายการ')).toBeInTheDocument();
    expect(screen.queryByText('คำร้องนี้ไม่มีรายการ Lab')).not.toBeInTheDocument();
  });
});

describe('LabScanAcceptModal pending dropdown', () => {
  it('เลือกคำร้องจาก Dropdown → เข้าจอยืนยันเหมือนพิมพ์เลข', async () => {
    (api.get as ReturnType<typeof vi.fn>).mockResolvedValue({ data: { data: labPetition } });
    render(
      <MemoryRouter>
        <LabScanAcceptModal
          open
          manualOnly
          pendingPetitions={[labPetition as never]}
          onClose={() => {}}
          onAccepted={() => {}}
        />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('combobox', { name: /ที่รอรับ/ }));
    fireEvent.click(await screen.findByRole('option', { name: /P-2506-0001/ }));
    await waitFor(() =>
      expect(api.get).toHaveBeenCalledWith(expect.stringContaining('/petitions/scan/P-2506-0001')),
    );
    expect(await screen.findByRole('button', { name: 'กรอกใหม่' })).toBeInTheDocument();
  });

  it('ไม่มีคำร้องรอรับ → Dropdown ถูกปิดและบอกว่าไม่มีคำร้อง', () => {
    render(
      <MemoryRouter>
        <LabScanAcceptModal open manualOnly pendingPetitions={[]} onClose={() => {}} onAccepted={() => {}} />
      </MemoryRouter>,
    );
    expect(screen.getByRole('combobox', { name: /ที่รอรับ/ })).toBeDisabled();
    expect(screen.getByText('ไม่มีงานที่รอรับ')).toBeInTheDocument();
  });
});

describe('LabScanAcceptModal free-assign receive (claimOnReceive)', () => {
  const otherAssigned = {
    ...labPetition,
    _id: 'pet-other',
    petitionNo: 'P-2506-0009',
    assignedTo: { name: 'Other Lab', employeeId: 'E999' },
    labAgreementReview: { reviewedBy: 'Head', reviewedAt: '2026-12-01T00:00:00Z', acceptable: true },
  };
  const unassigned = { ...otherAssigned, _id: 'pet-free', petitionNo: 'P-2506-0010', assignedTo: undefined };

  function renderClaim(onAccepted = vi.fn()) {
    render(
      <MemoryRouter>
        <LabScanAcceptModal open manualOnly claimOnReceive onClose={() => {}} onAccepted={onAccepted} />
      </MemoryRouter>,
    );
    return onAccepted;
  }

  async function submit(code: string) {
    fireEvent.change(screen.getByPlaceholderText(/พิมพ์เลขนำส่ง/), { target: { value: code } });
    fireEvent.click(screen.getByRole('button', { name: 'รับงาน' }));
    await screen.findByText(code);
    fireEvent.click(screen.getByRole('button', { name: 'รับงาน' }));
  }

  it('งานที่ assign ให้คนอื่น → รับตัวอย่างได้ ไม่ error และไม่ claim ทับ', async () => {
    (api.get as ReturnType<typeof vi.fn>).mockImplementation((url: string) =>
      Promise.resolve({ data: { data: url.includes('/petitions/scan/') ? otherAssigned : [] } }));
    (api.patch as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { data: { ...otherAssigned, labReceivedAt: '2026-12-01T00:00:00Z' } },
    });
    const onAccepted = renderClaim();
    await submit('P-2506-0009');
    await waitFor(() => expect(onAccepted).toHaveBeenCalled());
    expect(screen.queryByText(/คุณไม่ได้ถูก assign งานนี้/)).not.toBeInTheDocument();
    expect(api.patch).toHaveBeenCalledWith('/petitions/pet-other/receive', expect.anything());
    expect(api.post).not.toHaveBeenCalled();
    expect(onAccepted.mock.calls[0][0].assignedTo.name).toBe('Other Lab');
  });

  it('งานยังไม่ assign → รับแล้ว claim ให้คนกดรับ (พฤติกรรมเดิม)', async () => {
    (api.get as ReturnType<typeof vi.fn>).mockImplementation((url: string) =>
      Promise.resolve({ data: { data: url.includes('/petitions/scan/') ? unassigned : [] } }));
    (api.patch as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { data: { ...unassigned, labReceivedAt: '2026-12-01T00:00:00Z' } },
    });
    (api.post as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { data: { ...unassigned, labReceivedAt: '2026-12-01T00:00:00Z', assignedTo: { name: 'Tester', employeeId: 'E1' } } },
    });
    const onAccepted = renderClaim();
    await submit('P-2506-0010');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/petitions/pet-free/claim', expect.anything()));
    await waitFor(() => expect(onAccepted).toHaveBeenCalled());
  });

  it('นอกช่วงมอบหมายอิสระ (ไม่ใช่ full access) งานของคนอื่นยังถูกบล็อกเหมือนเดิม', async () => {
    (api.get as ReturnType<typeof vi.fn>).mockResolvedValue({ data: { data: otherAssigned } });
    render(
      <MemoryRouter>
        <LabScanAcceptModal open manualOnly onClose={() => {}} onAccepted={() => {}} />
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByPlaceholderText(/พิมพ์เลขนำส่ง/), { target: { value: 'P-2506-0009' } });
    fireEvent.click(screen.getByRole('button', { name: 'รับงาน' }));
    expect(await screen.findByText(/คุณไม่ได้ถูก assign งานนี้/)).toBeInTheDocument();
  });
});
