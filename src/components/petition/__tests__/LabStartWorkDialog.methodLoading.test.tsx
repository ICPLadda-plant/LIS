import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import type { Petition } from '@/types/petition.types';

const slots = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));

vi.mock('@/hooks/useLabMethodSlots', () => ({
  useLabMethodSlots: () => slots.value,
}));
vi.mock('@/lib/aiApi', () => ({ getMachineSuggestions: async () => [] }));
vi.mock('@/lib/api', () => ({ api: { getMachines: async () => [] } }));

import LabStartWorkDialog from '../LabStartWorkDialog';

const petition = {
  _id: 'p1',
  petitionNo: 'P-2611-0207',
  dept: 'production',
  items: [{ seq: 1, sampleName: 'FIPRONIL 0.3% GR', commonName: 'FIPRONIL 0.3% GR', sendToLab: true }],
} as unknown as Petition;

function renderDialog() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <LabStartWorkDialog petition={petition} saving={false} onConfirm={() => {}} onClose={() => {}} />
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

const base = { registryMethods: [], methodByCode: new Map(), commonNameToSlots: new Map(), refetch: () => {} };

describe('LabStartWorkDialog — ข้อมูล method ยังโหลดไม่เสร็จ/โหลดไม่สำเร็จ', () => {
  beforeEach(() => { slots.value = { ...base, loading: false, error: null }; });

  it('ระหว่างโหลด master item/simple method ไม่ขึ้นว่า "ยังไม่ได้ตั้ง method"', async () => {
    slots.value = { ...base, loading: true, error: null };
    renderDialog();
    expect(await screen.findByText('กำลังโหลดข้อมูล method...')).toBeInTheDocument();
    expect(screen.queryByText('ยังไม่ได้ตั้ง method ในซิมเปิลเมธอด')).not.toBeInTheDocument();
  });

  it('โหลด master item ไม่สำเร็จ แจ้ง error แทน "ยังไม่ได้ตั้ง method"', async () => {
    slots.value = { ...base, loading: false, error: new Error('บริการไม่พร้อมใช้งาน (503)') };
    renderDialog();
    expect(await screen.findByText(/โหลดข้อมูล method ไม่สำเร็จ/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'ลองใหม่' })).toBeInTheDocument();
    expect(screen.queryByText('ยังไม่ได้ตั้ง method ในซิมเปิลเมธอด')).not.toBeInTheDocument();
  });

  it('โหลดเสร็จแล้วแต่ไม่มี method จริง ยังแจ้ง "ยังไม่ได้ตั้ง method" ตามเดิม', async () => {
    renderDialog();
    expect(await screen.findByText('ยังไม่ได้ตั้ง method ในซิมเปิลเมธอด')).toBeInTheDocument();
  });
});
