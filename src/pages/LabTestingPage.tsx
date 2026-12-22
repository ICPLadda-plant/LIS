import { useEffect, useState } from 'react';
import { useRealtimeTick } from '@/lib/realtime';
import { nameWithSamplePart, productionItemNote } from '@/lib/samplePart';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { FlaskConical, AlertTriangle, RotateCcw, QrCode, PackageOpen, ChevronLeft, ChevronRight, Trash2, Pencil } from 'lucide-react';
import { deletePetition } from '@/hooks/usePetition';
import { formatSendDayKey, isVisibleInAssignQueue, petitionSendDayKey, splitPetitionBySendDayAndLabLabel, type SendDayPetition } from '@/lib/petitionQueueVisibility';
import LabScanAcceptModal from '@/components/petition/LabScanAcceptModal';
import LabStartWorkDialog from '@/components/petition/LabStartWorkDialog';
import { isFreeAssignActive, type LabFreeAssignState } from '@/lib/labFreeAssign';
import AppLayout from '@/components/lis/AppLayout';
import { usePetitionList } from '@/hooks/usePetition';
import { useAuth } from '@/hooks/useAuth';
import { api } from '@/lib/api';
import { hasAssignableLabParameter } from '@/lib/petitionTestItems';
import { useItemGroupMembership } from '@/hooks/useItemGroupMembership';
import {
  PETITION_DEPT_LABELS,
  type Petition,
  type PetitionAssignedMachine,
  type PetitionDept,
} from '@/types/petition.types';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import PageHeader from '@/components/lis/PageHeader';
import PageToolbar from '@/components/lis/PageToolbar';
import { ResponsiveDataTable, type ResponsiveDataTableColumn } from '@/components/lis/ResponsiveDataTable';
import StatusStepBadge from '@/components/lis/StatusStepBadge';
import PetitionStatusTimeline from '@/components/lis/PetitionStatusTimeline';
import { isLabWorkAccepted, labReceivedAt, labReceivedBy, labTrackStatusBadge, labWorkReceived } from '@/lib/receiveStatus';
import { normalizeRoles } from '@/lib/roles';
import { toneBadge } from '@/lib/statusBadge';
import { assigneeNamesForUser } from '@/lib/assignment';
import { hasPendingOwnAccept, hasUserCompletedAssignments, isItemAssignee, isSecondaryAssignee } from '@/lib/substanceAssignment';
import { useArrivalFlashId } from '@/hooks/useArrivalFlash';
import { isResearchAndDevelopmentPetition, shouldSendItemToLab } from '@/lib/petitionRouting';
import { isLabAwaitingSgConfirmation } from '@/lib/sgConfirmation';
import { petitionDepartmentLabel } from '@/lib/petitionDepartment';
import { prioritizeUrgentPetitions } from '@/lib/urgentPetition';
import UrgentBadge from '@/components/lis/UrgentBadge';
import { formatLabSampleNo, itemSubmissionNoText } from '@/lib/petitionSampler';
import { isItemLabelPending } from '@/lib/labelReceipt';
import PersonFilterSelect from '@/components/lis/PersonFilterSelect';
import { useLabMethodSlots } from '@/hooks/useLabMethodSlots';
import { buildSubstanceGroups } from '@/lib/labSubstanceGroups';
import { itemAssignees } from '@/lib/substanceAssignment';
import { slipSetsToStart } from '@/lib/slipSetState';
import { matchesPerson, mergePersonOptions, personOptions } from '@/lib/personFilter';

import { displayDrugName } from '@/lib/drugDisplayName';
const FULL_ACCESS_ROLES = new Set(['admin', 'lab-head']);
const LAB_PAGE_SIZE = 50;

const labItemsFor = (petition: Petition) => (petition.items ?? []).filter(
  (item) => (isResearchAndDevelopmentPetition(petition) || shouldSendItemToLab(item))
    && !isItemLabelPending(petition, item, 'lab'),
);

// บันทึกผลทีละใบนำส่ง (เช่น L153 ก่อน L154): การ์ดที่ทุกรายการ Lab อยู่ในใบที่บันทึก/ออกผลแล้ว ถือว่าจบของการ์ดนั้น
const slipSeqs = (petition: Petition, approvedOnly = false) => new Set((petition.labCompletedSlips ?? [])
  .filter((s) => !approvedOnly || s.approvedAt)
  .flatMap((s) => s.itemSeqs));
const cardAllIn = (petition: Petition, seqs: Set<number>) => {
  const items = labItemsFor(petition);
  return items.length > 0 && items.every((item) => seqs.has(item.seq));
};
export const isCardLabSaved = (petition: Petition) => !!petition.labCompletedAt || cardAllIn(petition, slipSeqs(petition));
export const isCardLabSavedForUser = (petition: Petition, user: Parameters<typeof hasUserCompletedAssignments>[1]) =>
  isCardLabSaved(petition) || hasUserCompletedAssignments(petition, user);
export const isCardLabApproved = (petition: Petition) => !!petition.labApprovedAt || cardAllIn(petition, slipSeqs(petition, true));
const cardStatusBadge = (petition: Petition, saved = isCardLabSaved(petition)) => {
  if (!petition.labCompletedAt && !petition.labApprovedAt && petition.status !== 'approved' && petition.status !== 'rejected') {
    if (isCardLabApproved(petition)) return toneBadge('warning', 'Lab ออกผลแล้ว');
    // บันทึกครบทั้งการ์ด (ทั้งคำร้องหรือรายใบนำส่ง) = รอหัวหน้า Lab ออกผล; บันทึกแค่สารของตัวเอง = รอสารอื่น
    if (saved) return toneBadge('warning', isCardLabSaved(petition) ? 'เจ้าหน้าที่บันทึกผลแล้วรออนุมัติ' : 'บันทึกสารที่รับผิดชอบแล้ว รอสารอื่น');
  }
  return labTrackStatusBadge(petition);
};

export default function LabTestingPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const flashId = useArrivalFlashId();
  const isFullAccess = normalizeRoles(user).some((r) => FULL_ACCESS_ROLES.has(r));
  const assignedToEmployeeId = !isFullAccess ? user?.employeeId?.trim() || undefined : undefined;
  const assignedToNames = !isFullAccess ? assigneeNamesForUser(user) : undefined;
  const [search, setSearch] = useState('');
  const [dept, setDept] = useState<PetitionDept | ''>('');
  const [sendDate, setSendDate] = useState('');
  const [page, setPage] = useState(1);
  // ตัวกรอง "คน" = ผู้รับผิดชอบงาน (assignedTo) — เฉพาะผู้ที่เห็นงานคนอื่นได้
  const [person, setPerson] = useState('');
  const [tab, setTab] = useState<'active' | 'others' | 'done'>('active');
  useEffect(() => { setPage(1); }, [search, dept, tab, person]);
  const [labParameters, setLabParameters] = useState<Awaited<ReturnType<typeof api.getParameters>>>([]);
  const [parametersLoaded, setParametersLoaded] = useState(false);
  const [parametersError, setParametersError] = useState(false);
  const groupMembership = useItemGroupMembership();
  const [acceptingId, setAcceptingId] = useState<string | null>(null);
  // คำร้องที่กด "เริ่มงาน" แล้ว รอเลือกเครื่องใน dialog
  const [startTarget, setStartTarget] = useState<Petition | null>(null);
  // คำร้องที่เริ่มงานแล้ว แต่ต้องการเปลี่ยนเครื่อง (เช่น เลือกผิด)
  const [changeTarget, setChangeTarget] = useState<Petition | null>(null);
  const [scanOpen, setScanOpen] = useState(false);
  const canClaimRole = normalizeRoles(user).some((r) => ['admin', 'lab-head', 'lab-analyze'].includes(r));
  const [freeAssign, setFreeAssign] = useState<LabFreeAssignState | null>(null);
  useEffect(() => {
    if (!canClaimRole) return;
    let alive = true;
    const load = () => {
      Promise.resolve()
        .then(() => api.get<LabFreeAssignState>('/petitions/lab-free-assign'))
        .then((res) => { if (alive) setFreeAssign(res.data.data ?? null); })
        .catch(() => { /* ปิดปุ่มไว้ถ้าโหลดสถานะไม่ได้ */ });
    };
    load();
    const timer = window.setInterval(load, 30_000);
    window.addEventListener('focus', load);
    return () => { alive = false; window.clearInterval(timer); window.removeEventListener('focus', load); };
  }, [canClaimRole]);
  const canReceiveAndClaim = canClaimRole && isFreeAssignActive(freeAssign, new Date());
  const [scanCode, setScanCode] = useState<string | undefined>(undefined);
  // ช่วงมอบหมายอิสระ: โชว์คำร้องที่ส่งตัวอย่างแล้วแต่ Lab ยังไม่รับ (ทั้ง assign แล้วและยังไม่ assign) ให้ทุกคนกดรับได้
  const { data: awaitingData, refresh: refreshAwaiting } = usePetitionList(
    // deliveringQC: ส่งทีละใบนำส่ง ใบที่สแกนส่งแล้วต้องรับได้ก่อนส่งครบทั้งคำร้อง (Dropdown กรองใบที่ยังไม่ส่งออกเอง)
    { page: 1, limit: 100, status: 'deliveringQC,sampleSent,pendingReview', search, dept: dept || undefined },
    { enabled: canReceiveAndClaim, refetchOnFocus: true, pollMs: 30_000 },
  );
  const awaitingReceive = canReceiveAndClaim
    ? prioritizeUrgentPetitions((awaitingData?.items ?? []).filter(
      (p) => isVisibleInAssignQueue(p) && !labReceivedAt(p),
    ))
    : [];

  useEffect(() => {
    api.getParameters()
      .then(setLabParameters)
      .catch(() => setParametersError(true))
      .finally(() => setParametersLoaded(true));
  }, []);

  const { data, loading, refresh } = usePetitionList({
    // deliveringQC: รับทีละใบนำส่งไปแล้วบางป้าย สถานะยังไม่ขยับ แต่ป้ายที่รับแล้วต้องเริ่มงานได้
    status: 'deliveringQC,sampleSent,pendingReview,inProgress,success',
    search,
    dept: dept || undefined,
    assignedToEmployeeId,
    assignedToNames,
    labPending: true,
    // ตัวกรอง "คน" กรองฝั่ง server ทั้งชุด (หน้า Lab แบ่งหน้า) — server เพิ่มเงื่อนไขแบบ AND จึงไม่ขยายสิทธิ์
    assignee: isFullAccess ? person || undefined : undefined,
    includeAssignees: isFullAccess,
    page,
    limit: LAB_PAGE_SIZE,
  });
  const totalPages = Math.max(1, Math.ceil((data?.total ?? 0) / LAB_PAGE_SIZE));
  const labPager = totalPages > 1 ? (
    <div className="flex items-center justify-between gap-3 text-sm">
      <span className="text-muted-foreground">
        หน้า {page}/{totalPages} · {data?.total ?? 0} รายการ
      </span>
      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="h-8 w-8"
          disabled={page <= 1}
          onClick={() => setPage((n) => Math.max(1, n - 1))}
          aria-label="หน้าก่อนหน้า"
        >
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="h-8 w-8"
          disabled={page >= totalPages}
          onClick={() => setPage((n) => Math.min(totalPages, n + 1))}
          aria-label="หน้าถัดไป"
        >
          <ChevronRight className="h-4 w-4" />
        </Button>
      </div>
    </div>
  ) : null;
  // คำร้องเฉพาะ Admin ถูกซ่อนจากรายการปกติ จึงดึงแยกมารวมให้ Admin กรอกผลได้
  const isAdmin = normalizeRoles(user).includes('admin');
  const { data: adminOnlyData, refresh: refreshAdminOnly } = usePetitionList({
    // deliveringQC: รับทีละใบนำส่งไปแล้วบางป้าย สถานะยังไม่ขยับ แต่ป้ายที่รับแล้วต้องเริ่มงานได้
    status: 'deliveringQC,sampleSent,pendingReview,inProgress,success',
    search,
    dept: dept || undefined,
    labPending: true,
    limit: 100,
    adminOnly: true,
  }, { enabled: isAdmin });

  // หัวหน้า assign แล้ว เจ้าหน้าที่ต้องกดรับงานก่อน จึงเริ่มนับเวลาวิเคราะห์
  // การ์ดแยกตามเลข L: เป็นงานของฉันเมื่อถูก assign รายการในการ์ดนี้ ไม่ใช่แค่เป็นผู้รับหลักของคำร้อง
  // (คำร้องเดียว L281 ให้เกศกนก L282 ให้นุชจรินทร์ → เกศกนกต้องไม่เห็น L282) — groupKey ต้องคำนวณจากคำร้องเต็ม
  const isCardAssignee = (p: Petition) => {
    const full = [...(data?.items ?? []), ...(adminOnlyData?.items ?? [])].find((x) => x._id === p._id) ?? p;
    return labItemsFor(p).some((item) => isItemAssignee(full, item, user));
  };
  const needsAccept = (p: Petition) =>
    labWorkReceived(p)
    && (!!p.assignedTo || !!p.slipStates?.some((e) => e.key === p.labGroupKey && e.assignee) || (isAdmin && !!p.adminOnly))
    && !p.labCompletedAt
    // ผู้รับรายสารดูเฉพาะการเริ่มงานของตัวเอง (ผู้รับหลักยังไม่เริ่มก็เข้าไปคำนวณสารของตัวเองได้)
    && (isSecondaryAssignee(p, user)
      ? hasPendingOwnAccept(p, user)
      : !isLabWorkAccepted(p) && (isFullAccess || isCardAssignee(p)));

  // ผู้กดเริ่มงานเป็นคนเลือกเครื่องที่ใช้ (หัวหน้า assign แค่ผู้รับงาน)
  const [deletingId, setDeletingId] = useState<string | null>(null);
  async function deleteAdminPetition(p: Petition) {
    if (deletingId || !window.confirm('ลบคำร้องนี้ใช่หรือไม่? การลบไม่สามารถย้อนกลับได้')) return;
    setDeletingId(p._id);
    try {
      await deletePetition(p._id, user?.name || user?.email);
      toast.success('ลบคำร้องแล้ว');
      refresh();
      refreshAdminOnly();
    } catch (err: unknown) {
      toast.error((err as Error)?.message || 'ลบคำร้องไม่สำเร็จ กรุณาลองใหม่');
    } finally {
      setDeletingId(null);
    }
  }

  async function acceptPetition(p: Petition, machines: PetitionAssignedMachine[]) {
    if (acceptingId) return;
    setAcceptingId(p._id);
    try {
      // ใช้ชุดของการ์ดจริง (ไม่มีเลขใบก็มี key) — กติกาเดียวกับ API /accept
      const slipKey = p.labGroupKey ?? slipSetsToStart(p, user)[0];
      await api.post<Petition>(`/petitions/${p._id}/accept`, { employeeId: user?.employeeId, machines, ...(slipKey !== undefined ? { slipKey } : {}) });
      toast.success(`เริ่มงาน ${p.petitionNo} แล้ว`);
      setStartTarget(null);
      refresh();
      if (isAdmin) refreshAdminOnly();
      navigate(`/lab-testing/${p._id}`);
    } catch (err: unknown) {
      toast.error((err as Error)?.message || 'เริ่มงานไม่สำเร็จ กรุณาลองใหม่');
    } finally {
      setAcceptingId(null);
    }
  }

  // คำร้องเดียวกันที่ส่งตัวอย่างคนละวันแยกเป็นคนละ card; ส่งวันเดียวกันรวม card เดียว
  // เรียงจากวันที่ส่งล่าสุดไปไกลสุด (วันเดียวกันดูเวลาสร้างคำร้องล่าสุดก่อน) แล้วดันงานด่วนขึ้นบน
  const newestFirst = (a: SendDayPetition, b: SendDayPetition) =>
    (b.sendDayKey ?? petitionSendDayKey(b) ?? '').localeCompare(a.sendDayKey ?? petitionSendDayKey(a) ?? '')
    || String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? ''));
  // admin โหลด 2 ชุดซ้อนกัน: ตัด _id ซ้ำ กัน card ซ้ำ
  const scopedPetitions: SendDayPetition[] = prioritizeUrgentPetitions([...new Map([...(isAdmin ? adminOnlyData?.items ?? [] : []), ...(data?.items ?? [])].map((p) => [p._id, p])).values()]
    .flatMap(splitPetitionBySendDayAndLabLabel)
    .filter((p) => !isCardLabApproved(p))
    .filter((p) => p.status !== 'deliveringQC' || labWorkReceived(p))
    // ตัวอย่างกลุ่มน้ำที่ QC ยังไม่ยืนยันค่า ถพ. ยังไม่ปล่อยมาให้ Lab
    .filter((p) => !isLabAwaitingSgConfirmation(p))
    .filter((p) => hasAssignableLabParameter(p, labParameters, groupMembership))
    .filter((p) => labItemsFor(p).length > 0)
    .filter((p) => !sendDate || (p.sendDayKey ?? petitionSendDayKey(p)) === sendDate)
    .filter((p) => isFullAccess || isCardAssignee(p))
    // ช่วงมอบหมายอิสระ งานที่ยังไม่รับตัวอย่างไปอยู่ในกล่อง "รอรับตัวอย่าง" แล้ว
    .filter((p) => !canReceiveAndClaim || p.assignedTo || labWorkReceived(p))
    .sort(newestFirst));
  const assigneeName = (p: Petition) => p.assignedTo?.name;
  // รายชื่อมาจากทั้งชุดที่ server เห็น (ไม่ใช่แค่หน้าที่โหลด) รวมคำร้องเฉพาะ Admin ที่ดึงแยก
  const personFilter = isFullAccess ? mergePersonOptions(data?.assignees, personOptions(scopedPetitions, assigneeName), person) : null;
  // รายการหลักกรองฝั่ง server แล้ว; กรองซ้ำเพื่อครอบคำร้องเฉพาะ Admin ที่ดึงแยก
  const allPetitions = isFullAccess
    ? scopedPetitions.filter((p) => matchesPerson(p, person, assigneeName))
    : scopedPetitions;
  const savedForViewer = (p: Petition) => isFullAccess ? isCardLabSaved(p) : isCardLabSavedForUser(p, user);
  const doneCount = allPetitions.filter(savedForViewer).length;
  const isLabHead = isFullAccess;
  const isMine = isCardAssignee;
  const activePetitions = allPetitions.filter((p) => !savedForViewer(p));
  const mineCount = activePetitions.filter(isMine).length;
  const othersCount = activePetitions.length - mineCount;
  const petitions = allPetitions.filter((p) => {
    if (tab === 'done') return savedForViewer(p);
    if (savedForViewer(p)) return false;
    if (!isLabHead) return true;
    return tab === 'others' ? !isMine(p) : isMine(p);
  });

  const [abnormalMap, setAbnormalMap] = useState<Record<string, boolean>>({});

  // หัวหน้า Lab/admin เปลี่ยนผู้รับงานของการ์ดนี้ได้ (แม้เริ่มงานแล้ว) จนกว่าจะบันทึกผล — กรณีมอบหมายผิดคน
  const { commonNameToSlots } = useLabMethodSlots();
  const [reassignTarget, setReassignTarget] = useState<SendDayPetition | null>(null);
  const [reassignEmployeeId, setReassignEmployeeId] = useState('');
  const [reassignSaving, setReassignSaving] = useState(false);
  const [assigneeOptions, setAssigneeOptions] = useState<{ employeeId: string; name: string; department?: string; position?: string }[]>([]);
  useEffect(() => {
    if (!reassignTarget) return;
    let alive = true;
    api.get<{ employeeId: string; name: string; department?: string; position?: string }[]>(reassignTarget.adminOnly ? '/employees/admin-assignees' : '/employees/assignees')
      .then((res) => { if (alive) setAssigneeOptions(res.data.data ?? []); })
      .catch(() => toast.error('โหลดรายชื่อเจ้าหน้าที่ไม่สำเร็จ'));
    return () => { alive = false; };
  }, [reassignTarget]);
  const canReassign = (p: Petition) => isFullAccess && !isCardLabSaved(p) && !p.labCompletedAt && (!!p.assignedTo || !!p.substanceAssignments?.length);
  // การ์ดแยกตามวันส่ง/เลข L มีรายการไม่ครบ — ต้องหา groupKey จากคำร้องเต็ม ไม่งั้นไม่ตรงกับ key ที่ assign ไว้
  const fullPetitionOf = (p: Petition): Petition => [...(data?.items ?? []), ...(adminOnlyData?.items ?? [])].find((x) => x._id === p._id) ?? p;
  const cardAssigneeNames = (p: Petition) => {
    const full = fullPetitionOf(p);
    return [...new Set(labItemsFor(p).flatMap((item) => itemAssignees(full, item).map((e) => e.name)))].join(', ');
  };
  async function saveReassign() {
    const card = reassignTarget;
    const employee = assigneeOptions.find((e) => e.employeeId === reassignEmployeeId);
    if (!card || !employee || reassignSaving) return;
    const full = [...(data?.items ?? []), ...(adminOnlyData?.items ?? [])].find((x) => x._id === card._id) ?? card;
    const allGroups = buildSubstanceGroups(full, commonNameToSlots, { labOnly: true });
    const cardSeqs = new Set(labItemsFor(card).map((item) => item.seq));
    const groupKeys = allGroups.filter((g) => g.items.some((item) => cardSeqs.has(item.seq))).map((g) => g.groupKey);
    if (!groupKeys.length) { toast.error('ไม่พบรายการที่จะเปลี่ยนผู้รับงาน'); return; }
    setReassignSaving(true);
    try {
      await api.patch<Petition>(`/petitions/${card._id}/reassign`, {
        employeeId: employee.employeeId, name: employee.name, department: employee.department, position: employee.position,
        groupKeys, allGroupKeys: allGroups.map((g) => g.groupKey),
        slipKey: card.labGroupKey,
      });
      toast.success(`เปลี่ยนผู้รับงาน ${card.labLabelKey || card.petitionNo} เป็น ${employee.name} แล้ว`);
      setReassignTarget(null);
      refresh();
      if (isAdmin) refreshAdminOnly();
    } catch (err: unknown) {
      toast.error((err as Error)?.message || 'เปลี่ยนผู้รับงานไม่สำเร็จ กรุณาลองใหม่');
    } finally {
      setReassignSaving(false);
    }
  }
  // ยังวิเคราะห์อยู่ (เริ่มงานแล้ว ยังไม่ส่งผล) เปลี่ยนเครื่องได้
  const canChangeMachines = (p: Petition) =>
    isLabWorkAccepted(p) && !isCardLabSaved(p) && labWorkReceived(p)
    && (isFullAccess || isCardAssignee(p));

  async function changeMachines(p: Petition, machines: PetitionAssignedMachine[]) {
    if (acceptingId) return;
    setAcceptingId(p._id);
    try {
      await api.put<Petition>(`/petitions/${p._id}/machines`, { employeeId: user?.employeeId, machines });
      toast.success(`เปลี่ยนเครื่องของ ${p.petitionNo} แล้ว`);
      setChangeTarget(null);
      refresh();
      if (isAdmin) refreshAdminOnly();
    } catch (err: unknown) {
      toast.error((err as Error)?.message || 'เปลี่ยนเครื่องไม่สำเร็จ กรุณาลองใหม่');
    } finally {
      setAcceptingId(null);
    }
  }

  const [returnedMap, setReturnedMap] = useState<Record<string, boolean>>({});
  // หัวหน้า Lab ย้ายงานที่รับผิดกลับเป็นยังไม่รับ/ไม่ assign (ยังไม่ส่งผล)
  const canResetReceive = (p: Petition) => isFullAccess && labWorkReceived(p) && !p.labCompletedAt;
  async function resetReceive(p: Petition) {
    if (acceptingId || !window.confirm(`ยกเลิกการรับ ${p.petitionNo}? งานจะกลับเป็นยังไม่รับตัวอย่าง และไม่ assign`)) return;
    setAcceptingId(p._id);
    try {
      await api.post<Petition>(`/petitions/${p._id}/lab-receive/reset`, {});
      toast.success(`ย้าย ${p.petitionNo} กลับเป็นยังไม่รับแล้ว`);
      refresh();
      refreshAwaiting();
      if (isAdmin) refreshAdminOnly();
    } catch (err: unknown) {
      toast.error((err as Error)?.message || 'ยกเลิกการรับไม่สำเร็จ กรุณาลองใหม่');
    } finally {
      setAcceptingId(null);
    }
  }

  const flaggablePetitionIds = petitions
    .filter((p) => !!labReceivedAt(p))
    .map((p) => p._id);
  const flaggableKey = flaggablePetitionIds.join(',');
  const realtimeTick = useRealtimeTick(['qc-results', 'petitions', 'approvals', 'physical-results']);
  useEffect(() => {
    if (flaggablePetitionIds.length === 0) {
      setAbnormalMap({});
      setReturnedMap({});
      return;
    }
    let alive = true;
    api.getAbnormalFlags(flaggablePetitionIds, { includeRestricted: false })
      .then((map) => { if (alive) setAbnormalMap(map || {}); })
      .catch(() => { if (alive) setAbnormalMap({}); });
    api.getReturnedFlags(flaggablePetitionIds)
      .then((map) => { if (alive) setReturnedMap(map || {}); })
      .catch(() => { if (alive) setReturnedMap({}); });
    return () => { alive = false; };
  }, [flaggableKey, realtimeTick]);

  const sampleNosFor = (p: SendDayPetition) =>
    [...new Set(labItemsFor(p).map((item) => (item as { sampleId?: string }).sampleId?.trim()).filter(Boolean).map((id) => formatLabSampleNo(p, id)))];

  // แก้เลขที่ตัวอย่างย้อนหลัง เผื่อ Lab Head ใส่ผิดตอนรับตัวอย่าง (เฉพาะ admin/lab-head)
  const [editTarget, setEditTarget] = useState<SendDayPetition | null>(null);
  const [editValues, setEditValues] = useState<Record<number, string>>({});
  const [editSaving, setEditSaving] = useState(false);
  const openSampleNoEdit = (p: SendDayPetition) => {
    setEditValues(Object.fromEntries(labItemsFor(p).map((item) => [item.seq, item.sampleId ?? ''])));
    setEditTarget(p);
  };
  async function saveSampleNoEdit() {
    if (!editTarget || editSaving) return;
    setEditSaving(true);
    try {
      const original = new Map(labItemsFor(editTarget).map((item) => [item.seq, item.sampleId?.trim() ?? '']));
      const rows = Object.entries(editValues)
        .map(([itemSeq, sampleId]) => ({ itemSeq: Number(itemSeq), sampleId: sampleId.trim() }))
        // เจ้าหน้าที่ส่งเฉพาะรายการที่ยังไม่มีเลข (แก้เลขเดิมเป็นสิทธิ์หัวหน้า)
        .filter((row) => isFullAccess || !original.get(row.itemSeq));
      if (rows.some((row) => !row.sampleId)) {
        toast.error('กรุณาเลือกเลขตัวอย่างให้ครบทุกรายการ');
        return;
      }
      await api.patch(`/petitions/${editTarget._id}/lab-sample-numbers`, { sampleNumbers: rows });
      toast.success('แก้เลขที่ตัวอย่างแล้ว');
      setEditTarget(null);
      refresh();
      if (isAdmin) refreshAdminOnly();
    } catch (err: unknown) {
      toast.error((err as Error)?.message || 'แก้เลขที่ตัวอย่างไม่สำเร็จ กรุณาลองใหม่');
    } finally {
      setEditSaving(false);
    }
  }
  // รับแล้วแต่ยังไม่มีเลขตัวอย่างครบ: ทุกคนที่รับงาน Lab ได้ต้องเลือกเลขให้ครบ (server ตรวจสิทธิ์อีกชั้น)
  const missingSampleNo = (p: SendDayPetition) => labItemsFor(p).some((item) => !item.sampleId?.trim());
  const sampleNoEditButton = (p: SendDayPetition) => {
    const hasNo = labItemsFor(p).some((item) => item.sampleId?.trim());
    if (canClaimRole && !p.adminOnly && !!labReceivedAt(p) && missingSampleNo(p)) {
      return (
        <button
          type="button"
          className="shrink-0 rounded border border-destructive px-1.5 text-xs font-medium text-destructive hover:bg-destructive/10"
          onClick={(e) => { e.stopPropagation(); openSampleNoEdit(p); }}
        >
          เลือกเลขตัวอย่าง
        </button>
      );
    }
    return isFullAccess && hasNo ? (
      <button
        type="button"
        className="text-muted-foreground hover:text-primary shrink-0"
        aria-label="แก้เลขที่ตัวอย่าง"
        onClick={(e) => { e.stopPropagation(); openSampleNoEdit(p); }}
      >
        <Pencil className="h-3.5 w-3.5" />
      </button>
    ) : null;
  };

  const petitionHeading = (p: SendDayPetition) => {
    const sampleNos = sampleNosFor(p);
    return (
      <div className="flex flex-wrap items-center gap-1.5">
        {sampleNos.length ? (
          sampleNos.map((no, i) => (
            <span key={no} className="whitespace-nowrap font-semibold text-primary">
              {no}{i < sampleNos.length - 1 ? ',' : ''}
            </span>
          ))
        ) : (
          <span className="whitespace-nowrap font-semibold text-primary">{p.petitionNo}</span>
        )}
        {sampleNoEditButton(p)}
        <UrgentBadge petition={p} />
        {returnedMap[p._id] && (
          <RotateCcw className="h-4 w-4 text-orange-500 shrink-0" aria-label="ส่งกลับมาบันทึกผลใหม่" />
        )}
        {abnormalMap[p._id] && (
          <AlertTriangle className="h-4 w-4 text-destructive shrink-0" aria-label="พบค่าผิดปกติในผลทดสอบ" />
        )}
        {sampleNos.length > 0 && p.petitionNo && (
          <span className="basis-full break-all text-xs font-normal text-muted-foreground">เลขคำร้อง {p.petitionNo}</span>
        )}
      </div>
    );
  };

  const columns: ResponsiveDataTableColumn<SendDayPetition>[] = [
    {
      key: 'petition',
      header: 'เลขที่ตัวอย่าง',
      className: 'align-top',
      card: 'title',
      cardCell: petitionHeading,
      cell: (p) => {
        const labItems = labItemsFor(p);
        return (
          <>
            <div className="flex items-start gap-1.5">
              <div className="space-y-0.5 font-semibold text-primary">
                {labItems.some((item) => item.sampleId?.trim())
                  ? labItems.filter((item) => item.sampleId?.trim()).map((item) => (
                    <div key={item.seq}>{formatLabSampleNo(p, item.sampleId)}</div>
                  ))
                  : '-'}
              </div>
              {sampleNoEditButton(p)}
              <UrgentBadge petition={p} />
              {returnedMap[p._id] && (
                <RotateCcw className="h-4 w-4 text-orange-500 shrink-0" aria-label="ส่งกลับมาบันทึกผลใหม่" />
              )}
              {abnormalMap[p._id] && (
                <AlertTriangle className="h-4 w-4 text-red-500 shrink-0" aria-label="พบค่าผิดปกติในผลทดสอบ" />
              )}
            </div>
            {p.petitionNo && (
              <div className="text-xs text-muted-foreground mt-0.5 break-all">เลขคำร้อง {p.petitionNo}</div>
            )}
            <div className="text-xs text-grey-500 mt-0.5">
              โดย {cardAssigneeNames(p) || p.assignedTo?.name || '-'}
            </div>
            {p.sendDayKey && (
              <div className="text-xs text-muted-foreground mt-0.5">วันที่ส่ง {formatSendDayKey(p.sendDayKey)}</div>
            )}
            {(() => {
              const nos = [...new Set(labItems.map((item) => itemSubmissionNoText(p, item, 'lab')).filter(Boolean))];
              return nos.length ? <div className="text-xs text-muted-foreground mt-0.5">ใบนำส่ง {nos.join(', ')}</div> : null;
            })()}
            <div className="text-xs text-muted-foreground mt-0.5">{labItems.length} รายการ Lab</div>
            {labReceivedBy(p) && (
              <div className="text-xs text-muted-foreground mt-0.5">รับโดย {labReceivedBy(p)}</div>
            )}
          </>
        );
      },
    },
    {
      key: 'items',
      header: 'รายการตัวอย่าง (Lab)',
      className: 'max-w-[280px] text-sm text-muted-foreground align-top',
      card: 'meta',
      hideOnTablet: true,
      // มือถือ: ข้อมูลรองบรรทัดเดียว (ผู้ส่ง · แผนก · จำนวนรายการ · ชื่อตัวอย่าง)
      cardCell: (p) => {
        const names = labItemsFor(p).map((it) => it.commonName || '-');
        return (
          <span className="block truncate">
            {[p.submittedBy?.name ?? '-', petitionDepartmentLabel(p), `${names.length} รายการ`, names.join(', ')]
              .filter(Boolean)
              .join(' · ')}
          </span>
        );
      },
      // iPad แนวตั้ง: รวมใต้คอลัมน์คำร้อง
      metaText: (p) => {
        const names = labItemsFor(p).map((it) => (it.batchNo ? `${displayDrugName(it.commonName || '-')} (${it.batchNo})` : it.commonName || '-'));
        return names.length ? names.join(', ') : null;
      },
      cell: (p) => {
        const labItems = labItemsFor(p);
        return labItems.length > 0 ? (
          <div className="space-y-1">
            {labItems.map((it) => (
              <div key={it.seq}>
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span>{displayDrugName(it.commonName || '-')}</span>
                  {it.batchNo && (
                    <Badge variant="blue-soft" className="font-normal text-[11px] px-1.5 py-0">
                      {it.batchNo}
                    </Badge>
                  )}
                </div>
                {productionItemNote(it.note) && (
                  <div className="text-xs text-orange-600 mt-0.5">หมายเหตุ: {productionItemNote(it.note)}</div>
                )}
              </div>
            ))}
          </div>
        ) : (
          '-'
        );
      },
    },
    {
      key: 'status',
      header: 'สถานะ',
      className: 'align-top',
      card: 'status',
      cardCell: (p) => {
        const b = cardStatusBadge(p, savedForViewer(p));
        return <StatusStepBadge label={b.label} variant={b.variant} status={p.status} />;
      },
      cell: (p) => {
        const b = cardStatusBadge(p, savedForViewer(p));
        return (
          <div className="space-y-1">
            <StatusStepBadge label={b.label} variant={b.variant} status={p.status} />
            <PetitionStatusTimeline petition={p} compact track="lab" />
          </div>
        );
      },
    },
    {
      key: 'action',
      header: 'การดำเนินการ',
      className: 'text-right align-top',
      card: 'actions',
      cell: (p) => (
        <div className="flex flex-col items-end gap-2">
        {actionCell(p)}
        {isAdmin && p.adminOnly && (
          <Button
            size="sm"
            variant="destructive"
            disabled={deletingId === p._id}
            onClick={(e) => {
              e.stopPropagation();
              void deleteAdminPetition(p);
            }}
          >
            <Trash2 className="h-4 w-4" />
            {deletingId === p._id ? 'กำลังลบ...' : 'ลบคำร้อง'}
          </Button>
        )}
        </div>
      ),
    },
  ];

  function actionCell(p: SendDayPetition) {
    return (
        needsAccept(p) ? (
          <Button
            size="sm"
            variant="success"
            disabled={acceptingId === p._id}
            onClick={(e) => {
              e.stopPropagation();
              setStartTarget(p);
            }}
          >
            {acceptingId === p._id ? 'กำลังเริ่มงาน...' : 'เริ่มงาน'}
          </Button>
        ) : labWorkReceived(p) ? (
          <div className="flex justify-end gap-2">
            {canResetReceive(p) && (
              <Button
                size="sm"
                variant="outline"
                disabled={acceptingId === p._id}
                onClick={(e) => {
                  e.stopPropagation();
                  void resetReceive(p);
                }}
              >
                ยกเลิกการรับ
              </Button>
            )}
            {canReassign(p) && (
              <Button
                size="sm"
                variant="outline"
                onClick={(e) => {
                  e.stopPropagation();
                  setReassignEmployeeId('');
                  setReassignTarget(p);
                }}
              >
                เปลี่ยนผู้รับงาน
              </Button>
            )}
            {canChangeMachines(p) && (
              <Button
                size="sm"
                variant="outline"
                disabled={acceptingId === p._id}
                onClick={(e) => {
                  e.stopPropagation();
                  setChangeTarget(p);
                }}
              >
                เปลี่ยนเครื่อง
              </Button>
            )}
          <Button
            size="sm"
            variant={savedForViewer(p) ? 'secondary' : 'primary'}
            onClick={(e) => {
              e.stopPropagation();
              navigate(`/lab-testing/${p._id}`, { state: { labLabel: p.labLabelKey, labGroup: p.labGroupKey } });
            }}
          >
            {savedForViewer(p) ? 'ดูรายละเอียด' : 'คำนวณผลวิเคราะห์'}
          </Button>
          </div>
        ) : canReceiveAndClaim ? (
          <Button
            size="sm"
            variant="outline"
            onClick={(e) => {
              e.stopPropagation();
              setScanCode(p.petitionNo);
              setScanOpen(true);
            }}
          >
            รับตัวอย่าง
          </Button>
        ) : (
          // นอกช่วงมอบหมายอิสระ: หัวหน้า Lab เป็นคนรับตัวอย่างจากหน้ามอบหมายงาน
          <span className="text-xs text-muted-foreground">รอหัวหน้ารับตัวอย่าง</span>
        )
    );
  }

  return (
    <AppLayout title="การทดสอบ Lab">
      <div className="space-y-6">
        <PageHeader
          title={
            <span className="inline-flex items-center gap-2">
              <FlaskConical className="h-6 w-6 text-primary" />
              การทดสอบ Lab
            </span>
          }
          description={`${petitions.length} รายการ`}
          actions={canReceiveAndClaim ? (
            <Button variant="primary" onClick={() => { setScanCode(undefined); setScanOpen(true); }}>
              <QrCode className="h-4 w-4" />
              รับตัวอย่าง
            </Button>
          ) : undefined}
        />

        <LabScanAcceptModal
          open={scanOpen && canReceiveAndClaim}
          claimOnReceive
          initialCode={scanCode}
          pendingPetitions={awaitingReceive}
          onClose={() => setScanOpen(false)}
          onAccepted={() => { refresh(); refreshAwaiting(); }}
        />

        {startTarget && (
          <LabStartWorkDialog
            petition={startTarget}
            saving={acceptingId === startTarget._id} user={user}
            onConfirm={(machines) => { void acceptPetition(startTarget, machines); }}
            onClose={() => setStartTarget(null)}
          />
        )}

        {changeTarget && (
          <LabStartWorkDialog
            petition={changeTarget}
            mode="change"
            saving={acceptingId === changeTarget._id} user={user}
            onConfirm={(machines) => { void changeMachines(changeTarget, machines); }}
            onClose={() => setChangeTarget(null)}
          />
        )}

        <Dialog open={!!reassignTarget} onOpenChange={(open) => { if (!open) setReassignTarget(null); }}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>เปลี่ยนผู้รับงาน{reassignTarget ? ` — ${reassignTarget.labLabelKey || reassignTarget.petitionNo}` : ''}</DialogTitle>
            </DialogHeader>
            <div className="space-y-3 text-sm">
              {reassignTarget && <div className="text-muted-foreground">ผู้รับงานปัจจุบัน: {cardAssigneeNames(reassignTarget) || '-'}</div>}
              <Select value={reassignEmployeeId} onValueChange={setReassignEmployeeId}>
                <SelectTrigger aria-label="เลือกผู้รับงานใหม่"><SelectValue placeholder="เลือกผู้รับงานใหม่" /></SelectTrigger>
                <SelectContent>
                  {assigneeOptions.map((e) => <SelectItem key={e.employeeId} value={e.employeeId}>{e.name}</SelectItem>)}
                </SelectContent>
              </Select>
              <div className="text-muted-foreground">ผู้รับงานใหม่ต้องกดเริ่มงานเอง ค่าที่กรอกไว้แล้วยังอยู่</div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setReassignTarget(null)} disabled={reassignSaving}>ยกเลิก</Button>
              <Button type="button" onClick={() => void saveReassign()} disabled={reassignSaving || !reassignEmployeeId}>
                {reassignSaving ? 'กำลังบันทึก...' : 'บันทึก'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={!!editTarget} onOpenChange={(open) => { if (!open) setEditTarget(null); }}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{editTarget && missingSampleNo(editTarget) ? 'เลือกเลขตัวอย่าง' : 'แก้เลขที่ตัวอย่าง'}{editTarget ? ` — ${editTarget.petitionNo}` : ''}</DialogTitle>
            </DialogHeader>
            <div className="space-y-3">
              {editTarget && labItemsFor(editTarget).map((item) => (
                <div key={item.seq} className="space-y-1">
                  <label className="text-sm text-muted-foreground">{displayDrugName(item.commonName) || `รายการ #${item.seq}`}</label>
                  <Input
                    disabled={!isFullAccess && !!item.sampleId?.trim()}
                    value={editValues[item.seq] ?? ''}
                    onChange={(e) => setEditValues((v) => ({ ...v, [item.seq]: e.target.value }))}
                    placeholder="เช่น 3604"
                  />
                </div>
              ))}
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setEditTarget(null)} disabled={editSaving}>ยกเลิก</Button>
              <Button type="button" onClick={() => void saveSampleNoEdit()} disabled={editSaving}>
                {editSaving ? 'กำลังบันทึก...' : 'บันทึก'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Tabs value={tab} onValueChange={(v) => setTab(v as 'active' | 'others' | 'done')}>
          <TabsList>
            {isLabHead ? (
              <>
                <TabsTrigger value="active" className="relative data-[state=active]:after:absolute data-[state=active]:after:inset-x-3 data-[state=active]:after:bottom-0 data-[state=active]:after:h-0.5 data-[state=active]:after:rounded-full data-[state=active]:after:bg-primary">ดำเนินการของฉัน ({mineCount})</TabsTrigger>
                <TabsTrigger value="others" className="relative data-[state=active]:after:absolute data-[state=active]:after:inset-x-3 data-[state=active]:after:bottom-0 data-[state=active]:after:h-0.5 data-[state=active]:after:rounded-full data-[state=active]:after:bg-primary">ดำเนินการของคนอื่น ({othersCount})</TabsTrigger>
              </>
            ) : (
              <TabsTrigger value="active" className="relative data-[state=active]:after:absolute data-[state=active]:after:inset-x-3 data-[state=active]:after:bottom-0 data-[state=active]:after:h-0.5 data-[state=active]:after:rounded-full data-[state=active]:after:bg-primary">ดำเนินการ ({activePetitions.length})</TabsTrigger>
            )}
            <TabsTrigger value="done" className="relative data-[state=active]:after:absolute data-[state=active]:after:inset-x-3 data-[state=active]:after:bottom-0 data-[state=active]:after:h-0.5 data-[state=active]:after:rounded-full data-[state=active]:after:bg-primary">เสร็จแล้ว ({doneCount})</TabsTrigger>
          </TabsList>
        </Tabs>

        <PageToolbar
          search={{
            value: search,
            onChange: setSearch,
            placeholder: 'ค้นหาเลขที่คำร้อง / เลขใบนำส่ง / ชื่อตัวอย่าง...',
          }}
          filters={
            <>
            <input
              type="date"
              value={sendDate}
              onChange={(e) => setSendDate(e.target.value)}
              aria-label="กรองตามวันที่ส่งตัวอย่าง"
              className="h-10 rounded-md border border-input bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
            />
            <Select value={dept || 'all'} onValueChange={(v) => setDept(v === 'all' ? '' : (v as PetitionDept))}>
              <SelectTrigger className="w-44">
                <SelectValue placeholder="ทุกแผนก" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">ทุกแผนก</SelectItem>
                <SelectItem value="production">{PETITION_DEPT_LABELS.production}</SelectItem>
                <SelectItem value="rm">{PETITION_DEPT_LABELS.rm}</SelectItem>
                <SelectItem value="fg">{PETITION_DEPT_LABELS.fg}</SelectItem>
              </SelectContent>
            </Select>
            {personFilter && (
              <PersonFilterSelect value={person} onChange={setPerson} names={personFilter.names} hasNone={personFilter.hasNone} />
            )}
            </>
          }
        />

        {awaitingReceive.length > 0 && (
          <section className="rounded-lg border border-border bg-card p-4 text-card-foreground shadow-sm">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <PackageOpen className="h-4 w-4 text-muted-foreground" />
              <h2 className="text-base font-semibold text-foreground">รอรับตัวอย่าง</h2>
              <Badge variant="gray-soft" className="font-normal">{awaitingReceive.length}</Badge>
              <span className="ml-auto text-xs text-muted-foreground">กดการ์ดเพื่อรับตัวอย่าง งานจะมอบหมายให้คุณทันที</span>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
              {awaitingReceive.map((p) => (
                <button
                  key={p._id}
                  type="button"
                  onClick={() => { setScanCode(p.petitionNo); setScanOpen(true); }}
                  className="rounded-lg border border-border bg-card p-3 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <div className="flex items-center gap-1.5">
                    <span className="whitespace-nowrap font-semibold text-primary">{p.petitionNo}</span>
                    <UrgentBadge petition={p} />
                    <StatusStepBadge
                      label={labTrackStatusBadge(p).label}
                      variant={labTrackStatusBadge(p).variant}
                      className="ml-auto shrink-0"
                    />
                  </div>
                  <div className="mt-0.5 truncate text-xs text-muted-foreground">
                    {p.submittedBy?.name ?? '-'} · {petitionDepartmentLabel(p)}
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {labItemsFor(p).map((it) => (
                      <span key={it.seq} className="max-w-full truncate rounded bg-muted px-1.5 py-0.5 text-[10px] text-foreground">
                        {displayDrugName(nameWithSamplePart(it.commonName || it.sampleName, it.part))} #{it.seq}
                      </span>
                    ))}
                  </div>
                </button>
              ))}
            </div>
          </section>
        )}

        {parametersError && <p role="alert" className="text-sm text-destructive">โหลดพารามิเตอร์ Lab ไม่สำเร็จ กรุณารีเฟรชหน้า</p>}

        {labPager}

        <ResponsiveDataTable
          columns={columns}
          data={petitions}
          rowKey={(p) => `${p._id}:${p.sendDayKey ?? ''}:${p.labLabelKey ?? ''}:${p.labGroupKey ?? ''}`}
          isLoading={loading || !parametersLoaded}
          rowClassName={(p) => (p._id === flashId ? 'animate-flash-bg' : undefined)}
          onRowClick={(p) => {
            if (labWorkReceived(p) && !needsAccept(p)) navigate(`/lab-testing/${p._id}`, { state: { labLabel: p.labLabelKey, labGroup: p.labGroupKey } });
          }}
          emptyTitle="ไม่มีคำร้อง Lab ที่รอตรวจ"
        />
        {labPager}
      </div>
    </AppLayout>
  );
}
