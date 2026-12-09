import { useEffect, useMemo, useState } from "react";
import { useRealtimeTick } from '@/lib/realtime';
import { useNavigate } from "react-router-dom";
import AppLayout from "@/components/lis/AppLayout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { ShieldCheck, AlertTriangle, RotateCcw, Sparkles, Loader2, Eye } from "lucide-react";
import { usePetitionList } from "@/hooks/usePetition";
import type { Petition } from "@/types/petition.types";
import { formatDateTime } from "@/lib/dateTime";
import { api } from "@/lib/api";
import PageHeader from "@/components/lis/PageHeader";
import { ResponsiveDataTable, type ResponsiveDataTableColumn } from "@/components/lis/ResponsiveDataTable";
import { getAiStatus, streamDraftNote } from "@/lib/aiApi";
import { petitionDepartmentLabel } from "@/lib/petitionDepartment";
import { isUrgentPetition } from "@/lib/urgentPetition";
import UrgentBadge from "@/components/lis/UrgentBadge";
import { useAccessibleTabs } from "@/hooks/useAccessibleTabs";
import type { ApprovalSide } from "@/lib/itemApprovals";
import { formatSendDayKey } from "@/lib/petitionQueueVisibility";
import { useItemGroupMembership } from "@/hooks/useItemGroupMembership";
import { buildApprovalGroups } from "@/lib/qcApprovalRows";
import type { ParameterItem } from "@/lib/api";
import type { QCTestResult } from "@/types/petition.types";
import {
  approvalSlipSets,
  isSetFinal,
  isSetFullyApproved,
  setApprovalView,
  setItems,
  physicalSummary,
  qcAiSummary,
  setSendDayKey,
  setSideKind,
  slipSetLabel,
  type ApprovalSlipSet,
} from "@/lib/approvalSlipSets";

/** 1 แถว = 1 ชุดใบนำส่ง (P + L ที่มาด้วยกัน) ของคำร้อง */
interface SlipSetRow {
  id: string;
  petition: Petition;
  set: ApprovalSlipSet;
  sendDay: string | null;
}

const QCApproval = () => {
  const navigate = useNavigate();
  const { data: petitionData, loading: petitionLoading } = usePetitionList({
    awaitingQcApproval: true,
    limit: 100,
  });
  const petitions = useMemo(() => petitionData?.items ?? [], [petitionData?.items]);
  const petitionIds = useMemo(() => petitions.map((petition) => petition._id).join(","), [petitions]);

  const [abnormalMap, setAbnormalMap] = useState<Record<string, boolean>>({});
  const [returnedMap, setReturnedMap] = useState<Record<string, boolean>>({});
  const [ollamaAvailable, setOllamaAvailable] = useState(false);
  const [draftingId, setDraftingId] = useState<string | null>(null);
  const [draftNotes, setDraftNotes] = useState<Record<string, string>>({});
  const [view, setView] = useState<"pending" | "waiting">("pending");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [parameters, setParameters] = useState<ParameterItem[]>([]);
  const [results, setResults] = useState<QCTestResult[]>([]);
  const groupMembership = useItemGroupMembership();

  const { isVisible } = useAccessibleTabs("/qc-approval");
  const showQcTab = isVisible("qc");
  const showLabTab = isVisible("lab");
  // QC Approver เห็นแค่ฝั่งกายภาพ; หัวหน้า QC / admin เห็นทั้งกายภาพและ AI
  const visibleSides = useMemo<ApprovalSide[]>(
    () => [showQcTab && "qc", showLabTab && "lab"].filter(Boolean) as ApprovalSide[],
    [showQcTab, showLabTab],
  );
  // หัวหน้า QC / admin ออก Final Result ได้ จึงเห็นชุดที่ผ่านครบ (Pre Result) แล้วด้วย
  const canIssueFinal = showQcTab && showLabTab;

  // แตกคำร้องเป็นชุดใบนำส่ง ตัดชุดที่ออก Final Result แล้ว
  const allRows = useMemo<SlipSetRow[]>(() => petitions.flatMap((petition) =>
    approvalSlipSets(petition)
      .filter((set) => !isSetFinal(petition, set))
      .map((set) => ({ id: `${petition._id}::${set.key}`, petition, set, sendDay: setSendDayKey(petition, set) }))), [petitions]);
  // งานด่วนบนสุดเสมอ แล้วใบที่ส่งเก่าสุดก่อน
  const sortedRows = useMemo(() => [...allRows].sort((a, b) =>
    Number(isUrgentPetition(b.petition)) - Number(isUrgentPetition(a.petition)) ||
    String(a.sendDay ?? "9999").localeCompare(String(b.sendDay ?? "9999")) ||
    a.petition.petitionNo.localeCompare(b.petition.petitionNo, undefined, { numeric: true })), [allRows]);
  const datedRows = sortedRows.filter((row) =>
    (!dateFrom || (row.sendDay !== null && row.sendDay >= dateFrom)) &&
    (!dateTo || (row.sendDay !== null && row.sendDay <= dateTo)));
  const isPendingRow = (row: SlipSetRow) => {
    const state = setApprovalView(row.petition, row.set);
    // ผลครบทุกฝั่งแล้ว แต่ต้องมีฝั่งที่ผู้ใช้ตัดสินได้ (QC Approver ไม่เห็นใบที่ตัวเองผ่านแล้วรอ Lab ตัดสิน)
    return (state === "pending" && visibleSides.some((side) => setSideKind(row.petition, row.set, side) === "pending")) ||
      (canIssueFinal && state === "approved");
  };
  const pendingRows = datedRows.filter(isPendingRow);
  const waitingRows = datedRows.filter((row) => setApprovalView(row.petition, row.set) === "waiting");
  const shownRows = view === "pending" ? pendingRows : waitingRows;
  const detailPath = (row: SlipSetRow) => {
    const side = visibleSides.find((s) => setSideKind(row.petition, row.set, s) === "pending") ?? visibleSides[0] ?? "qc";
    return `/qc-approval/${row.petition._id}?tab=${side}&set=${encodeURIComponent(row.set.key)}`;
  };

  useEffect(() => {
    api.getParameters().then(setParameters).catch(() => setParameters([]));
  }, []);

  // ผลที่ QC บันทึก (กายภาพ + %AI ของ QC) ของทุกคำร้องในหน้า — ใช้สรุปคอลัมน์กายภาพ / AI
  const qcParameterIds = useMemo(() => parameters.filter((param) => ((param.scope ?? "qc") !== "lab" || /%\s*ai/i.test(param.name ?? "")) && param._id).map((param) => String(param._id)), [parameters]);
  useEffect(() => {
    getAiStatus().then((s) => setOllamaAvailable(s.available));
  }, []);

  const realtimeTick = useRealtimeTick(['qc-results', 'petitions', 'approvals', 'physical-results']);
  useEffect(() => {
    let alive = true;
    api.getQCResultsByPetitions(petitionIds ? petitionIds.split(",") : [], qcParameterIds)
      .then((list) => { if (alive) setResults(list); })
      .catch(() => { if (alive) setResults([]); });
    return () => { alive = false; };
  }, [petitionIds, qcParameterIds, realtimeTick]);

  const summaries = useMemo(() => {
    const out: Record<string, { physical: string | null; ai: string | null }> = {};
    const byPetition = new Map<string, QCTestResult[]>();
    results.forEach((result) => byPetition.set(String(result.petitionId), [...(byPetition.get(String(result.petitionId)) ?? []), result]));
    allRows.forEach((row) => {
      const seqs = new Set(row.set.itemSeqs);
      const groups = buildApprovalGroups(row.petition, parameters, byPetition.get(row.petition._id) ?? [], groupMembership, { includeRestrictedStandards: true })
        .filter((group) => seqs.has(group.seq));
      out[row.id] = { physical: physicalSummary(groups), ai: qcAiSummary(groups) };
    });
    return out;
  }, [allRows, results, parameters, groupMembership]);

  useEffect(() => {
    if (petitions.length === 0) {
      setAbnormalMap({});
      setReturnedMap({});
      return;
    }
    const ids = petitions.map((p) => p._id);
    let alive = true;
    api.getAbnormalFlags(ids, { includeRestricted: true })
      .then((map) => {
        if (alive) setAbnormalMap(map || {});
      })
      .catch(() => {
        if (alive) setAbnormalMap({});
      });
    api.getReturnedFlags(ids)
      .then((map) => {
        if (alive) setReturnedMap(map || {});
      })
      .catch(() => {
        if (alive) setReturnedMap({});
      });
    return () => {
      alive = false;
    };
    // petitionIds is the stable trigger; depending on the array itself would refetch on identical poll responses.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [petitionIds, realtimeTick]);

  const renderActions = (row: SlipSetRow, mobile: boolean) => {
    const p = row.petition;
    return (
    <div className={mobile ? "flex w-full flex-col gap-2" : "flex flex-col items-end gap-2"}>
      <Button
        size="sm"
        variant="primary"
        className={mobile ? "w-full gap-1.5" : "gap-1.5"}
        onClick={(e) => {
          e.stopPropagation();
          navigate(detailPath(row));
        }}
      >
        <Eye className="h-4 w-4" />
        ดูรายละเอียด
      </Button>

      {ollamaAvailable && (
        <div className="mt-1 space-y-2 w-full" onClick={(e) => e.stopPropagation()}>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={draftingId === p._id}
            onClick={async () => {
              setDraftingId(p._id);
              setDraftNotes((prev) => ({ ...prev, [p._id]: '' }));
              try {
                await streamDraftNote(p._id, (chunk) => {
                  setDraftNotes((prev) => ({ ...prev, [p._id]: (prev[p._id] ?? '') + chunk }));
                });
              } catch {
                setDraftNotes((prev) => ({ ...prev, [p._id]: '(เกิดข้อผิดพลาด — กรุณาลองใหม่)' }));
              } finally {
                setDraftingId(null);
              }
            }}
            className={mobile ? "w-full gap-1.5" : "gap-1.5"}
          >
            {draftingId === p._id ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            Draft หมายเหตุ (AI)
          </Button>

          {draftNotes[p._id] && (
            <textarea
              value={draftNotes[p._id]}
              onChange={(e) =>
                setDraftNotes((prev) => ({ ...prev, [p._id]: e.target.value }))
              }
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm min-h-[100px] focus:outline-none focus:ring-1 focus:ring-ring"
              placeholder="AI กำลังสร้าง draft..."
            />
          )}
        </div>
      )}
    </div>
    );
  };

  const summaryText = (row: SlipSetRow, side: ApprovalSide) => {
    const kind = setSideKind(row.petition, row.set, side);
    if (kind === "none") return "-";
    if (kind === "returned") return `ไม่ผ่าน — รอ ${side === "qc" ? "QC" : "Lab"} ทดสอบใหม่`;
    const summary = summaries[row.id];
    if (side === "qc") return summary?.physical ?? (kind === "waiting-result" ? "รอผล QC" : "-");
    if (kind === "waiting-result") return "รอผล Lab";
    return summary?.ai ?? "-";
  };

  const columns: ResponsiveDataTableColumn<SlipSetRow>[] = [
    {
      key: "no",
      header: "ใบนำส่ง",
      className: "font-semibold text-primary",
      card: "title",
      cell: (row) => {
        const p = row.petition;
        return (
        <div>
          <div className="flex items-center gap-1.5">
            <span className="whitespace-nowrap">{row.set.labels.length ? slipSetLabel(row.set) : p.petitionNo}</span>
            <UrgentBadge petition={p} />
            {returnedMap[p._id] && (
              <RotateCcw className="h-4 w-4 text-yellow-700 dark:text-yellow-300 shrink-0" aria-label="ส่งกลับมาบันทึกผลใหม่" />
            )}
          </div>
          <div className="flex items-center gap-1 mt-0.5 flex-wrap">
            {row.set.labels.length > 0 && <span className="text-xs font-normal text-muted-foreground">{p.petitionNo}</span>}
            {canIssueFinal && isSetFullyApproved(p, row.set) && (
              <Badge variant="blue-soft">Pre Result · รอออก Final Report</Badge>
            )}
            {returnedMap[p._id] && (
              <Badge variant="yellow-soft" className="px-1.5 text-[10px] font-medium">
                🔄 Revision
              </Badge>
            )}
          </div>
          {([
            ["ชื่อสาร", setItems(p, row.set).map((item) => item.commonName || item.sampleName)],
            ["Batch", setItems(p, row.set).map((item) => item.batchNo)],
          ] as const).map(([label, values]) => {
            const text = [...new Set(values.map((v) => v?.trim()).filter(Boolean))].join(", ");
            return text ? <div key={label} className="mt-0.5 text-xs font-normal text-muted-foreground whitespace-normal break-words">{label}: {text}</div> : null;
          })}
        </div>
        );
      },
    },
    {
      key: "sendDay",
      header: "วันที่ส่ง",
      hideOnTablet: true,
      cell: (row) => (row.sendDay ? formatSendDayKey(row.sendDay) : "-"),
      metaText: (row) => (row.sendDay ? `ส่ง ${formatSendDayKey(row.sendDay)}` : null),
    },
    {
      key: "dept",
      header: "แผนก",
      hideOnTablet: true,
      metaText: (row) => petitionDepartmentLabel(row.petition),
      cell: (row) => <Badge variant="blue-soft">{petitionDepartmentLabel(row.petition)}</Badge>,
    },
    ...visibleSides.map((side): ResponsiveDataTableColumn<SlipSetRow> => ({
      key: `status-${side}`,
      header: side === "qc" ? "กายภาพ" : "AI",
      card: "status",
      cell: (row) => {
        const text = summaryText(row, side);
        const bad = text === "มีค่าผิดปกติ" || /\d ผิดปกติ/.test(text) || text.startsWith("ไม่ผ่าน");
        return <span className={bad ? "text-destructive inline-flex items-center gap-1" : undefined}>{bad && <AlertTriangle className="h-4 w-4 shrink-0" />}{text}</span>;
      },
      cardCell: (row) => (
        <div className="flex items-center gap-1 text-xs">
          <span className="text-muted-foreground">{side === "qc" ? "กายภาพ" : "AI"}</span>
          <span>{summaryText(row, side)}</span>
        </div>
      ),
    })),
    {
      key: "action",
      header: "คำสั่ง",
      className: "text-right",
      card: "actions",
      cell: (row) => renderActions(row, false),
      cardCell: (row) => renderActions(row, true),
    },
  ];

  return (
    <AppLayout>
      <div className="space-y-6">
        <PageHeader
          title={
            <span className="inline-flex items-center gap-2">
              <ShieldCheck className="w-6 h-6" />
              ออก Final Result
            </span>
          }
          description={`เปิดดูรายละเอียดเพื่อให้ผล${showLabTab ? "กายภาพ / AI หรือออก Final Report" : "กายภาพ"} · ${pendingRows.length} ใบนำส่งรอตัดสิน · ${waitingRows.length} ใบนำส่งรอผล`}
        />

        <div className="flex flex-wrap items-end justify-between gap-3">
          <Tabs value={view} onValueChange={(value) => setView(value as "pending" | "waiting")}>
            <TabsList>
              <TabsTrigger value="pending">รอตัดสิน ({pendingRows.length})</TabsTrigger>
              <TabsTrigger value="waiting">รอผล Lab / QC ({waitingRows.length})</TabsTrigger>
            </TabsList>
          </Tabs>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <label htmlFor="qc-approval-date-from" className="text-muted-foreground">วันที่ส่งใบนำส่ง</label>
            <Input id="qc-approval-date-from" type="date" aria-label="วันที่ส่งตั้งแต่" className="h-9 w-auto" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
            <span className="text-muted-foreground">ถึง</span>
            <Input type="date" aria-label="วันที่ส่งถึง" className="h-9 w-auto" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
            {(dateFrom || dateTo) && (
              <Button type="button" size="sm" variant="ghost" onClick={() => { setDateFrom(""); setDateTo(""); }}>ล้าง</Button>
            )}
          </div>
        </div>

        <ResponsiveDataTable
          columns={columns}
          data={shownRows}
          rowKey={(row) => row.id}
          isLoading={petitionLoading}
          onRowClick={(row) => navigate(detailPath(row))}
          emptyTitle={view === "pending" ? "ไม่มีใบนำส่งที่รอตัดสินผล" : "ไม่มีใบนำส่งที่รอผล Lab หรือ QC"}
          tableClassName="min-w-[800px]"
        />
      </div>
    </AppLayout>
  );
};

export default QCApproval;
