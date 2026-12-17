import { fullThaiTitle } from "@/lib/labReport";
import { useEffect, useState, useCallback, useRef } from "react";
import { useRealtimeTick } from '@/lib/realtime';
import { useParams, useNavigate } from "react-router-dom";
import { Loader2, AlertTriangle, CheckCircle2, ClipboardCheck, RotateCcw, Circle } from "lucide-react";
import LabReasonDialog from "@/components/petition/LabReasonDialog";
import AppLayout from "@/components/lis/AppLayout";
import PageHeader from "@/components/lis/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { usePetition, useLabRequestsByPetition, saveLabAgreementReview } from "@/hooks/usePetition";
import { api, type ParameterItem } from "@/lib/api";
import { useItemGroupMembership } from "@/hooks/useItemGroupMembership";
import { labReceivedBy } from "@/lib/receiveStatus";
import { petitionDepartmentLabel } from "@/lib/petitionDepartment";
import type { QCTestResult } from "@/types/petition.types";
import { buildApprovalGroups } from "@/lib/qcApprovalRows";
import LabResultGroups, { analysedParams, splitRowsBySubstance } from "@/components/petition/LabResultGroups";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { useConfirm, releaseBodyPointerLock } from "@/context/ConfirmDialog";
import { useCanAccessPath } from "@/hooks/useCanAccessPath";
import { cn } from "@/lib/utils";
import LabAgreementReviewDialog from "@/components/review/LabAgreementReviewDialog";
import { currentAgreementReview, isReviewFilled } from "@/lib/labAgreementReview";
import type { LabAgreementReview } from "@/types/labRequest.types";
import { normalizeRoles } from "@/lib/roles";
import { canApproveLabWork, isLabHeadTested } from "@/lib/labApprover";
import { labApprovalItems } from "@/pages/LabApproval";

export default function LabApprovalReviewPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();

  const { user } = useAuth();
  const confirm = useConfirm();
  const canAccessPath = useCanAccessPath();
  const canApproveLab = canAccessPath("/lab-approval");
  const [submitting, setSubmitting] = useState(false);
  const pendingApproveRef = useRef(false); // review dialog opened via the Approve button (vs the standalone edit button)
  const approveAfterSaveRef = useRef(false);

  const { data: petition, loading, error, refresh: refreshPetition } = usePetition(id);
  const groupMembership = useItemGroupMembership();
  const [parameters, setParameters] = useState<ParameterItem[]>([]);
  const [results, setResults] = useState<QCTestResult[]>([]);
  const [petitionHasAbnormal, setPetitionHasAbnormal] = useState(false);
  const [abnormalLoaded, setAbnormalLoaded] = useState(false);

  const { data: labRequests, refresh: refreshLabRequests } = useLabRequestsByPetition(id);
  const [reviewDialogOpen, setReviewDialogOpen] = useState(false);
  const [recheckTarget, setRecheckTarget] = useState<string | null>(); // null = ระดับคำร้อง
  const [savedReview, setSavedReview] = useState<LabAgreementReview | null>(null);
  const currentReview = savedReview ?? currentAgreementReview(labRequests, petition?.labAgreementReview);

  useEffect(() => {
    api.getParameters()
      .then((all) =>
        setParameters(
          all.filter((p) => p.scope === "lab" || (p.scope === "qc" && p.shareWithLab === true)),
        ),
      )
      .catch(() => {});
  }, []);

  const realtimeTick = useRealtimeTick(['qc-results', 'petitions', 'approvals', 'physical-results']);
  useEffect(() => {
    if (!id) return;
    api.getQCResults(id).then(setResults).catch(() => {});
  }, [id, realtimeTick]);

  useEffect(() => {
    if (!id) { setPetitionHasAbnormal(false); setAbnormalLoaded(false); return; }
    setAbnormalLoaded(false);
    let alive = true;
    api.getAbnormalFlags([id], { includeRestricted: false })
      .then((m) => { if (alive) setPetitionHasAbnormal(!!m[id]); })
      .catch(() => { if (alive) setPetitionHasAbnormal(false); })
      .finally(() => { if (alive) setAbnormalLoaded(true); });
    return () => { alive = false; };
  }, [id]);

  // 409 LAB_ABNORMAL_DECISION_REQUIRED: ผลผิดปกติ ต้องเลือกตรวจซ้ำหรืออนุมัติตามค่าที่ได้
  const [abnormalSlip, setAbnormalSlip] = useState<string | null | undefined>(undefined); // undefined = ไม่มีผิดปกติค้าง; null = ระดับคำขอ
  const [abnormalRecheckOpen, setAbnormalRecheckOpen] = useState(false);
  const abnormalPending = abnormalSlip !== undefined;
  const isAbnormalDecisionError = (error: unknown) =>
    (error as { response?: { data?: { error?: { code?: string } } } })?.response?.data?.error?.code === "LAB_ABNORMAL_DECISION_REQUIRED";
  // ออกผลรายใบแล้วยังมีใบนำส่งอื่นรอออกผล → อยู่หน้าเดิมให้กดใบถัดไปต่อ
  const afterSlipDone = (slip: string) => {
    const othersWaiting = (petition?.labCompletedSlips ?? []).some((s) => !s.approvedAt && s.slip !== slip);
    if (othersWaiting) refreshPetition();
    else navigate("/lab-approval");
  };

  const runApprove = useCallback(async () => {
    if (!petition) return;
    // review dialog just closed; clear any lingering Radix body lock before stacking confirm.
    // belt-and-suspenders: the dialog's own close() already released it, this covers any other path.
    releaseBodyPointerLock();
    if (!(await confirm({ title: "ออกผล Lab", description: "ออกผลการทดสอบ Lab นี้?" }))) return;
    setSubmitting(true);
    try {
      await api.labApprovePetition(petition._id, user?.name ?? "system");
      toast.success("ออกผล Lab เรียบร้อย");
      navigate("/lab-approval");
    } catch (error) {
      if (isAbnormalDecisionError(error)) { setAbnormalSlip(null); return; }
      toast.error(error instanceof Error && error.message ? error.message : "ออกผลไม่สำเร็จ");
    } finally {
      setSubmitting(false);
    }
  }, [petition, user, confirm, navigate]);

  const confirmAbnormalApprove = async () => {
    if (!petition) return;
    setSubmitting(true);
    try {
      if (abnormalSlip) await api.labApproveSlip(petition._id, abnormalSlip, { confirmAbnormal: true });
      else await api.labApprovePetition(petition._id, user?.name ?? "system", { confirmAbnormal: true });
      toast.success("อนุมัติตามค่าที่ได้แล้ว");
      if (abnormalSlip) { setAbnormalSlip(undefined); afterSlipDone(abnormalSlip); }
      else navigate("/lab-approval");
    } catch (error) {
      toast.error(error instanceof Error && error.message ? error.message : "ออกผลไม่สำเร็จ");
    } finally {
      setSubmitting(false);
    }
  };

  const handleAbnormalRecheck = async (reason: string) => {
    if (!petition) return;
    try {
      if (abnormalSlip) await api.labApproveSlip(petition._id, abnormalSlip, { decision: "recheck", note: reason });
      else await api.requestPetitionRecheck(petition._id, reason);
      toast.success("ส่งตรวจซ้ำแล้ว");
      navigate("/lab-approval");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "ส่งตรวจซ้ำไม่สำเร็จ");
      throw error;
    }
  };

  const handleRecheck = async (reason: string) => {
    if (!petition || recheckTarget === undefined) return;
    try {
      if (recheckTarget !== null) {
        await api.labApproveSlip(petition._id, recheckTarget, { decision: "recheck", note: reason });
        toast.success(`ส่ง Re-check ใบนำส่ง ${recheckTarget} แล้ว`);
        afterSlipDone(recheckTarget);
      } else {
        await api.requestPetitionRecheck(petition._id, reason);
        toast.success("ส่ง Re-check แล้ว — งานกลับเข้าคิวรอมอบหมาย");
        navigate("/lab-approval");
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "ส่ง Re-check ไม่สำเร็จ");
      throw error;
    }
  };

  const handleSaveReview = useCallback(async (draft) => {
    if (!petition) return;
    try {
      const { review } = await saveLabAgreementReview(petition._id, draft, user?.name ?? "system");
      setSavedReview(review);
      toast.success("บันทึกการทบทวนข้อตกลงเรียบร้อย");
      refreshLabRequests();
      // if this dialog was opened by the Approve button, remember to approve after it closes
      approveAfterSaveRef.current = pendingApproveRef.current;
    } catch {
      toast.error("บันทึกไม่สำเร็จ");
      throw new Error("save review failed");
    }
  }, [petition, user, refreshLabRequests]);

  const handleReviewDialogChange = useCallback((open: boolean) => {
    setReviewDialogOpen(open);
    if (open) return;
    // dialog is closing — clear the "opened via Approve" flag either way
    pendingApproveRef.current = false;
    // approveAfterSaveRef is set true only on a successful save in the approve flow,
    // and cleared here before runApprove() so a second onOpenChange(false) can't double-fire it
    if (approveAfterSaveRef.current) {
      approveAfterSaveRef.current = false;
      runApprove();
    }
  }, [runApprove]);

  if (loading) {
    return (
      <AppLayout>
        <div className="flex items-center justify-center h-64">
          <Loader2 className="h-6 w-6 animate-spin text-primary-500" />
        </div>
      </AppLayout>
    );
  }
  if (error || !petition) {
    return (
      <AppLayout>
        <div className="text-center text-muted-foreground">{error || "ไม่พบข้อมูลคำร้อง"}</div>
      </AppLayout>
    );
  }

  const allGroups = buildApprovalGroups(petition, parameters, results, groupMembership, {
    includeResultOnlyFields: true,
    showAutoPassRange: false,
  });
  // ยังไม่ส่งผลครบทุกใบ: หัวหน้า Lab ออกผลทีละใบนำส่งที่บันทึกแล้ว (เช่น L153 ก่อน L154)
  const slipMode = !petition.labCompletedAt && (petition.labCompletedSlips?.length ?? 0) > 0;
  const waitingSlips = (petition.labCompletedSlips ?? []).filter((s) => !s.approvedAt);
  const waitingSeqs = new Set(waitingSlips.flatMap((s) => s.itemSeqs));
  const approvedSeqs = new Set((petition.labCompletedSlips ?? []).filter((s) => s.approvedAt).flatMap((s) => s.itemSeqs));
  // เฉพาะ batch ที่ส่งมาออกผลจริง (ตรงกับหน้ารายการ) — รายการ batch เดียวกัน เช่น ค่า ถพ. ยังแสดงร่วม
  const labSeqs = new Set(labApprovalItems(petition).map((i) => i.seq));
  const labBatches = new Set(allGroups.filter((g) => labSeqs.has(g.seq)).map((g) => g.batchNo ?? g.seq));
  const groups = (slipMode ? allGroups.filter((g) => waitingSeqs.has(g.seq)) : allGroups.filter((g) => !approvedSeqs.has(g.seq)))
    .filter((g) => labBatches.has(g.batchNo ?? g.seq));
  const myRoles = normalizeRoles(user);
  const ownSlip = (completedBy?: string) => {
    const name = completedBy?.trim().toLowerCase();
    return Boolean(name && [user?.name, user?.email].some((n) => n?.trim().toLowerCase() === name));
  };
  // งานที่หัวหน้า Lab ทดสอบ → ต้องเป็น Lab Approver ออกผล (server ตรวจซ้ำ)
  const slipBlocked = (completedBy?: string) => !canApproveLabWork(myRoles, isLabHeadTested(petition, completedBy ?? ""));
  const slipBlockReason = (completedBy?: string) => isLabHeadTested(petition, completedBy ?? "")
    ? "งานนี้หัวหน้า Lab เป็นผู้ทดสอบ ต้องให้ Lab Approver ออกผล"
    : "Lab Approver ออกผลได้เฉพาะงานที่หัวหน้า Lab เป็นผู้ทดสอบ";
  const runApproveSlip = async (slip: string) => {
    if (!(await confirm({ title: `ออกผล Lab ใบนำส่ง ${slip}`, description: "ออกผลการทดสอบ Lab ของใบนำส่งนี้? ใบนำส่งอื่นยังรอบันทึก/ออกผลแยกกัน" }))) return;
    setSubmitting(true);
    try {
      await api.labApproveSlip(petition._id, slip);
      toast.success(`ออกผล Lab ใบนำส่ง ${slip} เรียบร้อย`);
      afterSlipDone(slip);
    } catch (error) {
      if (isAbnormalDecisionError(error)) { setAbnormalSlip(slip); return; }
      toast.error(error instanceof Error && error.message ? error.message : "ออกผลไม่สำเร็จ");
    } finally {
      setSubmitting(false);
    }
  };
  // ผู้วิเคราะห์ห้ามออกผลงานตัวเอง — ต้องให้หัวหน้า Lab อีกคนออกผล (server ตรวจซ้ำ)
  const analystName = petition.labCompletedBy?.trim().toLowerCase();
  const isOwnAnalysis = Boolean(
    analystName &&
      [user?.name, user?.email].some((name) => name?.trim().toLowerCase() === analystName),
  );
  // นับผ่านต่อสาร (ยาผสมแยกสาร) แบบเดียวกับ section ในการ์ดผลการวิเคราะห์
  const parts = groups.flatMap((g) => analysedParams(g).flatMap((p) => splitRowsBySubstance(p.rows)));
  const passCount = parts.filter((s) => !s.rows.some((r) => r.abnormal)).length;
  const partNames = [...new Set(parts.map((s) => s.substance).filter(Boolean))].join(" และ ");
  // ผู้ตรวจวิเคราะห์ = ผู้บันทึกช่อง %AI เท่านั้น (ไม่นับกายภาพ เช่น ค่า ถพ.); ไม่มี %AI ค่อยใช้ทุกช่อง + ผู้ส่งผล
  const keysOf = (pick: (p: (typeof groups)[number]["params"][number]) => boolean) =>
    new Set(groups.flatMap((g) => g.params.filter(pick).map((p) => `${g.seq}__${p.parameterId}`)));
  const namesFor = (keys: Set<string>) =>
    results.filter((r) => keys.has(`${r.itemSeq}__${r.parameterId}`)).flatMap((r) => [r.enteredBy?.name, r.updatedBy?.name]);
  const aiKeys = keysOf((p) => p.rows.some((r) => /^%\s*AI/i.test(r.label)));
  const analysts = [...new Set((aiKeys.size ? namesFor(aiKeys) : [
    ...namesFor(keysOf(() => true)),
    petition.labCompletedBy,
    ...(petition.labCompletedSlips ?? []).filter((s) => groups.some((g) => s.itemSeqs.includes(g.seq))).map((s) => s.completedBy),
  ]).map((n) => n?.trim()).filter(Boolean))].join(", ") || "-";
  const pendingCount = slipMode ? waitingSlips.length : groups.length;
  const reviewFilled = isReviewFilled(currentReview);
  const fmtDate = (d?: string | null) => (d ? new Date(d).toLocaleString("th-TH", { dateStyle: "short", timeStyle: "short" }) : "-");
  const statusLabel = petitionHasAbnormal ? "มีค่าผิดปกติ" : "พร้อมอนุมัติ";
  const kpis = [
    { label: "สถานะรวม", value: statusLabel, tone: petitionHasAbnormal ? "destructive" : "green" },
    { label: "ผลการตรวจ", value: `ผ่าน ${passCount} / ${parts.length}`, tone: passCount === parts.length ? "green" : "destructive" },
    { label: "ผู้ตรวจวิเคราะห์", value: analysts, tone: "primary" },
    { label: "รอการอนุมัติ", value: `${pendingCount} รายการ`, tone: "yellow" },
  ] as const;
  const toneClass = {
    green: "border-t-green-600 text-green-700 dark:text-green-300",
    destructive: "border-t-destructive text-destructive",
    primary: "border-t-primary text-primary",
    yellow: "border-t-amber-500 text-amber-700 dark:text-amber-300",
  };
  const checklist = [
    { ok: groups.length > 0, label: "ข้อมูลตัวอย่างครบถ้วน", hint: partNames ? `พบข้อมูล ${partNames}` : `${groups.length} รายการ` },
    { ok: !petitionHasAbnormal, label: "ผลอยู่ในเกณฑ์", hint: `ผ่าน ${passCount} จาก ${parts.length} สาร` },
    { ok: reviewFilled, label: "ทบทวนข้อตกลงแล้ว", hint: reviewFilled ? "กรอกการทบทวนครบ" : "ต้องกรอกก่อนออกผล" },
    { ok: !isOwnAnalysis, label: "ผู้ออกผลไม่ใช่ผู้วิเคราะห์", hint: isOwnAnalysis ? "ต้องให้หัวหน้า Lab ท่านอื่นออกผล" : "ผ่าน" },
  ];
  const wholeBlocked = !slipMode && !canApproveLabWork(myRoles, isLabHeadTested(petition));
  const startApprove = () => {
    // ใบทบทวนกรอกครบแล้ว → ไปยืนยันออกผลเลย ไม่ต้องเปิดใบทบทวนซ้ำ
    if (reviewFilled) { runApprove(); return; }
    pendingApproveRef.current = true;
    setReviewDialogOpen(true);
  };
  const showActions = canApproveLab && abnormalLoaded;

  return (
    <AppLayout title={petition.petitionNo}>
      <div className="space-y-6 pb-28 lg:pb-0">
        <PageHeader
          title="อนุมัติผลการตรวจ"
          description={`ตรวจทานผลวิเคราะห์ก่อนอนุมัติและส่งต่อ · ${petition.petitionNo} · ผู้นำส่ง: ${petition.submittedBy?.name ?? "-"}`}
          onBack={() => navigate("/lab-approval")}
          backLabel="กลับรายการ"
        />

        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="blue-soft">{petitionDepartmentLabel(petition)}</Badge>
          <Badge variant="gray-soft" className="font-normal">ผู้รับงาน Lab: {labReceivedBy(petition) ?? "-"}</Badge>
        </div>

        <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
          {kpis.map((k) => (
            <Card key={k.label} className={cn("border-t-4 p-4", toneClass[k.tone])}>
              <p className="text-xs text-muted-foreground">{k.label}</p>
              <p className="mt-1 text-xl font-bold break-words">{k.value}</p>
            </Card>
          ))}
        </div>

        {petition.labRedoExplanation && (
          <div className="rounded-lg border border-violet-500/30 bg-violet-500/10 p-3 text-sm">
            <p className="font-semibold text-violet-700 dark:text-violet-300 mb-1">คำอธิบายการทำใหม่</p>
            <p className="text-foreground">Lab: {petition.labRedoExplanation}</p>
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] items-start">
          <div className="space-y-6 min-w-0">
            <LabResultGroups groups={groups} collapseExtra />

          </div>

          {/* แผงตรวจทานก่อนออกผล — desktop ติดขวา, mobile ปุ่มลอยล่างจอ */}
          <Card className="lg:sticky lg:top-4 overflow-hidden">
            <CardHeader className="pb-3 border-b border-border">
              <CardTitle className="text-base">ตรวจทานก่อนอนุมัติ</CardTitle>
            </CardHeader>
            <CardContent className="pt-4 space-y-4">
              <div className={cn("rounded-lg p-3", petitionHasAbnormal ? "bg-destructive/10" : "bg-primary/10")}>
                <p className="text-xs text-muted-foreground">สถานะการอนุมัติ</p>
                <p className={cn("text-lg font-bold inline-flex items-center gap-1.5", petitionHasAbnormal ? "text-destructive" : "text-primary")}>
                  {petitionHasAbnormal ? <AlertTriangle className="h-5 w-5" /> : <CheckCircle2 className="h-5 w-5" />}
                  {statusLabel}
                </p>
              </div>

              <ul className="divide-y divide-border">
                {checklist.map((c) => (
                  <li key={c.label} className="flex gap-2 py-2">
                    {c.ok ? <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0 text-green-600" /> : <Circle className="h-4 w-4 mt-0.5 shrink-0 text-muted-foreground" />}
                    <div>
                      <p className="text-sm font-medium">{c.label}</p>
                      <p className="text-xs text-muted-foreground">{c.hint}</p>
                    </div>
                  </li>
                ))}
              </ul>

              {showActions && abnormalPending && (
                <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 space-y-3">
                  <p className="text-sm font-semibold text-destructive inline-flex items-center gap-1.5">
                    <AlertTriangle className="h-4 w-4" />
                    ผล{abnormalSlip ? ` ใบนำส่ง ${abnormalSlip}` : ""}ผิดปกติ/นอกเกณฑ์
                  </p>
                  <p className="text-xs text-muted-foreground">
                    "อนุมัติตามค่าที่ได้" คือยืนยันว่าผลได้ค่านี้จริง ไม่ใช่ตัดสินว่าผ่าน ผลผิดปกติจะไปให้ QC ตัดสินต่อ
                  </p>
                  <div className="flex flex-col gap-2">
                    <Button variant="outline" onClick={() => setAbnormalRecheckOpen(true)} disabled={submitting} className="gap-2 lg:w-full border-destructive/40 text-destructive hover:bg-destructive/10">
                      <RotateCcw className="h-4 w-4" />
                      ตรวจซ้ำ
                    </Button>
                    <Button variant="primary" onClick={confirmAbnormalApprove} disabled={submitting} className="gap-2 lg:w-full">
                      {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                      อนุมัติตามค่าที่ได้
                    </Button>
                    <Button variant="ghost" onClick={() => setAbnormalSlip(undefined)} disabled={submitting} className="lg:w-full">
                      ยกเลิก
                    </Button>
                  </div>
                </div>
              )}

              {showActions && !abnormalPending && (
                <div className="flex min-w-0 flex-col gap-3">
                  {slipMode && waitingSlips.map((s) => (
                    <div key={s.slip} className="flex min-w-0 flex-col gap-2">
                    <p className="break-words text-sm font-medium">ใบนำส่ง {s.slip}</p>
                    <p className="text-xs text-muted-foreground">บันทึกผล {fmtDate(s.completedAt)}{s.completedBy ? ` โดย ${fullThaiTitle(s.completedBy)}` : ""} · ยังไม่ออกผล</p>
                    <Button
                      variant="primary"
                      onClick={() => runApproveSlip(s.slip)}
                      disabled={submitting || ownSlip(s.completedBy) || slipBlocked(s.completedBy)}
                      title={ownSlip(s.completedBy) ? "คุณเป็นผู้วิเคราะห์ใบนี้ ต้องให้หัวหน้า Lab ท่านอื่นออกผล" : slipBlocked(s.completedBy) ? slipBlockReason(s.completedBy) : undefined}
                      className="gap-2 lg:w-full"
                    >
                      {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                      ออกผล Lab
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() => setRecheckTarget(s.slip)}
                      disabled={submitting || slipBlocked(s.completedBy)}
                      title={slipBlocked(s.completedBy) ? slipBlockReason(s.completedBy) : undefined}
                      className="gap-2 border-destructive/40 text-destructive hover:bg-destructive/10"
                    >
                      <RotateCcw className="h-4 w-4" />
                      ส่งกลับแก้ไข (Re-check)
                    </Button>
                    </div>
                  ))}
                  {wholeBlocked && !isOwnAnalysis && (
                    <p className="text-sm text-muted-foreground">{slipBlockReason(petition.labCompletedBy)}</p>
                  )}
                  {!slipMode && (<>
                  <Button
                    variant="primary"
                    onClick={startApprove}
                    disabled={submitting || isOwnAnalysis || wholeBlocked}
                    className="gap-2 lg:w-full"
                  >
                    {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                    ออกผล Lab
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => setRecheckTarget(null)}
                    disabled={submitting}
                    className="gap-2 lg:w-full border-destructive/40 text-destructive hover:bg-destructive/10"
                  >
                    <RotateCcw className="h-4 w-4" />
                    ส่งกลับแก้ไข (Re-check)
                  </Button>
                  </>)}
                </div>
              )}

              <div className="border-t border-border pt-3 text-xs text-muted-foreground space-y-0.5">
                <p>ผู้ตรวจวิเคราะห์: {analysts}</p>
                <p>วันที่ตรวจ: {fmtDate(petition.labCompletedAt)}</p>
                <p>ผู้อนุมัติ: {petition.labApprovedBy || "ยังไม่มีข้อมูล"}</p>
              </div>
            </CardContent>
          </Card>
        </div>

        <LabReasonDialog
          open={recheckTarget !== undefined}
          onOpenChange={(open) => { if (!open) setRecheckTarget(undefined); }}
          title="Re-check งาน Lab"
          description={typeof recheckTarget === "string"
            ? `ใบนำส่ง ${recheckTarget} จะกลับไปให้ผู้วิเคราะห์แก้ไขผลเดิม ใบอื่นไม่กระทบ`
            : "ผล Lab ปัจจุบันจะถูกล้าง (เก็บค่าเดิมไว้ในประวัติ) และงานจะกลับไปรอมอบหมายใหม่โดยอยู่ลำดับบนสุด"}
          confirmLabel="ส่ง Re-check"
          destructive
          onConfirm={handleRecheck}
        />

        <LabReasonDialog
          open={abnormalRecheckOpen}
          onOpenChange={setAbnormalRecheckOpen}
          title="ตรวจซ้ำผล Lab"
          description={abnormalSlip ? `ใบนำส่ง ${abnormalSlip} จะกลับไปให้ผู้วิเคราะห์บันทึกใหม่ ใบอื่นไม่กระทบ` : "งานจะถูกส่งกลับเพื่อตรวจซ้ำ"}
          confirmLabel="ส่งตรวจซ้ำ"
          destructive
          onConfirm={handleAbnormalRecheck}
        />

        <LabAgreementReviewDialog
          open={reviewDialogOpen}
          onOpenChange={handleReviewDialogChange}
          initial={currentReview}
          onSave={handleSaveReview}
          testMethod={labRequests?.[0]?.serviceAgreement?.testMethod}
        />
      </div>
    </AppLayout>
  );
}

