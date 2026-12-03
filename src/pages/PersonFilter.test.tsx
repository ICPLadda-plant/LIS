import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import type { MachineItem, ParameterItem } from '@/lib/api';
import type { Petition, PetitionAuditLogEntry } from '@/types/petition.types';
import type { SixMonthMedicineStockItem } from '@/types/stock';
import LabTestingPage from './LabTestingPage';
import QCTestingPage from './QCTestingPage';

const mocks = vi.hoisted(() => ({
  items: [] as Petition[],
  logs: [] as PetitionAuditLogEntry[],
  stock: [] as SixMonthMedicineStockItem[],
  machines: [] as MachineItem[],
  user: { employeeId: 'E1', name: 'Reviewer', roles: ['admin'] },
  groups: new Map<string, string[]>(),
  parameters: [{ _id: 'lab', name: 'Lab test', scope: 'lab', applyAll: true, valueFields: [] }] as ParameterItem[],
  refresh: vi.fn(),
  push: vi.fn(),
}));

vi.mock('@/components/lis/AppLayout', () => ({
  default: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: mocks.user }) }));
vi.mock('@/hooks/useCanAccessPath', () => ({ useCanAccessPath: () => () => true }));
vi.mock('@/hooks/useArrivalFlash', () => ({ useArrivalFlashId: () => null }));
vi.mock('@/hooks/useItemGroupMembership', () => ({ useItemGroupMembership: () => mocks.groups }));
vi.mock('@/context/NotificationContext', () => ({ useNotifications: () => ({ push: mocks.push }) }));
vi.mock('@/lib/aiApi', () => ({ getMachineSuggestions: async () => [] }));
vi.mock('@/components/petition/QrReceiveModal', () => ({ default: () => null }));
vi.mock('@/components/petition/LabScanAcceptModal', () => ({
  default: ({ open }: { open: boolean }) => open ? <div role="dialog">รับตัวอย่าง Lab</div> : null,
}));
vi.mock('@/hooks/usePetition', () => ({
  usePetitionList: (params: { status?: string }) => {
    const items = mocks.items.filter((petition) => !params.status || params.status.split(',').includes(petition.status));
    return { data: { items, total: items.length }, loading: false, error: null, refresh: mocks.refresh };
  },
  usePetitionAuditLogList: () => ({
    data: { items: mocks.logs, total: 60 }, loading: false, error: null, refresh: mocks.refresh,
  }),
}));
vi.mock('@/lib/api', () => ({
  api: {
    getParameters: async () => mocks.parameters,
    getAbnormalFlags: async () => ({}),
    getReturnedFlags: async () => ({}),
    getMachines: async () => mocks.machines,
    getMethods: async () => [{ code: 'GC', label: 'GC', requiresMachine: true, machinePrefix: 'GC', active: true }],
    get: async (path: string) => ({ data: { data:
      path === '/employees/assignees' ? [{ employeeId: 'E2', name: 'Test Analyst', department: 'Lab' }]
        : path === '/master-items' ? [{ item_no: 'R100', commonName: 'Compound' }]
          : path === '/simple-methods' ? [{ itemNo: 'R100', methods: [['GC']] }] : [],
    } }),
    getSixMonthMedicineStock: async () => ({ items: mocks.stock, serverTime: '2026-09-19T00:00:00.000Z' }),
  },
}));

function petition(petitionNo: string, itemNo?: string, overrides: Partial<Petition> = {}): Petition {
  return {
    _id: petitionNo,
    petitionNo,
    dept: 'rm',
    status: 'inProgress',
    submittedBy: { employeeId: 'E1', name: 'R100', submittedAt: '2026-09-19T00:00:00.000Z' },
    items: [{ seq: 1, itemNo, sampleName: 'Sample', batchNo: 'Batch', sendToLab: true }],
    createdAt: '2026-09-19T00:00:00.000Z',
    updatedAt: '2026-09-19T00:00:00.000Z',
    ...overrides,
  };
}

function renderPage(component: ReactNode, entry = '/') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <TooltipProvider>{component}</TooltipProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function assigned(name: string) {
  return { employeeId: name, name, assignedAt: '2026-09-19T00:00:00.000Z' };
}
const labReceived = { labReceivedAt: '2026-09-19T01:00:00.000Z' };

async function pickPerson(name: string) {
  fireEvent.click(screen.getByRole('combobox', { name: 'กรองตามคน' }));
  fireEvent.click(await screen.findByRole('option', { name }));
}

async function personOptionNames() {
  fireEvent.click(screen.getByRole('combobox', { name: 'กรองตามคน' }));
  const names = (await screen.findAllByRole('option')).map((o) => o.textContent);
  fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
  return names;
}

beforeEach(() => {
  mocks.user = { employeeId: 'E1', name: 'Reviewer', roles: ['admin'] };
  mocks.groups = new Map();
  mocks.parameters = [{ _id: 'lab', name: 'Lab test', scope: 'lab', applyAll: true, valueFields: [] }];
});
afterEach(cleanup);

describe('Lab testing person filter', () => {
  beforeEach(() => {
    mocks.user = { employeeId: 'E1', name: 'Reviewer', roles: ['lab-head'] };
    mocks.items = [
      petition('ROW-somchai-1', 'R1', { assignedTo: assigned('สมชาย'), ...labReceived }),
      petition('ROW-anan', 'R2', { assignedTo: assigned('อนันต์'), ...labReceived }),
      petition('ROW-somchai-2', 'R3', { assignedTo: assigned('สมชาย'), ...labReceived }),
      petition('ROW-free', 'R4', labReceived),
    ];
  });

  it('lists unique assignees sorted plus ยังไม่มีผู้รับ, and filters list + tab counts', async () => {
    renderPage(<LabTestingPage />);
    const othersTab = await screen.findByRole('tab', { name: /ดำเนินการของคนอื่น \(4\)/ });
    fireEvent.mouseDown(othersTab);
    await screen.findAllByText('โดย สมชาย');
    expect(await personOptionNames()).toEqual(['ทุกคน', 'สมชาย', 'อนันต์', 'ยังไม่มีผู้รับ']);

    await pickPerson('สมชาย');
    await waitFor(() => expect(screen.queryByText('โดย อนันต์')).not.toBeInTheDocument());
    expect(screen.getAllByText('โดย สมชาย')).toHaveLength(2);
    expect(screen.queryByText('โดย -')).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /ดำเนินการของคนอื่น \(2\)/ })).toBeInTheDocument();

    await pickPerson('ยังไม่มีผู้รับ');
    await waitFor(() => expect(screen.getByText('โดย -')).toBeInTheDocument());
    expect(screen.queryByText('โดย สมชาย')).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /ดำเนินการของคนอื่น \(1\)/ })).toBeInTheDocument();
  });

  it('is hidden for analysts who only see their own work', async () => {
    mocks.user = { employeeId: 'สมชาย', name: 'สมชาย', roles: ['lab-analyze'] };
    renderPage(<LabTestingPage />);
    await waitFor(() => expect(screen.getByPlaceholderText(/ค้นหาเลข/)).toBeInTheDocument());
    expect(screen.queryByRole('combobox', { name: 'กรองตามคน' })).not.toBeInTheDocument();
  });
});

describe('QC testing person filter', () => {
  const received = (by: string) => ({ status: 'deliveringQC' as const, qcReceivedAt: '2026-09-19T00:00:00.000Z', qcReceivedBy: by });

  beforeEach(() => {
    // admin ดึงรายการ adminOnly ซ้ำจาก mock เดียวกัน → ใช้ qc-head
    mocks.user = { employeeId: 'E1', name: 'Reviewer', roles: ['qc-head'] };
    mocks.items = [
      petition('ROW-qc-b', 'R1', received('วิไล')),
      petition('ROW-qc-a', 'R2', received('กมล')),
      petition('ROW-qc-none', 'R3'),
    ];
  });

  it('lists QC receivers and filters list + tab badge', async () => {
    renderPage(<QCTestingPage />);
    await screen.findByText('ROW-qc-a');
    expect(await personOptionNames()).toEqual(['ทุกคน', 'กมล', 'วิไล', 'ยังไม่มีผู้รับ']);

    await pickPerson('วิไล');
    await waitFor(() => expect(screen.queryByText('ROW-qc-a')).not.toBeInTheDocument());
    expect(screen.getByText('ROW-qc-b')).toBeInTheDocument();
    expect(screen.queryByText('ROW-qc-none')).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /รอ.*1/ })).toBeInTheDocument();

    await pickPerson('ยังไม่มีผู้รับ');
    await waitFor(() => expect(screen.getByText('ROW-qc-none')).toBeInTheDocument());
    expect(screen.queryByText('ROW-qc-b')).not.toBeInTheDocument();
  });
});
