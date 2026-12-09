import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import type { MachineItem, ParameterItem } from '@/lib/api';
import type { Petition, PetitionAuditLogEntry } from '@/types/petition.types';
import type { SixMonthMedicineStockItem } from '@/types/stock';
import PetitionAssignPage from './PetitionAssignPage';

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
  patch: vi.fn(),
  del: vi.fn(),
  toastError: vi.fn(),
}));
vi.mock('sonner', () => ({ toast: { error: (m: string) => mocks.toastError(m), success: vi.fn() } }));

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
    patch: (...args: unknown[]) => mocks.patch(...args),
    delete: (...args: unknown[]) => mocks.del(...args),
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

const dayKey = (offset: number) => new Date(Date.now() + 7 * 3600_000 + offset * 86_400_000).toISOString().slice(0, 10);
const today = dayKey(0);
const tomorrow = dayKey(1);
const yesterday = dayKey(-1);
const analyst = (extra: Record<string, unknown> = {}) => ({ employeeId: 'E2', name: 'Test Analyst', assignedAt: `${yesterday}T01:00:00.000Z`, ...extra });

function sentOn(no: string, day: string, overrides: Partial<Petition> = {}) {
  return petition(no, 'R100', {
    status: 'pendingReview',
    labReceivedAt: `${day}T01:00:00.000Z`,
    items: [{ seq: 1, itemNo: 'R100', sampleName: 'Sample', batchNo: 'B', sendToLab: true, labelSampledDate: `${day}T01:00:00.000Z` }],
    ...overrides,
  } as Partial<Petition>);
}

const card = (no: string) => screen.queryByRole('button', { name: no });
function column(name: string) {
  return screen.getByText(name, { selector: '.font-semibold' }).closest('.flex.flex-col') as HTMLElement;
}

async function openTab(name: RegExp) {
  const tab = await screen.findByRole('tab', { name });
  fireEvent.mouseDown(tab);
  return tab;
}

beforeEach(() => {
  mocks.user = { employeeId: 'E1', name: 'Head', roles: ['lab-head'] };
  mocks.groups = new Map();
  mocks.parameters = [{ _id: 'lab', name: 'Lab test', scope: 'lab', applyAll: true, valueFields: [] }];
  mocks.patch.mockReset();
  mocks.toastError.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('assign board split by send day', () => {
  it('วันเสาร์รวมงานส่งวันจันทร์ไว้ในแท็บพรุ่งนี้', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-12-05T02:00:00.000Z')); // เสาร์ 09:00 เวลาไทย
    mocks.items = [sentOn('ROW-monday', '2026-12-07', { assignedTo: analyst() })];

    renderPage(<PetitionAssignPage />);

    expect(await screen.findByRole('tab', { name: 'พรุ่งนี้ (1)' })).toBeInTheDocument();
    expect(card('ROW-monday')).not.toBeInTheDocument();
    await openTab(/พรุ่งนี้/);
    expect(await within(column('Test Analyst')).findByRole('button', { name: 'ROW-monday' })).toBeInTheDocument();
  });

  it('filters pool and staff columns by the selected day tab, with matching counts', async () => {
    mocks.items = [
      sentOn('ROW-today-assigned', today, { assignedTo: analyst() }),
      sentOn('ROW-tomorrow-assigned', tomorrow, { assignedTo: analyst() }),
      sentOn('ROW-today-pool', today),
    ];
    renderPage(<PetitionAssignPage />);
    await screen.findByRole('button', { name: 'ROW-today-pool' });
    expect(screen.getByRole('tab', { name: 'วันนี้ (2)' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'พรุ่งนี้ (1)' })).toBeInTheDocument();
    expect(within(column('Test Analyst')).getByRole('button', { name: 'ROW-today-assigned' })).toBeInTheDocument();
    expect(card('ROW-tomorrow-assigned')).not.toBeInTheDocument();

    await openTab(/พรุ่งนี้/);
    await waitFor(() => expect(within(column('Test Analyst')).getByRole('button', { name: 'ROW-tomorrow-assigned' })).toBeInTheDocument());
    expect(card('ROW-today-assigned')).not.toBeInTheDocument();
    expect(card('ROW-today-pool')).not.toBeInTheDocument();
  });

  it('locks the started send-day card with a reason; the other day stays draggable', async () => {
    const at = (d: string) => `${d}T01:00:00.000Z`;
    mocks.items = [petition('ROW-split', 'R100', {
      status: 'inProgress',
      labReceivedAt: at(today),
      items: [
        { seq: 1, itemNo: 'R100', sampleName: 'Sample', batchNo: 'B', sendToLab: true, labelSampledDate: at(today) },
        { seq: 2, itemNo: 'R100', sampleName: 'Sample', batchNo: 'B', sendToLab: true, labelSampledDate: at(tomorrow) },
      ],
      assignedTo: analyst(),
      substanceAssignments: [
        { groupKey: `sample||@@${today}`, employeeId: 'E2', name: 'Test Analyst', acceptedAt: at(today) },
        { groupKey: `sample||@@${tomorrow}`, employeeId: 'E2', name: 'Test Analyst' },
      ],
    } as Partial<Petition>)];
    renderPage(<PetitionAssignPage />);
    const started = await screen.findByRole('button', { name: 'ROW-split' });
    expect(started.parentElement?.closest('[draggable]')).toHaveAttribute('draggable', 'false');
    expect(screen.getByText('เริ่มงานแล้ว · ย้ายไม่ได้')).toBeInTheDocument();

    await openTab(/พรุ่งนี้/);
    await waitFor(() => expect(screen.queryByText('เริ่มงานแล้ว · ย้ายไม่ได้')).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'ROW-split' }).parentElement?.closest('[draggable]')).toHaveAttribute('draggable', 'true');
  });

  it('overdue tab shows only previous-day work not yet started', async () => {
    mocks.items = [
      sentOn('ROW-old-open', yesterday, { assignedTo: analyst() }),
      sentOn('ROW-old-started', yesterday, { assignedTo: { employeeId: 'E3', name: 'Other', acceptedAt: `${yesterday}T03:00:00.000Z` } as never }),
    ];
    renderPage(<PetitionAssignPage />);
    await openTab(/ค้าง/);
    await screen.findByRole('button', { name: 'ROW-old-open' });
    expect(card('ROW-old-started')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'ROW-old-open' }).parentElement?.closest('[draggable]')).toHaveAttribute('draggable', 'true');
  });

  it('on 409 ASSIGNMENT_STARTED warns and reloads so the card stays put', async () => {
    mocks.items = [sentOn('ROW-race', today, { assignedTo: { employeeId: 'E3', name: 'Other', assignedAt: `${today}T01:00:00.000Z` } as never })];
    const err = Object.assign(new Error('Other เริ่มงานแล้ว จึงย้ายไปให้คนอื่นไม่ได้'), {
      status: 409, response: { data: { error: { code: 'ASSIGNMENT_STARTED' } } },
    });
    mocks.patch.mockRejectedValue(err);
    renderPage(<PetitionAssignPage />);
    const raceCard = (await screen.findByRole('button', { name: 'ROW-race' })).parentElement?.closest('[draggable]') as HTMLElement;
    mocks.refresh.mockClear();
    fireEvent.dragStart(raceCard, { dataTransfer: { setData: vi.fn(), effectAllowed: '' } });
    const target = column('Test Analyst');
    fireEvent.dragOver(target, { dataTransfer: { dropEffect: '' } });
    fireEvent.drop(target, { dataTransfer: {} });
    await waitFor(() => expect(mocks.patch).toHaveBeenCalledWith('/petitions/ROW-race/assign', expect.objectContaining({ employeeId: 'E2' })));
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(expect.stringContaining('เริ่มงานแล้ว')));
    expect(mocks.refresh).toHaveBeenCalled();
    expect(within(column('Other')).getByRole('button', { name: 'ROW-race' })).toBeInTheDocument();
  });

  // QA repro: ใบวันนี้คน A เริ่มแล้ว ใบพรุ่งนี้คน B → ย้ายใบพรุ่งนี้ให้ A → ใบวันนี้ต้องยังล็อก
  it('after moving tomorrow to the starter, today stays locked and cards sit in groupAssignee columns', async () => {
    const at = (d: string) => `${d}T01:00:00.000Z`;
    const base = {
      status: 'inProgress' as const,
      labReceivedAt: at(today),
      items: [
        { seq: 1, itemNo: 'R100', sampleName: 'Sample', batchNo: 'B', sendToLab: true, labelSampledDate: at(today) },
        { seq: 2, itemNo: 'R100', sampleName: 'Sample', batchNo: 'B', sendToLab: true, labelSampledDate: at(tomorrow) },
      ],
      // ผู้รับหลักยังเป็น B (ไม่ได้เริ่ม) — ต้องไม่ใช้ assignedTo ตัดสินคอลัมน์/สถานะล็อก
      assignedTo: { employeeId: 'E3', name: 'Other', assignedAt: at(today) },
    };
    mocks.items = [petition('ROW-multi', 'R100', {
      ...base,
      substanceAssignments: [
        { groupKey: `sample||@@${today}`, employeeId: 'E2', name: 'Test Analyst', acceptedAt: at(today) },
        { groupKey: `sample||@@${tomorrow}`, employeeId: 'E2', name: 'Test Analyst' },
      ],
    } as Partial<Petition>)];
    renderPage(<PetitionAssignPage />);
    await screen.findByText('Test Analyst', { selector: '.font-semibold' });
    const todayCard = await within(column('Test Analyst')).findByRole('button', { name: 'ROW-multi' });
    expect(todayCard.parentElement?.closest('[draggable]')).toHaveAttribute('draggable', 'false');
    expect(within(column('Test Analyst')).getByText('เริ่มงานแล้ว · ย้ายไม่ได้')).toBeInTheDocument();
    expect(within(column('Other')).queryByRole('button', { name: 'ROW-multi' })).not.toBeInTheDocument();

    await openTab(/พรุ่งนี้/);
    const tomorrowCard = await within(column('Test Analyst')).findByRole('button', { name: 'ROW-multi' });
    expect(tomorrowCard.parentElement?.closest('[draggable]')).toHaveAttribute('draggable', 'true');
    expect(screen.queryByText('เริ่มงานแล้ว · ย้ายไม่ได้')).not.toBeInTheDocument();
  });

  it('shows the server message and reloads on 400 invalid assign', async () => {
    mocks.items = [sentOn('ROW-bad', today)];
    mocks.patch.mockRejectedValue(Object.assign(new Error('ไม่พบรายการ x ในคำร้องนี้'), { status: 400, response: { data: { error: { message: 'ไม่พบรายการ x ในคำร้องนี้' } } } }));
    renderPage(<PetitionAssignPage />);
    const c = (await screen.findByRole('button', { name: 'ROW-bad' })).parentElement?.closest('[draggable]') as HTMLElement;
    fireEvent.dragStart(c, { dataTransfer: { setData: vi.fn(), effectAllowed: '' } });
    fireEvent.dragOver(column('Test Analyst'), { dataTransfer: { dropEffect: '' } });
    fireEvent.drop(column('Test Analyst'), { dataTransfer: {} });
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('ไม่พบรายการ x ในคำร้องนี้'));
  });

  it('blocks dragging back to the pool when the holder started, and reloads on DELETE 409', async () => {
    mocks.items = [sentOn('ROW-back', today, { assignedTo: analyst() })];
    mocks.del.mockRejectedValue(Object.assign(new Error('Test Analyst เริ่มงานแล้ว จึงย้ายกลับไปรอมอบหมายไม่ได้'), { status: 409, response: { data: { error: { code: 'ASSIGNMENT_STARTED' } } } }));
    renderPage(<PetitionAssignPage />);
    const c = (await screen.findByRole('button', { name: 'ROW-back' })).parentElement?.closest('[draggable]') as HTMLElement;
    mocks.refresh.mockClear();
    fireEvent.dragStart(c, { dataTransfer: { setData: vi.fn(), effectAllowed: '' } });
    const pool = screen.getByText('งานรอมอบหมาย').closest('.rounded-\\[10px\\]') as HTMLElement;
    fireEvent.dragOver(pool, { dataTransfer: { dropEffect: '' } });
    fireEvent.drop(pool, { dataTransfer: {} });
    await waitFor(() => expect(mocks.del).toHaveBeenCalled());
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(expect.stringContaining('เริ่มงานแล้ว')));
    expect(mocks.refresh).toHaveBeenCalled();
  });

  it.each([['yesterday', -1], ['tomorrow', 1]] as const)('keeps a started Recheck sent %s on the today tab and draggable', async (_label, offset) => {
    const day = dayKey(offset);
    mocks.items = [sentOn('ROW-recheck', day, {
      status: 'inProgress',
      labRecheckRequestedAt: `${today}T00:30:00.000Z`,
      labRecheckCount: 1,
      // เริ่มรอบก่อน (ก่อนสั่ง Re-check) — รอบใหม่ยังไม่มีคนเริ่ม จึงย้ายได้
      assignedTo: analyst({ acceptedAt: `${dayKey(-2)}T02:00:00.000Z` }),
    } as Partial<Petition>)];
    renderPage(<PetitionAssignPage />);
    await screen.findByText('Test Analyst', { selector: '.font-semibold' });
    const c = await within(column('Test Analyst')).findByRole('button', { name: 'ROW-recheck' });
    expect(c.parentElement?.closest('[draggable]')).toHaveAttribute('draggable', 'true');
    expect(screen.queryByText('เริ่มงานแล้ว · ย้ายไม่ได้')).not.toBeInTheDocument();
    expect(screen.getByText('Re-check · เปลี่ยนผู้รับงานได้')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'วันนี้ (1)' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'พรุ่งนี้ (0)' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'ค้าง (0)' })).toBeInTheDocument();
  });

  it('locks a Recheck once the new round has been started', async () => {
    mocks.items = [sentOn('ROW-recheck-started', yesterday, {
      status: 'inProgress',
      labRecheckRequestedAt: `${today}T00:30:00.000Z`,
      labRecheckCount: 1,
      assignedTo: analyst({ acceptedAt: `${today}T01:00:00.000Z` }),
    } as Partial<Petition>)];
    renderPage(<PetitionAssignPage />);
    await screen.findByText('Test Analyst', { selector: '.font-semibold' });
    const c = await within(column('Test Analyst')).findByRole('button', { name: 'ROW-recheck-started' });
    expect(c.parentElement?.closest('[draggable]')).toHaveAttribute('draggable', 'false');
    expect(screen.getByText('เริ่มงานแล้ว · ย้ายไม่ได้')).toBeInTheDocument();
    expect(screen.queryByText('Re-check · เปลี่ยนผู้รับงานได้')).not.toBeInTheDocument();
    expect(screen.getByText('Re-check')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'วันนี้ (1)' })).toBeInTheDocument();
  });
});
