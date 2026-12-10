import { render, renderHook, waitFor, act } from '@testing-library/react';
import { createElement, useLayoutEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePetition, usePetitionList } from './usePetition';
import { DATA_CHANGED_EVENT } from '@/lib/realtime';

function mockFetchOk() {
  const fn = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit): Promise<{ ok: boolean; json: () => Promise<unknown> }> => ({
    ok: true,
    json: async () => ({ items: [], total: 0, page: 1, limit: 100 }),
  }));
  vi.stubGlobal('fetch', fn);
  return fn;
}

describe('usePetitionList auto-refetch', () => {
  let fetchMock: ReturnType<typeof mockFetchOk>;

  beforeEach(() => {
    fetchMock = mockFetchOk();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('refetches when the window regains focus (opt-in)', async () => {
    const { result } = renderHook(() =>
      usePetitionList({ page: 1, limit: 100, status: 'sampleSent' }, { refetchOnFocus: true }),
    );
    await waitFor(() => expect(result.current.loading).toBe(false));
    const afterMount = fetchMock.mock.calls.length;

    act(() => {
      window.dispatchEvent(new Event('focus'));
    });

    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(afterMount));
  });

  it('refetches when the tab becomes visible again (opt-in)', async () => {
    const { result } = renderHook(() =>
      usePetitionList({ page: 1, limit: 100, status: 'sampleSent' }, { refetchOnFocus: true }),
    );
    await waitFor(() => expect(result.current.loading).toBe(false));
    const afterMount = fetchMock.mock.calls.length;

    act(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
      document.dispatchEvent(new Event('visibilitychange'));
    });

    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(afterMount));
  });

  it('refetches on focus by default', async () => {
    const { result } = renderHook(() =>
      usePetitionList({ page: 1, limit: 100, status: 'sampleSent' }),
    );
    await waitFor(() => expect(result.current.loading).toBe(false));
    const afterMount = fetchMock.mock.calls.length;

    act(() => {
      window.dispatchEvent(new Event('focus'));
    });

    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(afterMount));
  });

  it('can disable refetch on focus', async () => {
    const { result } = renderHook(() =>
      usePetitionList({ page: 1, limit: 100, status: 'sampleSent' }, { refetchOnFocus: false, pollMs: 0 }),
    );
    await waitFor(() => expect(result.current.loading).toBe(false));
    const afterMount = fetchMock.mock.calls.length;

    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    await new Promise((r) => setTimeout(r, 50));

    expect(fetchMock.mock.calls.length).toBe(afterMount);
  });

  it('polls while the tab stays visible', async () => {
    const { result } = renderHook(() =>
      usePetitionList(
        { page: 1, limit: 100, status: 'sampleSent' },
        { refetchOnFocus: false, pollMs: 20 },
      ),
    );
    await waitFor(() => expect(result.current.loading).toBe(false));
    const afterMount = fetchMock.mock.calls.length;

    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(afterMount));
  });

  it('includes assigned-to filters in the petition list request', async () => {
    const { result } = renderHook(() =>
      usePetitionList({
        page: 1,
        limit: 50,
        status: 'sampleSent,pendingReview,inProgress',
        assignedToEmployeeId: 'E123',
        assignedToNames: ['Analyst A', 'Analyst Alias'],
      }),
    );

    await waitFor(() => expect(result.current.loading).toBe(false));

    const requestedUrl = new URL(String(fetchMock.mock.calls[0][0]), 'http://localhost');
    expect(requestedUrl.searchParams.get('assignedToEmployeeId')).toBe('E123');
    expect(requestedUrl.searchParams.getAll('assignedToName')).toEqual(['Analyst A', 'Analyst Alias']);
  });

  it('requests the QC approval queue without waiting for both tracks', async () => {
    const { result } = renderHook(() =>
      usePetitionList({ awaitingQcApproval: true, limit: 100 }),
    );

    await waitFor(() => expect(result.current.loading).toBe(false));

    const requestedUrl = new URL(String(fetchMock.mock.calls[0][0]), 'http://localhost');
    expect(requestedUrl.searchParams.get('awaitingQcApproval')).toBe('true');
  });

  it('requests the server-filtered QC receive queue', async () => {
    const { result } = renderHook(() => usePetitionList({ qcPendingReceive: true, limit: 100 }));
    await waitFor(() => expect(result.current.loading).toBe(false));
    const requestedUrl = new URL(String(fetchMock.mock.calls[0][0]), 'http://localhost');
    expect(requestedUrl.searchParams.get('qcPendingReceive')).toBe('true');
  });

  it('requests the server-filtered QC testing queue', async () => {
    const { result } = renderHook(() => usePetitionList({ qcTestingReceived: true, limit: 100 }));
    await waitFor(() => expect(result.current.loading).toBe(false));
    const requestedUrl = new URL(String(fetchMock.mock.calls[0][0]), 'http://localhost');
    expect(requestedUrl.searchParams.get('qcTestingReceived')).toBe('true');
  });

  it('loads every QC receive page past the server cap and aggregates 101+ records', async () => {
    const records = Array.from({ length: 205 }, (_, index) => ({ _id: `p-${index + 1}` }));
    fetchMock.mockImplementation(async (input) => {
      const url = new URL(String(input), 'http://localhost');
      const page = Number(url.searchParams.get('page') || 1);
      const limit = Number(url.searchParams.get('limit') || 100);
      return {
        ok: true,
        json: async () => ({ items: records.slice((page - 1) * limit, page * limit), total: records.length, page, limit }),
      };
    });

    const { result } = renderHook(() => usePetitionList(
      { qcPendingReceive: true, search: 'CY', dept: 'fg', limit: 100 },
      { fetchAllPages: true, refetchOnFocus: false, pollMs: 0 },
    ));
    await waitFor(() => expect(result.current.data?.items).toHaveLength(205));

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls.map(([input]) => new URL(String(input), 'http://localhost').searchParams.get('page')))
      .toEqual([null, '2', '3']);
    for (const [input] of fetchMock.mock.calls) {
      const params = new URL(String(input), 'http://localhost').searchParams;
      expect(params.get('qcPendingReceive')).toBe('true');
      expect(params.get('search')).toBe('CY');
      expect(params.get('dept')).toBe('fg');
    }
  });

  it('full queue disables interval/focus bursts but still supports realtime and manual refresh', async () => {
    const { result } = renderHook(() => usePetitionList(
      { qcPendingReceive: true, limit: 100 },
      { fetchAllPages: true, refetchOnFocus: false, pollMs: 0 },
    ));
    await waitFor(() => expect(result.current.loading).toBe(false));
    const initial = fetchMock.mock.calls.length;

    act(() => window.dispatchEvent(new Event('focus')));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(fetchMock).toHaveBeenCalledTimes(initial);

    act(() => window.dispatchEvent(new CustomEvent(DATA_CHANGED_EVENT, { detail: { resource: 'petitions' } })));
    await waitFor(() => expect(fetchMock.mock.calls.length).toBe(initial + 1));

    act(() => result.current.refresh());
    await waitFor(() => expect(fetchMock.mock.calls.length).toBe(initial + 2));
  });

  it('returns a clear error instead of silently truncating when the full queue exceeds its page cap', async () => {
    fetchMock.mockImplementation(async () => ({
      ok: true,
      json: async () => ({ items: Array.from({ length: 100 }, (_, index) => ({ _id: `p-${index}` })), total: 301, page: 1, limit: 100 }),
    }));
    const { result } = renderHook(() => usePetitionList(
      { qcPendingReceive: true, limit: 100 },
      { fetchAllPages: true, maxFetchAllPages: 3, refetchOnFocus: false, pollMs: 0 },
    ));

    await waitFor(() => expect(result.current.error).toContain('เกินเพดาน 300 รายการ'));
    expect(result.current.data).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('clears partial and stale full-queue data when a middle page fails, then recovers on retry', async () => {
    const records = Array.from({ length: 205 }, (_, index) => ({ _id: `p-${index + 1}` }));
    let failPage2 = false;
    fetchMock.mockImplementation(async (input) => {
      const url = new URL(String(input), 'http://localhost');
      const page = Number(url.searchParams.get('page') || 1);
      if (failPage2 && page === 2) return { ok: false, json: async () => ({ error: { message: 'โหลดหน้าที่ 2 ไม่สำเร็จ' } }) };
      return {
        ok: true,
        json: async () => ({ items: records.slice((page - 1) * 100, page * 100), total: records.length, page, limit: 100 }),
      };
    });
    const { result } = renderHook(() => usePetitionList(
      { qcPendingReceive: true, limit: 100 },
      { fetchAllPages: true, refetchOnFocus: false, pollMs: 0 },
    ));
    await waitFor(() => expect(result.current.data?.items).toHaveLength(205));

    failPage2 = true;
    act(() => result.current.refresh());
    await waitFor(() => expect(result.current.error).toBe('โหลดหน้าที่ 2 ไม่สำเร็จ'));
    expect(result.current.data).toBeNull();

    failPage2 = false;
    act(() => result.current.refresh());
    await waitFor(() => expect(result.current.data?.items).toHaveLength(205));
    expect(result.current.error).toBeNull();
  });
});

describe('usePetition auto-refetch', () => {
  let fetchMock: ReturnType<typeof mockFetchOk>;

  beforeEach(() => {
    fetchMock = mockFetchOk();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('refetches petition detail on focus by default', async () => {
    const { result } = renderHook(() => usePetition('petition-1'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    const afterMount = fetchMock.mock.calls.length;

    act(() => {
      window.dispatchEvent(new Event('focus'));
    });

    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(afterMount));
  });

  it('does not show the previous petition while a new route is loading', async () => {
    fetchMock.mockImplementation(async (url) => {
      if (String(url).endsWith('/petitions/next')) return new Promise(() => {});
      return { ok: true, json: async () => ({ _id: 'first', petitionNo: 'P-1' }) };
    });
    const seen: Array<{ route: string; petitionId?: string }> = [];
    function Probe({ id }: { id: string }) {
      const { data } = usePetition(id, { refetchOnFocus: false, pollMs: 0 });
      useLayoutEffect(() => {
        seen.push({ route: id, petitionId: data?._id });
      }, [id, data]);
      return null;
    }

    const view = render(createElement(Probe, { id: 'first' }));
    await waitFor(() => expect(seen.some((entry) => entry.petitionId === 'first')).toBe(true));
    view.rerender(createElement(Probe, { id: 'next' }));
    expect(seen.filter((entry) => entry.route === 'next').map((entry) => entry.petitionId)).not.toContain('first');
  });
});
