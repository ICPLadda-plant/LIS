import { useEffect, useState } from 'react';
import { useRealtimeTick } from '@/lib/realtime';
import { useNavigate } from 'react-router-dom';
import { FlaskConical, QrCode, AlertTriangle, RotateCcw, CalendarIcon } from 'lucide-react';
import AppLayout from '@/components/lis/AppLayout';
import { usePetitionList } from '@/hooks/usePetition';
import { useAuth } from '@/hooks/useAuth';
import { normalizeRoles } from '@/lib/roles';
import { api } from '@/lib/api';
import {
  PETITION_DEPT_LABELS,
  type Petition,
  type PetitionDept,
} from '@/types/petition.types';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { formatDate } from '@/lib/dateTime';
import QrReceiveModal from '@/components/petition/QrReceiveModal';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import PageHeader from '@/components/lis/PageHeader';
import PageToolbar from '@/components/lis/PageToolbar';
import { ResponsiveDataTable, useViewportBand, type ResponsiveDataTableColumn } from '@/components/lis/ResponsiveDataTable';
import PetitionStatusTimeline from '@/components/lis/PetitionStatusTimeline';
import { isQcCardSaved, qcReceivedAt, qcReceivedBy, qcTrackStatusBadge, qcWorkReceived } from '@/lib/receiveStatus';
import { useArrivalFlashId } from '@/hooks/useArrivalFlash';
import { isItemLabelPending, isLabelKeyDelivered, pendingSideLabels } from '@/lib/labelReceipt';
import { requiresQcTrack } from '@/lib/petitionRouting';
import { formatSendDayKey, isVisibleInQcTestingQueue, splitPetitionByQcSlip, type SendDayPetition } from '@/lib/petitionQueueVisibility';
import { petitionDepartmentLabel } from '@/lib/petitionDepartment';
import { rankSearchResults } from '@/lib/searchRanking';
import { petitionDeliveryLabelNumbers } from '@/lib/petitionLabelSearch';
import { prioritizeUrgentPetitions } from '@/lib/urgentPetition';
import UrgentBadge from '@/components/lis/UrgentBadge';
import PersonFilterSelect from '@/components/lis/PersonFilterSelect';
import { matchesPerson, personOptions } from '@/lib/personFilter';

import { displayDrugName } from '@/lib/drugDisplayName';
type QcTab = 'pending' | 'done' | 'tomorrow';

/** คีย์วันที่ตามเวลาเครื่อง (YYYY-MM-DD) ใช้เทียบกับวันที่ที่เลือก */
function localDateKey(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  const date = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return null;
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
}

function dateFromKey(key: string): Date | undefined {
  const match = key.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return undefined;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

/**
 * วันที่ใช้กรองของแต่ละ tab:
 *   เสร็จแล้ว → วันที่ QC บันทึกผลเสร็จ
 *   รอทำ     → วันที่ QC รับตัวอย่าง (ถ้ายังไม่รับ ใช้วันที่ส่งตัวอย่าง/วันที่สร้างคำร้อง)
 */
function qcFilterDateKey(p: SendDayPetition): string | null {
  if (p.qcCompletedAt) return localDateKey(p.qcCompletedAt);
  const slipAt = (p.qcCompletedSlips ?? []).find((s) => s.key === (p.qcSlipKey ?? ''))?.completedAt;
  if (slipAt) return localDateKey(slipAt);
  return localDateKey(qcReceivedAt(p) ?? p.sampleSentAt ?? p.createdAt);
}

export default function QCTestingPage() {
  const navigate = useNavigate();
  const flashId = useArrivalFlashId();
  const [search, setSearch] = useState('');
  const [dept, setDept] = useState<PetitionDept | ''>('');
  // ตัวกรอง "คน" = ผู้รับงาน QC (qcReceivedBy)
  const [person, setPerson] = useState('');
  const [scanOpen, setScanOpen] = useState(false);
  const [scanCode, setScanCode] = useState<string>();
  // ponytail: USB scanner = คีย์บอร์ดพิมพ์เร็ว + Enter; จับเฉพาะตอนไม่ได้โฟกัสช่องกรอก
  useEffect(() => {
    if (scanOpen) return;
    let buf = '', last = 0;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.ctrlKey || e.altKey || e.metaKey || t?.closest('input,textarea,select,[contenteditable="true"]')) return;
      const now = Date.now();
      if (now - last > 80) buf = '';
      last = now;
      if (e.key === 'Enter') {
        if (buf.length >= 4) { e.preventDefault(); refreshPendingReceive(); setScanCode(buf); setScanOpen(true); }
        buf = '';
      } else if (typeof e.key === 'string' && e.key.length === 1) buf += e.key;
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scanOpen]);
  const [tab, setTab] = useState<QcTab>('pending');
  const [selectedDate, setSelectedDate] = useState('');
  const [dateOpen, setDateOpen] = useState(false);
  const selectedCalendarDate = selectedDate ? dateFromKey(selectedDate) : undefined;

  const { data, loading, refresh } = usePetitionList({
    search,
    dept: dept || undefined,
    limit: 100,
    qcTestingReceived: true,
  });
  // คำร้องเฉพาะ Admin ถูกซ่อนจากรายการปกติ จึงดึงแยกมารวมให้ Admin ทดสอบ QC ได้
  const { user } = useAuth();
  const isAdmin = normalizeRoles(user).includes('admin');
  const { data: adminOnlyData, refresh: refreshAdminOnly } = usePetitionList({
    status: 'sampleSent,pendingReview,inProgress,success',
    search,
    dept: dept || undefined,
    limit: 50,
    adminOnly: true,
  }, { enabled: isAdmin });
  const { data: pendingReceiveData, error: pendingReceiveError, refresh: refreshPendingReceive } = usePetitionList({
    limit: 100,
    search,
    dept: dept || undefined,
    qcPendingReceive: true,
  }, { fetchAllPages: true, refetchOnFocus: false, pollMs: 0 });

  // 1 card = 1 ใบนำส่ง P (batch + ส่วน); คำร้องเก่าที่ไม่มีเลขกลุ่มแยกตามวันที่ส่งแบบเดิม
  const visiblePetitions: SendDayPetition[] = [
    ...(isAdmin ? adminOnlyData?.items ?? [] : []),
    ...(data?.items ?? []),
  ].filter(isVisibleInQcTestingQueue).flatMap((petition) => splitPetitionByQcSlip(petition)
    // รับทีละป้าย: card แสดงเฉพาะตัวอย่างที่ QC รับแล้ว ป้ายที่ยังไม่ส่ง/ยังไม่รับไม่ขึ้นเป็นงาน
    // ต้องเช็กกับคำร้องเต็ม: card ที่แยกแล้วเหลือป้ายเดียว labelReceiptChoices จึงคืน null และไม่กรอง
    .map((card) => (card.qcReceivedAt ? card : { ...card, items: (card.items ?? []).filter((item) => !isItemLabelPending(petition, item, 'qc')) })))
    .filter((card) => (card.items ?? []).length > 0);
  const personFilter = personOptions(visiblePetitions, qcReceivedBy);
  const personPetitions = visiblePetitions.filter((p) => matchesPerson(p, person, qcReceivedBy));
  const petitions: SendDayPetition[] = prioritizeUrgentPetitions(rankSearchResults(personPetitions, search, (petition) => {
    const items = petition.items ?? [];
    const itemNos = items.map((item) => item.itemNo).filter((itemNo) => itemNo?.trim());
    return {
      primary: itemNos.length ? itemNos : [petition.petitionNo],
      secondary: [
        petition.petitionNo,
        ...petitionDeliveryLabelNumbers(petition),
        ...(petition.prodOrderNos ?? []),
        petition.productionWorkflow?.requestNo,
        petition.productionWorkflow?.lisPetitionNo,
        petition.submittedBy?.name,
        ...items.flatMap((item) => [item.sampleName, item.commonName, item.batchNo, item.lotNo]),
      ],
    };
  }));
  // คำร้องที่ QC ยังไม่รับ → ใช้เป็นตัวเลือกใน Dropdown ของ popup รับตัวอย่าง
  // ดึงจากรายการดิบ: คำร้องที่ส่งทีละใบนำส่งแล้วแต่ QC ยังไม่รับสักใบ ถูกกรองออกจากคิวงานไปแล้ว
  const pendingQcReceive = prioritizeUrgentPetitions([
    ...(isAdmin ? adminOnlyData?.items ?? [] : []),
    ...(pendingReceiveData?.items ?? []),
  ].filter((p, index, all) => all.findIndex((other) => other._id === p._id) === index)
    .filter((p) => requiresQcTrack(p) && !qcReceivedAt(p) && !['success', 'approved', 'rejected'].includes(p.status))
    // ส่งทีละใบนำส่ง: ต้องมีป้าย QC ที่ส่งแล้วแต่ยังไม่รับอย่างน้อยหนึ่งใบ
    .filter((p) => p.status !== 'deliveringQC' || pendingSideLabels(p, 'qc').some((label) => !label.key || isLabelKeyDelivered(p, label.key))));

  const datedPetitions = selectedDate
    ? petitions.filter((p) => qcFilterDateKey(p) === selectedDate)
    : petitions;
  const donePetitions = datedPetitions.filter((p) => isQcCardSaved(p));
  const waitingPetitions = datedPetitions.filter((p) => !isQcCardSaved(p));
  const shownPetitions = tab === 'done' ? donePetitions : waitingPetitions;
  // ponytail: ยังไม่มีวันนัดส่งตัวอย่าง จึงใช้วันครบกำหนดเฟส 2 แทน; ถ้า backend มีวันนัดส่งให้เปลี่ยนมาใช้ฟิลด์นั้น
  const tomorrowKey = localDateKey(new Date(Date.now() + 86_400_000));
  const tomorrowPetitions = petitions.filter((p) => localDateKey(p.phase2DueAt) === tomorrowKey);
  const tabPetitions = tab === 'tomorrow' ? tomorrowPetitions : shownPetitions;

  // Bulk-fetch abnormal flag for petitions that may have results
  // (sampleSent has no results yet, so skip it)
  const [abnormalMap, setAbnormalMap] = useState<Record<string, boolean>>({});
  const [returnedMap, setReturnedMap] = useState<Record<string, boolean>>({});
  const flaggablePetitionIds = petitions
    .filter((p) => qcWorkReceived(p))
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

  // iPad แนวตั้งใช้การ์ดแบบมือถือ ปุ่มเข้าตรวจเต็มความกว้าง
  const viewportBand = useViewportBand();
  const columns: ResponsiveDataTableColumn<SendDayPetition>[] = [
    {
      key: 'petition',
      header: 'คำร้อง',
      className: 'align-top',
      card: 'title',
      cell: (p) => {
        const items = p.items ?? [];
        return (
          <>
            <div className="flex items-center gap-1.5">
              {p.qcSlipLabel ? (
                <Badge variant="primary-soft" className="whitespace-nowrap font-semibold">ใบนำส่ง {p.qcSlipLabel}</Badge>
              ) : null}
              <span className="whitespace-nowrap font-semibold text-primary-500">{p.petitionNo}</span>
              <UrgentBadge petition={p} />
              {returnedMap[p._id] && (
                <RotateCcw className="h-4 w-4 text-yellow-700 dark:text-yellow-300 shrink-0" aria-label="ส่งกลับมาบันทึกผลใหม่" />
              )}
              {abnormalMap[p._id] && (
                <AlertTriangle className="h-4 w-4 text-destructive shrink-0" aria-label="พบค่าผิดปกติในผลทดสอบ" />
              )}
            </div>
            <div className="text-xs text-grey-500 mt-0.5">
              โดย {p.labelReceipts?.find((r) => r.side === 'qc' && r.key === p.qcSlipKey)?.receivedBy ?? qcReceivedBy(p) ?? '-'}
            </div>
            {p.sendDayKey && (
              <div className="text-xs text-grey-500 mt-0.5">วันที่ส่ง {formatSendDayKey(p.sendDayKey)}</div>
            )}
            <div className="text-xs text-grey-500 mt-0.5">{items.length} รายการ</div>
          </>
        );
      },
    },
    {
      key: 'items',
      header: 'รายการตัวอย่าง',
      className: 'max-w-[280px] text-sm text-grey-600 align-top',
      card: 'body',
      hideOnTablet: true,
      metaText: (p) => {
        const names = (p.items ?? []).map((it) => (it.batchNo ? `${it.commonName || '-'} (${it.batchNo})` : it.commonName || '-'));
        return names.length > 0 ? names.join(', ') : null;
      },
      cell: (p) => {
        const items = p.items ?? [];
        return items.length > 0 ? (
          <div className="space-y-1">
            {items.map((it) => (
              <div key={it.seq} className="flex items-center gap-1.5 flex-wrap">
                <span>{displayDrugName(it.commonName || '-')}</span>
                {it.batchNo && (
                  <Badge variant="blue-soft" className="font-normal text-[11px] px-1.5 py-0">
                    {it.batchNo}
                  </Badge>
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
        const b = qcTrackStatusBadge(p);
        return (
          <div className="flex flex-col items-end gap-1">
            <Badge variant={b.variant}>{b.label}</Badge>
            {qcReceivedAt(p) ? (
              <Badge variant="green-soft" className="font-normal">
                รับโดย {qcReceivedBy(p) ?? '-'}
              </Badge>
            ) : qcWorkReceived(p) ? null : (
              <Badge variant="gray-soft" className="font-normal">QC ยังไม่รับ</Badge>
            )}
          </div>
        );
      },
      cell: (p) => {
        const b = qcTrackStatusBadge(p);
        return (
          <div className="flex flex-col items-start gap-1">
            <Badge variant={b.variant}>{b.label}</Badge>
            <PetitionStatusTimeline petition={p} compact track="qc" />
            {qcReceivedAt(p) ? (
              <Badge variant="green-soft" className="font-normal">
                รับโดย {qcReceivedBy(p) ?? '-'}
              </Badge>
            ) : qcWorkReceived(p) ? null : (
              <Badge variant="gray-soft" className="font-normal">QC ยังไม่รับ</Badge>
            )}
          </div>
        );
      },
    },
    {
      key: 'action',
      header: 'การดำเนินการ',
      className: 'text-right align-top',
      card: 'actions',
      cardCell: (p) =>
        qcWorkReceived(p) ? (
          <Button
            size="sm"
            className="w-full"
            onClick={(e) => {
              e.stopPropagation();
              navigate(`/qc-testing/${p._id}`, { state: { qcSlip: p.qcSlipKey } });
            }}
          >
            {isQcCardSaved(p) ? 'แก้ไขผล QC' : 'เข้าตรวจ'}
          </Button>
        ) : (
          <span className="text-xs text-muted-foreground">รอสแกนรับ</span>
        ),
      cell: (p) =>
        qcWorkReceived(p) ? (
          <Button
            size="sm"
            // iPad แนวตั้ง (< lg) ใช้ปุ่มเต็มความกว้างเหมือนการ์ดมือถือ; desktop (>= lg) ปุ่มขนาดปกติ
            className="w-full whitespace-nowrap lg:w-auto"
            onClick={(e) => {
              e.stopPropagation();
              navigate(`/qc-testing/${p._id}`, { state: { qcSlip: p.qcSlipKey } });
            }}
            >
            {isQcCardSaved(p) ? 'แก้ไขผล QC' : 'เข้าตรวจ'}
          </Button>
        ) : (
          <span className="text-xs text-grey-400">รอสแกนรับ</span>
        ),
    },
  ];

  return (
    <AppLayout title="การทดสอบ QC">
    <div className="space-y-6">
      <PageHeader
        title={
          <span className="inline-flex items-center gap-2">
            <FlaskConical className="h-6 w-6 text-primary-500" />
            การทดสอบ QC
          </span>
        }
        description={`${tabPetitions.length} รายการ`}
        actions={
          <Button variant="primary" className="gap-2" onClick={() => {
            // ponytail: คิวรอรับไม่ poll (กันช้า) จึงโหลดใหม่ตอนเปิด popup ให้เห็นงานที่เพิ่งสแกนส่งจาก scanner
            refreshPendingReceive();
            if (isAdmin) refreshAdminOnly();
            setScanCode(undefined);
            setScanOpen(true);
          }}>
            <QrCode className="h-4 w-4" />
            รับตัวอย่าง
          </Button>
        }
      />

      <PageToolbar
        search={{
          value: search,
          onChange: setSearch,
          placeholder: 'ค้นหาเลขที่คำร้อง / เลขใบนำส่ง / ชื่อตัวอย่าง...',
        }}
        filters={
          <>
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
            <PersonFilterSelect value={person} onChange={setPerson} names={personFilter.names} hasNone={personFilter.hasNone} />
            <Popover open={dateOpen} onOpenChange={setDateOpen}>
              <PopoverTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  aria-label="กรองตามวันที่"
                  className="w-44 justify-start gap-2 font-normal"
                >
                  <CalendarIcon className="h-4 w-4 text-muted-foreground" />
                  <span className="text-muted-foreground">วันที่:</span>
                  {selectedCalendarDate ? formatDate(selectedCalendarDate) : '-'}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0" align="start">
                <Calendar
                  mode="single"
                  selected={selectedCalendarDate}
                  onSelect={(date) => {
                    setSelectedDate(date ? localDateKey(date) ?? '' : '');
                    setDateOpen(false);
                  }}
                  defaultMonth={selectedCalendarDate ?? new Date()}
                  initialFocus
                />
              </PopoverContent>
            </Popover>
            {selectedDate ? (
              <Button type="button" variant="ghost" onClick={() => setSelectedDate('')}>
                ล้างวันที่
              </Button>
            ) : null}
          </>
        }
      />

      <Tabs value={tab} onValueChange={(v) => setTab(v as QcTab)}>
        <TabsList>
          <TabsTrigger value="pending" className="gap-1.5">
            รอทำ
            <Badge variant="gray-soft" className="px-1.5 py-0 font-normal">{waitingPetitions.length}</Badge>
          </TabsTrigger>
          <TabsTrigger value="done" className="gap-1.5">
            เสร็จแล้ว
            <Badge variant="gray-soft" className="px-1.5 py-0 font-normal">{donePetitions.length}</Badge>
          </TabsTrigger>
          <TabsTrigger value="tomorrow" className="gap-1.5">
            มาพรุ่งนี้
            <Badge variant="gray-soft" className="px-1.5 py-0 font-normal">{tomorrowPetitions.length}</Badge>
          </TabsTrigger>
        </TabsList>
      </Tabs>

      <ResponsiveDataTable
        columns={columns}
        band={viewportBand === 'tablet' ? 'mobile' : viewportBand}
        data={tabPetitions}
        rowKey={(p) => `${p._id}:${p.qcSlipKey ?? p.sendDayKey ?? ''}`}
        isLoading={loading}
        rowClassName={(p) => (p._id === flashId ? 'animate-flash-bg' : undefined)}
        onRowClick={(p) => {
          if (qcWorkReceived(p)) navigate(`/qc-testing/${p._id}`, { state: { qcSlip: p.qcSlipKey } });
        }}
        emptyTitle={tab === 'done' ? 'ไม่มีคำร้องที่ตรวจเสร็จแล้ว' : tab === 'tomorrow' ? 'ไม่มีรายการที่จะมาพรุ่งนี้' : 'ไม่มีคำร้องที่รอตรวจ'}
      />
      {pendingReceiveError ? (
        <p role="alert" className="text-sm text-destructive">โหลดคิวรับตัวอย่าง QC ไม่ครบ: {pendingReceiveError}</p>
      ) : null}
    </div>
    <QrReceiveModal
      open={scanOpen}
      initialCode={scanCode}
      batchQueue
      pendingPetitions={pendingQcReceive}
      onClose={() => setScanOpen(false)}
      onReceived={() => {
        refresh();
        refreshPendingReceive();
        if (isAdmin) refreshAdminOnly();
      }}
    />
    </AppLayout>
  );
}
