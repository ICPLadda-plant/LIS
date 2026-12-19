import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Check, ChevronsUpDown, Printer } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { buildPetitionMasterItemOptions, normalizeMasterItemPayload } from "@/lib/petitionMasterItem";
import AppLayout from "@/components/lis/AppLayout";
import PageHeader from "@/components/lis/PageHeader";
import PrintPreviewDialog from "@/components/lis/PrintPreviewDialog";
import { Button } from "@/components/ui/button";
import { ICP_LADDA_LOGO_URL } from "@/lib/branding";
import { A4_PRINT_FONT_FAMILY, A4_PRINT_FONT_SIZE, A4_PRINT_HEADING_FONT_WEIGHT } from "@/lib/printConfig";
import { labSlipLabel } from "@/lib/petitionQueueVisibility";
import { productionItemNote } from "@/lib/samplePart";
import { usePetitionList } from "@/hooks/usePetition";
import { useItemGroupMembership } from "@/hooks/useItemGroupMembership";
import { api, type ParameterItem } from "@/lib/api";
import { buildLabResultReportPages } from "@/lib/labResultReport";
import { buddhistDate, labReceiptForItem } from "@/lib/labReport";
import { withApprovedLabItems } from "@/lib/petitionPrintability";
import { shouldSendItemToLab } from "@/lib/petitionRouting";
import { formatLabSampleNo } from "@/lib/petitionSampler";
import { displayDrugName } from "@/lib/drugDisplayName";
import { firstNameOnly } from "@/lib/dailyCheckFormat";
import type { Petition, QCTestResult } from "@/types/petition.types";

// พารามิเตอร์ที่ใบรายงาน Lab ใช้: ฝั่ง Lab + กายภาพ + ถ.พ. ที่ QC แชร์ให้ Lab (ใช้ตัดสินหน่วย %W/V)
const isReportParameter = (p: ParameterItem) =>
  p.scope === "lab" || p.name?.trim() === "กายภาพ" || (p.scope === "qc" && p.shareWithLab === true && /ถ\.?\s*พ|density/i.test(p.name ?? ""));

type SummaryRow = {
  key: string;
  petitionId: string;
  sortKey: number;
  sampleNo: string;
  receivedDate: string;
  sampleName: string;
  productionDate: string;
  batchNo: string;
  aiMain: string;
  aiSub: string[];
  density: string;
  slipNo: string;
  analyst: string;
  analyzedDate: string;
  note: string;
};

// คอลัมน์ตามแบบฟอร์ม FM-QP-07-04-002 R02 (%AI แยก หลัก/รอง เป็น header 2 ชั้น)
const FORM_CODE = "FM-QP-07-04-002-R02 (22/01/69)";

/** แบ่ง index แถวเป็นหน้า ๆ ตามความสูงจริง ไม่ให้เกิน maxHeight (แถวเดียวที่สูงเกินหน้าได้หน้าของตัวเอง) */
export function splitByHeight(heights: number[], maxHeight: number): number[][] {
  const pages: number[][] = [[]];
  let used = 0;
  heights.forEach((h, i) => {
    if (used + h > maxHeight && pages[pages.length - 1].length) { pages.push([]); used = 0; }
    pages[pages.length - 1].push(i);
    used += h;
  });
  return pages;
}

const dash = (v?: string | null) => v?.trim() || "-";
const noEmoji = (v?: string | null) => v?.replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, "").replace(/\s+/g, " ").trim();

// ponytail: เลขเริ่มต้นตั้งตายตัวตามที่ผู้ใช้กำหนด (ปีล่าสุดของข้อมูล); ขึ้นปีใหม่/ต้องการเปลี่ยนบ่อย ค่อยทำเป็นช่องกรอก
const START_SAMPLE_NO = 3796;

/** ตัดแถวก่อนเลข start (ปีล่าสุด) แล้วเติมแถวว่างแทนเลขที่ขาดช่วง; rows ต้องเรียง sortKey น้อยไปมาก */
export function fillGaps<T extends { sortKey: number }>(rows: T[], start: number, blank: (sortKey: number) => T): T[] {
  const first = Math.floor((rows.at(-1)?.sortKey ?? 0) / 1e6) * 1e6 + start;
  const out: T[] = [];
  let prev = first - 1;
  for (const row of rows) {
    if (row.sortKey < first) continue;
    for (let k = prev + 1; k < row.sortKey; k++) out.push(blank(k));
    out.push(row);
    prev = Math.max(prev, row.sortKey);
  }
  return out;
}

const blankRow = (sortKey: number): SummaryRow => ({
  key: `gap-${sortKey}`, petitionId: "", sortKey, sampleNo: "\u00a0", receivedDate: "", sampleName: "", productionDate: "", batchNo: "",
  aiMain: "", aiSub: [], density: "", slipNo: "", analyst: "", analyzedDate: "", note: "",
});

const SUMMARY_PRINT_CSS = `
@page { size: A4 landscape; margin: 0; }
body{margin:0;color:#000;font-family:${A4_PRINT_FONT_FAMILY};}
.lrs,.lrs *{font-family:${A4_PRINT_FONT_FAMILY};font-size:14pt!important;line-height:1.15;}
.lrs .lrs-title{font-size:${A4_PRINT_FONT_SIZE}!important;}
.lrs-page{width:297mm;height:210mm;padding:10mm;overflow:hidden;display:flex;flex-direction:column;box-sizing:border-box;break-after:page;page-break-after:always;}
.lrs-page:last-child{break-after:auto;page-break-after:auto;}
.lrs-head{display:flex;align-items:center;gap:12px;margin-bottom:6px;}
.lrs-head img{height:44px;}
.lrs-title{flex:1;text-align:center;font-weight:${A4_PRINT_HEADING_FONT_WEIGHT}!important;}
.lrs table{border-collapse:collapse;width:100%;table-layout:fixed;}
.lrs th,.lrs td{border:1px solid #000;padding:2px 4px;vertical-align:middle;word-break:break-word;}
.lrs-page:not(:last-child) table{flex:1;}
.lrs th{text-align:center;vertical-align:middle;font-weight:${A4_PRINT_HEADING_FONT_WEIGHT}!important;}
.lrs td.c{text-align:center;}
.lrs td.nw{white-space:nowrap;}
.lrs td.note{font-size:11pt!important;}
.lrs-foot{margin-top:auto;padding-top:4px;display:flex;justify-content:space-between;}
`;
// สัดส่วนความกว้าง (อิงแบบฟอร์ม แล้วปรับให้วันที่/ชื่อผู้วิเคราะห์ไม่ล้น และหมายเหตุตัวเล็กใช้พื้นที่น้อยลง)
const COL_WIDTHS = [850, 1050, 2300, 1050, 1900, 900, 900, 950, 850, 1050, 1050, 2300];
const COL_TOTAL = COL_WIDTHS.reduce((a, b) => a + b, 0);

function SummaryTableHead({ className }: { className?: string }) {
  const cell = (label: string) => <th key={label} rowSpan={2} scope="col" className={className}>{label}</th>;
  return (
    <thead>
      <tr>
        {["เลขที่ตัวอย่าง", "วันที่รับตัวอย่าง", "ชื่อสาร", "วันที่ผลิต/วันที่นำเข้า", "Batch No."].map(cell)}
        <th colSpan={2} scope="colgroup" className={className}>%AI</th>
        {["Density (T30 °C)", "เลขที่ใบนำส่ง", "วันที่วิเคราะห์", "ผู้ทำการวิเคราะห์", "หมายเหตุ"].map(cell)}
      </tr>
      <tr><th scope="col" className={className}>หลัก</th><th scope="col" className={className}>รอง</th></tr>
    </thead>
  );
}

function SummaryCells({ row, className = "", center = "", nameCell }: { row: SummaryRow; className?: string; center?: string; nameCell?: ReactNode }) {
  const c = `${className} ${center}`;
  return (
    <>
      <td className={c}>{row.sampleNo}</td>
      <td className={`${c} nw`}>{row.receivedDate}</td>
      <td className={className}>{nameCell ?? row.sampleName}</td>
      <td className={`${c} nw`}>{row.productionDate}</td>
      <td className={className}>{row.batchNo}</td>
      <td className={c}>{row.aiMain}</td>
      <td className={c}>{row.aiSub.map((v, i) => <div key={i}>{v}</div>)}</td>
      <td className={c}>{row.density}</td>
      <td className={c}>{row.slipNo}</td>
      <td className={`${c} nw`}>{row.analyzedDate}</td>
      <td className={className}>{row.analyst}</td>
      <td className={`${className} note min-w-[16rem] text-xs`}>{row.note}</td>
    </>
  );
}

function SummaryPrintPages({ rows }: { rows: SummaryRow[] }) {
  // render รอบแรกเป็นหน้าเดียวเพื่อวัดความสูงแถวจริง แล้วค่อยแบ่งหน้า A4
  const [split, setSplit] = useState<{ rows: SummaryRow[]; pages: number[][] } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (split?.rows === rows) return;
    const page = ref.current?.querySelector<HTMLElement>(".lrs-page");
    const table = page?.querySelector("table");
    if (!page || !table) return;
    const fixed = page.querySelector<HTMLElement>(".lrs-head")!.offsetHeight + page.querySelector<HTMLElement>(".lrs-foot")!.offsetHeight + table.tHead!.offsetHeight;
    const heights = [...table.tBodies[0].rows].map((tr) => tr.offsetHeight);
    const cs = getComputedStyle(page); // clientHeight รวม padding 10mm บน/ล่าง ต้องหักออก
    const inner = page.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    setSplit({ rows, pages: splitByHeight(heights, inner - fixed - 8) });
  }, [rows, split]);
  const pages = split?.rows === rows ? split.pages.map((idx) => idx.map((i) => rows[i])) : [rows];
  return (
    <div ref={ref} className="lrs bg-white text-black">
      {pages.map((chunk, i) => (
        <section key={i} className="lrs-page">
          <div className="lrs-head">
            <img src={ICP_LADDA_LOGO_URL} alt="ICP Ladda" />
            <div className="lrs-title">บันทึกการรับตัวอย่างทดสอบ</div>
          </div>
          <table>
            <colgroup>{COL_WIDTHS.map((w, j) => <col key={j} style={{ width: `${(w / COL_TOTAL) * 100}%` }} />)}</colgroup>
            <SummaryTableHead />
            <tbody>
              {chunk.map((row) => <tr key={row.key}><SummaryCells row={row} center="c" /></tr>)}
            </tbody>
          </table>
          <div className="lrs-foot"><span>{FORM_CODE}</span><span>P1/1</span></div>
        </section>
      ))}
    </div>
  );
}

function summaryRows(raw: Petition, parameters: ParameterItem[], results: QCTestResult[], groupMembership: Map<string, string[]>): SummaryRow[] {
  const petition = withApprovedLabItems(raw);
  // ponytail: ไม่ยืม ถ.พ. จากคำร้อง QC อื่นใน batch เดียวกัน (หน้ารายละเอียดยืม) — รายการแบบนั้นอาจขึ้น %W/W แทน %W/V
  const pages = buildLabResultReportPages({ petition, labRequests: [], parameters, qcResults: results, groupMembership });
  return (petition.items ?? []).flatMap((item, index) => {
    if (!shouldSendItemToLab(item) || !item.sampleId?.trim()) return [];
    const page = pages[index];
    const aiRows = (page?.rows ?? []).filter((row) => /%W\/[VW]/.test(row.result));
    // ponytail: %AI หลัก = สารแรกของใบรายงาน, รอง = สารที่เหลือ (สูตรผสม); ถ้าต้องกำหนดสารหลักเอง ค่อยเพิ่ม field ที่รายการ
    const aiLabel = (row: { result: string }) => row.result.replace(/\s*%W\/[VW]\s*/, "").trim();
    const density = page?.rows.find((row) => /^Density\b/.test(row.testItem))?.result;
    const slip = petition.labCompletedSlips?.find((s) => s.itemSeqs?.map(Number).includes(Number(item.seq)));
    return [{
      key: `${petition._id}-${item.seq}`,
      petitionId: petition._id,
      sortKey: (petition.sampleLabelNumbers?.year ?? 0) * 1e6 + (Number(item.sampleId) || 0),
      sampleNo: formatLabSampleNo(petition, item.sampleId),
      receivedDate: buddhistDate(labReceiptForItem(petition, item)?.receivedAt) || page?.sample.receivedDate || "-",
      sampleName: displayDrugName(item.sampleName || item.commonName || "-"),
      productionDate: buddhistDate(item.productionDate ?? undefined) || "-",
      batchNo: dash(item.batchNo),
      aiMain: aiRows[0] ? aiLabel(aiRows[0]) : "-",
      aiSub: aiRows.length > 1 ? aiRows.slice(1).map(aiLabel) : ["-"],
      density: dash(density),
      slipNo: dash(labSlipLabel(petition, item)),
      analyst: firstNameOnly(page?.analystName ?? "") || "-",
      analyzedDate: buddhistDate(slip?.completedAt) || page?.sample.testedDate || "-",
      note: dash(noEmoji(productionItemNote(item.note) || item.labelRemark)),
    }];
  });
}

/** ช่องเลือกชื่อสามัญจาก master items สำหรับแถวเลขตัวอย่างที่ว่าง */
function GapNamePicker({ value, options, onChange }: { value: string; options: string[]; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  const pick = (v: string) => { setOpen(false); if (v !== value) onChange(v); };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" role="combobox" aria-expanded={open} className="h-8 w-full min-w-[12rem] justify-between font-normal">
          <span className={value ? "truncate" : "truncate text-muted-foreground"}>{value || "เลือกชื่อสามัญ"}</span>
          <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[22rem] p-0" align="start">
        <Command>
          <CommandInput placeholder="ค้นหาชื่อสามัญ…" />
          <CommandList>
            <CommandEmpty>ไม่พบชื่อสามัญ</CommandEmpty>
            <CommandGroup>
              {value && <CommandItem value="__clear__" onSelect={() => pick("")} className="text-muted-foreground">ล้างค่า</CommandItem>}
              {options.map((name) => (
                <CommandItem key={name} value={name} onSelect={() => pick(name)}>
                  <Check className={`h-4 w-4 ${name === value ? "opacity-100" : "opacity-0"}`} />{name}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

export default function LabResultSummary() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const groupMembership = useItemGroupMembership();
  // ponytail: ช่วงข้อมูลเท่ากับหน้าผลวิเคราะห์ Lab (100 คำร้องล่าสุด); ต้องการย้อนหลังมากกว่านี้ค่อยเพิ่มตัวกรองวันที่ + ดึงจาก server
  const { data, loading } = usePetitionList({ labApproved: true, limit: 100 });
  const petitions = useMemo(() => (data?.items ?? []) as Petition[], [data]);
  const [parameters, setParameters] = useState<ParameterItem[] | null>(null);
  const [results, setResults] = useState<QCTestResult[] | null>(null);
  const [printOpen, setPrintOpen] = useState(false);

  const { data: commonNames = [] } = useQuery({
    queryKey: ["master-item-common-names"],
    queryFn: async () => {
      const res = await api.get<unknown>("/master-items");
      const names = buildPetitionMasterItemOptions(normalizeMasterItemPayload(res.data.data))
        .map((o) => o.commonName.trim()).filter(Boolean);
      return [...new Set(names)].sort((a, b) => a.localeCompare(b, "th"));
    },
  });
  const { data: gapNames } = useQuery({
    queryKey: ["lab-summary-gaps"],
    queryFn: async () => new Map(((await api.get<{ sortKey: number; commonName: string }[]>("/lab-summary-gaps")).data.data ?? []).map((g) => [g.sortKey, g.commonName])),
  });
  const saveGapName = async (sortKey: number, commonName: string) => {
    const prev = gapNames;
    queryClient.setQueryData(["lab-summary-gaps"], new Map(prev).set(sortKey, commonName));
    try {
      await api.put(`/lab-summary-gaps/${sortKey}`, { commonName });
    } catch {
      queryClient.setQueryData(["lab-summary-gaps"], prev);
      toast.error("บันทึกชื่อสามัญไม่สำเร็จ");
    }
  };

  useEffect(() => {
    api.getParameters().then((all) => setParameters(all.filter(isReportParameter))).catch(() => setParameters([]));
  }, []);

  useEffect(() => {
    if (!parameters || loading) return;
    let alive = true;
    setResults(null);
    api.getQCResultsByPetitions(petitions.map((p) => p._id), parameters.map((p) => String(p._id)))
      .then((res) => { if (alive) setResults(res); })
      .catch(() => { if (alive) setResults([]); });
    return () => { alive = false; };
  }, [petitions, parameters, loading]);

  const rows = useMemo(() => {
    if (!parameters || !results) return [];
    const byPetition = new Map<string, QCTestResult[]>();
    results.forEach((r) => byPetition.set(r.petitionId, [...(byPetition.get(r.petitionId) ?? []), r]));
    return fillGaps(petitions
      .flatMap((p) => summaryRows(p, parameters, byPetition.get(p._id) ?? [], groupMembership))
      .sort((a, b) => a.sortKey - b.sortKey), START_SAMPLE_NO, (k) => ({ ...blankRow(k), sampleName: gapNames?.get(k) ?? "" }));
  }, [petitions, parameters, results, groupMembership, gapNames]);

  const busy = loading || !parameters || !results;
  const colCount = COL_WIDTHS.length;
  const th = "whitespace-nowrap border-b border-border bg-muted px-3 py-2 text-center text-xs text-muted-foreground";

  return (
    <AppLayout>
      <div className="space-y-4">
        <PageHeader title="สรุปผลการวิเคราะห์" description="ตัวอย่างที่หัวหน้า Lab ออกผลแล้ว เรียงตามเลขที่ตัวอย่าง"
          actions={<Button onClick={() => setPrintOpen(true)} disabled={busy || rows.length === 0}><Printer className="h-4 w-4" />พิมพ์</Button>}
        />
        <div className="overflow-x-auto rounded-lg border bg-card text-card-foreground shadow-sm">
          <table className="w-full text-sm">
            <SummaryTableHead className={th} />
            <tbody className="divide-y divide-border">
              {busy && <tr><td colSpan={colCount} className="px-3 py-6 text-center text-muted-foreground">กำลังโหลด…</td></tr>}
              {!busy && rows.length === 0 && <tr><td colSpan={colCount} className="px-3 py-6 text-center text-muted-foreground">ยังไม่มีตัวอย่างที่หัวหน้า Lab ออกผล</td></tr>}
              {!busy && rows.map((row) => (
                <tr key={row.key} onClick={row.petitionId ? () => navigate(`/lab-results/${row.petitionId}`) : undefined} className={row.petitionId ? "cursor-pointer align-top hover:bg-accent" : "align-top"}>
                  <SummaryCells row={row} className="px-3 py-2" center="whitespace-nowrap text-center"
                    nameCell={row.petitionId ? undefined : <GapNamePicker value={row.sampleName} options={commonNames} onChange={(v) => saveGapName(row.sortKey, v)} />} />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <PrintPreviewDialog open={printOpen} onOpenChange={setPrintOpen} docType="coa" title="บันทึกการรับตัวอย่างทดสอบ" css={SUMMARY_PRINT_CSS} orientation="landscape">
        <SummaryPrintPages rows={rows} />
      </PrintPreviewDialog>
    </AppLayout>
  );
}


