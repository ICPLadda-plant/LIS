import { useEffect, useMemo, useState } from "react";
import { useRealtimeTick } from '@/lib/realtime';
import { useParams, useNavigate, useSearchParams } from "react-router-dom";
import { Calculator, ChevronDown, FileCheck2, FileText, FlaskConical, Loader2, Printer, type LucideIcon } from "lucide-react";
import AppLayout from "@/components/lis/AppLayout";
import PageHeader from "@/components/lis/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { api, type ParameterItem } from "@/lib/api";
import { usePetition, useLabRequestsByPetition } from "@/hooks/usePetition";
import { useItemGroupMembership } from "@/hooks/useItemGroupMembership";
import { buildApprovalGroups } from "@/lib/qcApprovalRows";
import { buildLabResultReportPages, type LabReportSiblingSource } from "@/lib/labResultReport";
import { buildLabCalculationPages } from "@/lib/labCalculation";
import { findSgParameter, resolveSpecificGravityForItem } from "@/lib/formSpecificGravity";
import { labReportPagesWithResults } from "@/lib/labReport";
import { canPrintLabResult, labApprovedAny, withApprovedLabItems } from "@/lib/petitionPrintability";
import { petitionDepartmentLabel } from "@/lib/petitionDepartment";
import { formatLabSampleNo, itemSubmissionNoText } from "@/lib/petitionSampler";
import LabResultGroups from "@/components/petition/LabResultGroups";
import LabResultReportTemplate, { LAB_REPORT_CSS } from "@/components/petition/LabResultReportTemplate";
import ChemAnalysisReportTemplate, { CHEM_ANALYSIS_REPORT_CSS } from "@/components/petition/ChemAnalysisReportTemplate";
import { buildChemAnalysisSheets, canPrintChemAnalysisReport } from "@/lib/chemAnalysisReport";
import LabCalculationForm, { LAB_CALCULATION_CSS, hasCalculationData, isPaclobutrazolPage, type LabCalculationVariant } from "@/components/petition/LabCalculationForm";
import PrintPreviewDialog from "@/components/lis/PrintPreviewDialog";
import type { QCTestResult } from "@/types/petition.types";
import type { StandardInUseItem } from "@/types/stock";
import { standardNumbersForSubstance } from "@/lib/standardInUse";
import { useAuth } from "@/hooks/useAuth";
import { normalizeRoles } from "@/lib/roles";
import LabHeadEditAction from "@/components/lis/approval/LabHeadEditAction";
import { labSgPendingItems, labSgPendingMessage } from "@/lib/sgConfirmation";

const PHYSICAL_PARAMETER_NAME = "กายภาพ";

type PrintDocumentOption = {
  key: string;
  label: string;
  description: string;
  icon: LucideIcon;
  enabled: boolean;
  open: () => void;
};

function isLabReportSourceParameter(parameter: ParameterItem): boolean {
  return parameter.scope === 'lab' || parameter.name?.trim() === PHYSICAL_PARAMETER_NAME || (parameter.scope === 'qc' && parameter.shareWithLab === true && /\u0e16\.?\s*\u0e1e|density/i.test(parameter.name ?? ''));
}

export default function LabResultDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const itemSeq = searchParams.get("itemSeq");
  const navigate = useNavigate();
  const { user } = useAuth();
  const canSeeRestrictedStandards = normalizeRoles(user).some((role) => role === "admin" || role === "qc-head");

  const { data: petition, loading, error } = usePetition(id);
  const { data: labRequests } = useLabRequestsByPetition(id);
  const groupMembership = useItemGroupMembership();
  const [parameters, setParameters] = useState<ParameterItem[]>([]);
  const [results, setResults] = useState<QCTestResult[]>([]);
  const [siblingSources, setSiblingSources] = useState<LabReportSiblingSource[]>([]);
  // ขวด standard ที่กำลังใช้งาน — เติมเลขที่ Standard ในใบคำนวณเมื่อยังไม่ได้บันทึก
  const [standardsInUse, setStandardsInUse] = useState<StandardInUseItem[]>([]);
  useEffect(() => {
    api.getStandardsInUse().then((res) => setStandardsInUse(res?.items ?? [])).catch(() => {});
  }, []);
  const [paramsLoaded, setParamsLoaded] = useState(false);
  const [printOpen, setPrintOpen] = useState(false);
  const [calcVariant, setCalcVariant] = useState<LabCalculationVariant | null>(null);
  const [chemReportOpen, setChemReportOpen] = useState(false);

  // รายงานต้องใช้ Lab parameters + กายภาพ เพื่อเติมสภาพตัวอย่างใน header
  useEffect(() => {
    api
      .getParameters()
      .then((all) => setParameters(all.filter(isLabReportSourceParameter)))
      .catch(() => setParameters([]))
      .finally(() => setParamsLoaded(true));
  }, []);

  const realtimeTick = useRealtimeTick(['qc-results', 'petitions', 'approvals', 'physical-results']);
  useEffect(() => {
    if (!id) return;
    api.getQCResults(id).then(setResults).catch(() => setResults([]));
  }, [id, realtimeTick]);

  useEffect(() => {
    const batches = [...new Set((petition?.items ?? []).filter((item) => item.sendToLab && !item.sendToQc && item.batchNo).map((item) => item.batchNo!))];
    if (!id || !batches.length) { setSiblingSources([]); return; }
    let alive = true;
    void (async () => {
      const petitions = (await Promise.all(batches.map((batch) => api.getPetitionsByBatch(batch, id)))).flat()
        .filter((other, index, list) => other._id !== id && list.findIndex((candidate) => candidate._id === other._id) === index);
      const physicalIds = parameters.filter((parameter) => parameter.name?.trim() === PHYSICAL_PARAMETER_NAME).map((parameter) => String(parameter._id));
      const siblingResults = petitions.length && physicalIds.length
        ? await api.getQCResultsByPetitions(petitions.map((other) => other._id), physicalIds).catch(() => [])
        : [];
      if (alive) setSiblingSources(petitions.flatMap((other) => (other.items ?? []).filter((item) => item.sendToQc).map((item) => ({
        item,
        results: siblingResults.filter((result) => result.petitionId === other._id && result.itemSeq === item.seq),
      }))));
    })().catch(() => { if (alive) setSiblingSources([]); });
    return () => { alive = false; };
  }, [id, petition, parameters, realtimeTick]);

  const groups = useMemo(() => {
    if (!petition) return [];
    return buildApprovalGroups(petition, parameters.filter((parameter) => parameter.scope === "lab"), results, groupMembership, {
      includeRestrictedStandards: canSeeRestrictedStandards,
      showAutoPassRange: false,
      includeResultOnlyFields: true,
    })
      // รายการที่ไม่มีพารามิเตอร์ฝั่ง Lab ไม่ต้องแสดงในหน้าผลวิเคราะห์ Lab
      .filter((group) => !group.unmatched)
      .map((group) => {
        const item = petition.items?.find((entry) => entry.seq === group.seq);
        return item ? { ...group, submissionNo: itemSubmissionNoText(petition, item, "lab") || undefined } : group;
      });
  }, [petition, parameters, results, groupMembership, canSeeRestrictedStandards]);

  const printPetition = useMemo(() => (petition ? withApprovedLabItems(petition) : null), [petition]);
  const pages = useMemo(
    () => (printPetition ? buildLabResultReportPages({ petition: printPetition, labRequests: labRequests ?? [], parameters, qcResults: results, groupMembership, siblingSources }) : []),
    [printPetition, labRequests, parameters, results, groupMembership, siblingSources],
  );

  const reportPages = useMemo(() => labReportPagesWithResults(pages), [pages]);
  const report = <LabResultReportTemplate pages={reportPages} />;
  const labResultPrintable = petition ? canPrintLabResult(petition) && reportPages.length > 0 : false;
  const chemSheets = useMemo(() => (printPetition ? buildChemAnalysisSheets(printPetition, pages, results) : []), [printPetition, pages, results]);
  const chemReportPrintable = petition ? canPrintChemAnalysisReport(petition) && chemSheets.length > 0 : false;
  // ใบคำนวณใช้ได้ทุกสาร: หัวกระดาษจากหน้ารายงาน แต่ค่าดิบ (Area Inj / % Sample) มาจาก groups
  // ของหน้านี้ ซึ่งเปิด includeResultOnlyFields — รายงาน Lab ปกติไม่มีแถวเหล่านี้
  const calcPages = printPetition
    ? buildLabCalculationPages(
        printPetition,
        pages,
        groups,
        (seq) => resolveSpecificGravityForItem(results, printPetition.items, seq, findSgParameter(parameters)),
      ).filter(hasCalculationData)
    : [];
  const selectedIndex = itemSeq === null ? -1 : (printPetition?.items ?? []).findIndex((item) => String(item.seq) === itemSeq);
  const selectedItem = printPetition?.items?.[selectedIndex];
  const visibleGroups = itemSeq === null ? groups : groups.filter((group) => group.seq === selectedItem?.seq);
  const visibleCalcPages = itemSeq === null ? calcPages : selectedItem && printPetition && pages[selectedIndex]
    ? buildLabCalculationPages(
        { ...printPetition, items: [selectedItem] }, [pages[selectedIndex]], visibleGroups,
        (seq) => resolveSpecificGravityForItem(results, printPetition.items, seq, findSgParameter(parameters)),
      ).filter(hasCalculationData)
    : [];
  // พิมพ์ได้ทันทีที่ Lab ออกผล ไม่ต้องรอ QC อนุมัติ
  // QC ยังไม่ยืนยันค่า ถพ. → ยังพิมพ์ใบคำนวณไม่ได้
  const sgPendingText = labSgPendingMessage(labSgPendingItems(petition));
  const calcPrintable = Boolean(petition && (petition.labCompletedAt || labApprovedAny(petition)) && calcPages.length > 0 && !sgPendingText);
  const hasPbz = calcPages.some(isPaclobutrazolPage);

  // รวมเอกสารพิมพ์ทั้งหมดไว้ในปุ่มเดียว ผู้ใช้เลือกจากชื่อและคำอธิบาย แทนการไล่อ่านหลายปุ่ม
  const printOptions: PrintDocumentOption[] = [
    ...(chemReportPrintable
      ? [{
          key: "chemReport",
          label: "ใบรายงานผลวิเคราะห์",
          description: "แบบฟอร์ม F-CHM-01-01 สำหรับส่งออก",
          icon: FileCheck2,
          enabled: true,
          open: () => setChemReportOpen(true),
        }]
      : []),
    {
      key: "labResult",
      label: "ใบผลวิเคราะห์ (COA)",
      description: labResultPrintable ? "ผลวิเคราะห์ของทุกตัวอย่างในคำร้องนี้" : "พิมพ์ได้หลังหัวหน้า Lab อนุมัติผล",
      icon: FileText,
      enabled: labResultPrintable,
      open: () => setPrintOpen(true),
    },
    ...(calcPages.length > 0
      ? [{
          key: "calculation",
          label: hasPbz ? "ใบคำนวณผล (แบบเดิม)" : "ใบคำนวณผล",
          description: calcPrintable ? "ค่าดิบและการคำนวณสารสำคัญ" : sgPendingText || "พิมพ์ได้หลัง Lab ออกผล",
          icon: Calculator,
          enabled: calcPrintable,
          open: () => setCalcVariant("default"),
        }, ...(hasPbz ? [{
          key: "calculationStandard",
          label: "ใบคำนวณผล (แบบมาตรฐาน)",
          description: calcPrintable ? "รูปแบบเดียวกับใบคำนวณสารอื่น" : sgPendingText || "พิมพ์ได้หลัง Lab ออกผล",
          icon: Calculator,
          enabled: calcPrintable,
          open: () => setCalcVariant("standard"),
        }] : [])]
      : []),
  ];
  const anyPrintable = printOptions.some((option) => option.enabled);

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
        <div className="text-center text-grey-500">{error || "ไม่พบข้อมูลคำร้อง"}</div>
      </AppLayout>
    );
  }

  return (
    <AppLayout title={petition.petitionNo}>
      <div className="space-y-6 pb-10">
        <PageHeader
          onBack={() => navigate("/lab-results")}
          title={
            <span className="inline-flex items-center gap-2">
              <FlaskConical className="h-5 w-5 text-sky-500" />
              ผลวิเคราะห์ Lab {petition.petitionNo}
            </span>
          }
          actions={
            <div className="flex flex-wrap justify-end gap-2">
              <LabHeadEditAction petition={petition} />
              <DropdownMenu modal={false}>
                <DropdownMenuTrigger asChild>
                  <Button variant="primary-outline" disabled={!anyPrintable} className="gap-2">
                    <Printer className="h-4 w-4" /> {selectedItem ? "พิมพ์เอกสารทั้งคำร้อง" : "พิมพ์เอกสาร"}
                    <ChevronDown className="h-4 w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-72">
                  <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">เลือกเอกสารที่ต้องการพิมพ์</DropdownMenuLabel>
                  {printOptions.map(({ key, label, description, icon: Icon, enabled, open }) => (
                    <DropdownMenuItem key={key} disabled={!enabled} onSelect={open} className="cursor-pointer items-start gap-3 py-2">
                      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                      <span className="flex flex-col gap-0.5">
                        <span className="font-medium text-foreground">{label}</span>
                        <span className="text-xs text-muted-foreground">{description}</span>
                      </span>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          }
        />

        <div className="flex flex-wrap items-center gap-2">
          {selectedItem && <Badge variant="outline">เลขที่ตัวอย่าง: {formatLabSampleNo(petition, selectedItem.sampleId)}</Badge>}
          <Badge variant="blue-soft">{petitionDepartmentLabel(petition)}</Badge>
          <Badge variant="gray-soft" className="font-normal">
            ผู้นำส่ง: {petition.submittedBy?.name ?? "-"}
          </Badge>
        </div>

        {!paramsLoaded ? (
          <div className="flex items-center justify-center py-16 text-grey-400">
            <Loader2 className="mr-2 h-5 w-5 animate-spin" /> กำลังโหลด…
          </div>
        ) : visibleCalcPages.length > 0 ? (
          // ponytail: แสดงเฉพาะรายการที่มีค่าคำนวณจริง (Area Inj / % Sample) ในรูปใบคำนวณ; รายการที่มีแค่ ถพ. ถูกรวมเข้าใบคำนวณแล้ว
          <div className="space-y-6 overflow-x-auto">
            {visibleCalcPages.map((page, i) => (
              <LabCalculationForm key={`${page.reportNo}-${i}`} page={page} standardOptions={standardNumbersForSubstance(standardsInUse, page.sample.name)} />
            ))}
          </div>
        ) : visibleGroups.length === 0 ? (
          <div className="py-12 text-center text-grey-400">ไม่มีรายการทดสอบ</div>
        ) : (
          <LabResultGroups groups={visibleGroups} />
        )}
      </div>

      <PrintPreviewDialog open={printOpen} onOpenChange={setPrintOpen} docType="coa" title="ใบรายงานผลการทดสอบ" css={LAB_REPORT_CSS}>
        {report}
      </PrintPreviewDialog>
      {chemReportPrintable && <PrintPreviewDialog open={chemReportOpen} onOpenChange={setChemReportOpen} docType="coa" title="ใบรายงานผลการวิเคราะห์" css={CHEM_ANALYSIS_REPORT_CSS}>
        <ChemAnalysisReportTemplate sheets={chemSheets} />
      </PrintPreviewDialog>}
      {calcPages.length > 0 && <PrintPreviewDialog open={calcVariant !== null} onOpenChange={(open) => { if (!open) setCalcVariant(null); }} docType="coa" title="ใบคำนวณผลวิเคราะห์" css={LAB_CALCULATION_CSS} orientation="landscape">
        {calcPages.map((page, i) => (
          <LabCalculationForm key={`${page.reportNo}-${i}`} page={page} variant={calcVariant ?? "default"} standardOptions={standardNumbersForSubstance(standardsInUse, page.sample.name)} />
        ))}
      </PrintPreviewDialog>}
    </AppLayout>
  );
}
