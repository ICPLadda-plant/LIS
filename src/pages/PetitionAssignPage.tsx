import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Cog,
  FileCheck2,
  GripVertical,
  Hand,
  Inbox,
  QrCode,
  Search,
  Users,
} from 'lucide-react';
import { toast } from 'sonner';
import AppLayout from '@/components/lis/AppLayout';
import LabScanAcceptModal from '@/components/petition/LabScanAcceptModal';
import PageHeader from '@/components/lis/PageHeader';
import PageToolbar from '@/components/lis/PageToolbar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

// สแกนเนอร์ยิงตามตำแหน่งปุ่ม: ถ้าคีย์บอร์ดเป็นภาษาไทย e.key จะได้อักษรไทย จึงแปลงจาก e.code กลับเป็นอังกฤษ
const CODE_CHARS: Record<string, [string, string]> = {
  Slash: ['/', '?'], Minus: ['-', '_'], Period: ['.', '>'], Comma: [',', '<'], Space: [' ', ' '],
  Semicolon: [';', ':'], Quote: ["'", '"'], BracketLeft: ['[', '{'], BracketRight: [']', '}'],
};
export function keyFromCode(e: Pick<KeyboardEvent, 'key' | 'code' | 'shiftKey'>): string {
  const letter = e.code.match(/^Key([A-Z])$/)?.[1];
  if (letter) return e.shiftKey ? letter : letter.toLowerCase();
  const digit = e.code.match(/^(?:Digit|Numpad)(\d)$/)?.[1];
  if (digit && !e.shiftKey) return digit;
  return CODE_CHARS[e.code]?.[e.shiftKey ? 1 : 0] ?? e.key;
}
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import LabFreeAssignControl from '@/components/petition/LabFreeAssignControl';
import ChemReportTodayDialog from '@/components/petition/ChemReportTodayDialog';
import { isFreeAssignActive, type LabFreeAssignState } from '@/lib/labFreeAssign';
import { useAuth } from '@/hooks/useAuth';
import { usePetitionList } from '@/hooks/usePetition';
import { useItemGroupMembership } from '@/hooks/useItemGroupMembership';
import { api } from '@/lib/api';
import { hasAssignableLabParameter } from '@/lib/petitionTestItems';
import { hasLabTrack } from '@/lib/statusBadge';
import { shouldSendItemToLab } from '@/lib/petitionRouting';
import { itemSubmissionNoText } from '@/lib/petitionSampler';
import { isLabRecheckOpenForReassign, isLabRecheckPending, isLabWorkAccepted, labAssignBoardStatusBadge, labReceivedAt } from '@/lib/receiveStatus';
import { anyGroupStarted, groupAssignee, groupDayKey, isGroupStarted } from '@/lib/assignmentStart';

const createdTime = (p: Petition) => Date.parse(p.createdAt) || 0;

// คำร้องเฉพาะ Admin ใช้เลขตัวอย่างชุด A1, A2, ... แยกจากเลขปกติ (ตั้งแต่ 3450)
function isValidLabSampleNumber(sampleId: string | undefined, adminOnly?: boolean) {
  const value = sampleId ?? '';
  if (adminOnly) return /^A[1-9]\d*$/.test(value);
  return /^\d+$/.test(value) && Number(value) >= 3450;
}

/** คิวรอมอบหมาย: งานด่วน/Re-check ขึ้นก่อน แล้วเรียงตามวันที่สร้างคำขอ (ใหม่ → เก่า) */
function sortAssignQueue(petitions: Petition[]): Petition[] {
  return [...petitions].sort((a, b) => {
    const urgent = Number(isUrgentPetition(b)) - Number(isUrgentPetition(a));
    if (urgent !== 0) return urgent;
    const recheck = Number(isLabRecheckPending(b)) - Number(isLabRecheckPending(a));
    if (recheck !== 0) return recheck;
    const time = createdTime(b) - createdTime(a);
    if (time !== 0) return time;
    return b._id.localeCompare(a._id);
  });
}

const formatThaiDate = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bangkok', day: '2-digit', month: '2-digit', year: 'numeric' })
    .format(new Date(iso));
import { assignBoardPreviewDate, bangkokDayKey, formatSendDayKey, isSendDateReached, isVisibleInAssignQueue, petitionSendDayKey, withItemsDueBy } from '@/lib/petitionQueueVisibility';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { DEV_MODE, synthesizeDevAssignees } from '@/config/dev';
import { isAssignedTo } from '@/lib/assignment';
import { groupsForEmployee, isInAssignPool, isLabWorkPendingOnAssignBoard, petitionAssigneeIds, unassignedGroups } from '@/lib/substanceAssignment';
import { slipSetsAwaitingAssign } from '@/lib/slipSetState';
import { Checkbox } from '@/components/ui/checkbox';
import { type MethodDoc } from '@/lib/methodRegistry';
import { petitionDepartmentLabel } from '@/lib/petitionDepartment';
import { rankSearchResults } from '@/lib/searchRanking';
import { petitionDeliveryLabelNumbers } from '@/lib/petitionLabelSearch';
import { requestPetitionNotificationsRefresh } from '@/lib/petitionFlowWatcher';
import { cn } from '@/lib/utils';
import {
  type Petition,
  type PetitionItem,
} from '@/types/petition.types';
import { isUrgentPetition, prioritizeUrgentPetitions } from '@/lib/urgentPetition';
import UrgentBadge from '@/components/lis/UrgentBadge';

import {
  buildSubstanceGroups,
  groupHasUnassignable,
  sampleSeqLabel,
  type SubstanceGroup,
} from '@/lib/labSubstanceGroups';
import { useLabMethodSlots } from '@/hooks/useLabMethodSlots';

import { displayDrugName } from '@/lib/drugDisplayName';
interface EmployeeAssignee {
  id: number;
  employeeId: string;
  name: string;
  department: string;
  position: string;
  empType: string;
  isActive: boolean;
}


export default function PetitionAssignPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  // หัวหน้า Lab / admin มอบหมายงานได้; เจ้าหน้าที่ Lab ดูได้อย่างเดียว ยกเว้นช่วง "มอบหมายอิสระ" ที่กดรับงานเองได้
  const userRoles = user?.roles?.length ? user.roles : user?.role ? [user.role] : [];
  const canManage = userRoles.some((role) => role === 'admin' || role === 'lab-head');
  const canClaimRole = canManage || userRoles.includes('lab-analyze');
  // Admin สลับไปดูคำร้องเฉพาะ Admin — มอบหมายได้เฉพาะผู้ใช้ที่เป็น Admin
  const isAdmin = userRoles.includes('admin');
  // ปุ่มสลับไปดูคำร้องเฉพาะ Admin ถูกเอาออกแล้ว หน้านี้แสดงเฉพาะคำร้องปกติ
  const adminOnlyMode = false;
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const { data: freeAssign = null, refetch: refetchFreeAssign } = useQuery({
    queryKey: ['lab-free-assign'],
    queryFn: async () => (await api.get<LabFreeAssignState>('/petitions/lab-free-assign')).data.data,
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
  });
  const freeAssignActive = isFreeAssignActive(freeAssign, now);
  const canClaim = canClaimRole && !canManage && freeAssignActive;
  const [freeAssignSaving, setFreeAssignSaving] = useState(false);
  const selfEmployee: EmployeeAssignee | null = user
    ? {
        id: 0,
        employeeId: user.employeeId ?? '',
        name: user.name || user.email || '',
        department: 'Lab',
        position: '',
        empType: 'self',
        isActive: true,
      }
    : null;

  async function changeFreeAssign(until: Date | null): Promise<boolean> {
    setFreeAssignSaving(true);
    try {
      await api.put('/petitions/lab-free-assign', { until: until ? until.toISOString() : null });
      await refetchFreeAssign();
      toast.success(until ? 'เปิดมอบหมายอิสระแล้ว' : 'ปิดมอบหมายอิสระแล้ว');
      return true;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'บันทึกมอบหมายอิสระไม่สำเร็จ');
      return false;
    } finally {
      setFreeAssignSaving(false);
    }
  }
  const {
    data: pendingData,
    loading: pendingLoading,
    error: pendingError,
    refresh: refreshPending,
  } = usePetitionList(
    { page: 1, limit: 100, status: 'sampleSent,pendingReview', adminOnly: adminOnlyMode },
    { refetchOnFocus: true, pollMs: 30_000 },
  );
  const {
    data: inProgressData,
    loading: inProgressLoading,
    error: inProgressError,
    refresh: refreshInProgress,
  } = usePetitionList(
    { page: 1, limit: 100, status: 'inProgress', adminOnly: adminOnlyMode },
    { refetchOnFocus: true, pollMs: 30_000 },
  );
  const {
    data: staleReceivedData,
    loading: staleReceivedLoading,
    error: staleReceivedError,
    refresh: refreshStaleReceived,
  } = usePetitionList(
    { page: 1, limit: 100, status: 'deliveringQC', adminOnly: adminOnlyMode },
    { refetchOnFocus: true, pollMs: 30_000 },
  );
  // Re-check อาจเป็นคนอื่นมาทำอีกวัน — ดึงงานเหล่านี้กลับมา (แม้สถานะ success แล้ว) ให้เปลี่ยนผู้รับงานได้
  const {
    data: recheckData,
    loading: recheckLoading,
    error: recheckError,
    refresh: refreshRecheck,
  } = usePetitionList(
    { page: 1, limit: 100, labRecheckPending: true, adminOnly: adminOnlyMode },
    { refetchOnFocus: true, pollMs: 30_000 },
  );
  const [fetchedEmployees, setFetchedEmployees] = useState<EmployeeAssignee[]>([]);
  const [employeesLoading, setEmployeesLoading] = useState(true);
  const [employeesError, setEmployeesError] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [scanOpen, setScanOpen] = useState(false);
  const [scanCode, setScanCode] = useState<string>();
  const [chemReportOpen, setChemReportOpen] = useState(false);

  // สแกนเนอร์แบบคีย์บอร์ด: ยิงบาร์โค้ดบนหน้าได้เลย ไม่ต้องกด "รับตัวอย่าง" ก่อน
  // ponytail: แยกสแกนเนอร์จากคนพิมพ์ด้วยความเร็ว (<50ms/ตัว); ถ้าสแกนเนอร์ช้ากว่านี้ค่อยปรับ
  useEffect(() => {
    if (scanOpen) return;
    let buf = '';
    let last = 0;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))) return;
      const now = Date.now();
      if (now - last > 50) buf = '';
      last = now;
      if (e.key === 'Enter') {
        if (buf.length >= 4) {
          e.preventDefault();
          setScanCode(buf);
          setScanOpen(true);
        }
        buf = '';
      } else if (e.key.length === 1) buf += keyFromCode(e);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [scanOpen]);
  // เลือกคนแล้วแต่ยังไม่มีเลขตัวอย่าง: เปิดหน้ารับตัวอย่างให้ใส่เลข แล้ว assign ต่อให้อัตโนมัติ

  useEffect(() => {
    let alive = true;
    setEmployeesLoading(true);
    setEmployeesError(null);

    api.get<EmployeeAssignee[]>(adminOnlyMode ? '/employees/admin-assignees' : '/employees/assignees')
      .then((res) => {
        if (!alive) return;
        setFetchedEmployees(res.data.data);
      })
      .catch((err: Error) => {
        if (!alive) return;
        setEmployeesError(err.message);
      })
      .finally(() => {
        if (alive) setEmployeesLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [adminOnlyMode]);

  // In dev mode prepend fake Lab dev users so a petition can be assigned and
  // then viewed on the lab pages by switching to that role (HR API has no dev
  // staff). Always shown, even if the HR fetch failed.
  const employees = useMemo(
    () => (DEV_MODE && !adminOnlyMode ? [...synthesizeDevAssignees(), ...fetchedEmployees] : fetchedEmployees),
    [fetchedEmployees, adminOnlyMode],
  );

  const employeeById = useMemo(
    () => new Map(employees.map((employee) => [employee.employeeId, employee])),
    [employees],
  );

  const { data: labParameters = [], isPending: parametersLoading, error: parametersError } = useQuery({
    queryKey: ['assign-lab-parameters'],
    queryFn: () => api.getParameters(),
    staleTime: 5 * 60_000,
  });
  const groupMembership = useItemGroupMembership();
  // method ต่อสาร ใช้แสดงป้าย "ยังตั้ง method ไม่ครบ" บนการ์ด (เลือกเครื่องตอนเริ่มงาน)
  const { methodByCode, commonNameToSlots, loading: methodsLoading } = useLabMethodSlots();

  const loading = pendingLoading || inProgressLoading || staleReceivedLoading || recheckLoading || parametersLoading;
  const error = pendingError || inProgressError || staleReceivedError || recheckError || (parametersError instanceof Error ? parametersError.message : null);


  // เปลี่ยนวันแล้วให้งานที่ถึงวันส่งโผล่ขึ้นมาเอง (now อัปเดตทุก 30 วินาที)
  const todayKey = bangkokDayKey(now);
  const queuePetitions = useMemo(() => {
    // วันเสาร์แสดงล่วงหน้าถึงวันจันทร์ เพราะเป็นวันส่งงานถัดไป
    const tomorrow = assignBoardPreviewDate(todayKey);
    // งาน re-check ที่ยัง inProgress ซ้ำกับ inProgressData — กันการ์ดซ้ำด้วย _id
    const byId = new Map<string, Petition>();
    [
      ...(pendingData?.items ?? []),
      ...(inProgressData?.items ?? []),
      ...(staleReceivedData?.items ?? []),
      ...(recheckData?.items ?? []),
    ].forEach((petition) => {
      if (!byId.has(petition._id)) byId.set(petition._id, petition);
    });
    return [...byId.values()]
      // batch ที่วันส่งยังไม่ถึง (เช่น ช่วง OT ส่งวันถัดไป) ยังไม่ขึ้นบอร์ด — re-check แสดงครบ
      .map((petition) => (isLabRecheckPending(petition) ? petition : withItemsDueBy(petition, tomorrow)))
      .filter((petition): petition is Petition => petition !== null)
      .filter(
      (petition) =>
        isVisibleInAssignQueue(petition)
        // เจ้าหน้าที่กดเริ่มงาน/บันทึกผลแล้ว ไม่ต้องอยู่บนบอร์ด assign (ยกเว้น re-check ที่ต้องเปลี่ยนผู้รับงานได้)
        // ใบนำส่งของวันส่งใหม่ที่ยังไม่มีผู้รับ ต้องอยู่บนบอร์ดแม้ผู้รับของวันก่อนเริ่มงานแล้ว
        && (isLabRecheckPending(petition)
          || isLabWorkPendingOnAssignBoard(petition, buildSubstanceGroups(petition, commonNameToSlots, { labOnly: true }))
          // ชุดใบนำส่งที่ยังไม่มีผู้รับของชุด หรือผู้รับรายชุดยังไม่เริ่มงาน
          || slipSetsAwaitingAssign(petition).length > 0
          || (petition.slipStates ?? []).some((e) => e.assignee && !e.assignee.acceptedAt))
        // งานรอมอบหมาย: แสดงเฉพาะใบที่วันที่ส่ง <= วันนี้ (ใบที่มอบหมายแล้วยังอยู่ในคอลัมน์ผู้รับงาน)
        && (Boolean(petition.assignedTo) || isSendDateReached(petition, tomorrow))
        && hasAssignableLabParameter(petition, labParameters, groupMembership),
    );
  }, [inProgressData?.items, pendingData?.items, staleReceivedData?.items, recheckData?.items, labParameters, groupMembership, todayKey, commonNameToSlots]);

  // Cache substance groups per petition
  const groupsByPetition = useMemo(() => {
    const out = new Map<string, SubstanceGroup[]>();
    queuePetitions.forEach((petition) => {
      out.set(petition._id, buildSubstanceGroups(petition, commonNameToSlots, { labOnly: true }));
    });
    return out;
  }, [queuePetitions, commonNameToSlots]);

  function refreshPetitions() {
    refreshPending();
    refreshInProgress();
    refreshStaleReceived();
    refreshRecheck();
  }

  const allPetitions = useMemo(
    () => queuePetitions,
    [queuePetitions],
  );

  const visiblePetitions = useMemo(() => {
    const source = allPetitions;
    const query = search.trim().toLowerCase();
    if (!query) return prioritizeUrgentPetitions(source);
    const matches = source.filter((petition) =>
      [
        petition.petitionNo,
        petition.submittedBy?.name,
        petitionDepartmentLabel(petition),
        petition.assignedTo?.name,
        ...petitionDeliveryLabelNumbers(petition),
      ]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(query)),
    );
    return prioritizeUrgentPetitions(rankSearchResults(matches, search, (petition) => {
      const itemNos = (petition.items ?? []).map((item) => item.itemNo).filter((itemNo) => itemNo?.trim());
      return {
        primary: itemNos.length ? itemNos : [petition.petitionNo],
        secondary: [petition.petitionNo, petition.submittedBy?.name, petitionDepartmentLabel(petition), petition.assignedTo?.name],
      };
    }));
  }, [allPetitions, search]);
  // คำร้องที่ Lab ยังไม่รับตัวอย่าง (ทั้งที่ assign แล้วและยังไม่ assign) ใช้เป็นรายการให้สแกนรับ
  // ดึงจากรายการดิบ ไม่ใช่คิวบอร์ด: คำร้องที่ผู้รับงานเริ่มงานแล้ว (ใบแรก) หลุดจากบอร์ด แต่ใบนำส่งที่มาทีหลังยังต้องรับได้
  const awaitingReceive = useMemo(() => {
    const byId = new Map<string, Petition>();
    [
      ...(pendingData?.items ?? []),
      ...(inProgressData?.items ?? []),
      ...(staleReceivedData?.items ?? []),
    ].forEach((petition) => { if (!byId.has(petition._id)) byId.set(petition._id, petition); });
    return prioritizeUrgentPetitions([...byId.values()].filter((petition) =>
      isVisibleInAssignQueue(petition)
      && !labReceivedAt(petition)
      && hasAssignableLabParameter(petition, labParameters, groupMembership)));
  }, [pendingData?.items, inProgressData?.items, staleReceivedData?.items, labParameters, groupMembership]);

  // ต้องส่งตัวอย่างและจับคู่เลขตัวอย่างก่อนมอบหมาย — เครื่องมือให้ผู้รับงานเลือกตอนกด "เริ่มงาน"
  async function assignPetition(petition: Petition, employeeId: string, claim = false, groupKeys?: string[]): Promise<boolean> {
    if (!hasAssignableLabParameter(petition, labParameters, groupMembership)) {
      toast.error('คำร้องนี้ไม่มีพารามิเตอร์ Lab ที่ตรงกับตัวอย่าง');
      return false;
    }
    const employee = claim ? selfEmployee : resolveEmployee(employeeId);
    if (!employee) {
      toast.error('กรุณาเลือกเจ้าหน้าที่');
      return false;
    }
    // งานพ่วง: ชุดใบนำส่งที่มาหลังผู้รับเดิมเริ่มงาน — มอบหมายเฉพาะชุดนั้น
    const slipKey = !claim && !groupKeys?.length ? slipSetsAwaitingAssign(petition)[0]?.key : undefined;
    if (slipKey === undefined && !claim && !groupKeys?.length && petition.assignedTo?.employeeId === employee.employeeId && !petition.substanceAssignments?.length) return true;

    setSavingId(petition._id);
    try {
      if (claim) {
        // server ใช้ตัวตนจาก session; employeeId ใช้เฉพาะ role จำลองตอน dev
        await api.post<Petition>('/petitions/' + petition._id + '/claim', { employeeId: employee.employeeId });
      } else {
        await api.patch<Petition>('/petitions/' + petition._id + '/assign', {
          employeeId: employee.employeeId,
          name: employee.name,
          department: employee.department,
          position: employee.position,
          ...(slipKey !== undefined ? { slipKey } : {}),
          // มอบหมายเฉพาะสารที่เลือก (ไม่ส่ง = ทั้งใบ)
          ...(groupKeys?.length
            ? { groupKeys, allGroupKeys: (groupsByPetition.get(petition._id) ?? []).map((g) => g.groupKey) }
            : {}),
        });
      }
      toast.success(claim
        ? 'รับงาน ' + petition.petitionNo + ' แล้ว กด "เริ่มงาน" ที่หน้าการทดสอบ Lab เพื่อเลือกเครื่อง'
        : 'Assign ' + petition.petitionNo + (groupKeys?.length ? ' (บางสาร)' : '') + ' ให้ ' + employee.name + ' แล้ว');
      requestPetitionNotificationsRefresh();
      refreshPetitions();
      return true;
    } catch (err) {
      const apiErr = err as { status?: number; response?: { data?: { error?: { code?: string } } } };
      if (apiErr?.status === 409 && apiErr.response?.data?.error?.code === 'ASSIGNMENT_STARTED') {
        // ผู้รับเดิมเริ่มงานแล้ว: server ไม่ย้าย — โหลดใหม่ให้การ์ดอยู่ที่เดิม
        toast.error(`${err instanceof Error ? err.message : 'เริ่มงานแล้ว จึงย้ายไปให้คนอื่นไม่ได้'} (การ์ดกลับไปที่เดิมแล้ว)`);
        refreshPetitions();
        return false;
      }
      toast.error(err instanceof Error ? err.message : 'บันทึก assignment ไม่สำเร็จ');
      if (claim) refreshPetitions();
      return false;
    } finally {
      setSavingId(null);
    }
  }

  // ผู้รับงานที่ HR ไม่ส่งมาแล้วยังแสดงเป็นคอลัมน์อยู่ — ใช้ข้อมูลที่บันทึกไว้ในคำร้องแทน
  function resolveEmployee(employeeId: string): EmployeeAssignee | null {
    const known = employeeById.get(employeeId);
    if (known) return known;
    const saved = allPetitions.find((petition) => petition.assignedTo?.employeeId === employeeId)?.assignedTo;
    return saved
      ? {
          id: 0,
          employeeId: saved.employeeId,
          name: saved.name,
          department: saved.department ?? '',
          position: saved.position ?? '',
          empType: 'saved',
          isActive: true,
        }
      : null;
  }

  function handleDropPetition(petitionId: string, employeeId: string, groupKeys?: string[]) {
    if (savingId) return;
    const petition = allPetitions.find((p) => p._id === petitionId);
    if (!petition) return;
    void assignPetition(petition, employeeId, false, groupKeys);
  }

  function handleClaimPetition(petitionId: string) {
    if (savingId) return;
    const petition = allPetitions.find((p) => p._id === petitionId);
    if (!petition) return;
    void assignPetition(petition, selfEmployee?.employeeId ?? '', true);
  }

  // กลุ่มที่จะถูกคืนเริ่มงานแล้วหรือยัง (ตรวจรายกลุ่ม กติกาเดียวกับ server) — ไม่ระบุคน = ทั้งใบ
  function returningStarted(petition: Petition, fromEmployeeId?: string, keys?: string[]) {
    const all = groupsByPetition.get(petition._id) ?? [];
    const scope = fromEmployeeId ? groupsForEmployee(petition, all, fromEmployeeId) : all;
    const groups = keys?.length ? scope.filter((g) => keys.includes(g.groupKey)) : scope;
    return groups.some((g) => isGroupStarted(petition, g.groupKey)) || (!fromEmployeeId && anyGroupStarted(petition));
  }

  async function unassignPetition(petitionId: string, fromEmployeeId?: string) {
    const petition = allPetitions.find((p) => p._id === petitionId);
    if (!petition?.assignedTo) return;
    // ผู้รับรายชุด (งานพ่วง) ที่ยังไม่เริ่ม — คืนเฉพาะชุดนั้น
    const slipEntry = (petition.slipStates ?? []).find((e) => e.assignee && !e.assignee.acceptedAt
      && (!fromEmployeeId || e.assignee.employeeId === fromEmployeeId));
    if (slipEntry) {
      setSavingId(petition._id);
      try {
        await api.delete<Petition>(`/petitions/${petition._id}/assign?slipKey=${encodeURIComponent(slipEntry.key)}`);
        toast.success(`ย้าย ${petition.petitionNo} กลับไปรอมอบหมายแล้ว`);
        refreshPetitions();
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'ยกเลิกการมอบหมายไม่สำเร็จ');
        refreshPetitions();
      } finally {
        setSavingId(null);
      }
      return;
    }
    if (returningStarted(petition, fromEmployeeId)) {
      const who = (fromEmployeeId && resolveEmployee(fromEmployeeId)?.name) || petition.assignedTo.name;
      toast.error(`${who} เริ่มงานแล้ว จึงย้ายกลับไปรอมอบหมายไม่ได้`);
      return;
    }
    setSavingId(petition._id);
    try {
      await api.delete<Petition>(`/petitions/${petition._id}/assign${fromEmployeeId && petition.substanceAssignments?.length ? `?employeeId=${encodeURIComponent(fromEmployeeId)}` : ''}`);
      toast.success(`ย้าย ${petition.petitionNo} กลับไปรอมอบหมายแล้ว`);
      requestPetitionNotificationsRefresh();
      refreshPetitions();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ยกเลิกการมอบหมายไม่สำเร็จ');
      // 409 ASSIGNMENT_STARTED: สถานะบนจอเก่า — โหลดใหม่ให้การ์ดกลับที่เดิม
      if ((err as { status?: number })?.status === 409) refreshPetitions();
    } finally {
      setSavingId(null);
    }
  }

  const boardLoading = loading || employeesLoading;
  return (
    <AppLayout>
        <LabScanAcceptModal
          open={scanOpen}
          initialCode={scanCode}
          pendingPetitions={awaitingReceive}
          editSampleNumbers={canManage && !scanCode}
          onClose={() => { setScanOpen(false); setScanCode(undefined); }}
          onAccepted={() => {
            setScanOpen(false);
            setScanCode(undefined);
            refreshPetitions();
          }}
        />
        <div className="space-y-5">
          <PageHeader
            title={adminOnlyMode ? 'Assign คำร้องเฉพาะ Admin' : 'Assign คำร้องให้เจ้าหน้าที่'}
            description={canManage
              ? 'ลากคำร้องไปวางบนเจ้าหน้าที่ได้เลย เลขตัวอย่างเลือกตอนสแกนรับตัวอย่าง'
              : canClaim
                ? 'ช่วงมอบหมายอิสระ: กด "รับงาน" ที่คำร้องเพื่อรับงานนั้นเป็นของคุณ แล้วเลือกเครื่องตอนกดเริ่มงาน'
                : 'ดูการมอบหมายงาน Lab ได้อย่างเดียว หัวหน้า Lab เป็นผู้มอบหมายงาน'}
            actions={
              <div className="flex flex-wrap items-center gap-2">
                {canManage && (
                  <Button variant="primary" className="gap-2" onClick={() => setScanOpen(true)}>
                    <QrCode className="h-4 w-4" />
                    รับตัวอย่าง
                  </Button>
                )}
                <LabFreeAssignControl
                  state={freeAssign}
                  active={freeAssignActive}
                  canManage={canManage}
                  saving={freeAssignSaving}
                  onChange={changeFreeAssign}
                />
                <Button variant="primary-outline" className="gap-2" onClick={() => setChemReportOpen(true)}>
                  <FileCheck2 className="h-4 w-4" />
                  ใบรายงานผลการวิเคราะห์
                </Button>
              </div>
            }
          />
          {chemReportOpen && (
            <ChemReportTodayDialog
              open
              onOpenChange={setChemReportOpen}
              petitions={[...(pendingData?.items ?? []), ...(inProgressData?.items ?? []), ...(staleReceivedData?.items ?? [])]}
              parameters={labParameters}
              groupMembership={groupMembership}
              todayKey={todayKey}
              adminOnly={adminOnlyMode}
            />
          )}

          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
            <Card className="border-border shadow-none">
              <CardHeader className="pb-3">
                <CardTitle className="text-base">Flow การมอบหมาย</CardTitle>
              </CardHeader>
              <CardContent className="grid gap-3 text-sm text-muted-foreground md:grid-cols-3">
                <div className="rounded-xl bg-muted px-3 py-3">
                  <p className="font-medium text-foreground">1. เลือกผู้รับงาน</p>
                  <p className="mt-1 text-xs">ลากคำร้องไปวางบนการ์ดเจ้าหน้าที่ได้ทันที ไม่ต้องรอรับตัวอย่าง</p>
                </div>
                <div className="rounded-xl bg-muted px-3 py-3">
                  <p className="font-medium text-foreground">2. รับตัวอย่าง Lab</p>
                  <p className="mt-1 text-xs">สแกน QR หรืออ่านเลขใต้ QR แล้วเลือกเลขตัวอย่างในหน้ารับงาน</p>
                </div>
                <div className="rounded-xl bg-muted px-3 py-3">
                  <p className="font-medium text-foreground">3. เริ่มงานและเลือกเครื่อง</p>
                  <p className="mt-1 text-xs">ผู้รับงานกด "เริ่มงาน" ที่หน้าการทดสอบ Lab แล้วเลือกเครื่องที่จะใช้เอง</p>
                </div>
              </CardContent>
            </Card>

            <Card className="border-border shadow-none">
              <CardHeader className="pb-3">
                <CardTitle className="text-base">สรุปก่อน assign</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-sm text-muted-foreground">
                <p>งานรอ assign: <span className="font-medium text-foreground">{allPetitions.filter((petition) => isInAssignPool(petition, groupsByPetition.get(petition._id) ?? [])).length}</span></p>
                <p>คำร้องทั้งหมดในบอร์ด: <span className="font-medium text-foreground">{allPetitions.length}</span></p>
                <p>มอบหมายอิสระ: <span className="font-medium text-foreground">{freeAssignActive ? 'เปิดอยู่' : 'ปิด'}</span></p>
                <p>หลักการ assign: <span className="font-medium text-foreground">แยกผู้รับผิดชอบตามฝั่ง QC และ Lab</span></p>
              </CardContent>
            </Card>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">คำร้องรอ assign</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold text-foreground">
                  {allPetitions.filter((petition) => isInAssignPool(petition, groupsByPetition.get(petition._id) ?? [])).length}
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">คำร้องที่มีผู้รับงานแล้ว</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold text-foreground">
                  {allPetitions.filter((petition) => petition.assignedTo).length}
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">เจ้าหน้าที่ที่เลือกได้</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold text-foreground">{employees.length}</div>
              </CardContent>
            </Card>
          </div>

          {(error || employeesError) && (
            <div className="rounded-[10px] border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
              {error
                ? `โหลดคำร้องไม่สำเร็จ: ${error}`
                : `โหลดข้อมูลพนักงานไม่สำเร็จ: ${employeesError}`}
            </div>
          )}

          <div>
            <div className="hidden mt-3 rounded-[10px] border border-border bg-card p-3 text-card-foreground">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="ค้นหาเลขที่คำร้อง / เลขใบนำส่ง / ผู้ยื่น / แผนก / เจ้าหน้าที่..."
                  className="pl-9"
                />
              </div>
            </div>

            <div className="mt-3 rounded-2xl border border-border bg-card p-4 text-card-foreground">
              <PageToolbar
                search={{
                  value: search,
                  onChange: setSearch,
                  placeholder: 'ค้นหาเลขคำร้อง, ผู้ยื่น, แผนก, ผู้รับงาน',
                }}
                right={
                  <div className="rounded-xl bg-muted px-3 py-2 text-xs text-muted-foreground">
                    {canManage
                      ? 'ลาก assign ได้ทุกใบ เครื่องมือเลือกตอนเริ่มงาน'
                      : canClaim
                        ? 'กดรับงานได้เฉพาะคำร้องที่ยังไม่มีผู้รับ'
                        : 'โหมดดูอย่างเดียว'}
                  </div>
                }
              />
            </div>

            <div className="mt-3">
              <AssignBoard
                petitions={visiblePetitions}
                todayKey={todayKey}
                loading={boardLoading}
                employees={employees}
                groupsByPetition={groupsByPetition}
                methodByCode={methodByCode}
                methodsLoading={methodsLoading}
                canAssign={canManage}
                selfEmployee={canManage ? null : selfEmployee}
                canClaim={canClaim}
                onDropPetition={handleDropPetition}
                onUnassignPetition={unassignPetition}
                isReturnLocked={returningStarted}
                onClaimPetition={handleClaimPetition}
                onPetitionClick={(id) => navigate(`/petition/${id}`)}
                openCardOnClick={isAdmin}
                emptyPoolText="ไม่มีคำร้องที่รอ assign"
              />
            </div>
          </div>
        </div>

    </AppLayout>
  );
}

// ————————————————————————————————————————————————————————————————
// Board
// ————————————————————————————————————————————————————————————————

interface AssignBoardProps {
  petitions: Petition[];
  /** วันนี้ (Asia/Bangkok, YYYY-MM-DD) — เปลี่ยนวันแล้วงานพรุ่งนี้ย้ายมา tab วันนี้เอง */
  todayKey: string;
  loading: boolean;
  employees: EmployeeAssignee[];
  groupsByPetition: Map<string, SubstanceGroup[]>;
  methodByCode: Map<string, MethodDoc>;
  methodsLoading?: boolean;
  canAssign: boolean;
  /** เจ้าหน้าที่ Lab ที่ไม่ใช่หัวหน้า: แสดงเฉพาะช่องงานของตัวเอง */
  selfEmployee?: EmployeeAssignee | null;
  canClaim: boolean;
  onDropPetition: (petitionId: string, employeeId: string, groupKeys?: string[]) => void;
  onUnassignPetition: (petitionId: string, fromEmployeeId?: string) => void;
  /** กลุ่มของคนนี้ (หรือเฉพาะ keys) เริ่มงานแล้ว → คืนไปรอมอบหมายไม่ได้ */
  isReturnLocked: (petition: Petition, fromEmployeeId?: string, keys?: string[]) => boolean;
  onClaimPetition: (petitionId: string) => void;
  onPetitionClick: (id: string) => void;
  /** admin กดที่ตัวการ์ดเพื่อเปิดคำร้องได้ */
  openCardOnClick?: boolean;
  emptyPoolText: string;
}

interface BoardColumn {
  employeeId: string;
  name: string;
  department: string;
}

function AssignBoard({
  petitions,
  todayKey,
  loading,
  employees,
  groupsByPetition,
  methodByCode,
  methodsLoading = false,
  canAssign,
  selfEmployee,
  canClaim,
  onDropPetition,
  onUnassignPetition,
  isReturnLocked,
  onClaimPetition,
  onPetitionClick,
  openCardOnClick = false,
  emptyPoolText,
}: AssignBoardProps) {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  // ลากทั้งการ์ด (keys = null) หรือลากสารตัวเดียว; from = คอลัมน์ต้นทาง (null = งานรอมอบหมาย)
  const [dragMeta, setDragMeta] = useState<{ keys: string[] | null; from: string | null }>({ keys: null, from: null });
  const startDrag = (petition: Petition, from: string | null, keys: string[] | null = null) => {
    setDraggingId(petition._id);
    setDragMeta({ keys, from });
  };
  const endDrag = () => { setDraggingId(null); setDragMeta({ keys: null, from: null }); };
  const [overEmployee, setOverEmployee] = useState<string | null>(null);
  const [overPool, setOverPool] = useState(false);
  // มือถือ/iPad ลากยาก: แตะการ์ดแล้วเลือกคนจากรายชื่อ 2 คอลัมน์แทน
  const isTouch = useMemo(() => typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches, []);
  const [picking, setPicking] = useState<{ id: string; from: string | null; keys?: string[] } | null>(null);
  const [pickKeys, setPickKeys] = useState<string[]>([]);
  const pickingPetition = picking ? petitions.find((p) => p._id === picking.id) : undefined;
  const pickingGroups = useMemo(() => {
    if (!pickingPetition || !picking) return [];
    const all = groupsByPetition.get(pickingPetition._id) ?? [];
    return picking.from ? groupsForEmployee(pickingPetition, all, picking.from) : unassignedGroups(pickingPetition, all);
  }, [pickingPetition, picking, groupsByPetition]);
  // เปิด popup แล้วเลือกสารที่เกี่ยวข้องไว้ทั้งหมดก่อน
  useEffect(() => {
    // แตะการ์ดของวันไหน เลือกสารของวันนั้นไว้ก่อน
    const dayKeys = picking?.keys;
    setPickKeys(pickingGroups.map((g) => g.groupKey).filter((k) => !dayKeys || dayKeys.includes(k)));
  }, [pickingGroups, picking?.keys]);
  const assignPicked = (petition: Petition, employeeId: string) => {
    const all = groupsByPetition.get(petition._id) ?? [];
    const wholeCard = pickKeys.length === pickingGroups.length && !petition.substanceAssignments?.length
      && (picking?.from ? true : unassignedGroups(petition, all).length === all.length);
    onDropPetition(petition._id, employeeId, wholeCard || all.length <= 1 ? undefined : pickKeys);
    setPicking(null);
  };
  const renderPicker = () => {
    const petition = pickingPetition;
    const sampleNos = petition
      ? (groupsByPetition.get(petition._id) ?? []).map((g) => sampleSeqLabel(g)).filter(Boolean)
      : [];
    return (
      <Dialog open={!!petition} onOpenChange={(open) => { if (!open) setPicking(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>เลือกผู้รับงาน</DialogTitle>
            <DialogDescription>
              {petition?.petitionNo} · เลขตัวอย่าง {sampleNos.length ? sampleNos.map((n) => '#' + n).join(', ') : 'ยังไม่ได้ใส่'}
            </DialogDescription>
          </DialogHeader>
          {petition && (
      <div className="space-y-3">
      {pickingGroups.length > 1 && (
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-foreground">เลือกสารที่จะมอบหมาย</p>
          {pickingGroups.map((g) => (
            <label key={g.groupKey} className="flex items-center gap-2 text-sm text-foreground">
              <Checkbox
                checked={pickKeys.includes(g.groupKey)}
                onCheckedChange={(checked) => setPickKeys((cur) => (
                  checked ? [...cur, g.groupKey] : cur.filter((k) => k !== g.groupKey)
                ))}
              />
              <span className="truncate">{displayDrugName(g.substanceName || g.commonName || g.sampleName || '(ไม่มีชื่อ)')}</span>
              {sampleSeqLabel(g) && <span className="text-xs text-muted-foreground">#{sampleSeqLabel(g)}</span>}
            </label>
          ))}
        </div>
      )}
      <div className="grid grid-cols-2 gap-2">
        {columns.filter((c) => c.employeeId !== picking?.from).map((c) => (
          <Button
            key={c.employeeId}
            size="sm"
            variant="outline"
            className="h-10 justify-start truncate px-2 text-xs"
            disabled={pickKeys.length === 0 && pickingGroups.length > 0}
            onClick={() => assignPicked(petition, c.employeeId)}
          >
            {c.name}
          </Button>
        ))}
        {picking?.from && petition.assignedTo && !isReturnLocked(petition, picking.from, picking.keys) && (
          <Button
            size="sm"
            variant="outline"
            className="col-span-2 h-10 text-xs"
            onClick={() => { onUnassignPetition(petition._id, picking.from ?? undefined); setPicking(null); }}
          >
            คืนไปงานรอมอบหมาย
          </Button>
        )}
      </div>
      </div>
          )}
        </DialogContent>
      </Dialog>
    );
  };
  const touchProps = (petition: Petition, from: string | null = null, keys?: string[]) => ({
    touchPick: isTouch && canAssign,
    onTap: () => setPicking({ id: petition._id, from, keys }),
  });

  const unassigned = useMemo(
    () => sortAssignQueue(petitions.filter((p) => isInAssignPool(p, groupsByPetition.get(p._id) ?? []))),
    [petitions, groupsByPetition],
  );
  // แบ่งทั้งบอร์ด (งานรอมอบหมาย + คอลัมน์เจ้าหน้าที่) ตามวันส่งของแต่ละการ์ด/ใบนำส่ง: วันนี้ / พรุ่งนี้ / ค้าง (ตั้งแต่เมื่อวานลงไป)
  const [poolTab, setPoolTab] = useState<BoardTab>('today');
  const tabOfCard = (petition: Petition, groups: SubstanceGroup[]): BoardTab => {
    // งาน Recheck อยู่ tab วันนี้เสมอ ไม่ว่าวันส่งเดิมเป็นวันไหน
    if (isLabRecheckPending(petition)) return 'today';
    const day = cardSendDay(petition, groups);
    if (day && day > todayKey) return 'tomorrow';
    if (day && day < todayKey) return 'overdue';
    return 'today';
  };
  const poolByTab = useMemo(() => {
    const tabs = { today: [] as PoolCard[], tomorrow: [] as PoolCard[], overdue: [] as PoolCard[] };
    unassigned.forEach((petition) => {
      splitGroupsByDay(unassignedGroups(petition, groupsByPetition.get(petition._id) ?? [])).forEach(({ dayKey, groups }) => {
        tabs[tabOfCard(petition, groups)].push({ petition, dayKey, groups });
      });
    });
    return tabs;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unassigned, groupsByPetition, todayKey]);
  const readyToAssign = poolByTab[poolTab];

  const renderPoolCard = ({ petition, dayKey, groups }: PoolCard) => (
    <PetitionCard
      key={`${petition._id}-${dayKey ?? 'all'}`}
      petition={petition}
      groups={groups}
      items={dayKey ? groups.flatMap((g) => g.items) : undefined}
      methodByCode={methodByCode}
      methodsLoading={methodsLoading}
      dragging={draggingId === petition._id}
      canDragRole={canAssign}
      onClaim={canClaim ? () => onClaimPetition(petition._id) : undefined}
      onDragStart={() => startDrag(petition, null, dayKey ? groups.map((g) => g.groupKey) : null)}
      onGroupDragStart={(key) => startDrag(petition, null, [key])}
      onDragEnd={endDrag}
      onClick={() => onPetitionClick(petition._id)}
      openOnCardClick={openCardOnClick}
      {...touchProps(petition, null, dayKey ? groups.map((g) => g.groupKey) : undefined)}
    />
  );

  // employeeId → assigned petitions
  const assignedByEmployee = useMemo(() => {
    const map = new Map<string, Petition[]>();
    petitions.forEach((p) => {
      petitionAssigneeIds(p).forEach((id) => {
        const list = map.get(id) ?? [];
        list.push(p);
        map.set(id, list);
      });
    });
    return map;
  }, [petitions]);

  // การ์ดในคอลัมน์เจ้าหน้าที่ แยกตามวันส่ง แล้วกรองตาม tab — tab ค้างแสดงเฉพาะงานที่ยังไม่เริ่ม (Recheck แสดงเหมือนเดิม)
  const assignedCardsByEmployee = useMemo(() => {
    const out = new Map<string, Record<BoardTab, PoolCard[]>>();
    assignedByEmployee.forEach((list, employeeId) => {
      const tabs: Record<BoardTab, PoolCard[]> = { today: [], tomorrow: [], overdue: [] };
      list.forEach((petition) => {
        // เจ้าของการ์ด = groupAssignee ของแต่ละกลุ่ม (กติกาเดียวกับ server) ไม่ใช่ผู้รับหลักของทั้งใบ
        const owned = (groupsByPetition.get(petition._id) ?? []).filter((g) => groupAssignee(petition, g.groupKey)?.employeeId === employeeId);
        splitGroupsByDay(owned).forEach(({ dayKey, groups }) => {
          if (groups.length === 0) return;
          const tab = tabOfCard(petition, groups);
          if (tab === 'overdue' && !isLabRecheckOpenForReassign(petition) && isCardStarted(petition, groups)) return;
          tabs[tab].push({ petition, dayKey, groups });
        });
      });
      out.set(employeeId, tabs);
    });
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assignedByEmployee, groupsByPetition, todayKey]);
  const boardCount = (tab: BoardTab) => poolByTab[tab].length
    + [...assignedCardsByEmployee.values()].reduce((sum, tabs) => sum + tabs[tab].length, 0);

  // Columns = every assignable employee, plus any employee that already has an
  // assignment here but is missing from the current staff list (kept visible).
  const columns = useMemo<BoardColumn[]>(() => {
    if (selfEmployee) {
      // ใช้ isAssignedTo (รหัสพนักงานก่อน แล้วชื่อ รวมชื่อแฝงของ dev role) เหมือนหน้า Lab
      const selfId = [...assignedByEmployee.entries()]
        .find(([id, list]) => isAssignedTo(
          list[0].assignedTo?.employeeId === id ? list[0].assignedTo : list[0].substanceAssignments?.find((e) => e.employeeId === id),
          selfEmployee,
        ))?.[0]
        || selfEmployee.employeeId;
      return [{
        employeeId: selfId,
        name: selfEmployee.name,
        department: employees.find((e) => e.employeeId === selfId)?.department ?? selfEmployee.department,
      }];
    }
    const known = new Set(employees.map((e) => e.employeeId));
    const cols: BoardColumn[] = employees.map((e) => ({
      employeeId: e.employeeId,
      name: e.name,
      department: e.department,
    }));
    assignedByEmployee.forEach((list, id) => {
      if (known.has(id)) return;
      const info = list[0].assignedTo?.employeeId === id
        ? list[0].assignedTo
        : list[0].substanceAssignments?.find((e) => e.employeeId === id);
      cols.push({ employeeId: id, name: info?.name ?? id, department: info?.department ?? '' });
    });
    return cols;
  }, [employees, assignedByEmployee, selfEmployee]);

  function handleDrop(employeeId: string) {
    const petition = draggingId ? petitions.find((p) => p._id === draggingId) : undefined;
    if (petition && dragMeta.from !== employeeId) {
      const all = groupsByPetition.get(petition._id) ?? [];
      const pool = dragMeta.from ? groupsForEmployee(petition, all, dragMeta.from) : unassignedGroups(petition, all);
      const keys = dragMeta.keys ?? pool.map((g) => g.groupKey);
      const whole = keys.length === pool.length && !petition.substanceAssignments?.length
        && (dragMeta.from ? true : pool.length === all.length);
      onDropPetition(petition._id, employeeId, whole || all.length <= 1 ? undefined : keys);
    }
    endDrag();
    setOverEmployee(null);
  }

  // งานที่มอบหมายแล้วแต่เจ้าหน้าที่ยังไม่กดรับ ลากกลับมาที่ "งานรอมอบหมาย" ได้
  const draggingAssigned = draggingId
    ? petitions.find((p) => p._id === draggingId && dragMeta.from && p.assignedTo && !isReturnLocked(p, dragMeta.from, dragMeta.keys ?? undefined))
    : undefined;

  if (loading) {
    return (
      <div className="rounded-[10px] border border-border bg-card py-12 text-center text-muted-foreground">
        กำลังโหลดข้อมูล...
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-[380px_minmax(0,1fr)] items-start">
      {isTouch && canAssign && renderPicker()}
      {/* Unassigned pool */}
      <div
        onDragOver={(e) => {
          if (!canAssign || !draggingAssigned) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          if (!overPool) setOverPool(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) setOverPool(false);
        }}
        onDrop={(e) => {
          if (!canAssign || !draggingAssigned) return;
          e.preventDefault();
          onUnassignPetition(draggingAssigned._id, dragMeta.from ?? undefined);
          endDrag();
          setOverPool(false);
        }}
        className={cn(
          'rounded-[10px] border bg-muted/50 p-3 transition-colors',
          overPool ? 'border-primary/60 bg-primary/10 ring-2 ring-primary/30' : 'border-border',
        )}
      >
        <div className="mb-2 flex items-center gap-2">
          <Inbox className="h-4 w-4 text-muted-foreground" />
          <span className="text-sm font-semibold text-foreground">งานรอมอบหมาย</span>
          <Badge variant="gray-soft" className="ml-auto font-normal">
            {readyToAssign.length}
          </Badge>
        </div>
        <Tabs value={poolTab} onValueChange={(v) => setPoolTab(v as typeof poolTab)} className="mb-2">
          <TabsList className="grid w-full grid-cols-3">
            <TabsTrigger value="today" className="text-xs">วันนี้ ({boardCount('today')})</TabsTrigger>
            <TabsTrigger value="tomorrow" className="text-xs">พรุ่งนี้ ({boardCount('tomorrow')})</TabsTrigger>
            <TabsTrigger value="overdue" className="text-xs">ค้าง ({boardCount('overdue')})</TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="max-h-[72vh] space-y-2 overflow-y-auto pr-0.5">
          {readyToAssign.length === 0 ? (
            <div className="rounded-md border border-dashed border-border py-8 text-center text-xs text-muted-foreground">
              {emptyPoolText}
            </div>
          ) : (
            readyToAssign.map(renderPoolCard)
          )}
        </div>
      </div>

      {/* Staff cards (drop zones) */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 2xl:grid-cols-3">
        {columns.length === 0 ? (
          <div className="rounded-[10px] border border-dashed border-border py-10 text-center text-sm text-muted-foreground sm:col-span-2 2xl:col-span-3">
            ไม่มีเจ้าหน้าที่ให้มอบหมาย
          </div>
        ) : (
          columns.map((col) => {
            const assigned = assignedCardsByEmployee.get(col.employeeId)?.[poolTab] ?? [];
            const isOver = overEmployee === col.employeeId;
            return (
              <div
                key={col.employeeId}
                onDragOver={(e) => {
                  if (!canAssign) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  if (overEmployee !== col.employeeId) setOverEmployee(col.employeeId);
                }}
                onDragLeave={(e) => {
                  // only clear when the pointer actually leaves the card
                  if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                    setOverEmployee((cur) => (cur === col.employeeId ? null : cur));
                  }
                }}
                onDrop={(e) => {
                  if (!canAssign) return;
                  e.preventDefault();
                  handleDrop(col.employeeId);
                }}
                className={cn(
                  'flex flex-col rounded-[10px] border bg-card p-3 text-card-foreground transition-colors',
                  isOver ? 'border-primary/60 bg-primary/10 ring-2 ring-primary/30' : 'border-border',
                )}
              >
                <div className="mb-2 flex items-center gap-2">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                    <Users className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-foreground">{col.name}</div>
                    {col.department && (
                      <div className="truncate text-[11px] text-muted-foreground">{col.department}</div>
                    )}
                  </div>
                  <Badge variant="gray-soft" className="ml-auto font-normal">
                    {assigned.length}
                  </Badge>
                </div>

                <div className="min-h-[64px] space-y-2">
                  {assigned.length === 0 ? (
                    <div
                      className={cn(
                        'flex h-16 items-center justify-center rounded-md border border-dashed text-xs',
                        isOver ? 'border-primary/50 text-primary' : 'border-border text-muted-foreground',
                      )}
                    >
                      {canAssign ? (isTouch ? 'แตะการ์ดงานเพื่อเลือกคน' : 'ลากงานมาวางที่นี่') : 'ยังไม่มีงาน'}
                    </div>
                  ) : (
                    assigned.map(({ petition, dayKey, groups }) => {
                      // เริ่มงานแล้วลากเปลี่ยนคนไม่ได้ (server ปฏิเสธ 409) — ยกเว้น Re-check รอบใหม่ที่ยังไม่มีคนเริ่ม (กติกาเดียวกับ server)
                      const locked = !isLabRecheckOpenForReassign(petition) && isCardStarted(petition, groups);
                      return (
                      <PetitionCard
                        key={`${petition._id}-${dayKey ?? 'all'}`}
                        petition={petition}
                        groups={groups}
                        items={dayKey ? groups.flatMap((g) => g.items) : undefined}
                        methodByCode={methodByCode}
                        methodsLoading={methodsLoading}
                        dragging={draggingId === petition._id}
                        canDragRole={canAssign && !locked}
                        startedLock={canAssign && locked}
                        onDragStart={() => startDrag(petition, col.employeeId, dayKey ? groups.map((g) => g.groupKey) : null)}
                        onGroupDragStart={(key) => startDrag(petition, col.employeeId, [key])}
                        onDragEnd={endDrag}
                        onClick={() => onPetitionClick(petition._id)}
                        openOnCardClick={openCardOnClick}
                        assigned
                        {...(locked ? {} : touchProps(petition, col.employeeId, dayKey ? groups.map((g) => g.groupKey) : undefined))}
                      />
                      );
                    })
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

type BoardTab = 'today' | 'tomorrow' | 'overdue';

/** วันส่งของการ์ด (ใบนำส่ง/กลุ่ม): วันแรกสุดจาก groupKey (@@YYYY-MM-DD) ไม่มีให้ใช้วันส่งของคำร้อง */
function cardSendDay(petition: Petition, groups: SubstanceGroup[]): string | null {
  const days = groups.map((g) => g.dayKey ?? groupDayKey(g.groupKey)).filter((d): d is string => Boolean(d)).sort();
  return days[0] ?? petitionSendDayKey(petition) ?? null;
}

/** การ์ดเริ่มงานแล้ว = มีกลุ่มใดเริ่มงานแล้ว (กติกาเดียวกับ server) */
function isCardStarted(petition: Petition, groups: SubstanceGroup[]): boolean {
  return groups.some((g) => isGroupStarted(petition, g.groupKey));
}

// คำร้องที่ตัวอย่างส่งคนละวัน / คนละเลข L แยกเป็นการ์ดละวัน-เลข L (กลุ่มไม่มี dayKey/labLabel = การ์ดเดียวเหมือนเดิม)
type PoolCard = { petition: Petition; dayKey?: string; groups: SubstanceGroup[] };

function splitGroupsByDay(groups: SubstanceGroup[]): { dayKey?: string; groups: SubstanceGroup[] }[] {
  if (!groups.some((g) => g.dayKey || g.labLabel || g.substanceName)) return [{ groups }];
  const byCard = new Map<string, SubstanceGroup[]>();
  groups.forEach((g) => {
    const card = `${g.dayKey ?? ''}|${g.labLabel ?? ''}${g.substanceName ? `|${g.groupKey}` : ''}`;
    byCard.set(card, [...(byCard.get(card) ?? []), g]);
  });
  return [...byCard.entries()].sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true })).map(([card, list]) => ({ dayKey: card === '|' ? undefined : card, groups: list }));
}

interface PetitionCardProps {
  petition: Petition;
  groups: SubstanceGroup[];
  methodByCode: Map<string, MethodDoc>;
  methodsLoading?: boolean;
  dragging: boolean;
  /** ตัวอย่างของการ์ดนี้ (การ์ดแยกตามวันส่ง) — ไม่ส่งมา = ทั้งคำร้อง */
  items?: PetitionItem[];
  /** หัวหน้า Lab / admin เท่านั้นที่ลากเพื่อมอบหมายได้ */
  canDragRole: boolean;
  /** มีค่าเมื่ออยู่ในช่วงมอบหมายอิสระ — แสดงปุ่ม "รับงาน" */
  onClaim?: () => void;
  onDragStart: () => void;
  /** ลากสารตัวเดียวไปให้คนอื่น */
  onGroupDragStart?: (groupKey: string) => void;
  onDragEnd: () => void;
  onClick: () => void;
  openOnCardClick?: boolean;
  assigned?: boolean;
  /** อุปกรณ์จอสัมผัส: แตะการ์ดเพื่อเปิดรายชื่อแทนการลาก */
  touchPick?: boolean;
  /** ผู้รับกดเริ่มงานแล้ว: ลากเปลี่ยนคนไม่ได้ แสดงป้ายบอกเหตุผล */
  startedLock?: boolean;
  onTap?: () => void;
}

function PetitionCard({
  petition,
  groups,
  items: cardItems,
  methodByCode,
  methodsLoading = false,
  dragging,
  canDragRole,
  onClaim,
  onDragStart,
  onGroupDragStart,
  onDragEnd,
  onClick,
  openOnCardClick = false,
  assigned,
  touchPick = false,
  onTap,
  startedLock = false,
}: PetitionCardProps) {
  const baseStatus = labAssignBoardStatusBadge(petition, assigned);
  // ป้าย "เปลี่ยนผู้รับงานได้" เฉพาะ Re-check ที่ย้ายได้จริง; รอบใหม่เริ่มแล้วเหลือแค่ "Re-check"
  const statusCfg = isLabRecheckPending(petition) && !isLabRecheckOpenForReassign(petition)
    ? { ...baseStatus, label: 'Re-check' }
    : baseStatus;
  const showStatusBadge = hasLabTrack(petition);
  // เลขใบนำส่งเป็นเลขหลักบนการ์ด (ยังไม่มีให้ใช้เลขคำร้องแทน)
  const items = cardItems ?? petition.items ?? [];
  const submissionNos = [...new Set(items
    .filter(shouldSendItemToLab)
    .flatMap((item) => itemSubmissionNoText(petition, item, 'lab').split(',').map((s) => s.trim()))
    .filter((no) => no && no !== petition.petitionNo))];
  const machineCodes = (petition.assignedMachines ?? [])
    .map((m) => m.code)
    .filter(Boolean) as string[];
  // ข้อมูล method ยังโหลดไม่เสร็จ ห้ามสรุปว่ายังตั้ง method ไม่ครบ
  const blocked = !methodsLoading && (groups.length === 0 || groups.some((g) => groupHasUnassignable(g, methodByCode)));
  // เปลี่ยนผู้รับงานแล้วคนใหม่ต้องกดเริ่มงานเอง
  // จอสัมผัส: ลากได้เหมือนคอม และแตะเพื่อเปิด popup เลือกคน
  const canDrag = canDragRole;

  return (
    // admin คลิกขวาที่ตัวการ์ดเพื่อเปิดคำร้อง ส่วนคลิกซ้ายใช้ลาก; role อื่นเปิดจากปุ่มเลขคำร้อง
    <Card
      draggable={canDrag}
      onClick={touchPick ? onTap : undefined}
      onContextMenu={openOnCardClick ? (e) => { e.preventDefault(); onClick(); } : undefined}
      onDragStart={(e) => {
        if (!canDrag) { e.preventDefault(); return; }
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', petition._id);
        onDragStart();
      }}
      onDragEnd={onDragEnd}
      className={cn(
        'group rounded-lg border-border bg-card p-2.5 text-card-foreground shadow-sm transition hover:border-primary/40 hover:bg-accent/40 hover:shadow',
        canDrag ? 'cursor-grab active:cursor-grabbing' : 'cursor-default',
        touchPick && 'cursor-pointer',
        dragging && 'opacity-40',
      )}
    >
      <div className="flex items-start gap-1.5">
        {canDrag && (
          <GripVertical className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground group-hover:text-foreground" />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              className="truncate font-semibold text-primary-500 hover:underline"
              onClick={(e) => { e.stopPropagation(); onClick(); }}
              draggable={false}
              onMouseDown={(e) => e.stopPropagation()}
            >
              {submissionNos.length > 0 ? submissionNos.join(', ') : petition.petitionNo}
            </button>
            <UrgentBadge petition={petition} />
            {showStatusBadge && (
              <Badge variant={statusCfg.variant} className="ml-auto shrink-0">
                {statusCfg.label}
              </Badge>
            )}
          </div>
          <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
            {submissionNos.length > 0 && <>{petition.petitionNo} · </>}
            {petitionDepartmentLabel(petition)}
          </div>
          {(() => {
            const batches = [...new Set(items.filter(shouldSendItemToLab).map((item) => item.batchNo?.trim()).filter(Boolean))];
            return batches.length > 0 ? (
              <div className="mt-0.5 truncate text-[11px] text-foreground" title={batches.join(', ')}>
                <span className="text-muted-foreground">Batch:</span> {batches.join(', ')}
              </div>
            ) : null;
          })()}
        </div>
      </div>

      {isLabRecheckPending(petition) && (
        <p className="mt-1 pl-[22px] text-[11px] font-medium text-destructive">
          *งาน Recheck ส่งคำร้องวันที่ {formatThaiDate(petition.createdAt)}
        </p>
      )}

      {groups.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1 pl-[22px]">
          {groups.map((group) => (
            <span
              key={group.groupKey}
              draggable={canDrag && groups.length > 1 && Boolean(onGroupDragStart)}
              onDragStart={canDrag && groups.length > 1 && onGroupDragStart ? (e) => {
                e.stopPropagation();
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', petition._id);
                onGroupDragStart(group.groupKey);
              } : undefined}
              className="inline-flex max-w-full flex-wrap items-center gap-1 rounded bg-muted px-2 py-1 text-xs font-medium text-foreground"
              title={group.substanceName || group.commonName || group.sampleName}
            >
              <span className="whitespace-normal break-words">
                {displayDrugName(group.substanceName || group.commonName || group.sampleName || '(ไม่มีชื่อ)')}
              </span>
              {(() => {
                // กลุ่มที่ไม่มีวันที่ส่งของตัวเอง ใช้วันที่ส่งของคำร้องแทน ให้ทุกการ์ดแสดงวันที่ส่ง
                const sendDay = group.dayKey ?? petitionSendDayKey(petition);
                return sendDay ? <span className="text-muted-foreground">· ส่ง {formatSendDayKey(sendDay)}</span> : null;
              })()}
            </span>
          ))}
        </div>
      )}

      <div className="mt-1.5 flex flex-wrap items-center gap-1 pl-[22px]">
        {assigned && machineCodes.length > 0 && (
          <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground">
            <Cog className="h-3 w-3 text-muted-foreground" />
            {machineCodes.join(', ')}
          </span>
        )}
        {blocked && (
          <Badge variant="red-soft" className="font-normal">
            ยังตั้ง method ไม่ครบ
          </Badge>
        )}
        {startedLock && (
          <Badge variant="gray-soft" className="font-normal" title="ผู้รับกดเริ่มงานแล้ว จึงลากเปลี่ยนผู้รับไม่ได้">
            เริ่มงานแล้ว · ย้ายไม่ได้
          </Badge>
        )}
        {onClaim && !assigned && (
          <Button
            size="sm"
            variant="primary"
            className="ml-auto h-7 gap-1 px-2 text-xs"
            draggable={false}
            onClick={(e) => {
              e.stopPropagation();
              onClaim();
            }}
          >
            <Hand className="h-3.5 w-3.5" />
            รับงาน
          </Button>
        )}
      </div>
    </Card>
  );
}
