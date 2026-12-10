import { useEffect, useState, useCallback, useRef } from 'react';
import { identityHeaders, REALTIME_CLIENT_ID } from '@/lib/api';
import { useDataChanged } from '@/lib/realtime';
import type {
  Petition,
  PetitionAuditLogEntry,
  PetitionDept,
} from '@/types/petition.types';
import type {
  ProductionPetitionFormValues,
  RmPetitionFormValues,
  FgPetitionFormValues,
  LabRequestFormValues,
} from '@/lib/validations';
import type { LabRequest, LabAgreementReview } from '@/types/labRequest.types';

const BASE = import.meta.env.BASE_URL + 'api';
const DEFAULT_PETITION_POLL_MS = 30_000;

interface ApiError extends Error {
  response?: { data?: { error?: { message?: string } } };
}

async function apiFetch<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    cache: 'no-store',
    ...options,
    headers: { 'Content-Type': 'application/json', ...identityHeaders(), 'X-LIS-Client': REALTIME_CLIENT_ID, ...options?.headers },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: { message: res.statusText } }));
    const err = new Error(body?.error?.message || res.statusText) as ApiError;
    err.response = { data: body };
    throw err;
  }
  return res.json();
}

interface PetitionRefreshOptions {
  refetchOnFocus?: boolean;
  pollMs?: number;
  /** false = ไม่ยิง request (เช่น ผู้ใช้ไม่มีสิทธิ์ที่ต้องใช้ข้อมูลนี้) */
  enabled?: boolean;
  /** โหลดทุกหน้าตาม total โดยยังคงเพดานต่อ request ของ server */
  fetchAllPages?: boolean;
  /** เพดานความปลอดภัยของการโหลดทุกหน้า; ชนเพดานแล้วแจ้ง error ไม่คืนรายการบางส่วน */
  maxFetchAllPages?: number;
}

function usePetitionAutoRefresh(
  refresh: () => void,
  { refetchOnFocus = true, pollMs = DEFAULT_PETITION_POLL_MS }: PetitionRefreshOptions = {},
) {
  // realtime: มีคนแก้คำร้อง/รับตัวอย่าง/ผล → โหลดใหม่ทันที (polling ด้านล่างเป็น fallback)
  useDataChanged(refresh, ['petitions', 'qc-results', 'lab-requests', 'approvals', 'sample-receipts', 'physical-results']);
  useEffect(() => {
    if (!refetchOnFocus || typeof window === 'undefined' || typeof document === 'undefined') return;
    const onFocus = () => refresh();
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refetchOnFocus, refresh]);

  useEffect(() => {
    if (!pollMs || pollMs <= 0 || typeof window === 'undefined' || typeof document === 'undefined') return;
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') refresh();
    }, pollMs);
    return () => window.clearInterval(id);
  }, [pollMs, refresh]);
}

// ===== Single petition =====
export function usePetition(id: string | undefined, options: PetitionRefreshOptions = {}) {
  const [data, setData] = useState<Petition | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const hasDataRef = useRef(false);
  const lastIdRef = useRef<string | undefined>();

  const refresh = useCallback(() => setReloadKey((k) => k + 1), []);
  usePetitionAutoRefresh(refresh, options);

  useEffect(() => {
    if (!id) {
      hasDataRef.current = false;
      lastIdRef.current = undefined;
      setData(null);
      setLoading(false);
      setError('ไม่พบ id');
      return;
    }
    if (lastIdRef.current !== id) {
      hasDataRef.current = false;
      lastIdRef.current = id;
      setData(null);
    }
    let alive = true;
    if (!hasDataRef.current) setLoading(true);
    setError(null);
    apiFetch<Petition>(`/petitions/${id}`)
      .then((p) => {
        if (!alive) return;
        hasDataRef.current = true;
        setData(p);
      })
      .catch((e: Error) => {
        if (!alive) return;
        setError(e.message);
      })
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [id, reloadKey]);

  const isCurrentPetition = lastIdRef.current === id;
  return {
    data: isCurrentPetition ? data : null,
    loading: !isCurrentPetition || loading,
    error: isCurrentPetition ? error : null,
    refresh,
  };
}

// ===== Petition list =====
interface PetitionListParams {
  page?: number;
  limit?: number;
  status?: string;
  search?: string;
  dept?: PetitionDept;
  assignedToEmployeeId?: string;
  assignedToName?: string;
  assignedToNames?: string[];
  awaitingQcApproval?: boolean;
  awaitingLabApproval?: boolean;
  labApproved?: boolean;
  labRecheckPending?: boolean;
  /** ซ่อนคำร้องที่ Lab อนุมัติผลแล้ว */
  labPending?: boolean;
  /** งาน QC ที่สแกนส่งแล้วและยังรอรับ กรองฝั่ง server ก่อนแบ่งหน้า */
  qcPendingReceive?: boolean;
  /** งานที่ QC รับแล้วสำหรับตารางทดสอบ กรองฝั่ง server ก่อนแบ่งหน้า */
  qcTestingReceived?: boolean;
  /** เฉพาะงานด่วน (priority = 1) ที่ยังไม่อนุมัติ/ปฏิเสธ */
  urgent?: boolean;
  /** เฉพาะคำร้องที่ผู้ยื่นอยู่แผนกผลิต */
  submitterGroup?: 'production';
  /** เฉพาะสายผลิตที่เลือก เช่น "ผลิต 3" */
  submitterDepartment?: string;
  /** เฉพาะคำร้อง PACLOBUTRAZOL ที่เห็นเฉพาะ Admin (server ซ่อนจากคนอื่นเสมอ) */
  adminOnly?: boolean;
  /** เฉพาะ Admin: รายการที่ถูกยกเลิก */
  cancelled?: boolean;
  /** ตัวกรอง "คน" ฝั่ง server: ชื่อผู้รับผิดชอบ (assignedTo.name) หรือ PERSON_NONE = ยังไม่มีผู้รับ */
  assignee?: string;
  /** ขอรายชื่อผู้รับผิดชอบทั้งชุด (ก่อนกรองคน) สำหรับ dropdown */
  includeAssignees?: boolean;
}
interface PetitionListResponse {
  items: Petition[];
  total: number;
  page: number;
  limit: number;
  summaryTotal?: number;
  statusCounts?: Partial<Record<Petition['status'], number>>;
  /** สายผลิตที่มีคำร้องในระบบ (ส่งมาเมื่อขอ submitterGroup=production) */
  submitterDepartments?: string[];
  /** รายชื่อผู้รับผิดชอบทั้งชุดที่ผู้ใช้เห็นได้ (ส่งมาเมื่อขอ includeAssignees) */
  assignees?: { names: string[]; hasNone: boolean };
}

export function usePetitionList(params: PetitionListParams, options: PetitionRefreshOptions = {}) {
  const [data, setData] = useState<PetitionListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const refresh = useCallback(() => setReloadKey((k) => k + 1), []);
  usePetitionAutoRefresh(refresh, options);

  const queryString = (() => {
    const sp = new URLSearchParams();
    if (params.page) sp.set('page', String(params.page));
    if (params.limit) sp.set('limit', String(params.limit));
    if (params.status) sp.set('status', params.status);
    if (params.search) sp.set('search', params.search);
    if (params.dept) sp.set('dept', params.dept);
    if (params.assignedToEmployeeId) sp.set('assignedToEmployeeId', params.assignedToEmployeeId);
    if (params.assignedToName) sp.set('assignedToName', params.assignedToName);
    params.assignedToNames?.filter(Boolean).forEach((name) => sp.append('assignedToName', name));
    if (params.awaitingQcApproval) sp.set('awaitingQcApproval', 'true');
    if (params.awaitingLabApproval) sp.set('awaitingLabApproval', 'true');
    if (params.labApproved) sp.set('labApproved', 'true');
    if (params.labRecheckPending) sp.set('labRecheckPending', 'true');
    if (params.labPending) sp.set('labPending', 'true');
    if (params.qcPendingReceive) sp.set('qcPendingReceive', 'true');
    if (params.qcTestingReceived) sp.set('qcTestingReceived', 'true');
    if (params.urgent) sp.set('urgent', 'true');
    if (params.submitterGroup) sp.set('submitterGroup', params.submitterGroup);
    if (params.submitterDepartment) sp.set('submitterDepartment', params.submitterDepartment);
    if (params.adminOnly) sp.set('adminOnly', 'true');
    if (params.cancelled) sp.set('cancelled', 'true');
    if (params.assignee) sp.set('assignee', params.assignee);
    if (params.includeAssignees) sp.set('includeAssignees', 'true');
    return sp.toString();
  })();

  const enabled = options.enabled ?? true;
  useEffect(() => {
    if (!enabled) {
      setLoading(false);
      return;
    }
    let alive = true;
    if (!data) setLoading(true);
    setError(null);
    apiFetch<PetitionListResponse>(`/petitions?${queryString}`)
      .then(async (res) => {
        if (options.fetchAllPages && res.items.length < res.total) {
          const pages = Math.ceil(res.total / res.limit);
          const maxPages = options.maxFetchAllPages ?? 20;
          if (pages > maxPages) {
            throw new Error(`คิวมี ${res.total.toLocaleString('th-TH')} รายการ เกินเพดาน ${maxPages * res.limit} รายการ กรุณาใช้ตัวกรองหรือค้นหาให้แคบลง`);
          }
          const allItems = [...res.items];
          // โหลดต่อทีละหน้า ไม่ยิงพร้อมกันทั้งหมดเมื่อคิวมีขนาดใหญ่
          for (let page = res.page + 1; page <= pages; page += 1) {
            const sp = new URLSearchParams(queryString);
            sp.set('page', String(page));
            const next = await apiFetch<PetitionListResponse>(`/petitions?${sp.toString()}`);
            allItems.push(...next.items);
          }
          res = { ...res, items: allItems };
        }
        if (!alive) return;
        setData(res);
      })
      .catch((e: Error) => {
        if (!alive) return;
        // full queue ต้อง all-or-nothing: ห้ามคงรายการเก่าหรือบางหน้าให้ผู้ใช้กดรับผิด
        if (options.fetchAllPages) setData(null);
        setError(e.message);
      })
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [enabled, queryString, reloadKey, options.fetchAllPages, options.maxFetchAllPages]);

  return { data, loading, error, refresh };
}

// ===== Audit log list =====
interface PetitionAuditLogListParams {
  page?: number;
  limit?: number;
  search?: string;
  event?: string;
  status?: string;
  from?: string;
  to?: string;
}

interface PetitionAuditLogListResponse {
  items: PetitionAuditLogEntry[];
  total: number;
  page: number;
  limit: number;
}

export function usePetitionAuditLogList(params: PetitionAuditLogListParams, pollMs = 10000) {
  const [data, setData] = useState<PetitionAuditLogListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const refresh = useCallback(() => setReloadKey((k) => k + 1), []);
  useDataChanged(refresh, ['petitions']);

  const queryString = (() => {
    const sp = new URLSearchParams();
    if (params.page) sp.set('page', String(params.page));
    if (params.limit) sp.set('limit', String(params.limit));
    if (params.search) sp.set('search', params.search);
    if (params.event) sp.set('event', params.event);
    if (params.status) sp.set('status', params.status);
    if (params.from) sp.set('from', params.from);
    if (params.to) sp.set('to', params.to);
    return sp.toString();
  })();

  useEffect(() => {
    let alive = true;
    if (!data) setLoading(true);
    setError(null);
    apiFetch<PetitionAuditLogListResponse>(`/petitions/audit-logs?${queryString}`)
      .then((res) => {
        if (!alive) return;
        setData(res);
      })
      .catch((e: Error) => {
        if (!alive) return;
        setError(e.message);
      })
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [queryString, reloadKey]);

  // polling เบื้องหลัง — fetch เงียบตาม filter/หน้าปัจจุบัน, ข้าม error, หยุดเมื่อสลับแท็บ
  useEffect(() => {
    if (!pollMs) return;
    let alive = true;
    const tick = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      apiFetch<PetitionAuditLogListResponse>(`/petitions/audit-logs?${queryString}`)
        .then((res) => {
          if (alive) setData(res);
        })
        .catch(() => {});
    };
    const handle = setInterval(tick, pollMs);
    return () => {
      alive = false;
      clearInterval(handle);
    };
  }, [queryString, pollMs]);

  return { data, loading, error, refresh };
}

// ===== Petition mutations =====
type CreatePetitionPayload =
  | (ProductionPetitionFormValues & { prodOrderNos?: string[]; productionWorkflow?: { requestNo?: string; requesterEmail?: string } })
  | (RmPetitionFormValues & { prodOrderNos?: string[] })
  | (FgPetitionFormValues & { prodOrderNos?: string[] });

export async function createPetition(payload: CreatePetitionPayload): Promise<Petition> {
  return apiFetch<Petition>('/petitions', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function updatePetition(
  id: string,
  values: Partial<CreatePetitionPayload>,
  actor?: string,
): Promise<Petition> {
  return apiFetch<Petition>(`/petitions/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ ...values, actor }),
  });
}

export async function deletePetition(id: string, actor?: string): Promise<void> {
  const qs = actor ? `?actor=${encodeURIComponent(actor)}` : '';
  await apiFetch<{ success: true }>(`/petitions/${id}${qs}`, { method: 'DELETE' });
}

export async function getSubmittedOrderNos(): Promise<Set<string>> {
  const list = await apiFetch<string[]>('/petitions/submitted-orders');
  return new Set(list);
}

// ===== Lab request mutations =====
export type CreateLabRequestPayload = LabRequestFormValues & {
  petitionId: string;
};

export async function createLabRequest(payload: CreateLabRequestPayload): Promise<LabRequest> {
  return apiFetch<LabRequest>('/lab-requests', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function updateLabRequest(
  id: string,
  values: Partial<LabRequestFormValues>,
): Promise<LabRequest> {
  return apiFetch<LabRequest>(`/lab-requests/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(values),
  });
}

export async function deleteLabRequest(id: string): Promise<void> {
  await apiFetch<{ success: true }>(`/lab-requests/${id}`, { method: 'DELETE' });
}

export async function saveLabAgreementReview(
  petitionId: string,
  review: Omit<LabAgreementReview, 'reviewedAt' | 'reviewedBy'>,
  actor: string,
): Promise<{ updated: number; review: LabAgreementReview }> {
  return apiFetch<{ updated: number; review: LabAgreementReview }>(
    `/petitions/${petitionId}/lab-agreement-review`,
    {
      method: 'POST',
      body: JSON.stringify({ review, actor }),
    },
  );
}

interface LabRequestListResponse {
  items: LabRequest[];
  total: number;
  page: number;
  limit: number;
}

export async function fetchLabRequestsByPetition(petitionId: string): Promise<LabRequest[]> {
  const res = await apiFetch<LabRequestListResponse>(`/lab-requests?petitionId=${encodeURIComponent(petitionId)}&limit=100`);
  return res.items ?? [];
}

export function useLabRequestsByPetition(petitionId: string | undefined) {
  const [data, setData] = useState<LabRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const refresh = useCallback(() => setReloadKey((k) => k + 1), []);
  useDataChanged(refresh, ['lab-requests', 'petitions']);
  const loadedFor = useRef<string | undefined>();

  useEffect(() => {
    if (!petitionId) {
      setLoading(false);
      return;
    }
    let alive = true;
    // โหลดซ้ำ (realtime) ไม่โชว์ spinner ใหม่
    if (loadedFor.current !== petitionId) setLoading(true);
    loadedFor.current = petitionId;
    setError(null);
    apiFetch<LabRequestListResponse>(`/lab-requests?petitionId=${encodeURIComponent(petitionId)}&limit=100`)
      .then((res) => {
        if (!alive) return;
        setData(res.items ?? []);
      })
      .catch((e: Error) => {
        if (!alive) return;
        setError(e.message);
      })
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [petitionId, reloadKey]);

  return { data, loading, error, refresh };
}

// ===== Audit log =====
// pollMs > 0 = auto-refresh timeline แบบเงียบ (ดูเหมือน realtime); 0 = ปิด polling
export function usePetitionAuditLog(id: string | undefined, pollMs = 5000) {
  const [data, setData] = useState<PetitionAuditLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const refresh = useCallback(() => setReloadKey((k) => k + 1), []);
  useDataChanged(refresh, ['petitions']);
  const loadedFor = useRef<string | undefined>();

  // โหลดครั้งแรก / เมื่อ id เปลี่ยน — โชว์ spinner (โหลดซ้ำจาก realtime ไม่โชว์)
  useEffect(() => {
    if (!id) {
      setLoading(false);
      return;
    }
    let alive = true;
    if (loadedFor.current !== id) setLoading(true);
    loadedFor.current = id;
    setError(null);
    apiFetch<{ items: PetitionAuditLogEntry[] }>(`/petitions/${id}/audit-logs`)
      .then((res) => {
        if (!alive) return;
        setData(res.items ?? []);
      })
      .catch((e: Error) => {
        if (!alive) return;
        setError(e.message);
      })
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [id, reloadKey]);

  // polling เบื้องหลัง — fetch เงียบ ไม่ toggle loading, ข้าม error, หยุดเมื่อสลับแท็บ
  useEffect(() => {
    if (!id || !pollMs) return;
    let alive = true;
    const tick = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      apiFetch<{ items: PetitionAuditLogEntry[] }>(`/petitions/${id}/audit-logs`)
        .then((res) => {
          if (alive) setData(res.items ?? []);
        })
        .catch(() => {});
    };
    const handle = setInterval(tick, pollMs);
    return () => {
      alive = false;
      clearInterval(handle);
    };
  }, [id, pollMs]);

  return { data, loading, error, refresh };
}
