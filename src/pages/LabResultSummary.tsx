import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { CalendarIcon, Check, ChevronsUpDown, Printer } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { buildPetitionMasterItemOptions, normalizeMasterItemPayload } from "@/lib/petitionMasterItem";
import AppLayout from "@/components/lis/AppLayout";
import PageHeader from "@/components/lis/PageHeader";
import PrintPreviewDialog from "@/components/lis/PrintPreviewDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Calendar } from "@/components/ui/calendar";
import { ICP_LADDA_LOGO_URL } from "@/lib/branding";
import { A4_PRINT_FONT_FAMILY, A4_PRINT_FONT_SIZE, A4_PRINT_HEADING_FONT_WEIGHT } from "@/lib/printConfig";
import { labSlipLabel } from "@/lib/petitionQueueVisibility";
import { labelManufacturerName } from "@/lib/petitionSampler";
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
  receivedTime: string;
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
const FORM_CODE = "FM-QP-07-04-002-R02 (09/02/69)";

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
  key: `gap-${sortKey}`, petitionId: "", sortKey, sampleNo: "\u00a0", receivedDate: "", receivedTime: "", sampleName: "", productionDate: "", batchNo: "",
  aiMain: "", aiSub: [], density: "", slipNo: "", analyst: "", analyzedDate: "", note: "",
});

const SUMMARY_PRINT_CSS = `
@page { size: A4 landscape; margin: 0; }
body{margin:0;color:#000;font-family:${A4_PRINT_FONT_FAMILY};}
.lrs,.lrs *{font-family:${A4_PRINT_FONT_FAMILY};font-size:12pt!important;line-height:1.15;}
.lrs .lrs-title{font-size:${A4_PRINT_FONT_SIZE}!important;}
.lrs sub,.lrs sup{font-size:8pt!important;}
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
.lrs td.note{font-size:10pt!important;}
.lrs-foot{margin-top:auto;padding-top:4px;display:flex;justify-content:space-between;}
`;
// สัดส่วนความกว้าง (อิงแบบฟอร์ม แล้วปรับให้วันที่/ชื่อผู้วิเคราะห์ไม่ล้น และหมายเหตุตัวเล็กใช้พื้นที่น้อยลง)
const COL_WIDTHS = [850, 1050, 2100, 650, 1050, 1900, 850, 850, 950, 850, 1050, 1050, 2150];
const COL_TOTAL = COL_WIDTHS.reduce((a, b) => a + b, 0);

function SummaryTableHead({ className, children }: { className?: string; children?: ReactNode }) {
  const cell = (label: string) => <th key={label} rowSpan={2} scope="col" className={className}>{label}</th>;
  return (
    <thead>
      <tr>
        {["เลขที่ตัวอย่าง", "วันที่รับตัวอย่าง", "ชื่อสาร", "เวลา", "วันที่ผลิต/วันที่นำเข้า", "Batch No."].map(cell)}
        <th colSpan={2} scope="colgroup" className={className}>%AI</th>
        <th rowSpan={2} scope="col" className={className}>Density (T<sub>30 °C</sub>)<br />g/cm<sup>3</sup></th>
        {["เลขที่ใบนำส่ง", "วันที่วิเคราะห์", "ผู้ทำการวิเคราะห์", "หมายเหตุ"].map(cell)}
        {children}
      </tr>
      <tr><th scope="col" className={className}>หลัก</th><th scope="col" className={className}>รอง</th></tr>
    </thead>
  );
}

type CellKey = "sampleNo" | "receivedDate" | "receivedTime" | "sampleName" | "productionDate" | "batchNo" | "aiMain" | "aiSub" | "density" | "slipNo" | "analyzedDate" | "analyst" | "note";

const receiptTime = (iso?: string) => {
  const d = iso ? new Date(iso) : null;
  return d && !isNaN(+d) ? `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}` : "-";
};

function SummaryCells({ row, className = "", center = "", edit, onEdit }: { row: SummaryRow; className?: string; center?: string; edit?: Partial<Record<CellKey, ReactNode>>; onEdit?: (k: CellKey) => void }) {
  const c = `${className} ${center}`;
  const td = (k: CellKey, cls: string, view: ReactNode) =>
    <td className={cls} onDoubleClick={onEdit && !edit?.[k] ? () => onEdit(k) : undefined}>{edit?.[k] ?? view}</td>;
  return (
    <>
      {td("sampleNo", c, row.sampleNo)}
      {td("receivedDate", `${c} nw`, row.receivedDate)}
      {td("sampleName", className, row.sampleName)}
      {td("receivedTime", `${c} nw`, row.receivedTime)}
      {td("productionDate", `${c} nw`, row.productionDate)}
      {td("batchNo", className, row.batchNo)}
      {td("aiMain", c, row.aiMain)}
      {td("aiSub", c, row.aiSub.map((v, i) => <div key={i}>{v}</div>))}
      {td("density", c, row.density)}
      {td("slipNo", c, row.slipNo)}
      {td("analyzedDate", `${c} nw`, row.analyzedDate)}
      {td("analyst", className, row.analyst)}
      {td("note", `${className} note text-xs`, row.note)}
    </>
  );
}

function SummaryPrintPages({ rows }: { rows: SummaryRow[] }) {
  // render รอบแรกเป็นหน้าเดียวเพื่อวัดความสูงแถวจริง แล้วค่อยแบ่งหน้า A4
  const [split, setSplit] = useState<{ rows: SummaryRow[]; pages: number[][]; heights: number[]; budget: number } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (split?.rows === rows) {
      // ตรวจหลัง render จริง: ถ้าแถวท้ายหน้าใดล้นทับรหัสฟอร์ม ให้ลดพื้นที่ต่อหน้าตามส่วนที่ล้นแล้วแบ่งหน้าใหม่
      let over = 0;
      ref.current?.querySelectorAll<HTMLElement>(".lrs-page").forEach((sec, i) => {
        if (split.pages[i]?.length < 2) return; // แถวเดียวที่สูงเกินหน้า แบ่งต่อไม่ได้
        const scale = sec.getBoundingClientRect().height / sec.offsetHeight || 1; // preview ถูก scale ด้วย transform
        const bottom = sec.querySelector("tbody")!.getBoundingClientRect().bottom;
        over = Math.max(over, (bottom - sec.querySelector(".lrs-foot")!.getBoundingClientRect().top) / scale);
      });
      if (over > 2) { // ตารางที่ยืดเต็มหน้าแตะรหัสฟอร์มพอดี (เส้นขอบ ~1px) ไม่นับว่าล้น ไม่งั้นจะแบ่งจนเหลือหน้าละแถว
        const budget = split.budget - over - 2;
        setSplit({ ...split, budget, pages: splitByHeight(split.heights, budget) });
      }
      return;
    }
    const page = ref.current?.querySelector<HTMLElement>(".lrs-page");
    const table = page?.querySelector("table");
    if (!page || !table) return;
    // วัดจากตำแหน่งแถวจริง (offsetTop) เพราะ border-collapse ทำให้ผลรวม offsetHeight ของแถวน้อยกว่าความสูงตารางจริง แถวท้ายจึงล้นทับรหัสฟอร์ม
    const head = page.querySelector<HTMLElement>(".lrs-head")!;
    const tops = [...[...table.tBodies[0].rows].map((tr) => tr.offsetTop), table.offsetHeight];
    const heights = tops.slice(1).map((t, i) => t - tops[i]);
    const fixed = head.offsetHeight + parseFloat(getComputedStyle(head).marginBottom) + page.querySelector<HTMLElement>(".lrs-foot")!.offsetHeight + (tops[0] ?? 0);
    const cs = getComputedStyle(page); // clientHeight รวม padding 10mm บน/ล่าง ต้องหักออก
    const inner = page.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    const budget = inner - fixed - 4;
    setSplit({ rows, heights, budget, pages: splitByHeight(heights, budget) });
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
          <div className="lrs-foot"><span>{FORM_CODE}</span><span>P{i + 1}/{pages.length}</span></div>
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
      receivedTime: receiptTime(labReceiptForItem(petition, item)?.receivedAt),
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

// ค่าที่ Lab เติมเองในแถวเลขตัวอย่างที่ว่าง (เก็บที่ /lab-summary-gaps)
type GapField = CellKey | "manufacturer" | "seller";
type GapValues = Partial<Record<GapField, string>>;
const uniqSorted = (values: (string | undefined)[]) =>
  [...new Set(values.map((v) => v?.trim() ?? "").filter((v) => v && v !== "-"))].sort((a, b) => a.localeCompare(b, "th", { numeric: true }));
const gapSampleNo = (sortKey: number) => `${sortKey % 1e6}/${String(Math.floor(sortKey / 1e6)).slice(-2)}`;
const gapNote = (v: GapValues) => [v.note, v.manufacturer && `ผู้ผลิต ${v.manufacturer}`, v.seller && `ผู้ขาย ${v.seller}`].filter(Boolean).join(" / ");
// ค่าที่แก้เองทับค่าจากระบบ (แถวว่าง = ทับแถวเปล่า); ช่องที่ลบจนว่าง server ไม่เก็บ = กลับไปใช้ค่าจากระบบ
// ponytail: แถวว่างที่ภายหลังมีคำร้องจริงมาเติมเลขนั้น ค่าที่กรอกไว้จะยังทับอยู่; ถ้าเป็นปัญหาค่อยแยกเก็บตามประเภทแถว
const withValues = (row: SummaryRow, v: GapValues = {}): SummaryRow => ({
  ...row, ...v,
  aiSub: v.aiSub ? [v.aiSub] : row.aiSub,
  note: v.note || v.manufacturer || v.seller ? gapNote(v) : row.note,
});

/** dropdown ค้นหาได้ + พิมพ์ค่าใหม่เองได้ สำหรับแถวเลขตัวอย่างที่ว่าง */
function GapCombo({ value = "", options, placeholder, onChange }: { value?: string; options: string[]; placeholder: string; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const typed = query.trim();
  const pick = (v: string) => { setOpen(false); setQuery(""); if (v !== value) onChange(v); };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" role="combobox" aria-expanded={open} aria-label={placeholder} className="h-8 w-full min-w-0 justify-between gap-1 px-2 text-xs font-normal">
          <span className={value ? "truncate" : "truncate text-muted-foreground"}>{value || placeholder}</span>
          <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[20rem] p-0" align="start">
        <Command>
          <CommandInput placeholder={`ค้นหา${placeholder}…`} value={query} onValueChange={setQuery} />
          <CommandList>
            <CommandEmpty>ไม่พบข้อมูล</CommandEmpty>
            <CommandGroup>
              {typed && !options.includes(typed) && <CommandItem value={`__custom__ ${typed}`} onSelect={() => pick(typed)}>ใช้ “{typed}”</CommandItem>}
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
  const { data: gapValues } = useQuery({
    queryKey: ["lab-summary-gaps"],
    queryFn: async () => new Map(((await api.get<{ sortKey: number; values: GapValues }[]>("/lab-summary-gaps")).data.data ?? []).map((g) => [g.sortKey, g.values ?? {}])),
  });
  const [drafts, setDrafts] = useState<Record<number, GapValues>>({});
  const putValues = async (sortKey: number, values: GapValues) => {
    const prev = gapValues;
    queryClient.setQueryData(["lab-summary-gaps"], new Map(prev).set(sortKey, values));
    try {
      await api.put(`/lab-summary-gaps/${sortKey}`, { values });
      return true;
    } catch {
      queryClient.setQueryData(["lab-summary-gaps"], prev);
      toast.error("บันทึกข้อมูลไม่สำเร็จ");
      return false;
    }
  };
  const setDraft = (sortKey: number, field: GapField, value: string) =>
    setDrafts((all) => ({ ...all, [sortKey]: { ...all[sortKey], [field]: value } }));
  const dropDraft = (sortKey: number) => setDrafts(({ [sortKey]: _, ...rest }) => rest);
  const saveDraft = async (sortKey: number) => {
    if (drafts[sortKey] && await putValues(sortKey, { ...gapValues?.get(sortKey), ...drafts[sortKey] })) { dropDraft(sortKey); toast.success("บันทึกแล้ว"); }
  };

  useEffect(() => {
    api.getParameters().then((all) => setParameters(all.filter(isReportParameter))).catch(() => setParameters([]));
  }, []);

  useEffect(() => {
    if (!parameters || loading) return;
    let alive = true;
    // ไม่ล้าง results ก่อนโหลดใหม่: คำร้อง refresh เองทุกช่วง (poll/focus/realtime) ถ้าล้างตารางจะกลายเป็น "กำลังโหลด…" แล้วกลับมา = กระพริบ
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
      .map((r) => withValues(r, gapValues?.get(r.sortKey)))
      .sort((a, b) => a.sortKey - b.sortKey), START_SAMPLE_NO, (k) => withValues({ ...blankRow(k), sampleNo: gapSampleNo(k) }, gapValues?.get(k)));
  }, [petitions, parameters, results, groupMembership, gapValues]);

  // ตัวเลือก dropdown ของแถวว่าง: ค่าที่มีอยู่แล้วในตาราง, ชื่อสามัญจาก master items, ผู้ผลิต/ผู้ขายจากคำร้อง
  const gapOptions = useMemo(() => {
    const real = rows.filter((r) => r.petitionId);
    const col = (f: Exclude<CellKey, "note" | "sampleNo" | "sampleName" | "density" | "receivedTime">) => uniqSorted(real.flatMap((r) => r[f]));
    const items = petitions.flatMap((p) => (p.items ?? []).map((item) => ({ p, item })));
    return {
      analyst: col("analyst"), sampleName: commonNames,
      manufacturer: uniqSorted(items.map(({ p, item }) => labelManufacturerName(p, item))),
      seller: uniqSorted(items.map(({ item }) => item.labelSeller)),
    } satisfies Partial<Record<GapField, string[]>>;
  }, [rows, petitions, commonNames]);

  const gapEditors = (row: SummaryRow): Partial<Record<CellKey, ReactNode>> => {
    // แถวว่าง: แก้ค่าเข้า draft แล้วกดบันทึกท้ายแถว (เหมือนแถวจริง)
    const v: GapValues = { ...gapValues?.get(row.sortKey), ...drafts[row.sortKey] };
    const saveGap = (_: number, field: GapField, value: string) => setDraft(row.sortKey, field, value);
    const combo = (field: GapField, placeholder: string, options: string[]) =>
      <GapCombo value={v[field]} options={options} placeholder={placeholder} onChange={(val) => saveGap(row.sortKey, field, val)} />;
    const text = (field: GapField, placeholder: string, label = placeholder) =>
      <Input value={v[field] ?? ""} placeholder={placeholder} aria-label={label} className="h-8 w-full min-w-0 px-1.5 text-xs"
        onChange={(e) => setDraft(row.sortKey, field, e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter") saveDraft(row.sortKey); }} />;
    // เก็บเป็น dd/mm/พ.ศ. ให้ตรงกับแถวจริง; input type=date ใช้ yyyy-mm-dd (ค.ศ.)
    const date = (field: GapField, label: string) => {
      const [d, m, y] = (v[field] ?? "").split("/");
      const selected = y ? new Date(+y - 543, +m - 1, +d) : undefined;
      const pad = (n: number) => String(n).padStart(2, "0");
      return (
        <Popover>
          <PopoverTrigger asChild>
            <Button type="button" variant="outline" aria-label={label} className="h-8 w-full min-w-0 justify-start gap-1 px-1.5 text-xs font-normal">
              <CalendarIcon className="hidden h-3 w-3 shrink-0 text-muted-foreground 2xl:block" />
              <span className={`truncate ${v[field] ? "" : "text-muted-foreground"}`}>{v[field] || "วว/ดด/ปปปป"}</span>
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-auto p-0" align="start">
            <Calendar mode="single" selected={selected} defaultMonth={selected ?? new Date()} initialFocus
              onSelect={(dt) => saveGap(row.sortKey, field, dt ? `${pad(dt.getDate())}/${pad(dt.getMonth() + 1)}/${dt.getFullYear() + 543}` : "")} />
          </PopoverContent>
        </Popover>
      );
    };
    return {
      receivedDate: date("receivedDate", "วันที่รับตัวอย่าง"),
      sampleName: combo("sampleName", "ชื่อสามัญ", gapOptions.sampleName),
      receivedTime: text("receivedTime", "00:00", "เวลา"),
      productionDate: date("productionDate", "วันที่ผลิต/วันที่นำเข้า"),
      batchNo: text("batchNo", "Batch", "Batch No."),
      aiMain: text("aiMain", "หลัก", "%AI หลัก"),
      aiSub: text("aiSub", "รอง", "%AI รอง"),
      density: text("density", "Density", "Density (T30 °C)"),
      slipNo: text("slipNo", "เลขที่ใบนำส่ง"),
      analyzedDate: date("analyzedDate", "วันที่วิเคราะห์"),
      analyst: combo("analyst", "ผู้วิเคราะห์", gapOptions.analyst),
      note: <div className="space-y-1">{text("note", "หมายเหตุ")}{combo("manufacturer", "ผู้ผลิต", gapOptions.manufacturer)}{combo("seller", "ผู้ขาย", gapOptions.seller)}</div>,
    };
  };

  const busy = loading || !parameters || !results;
  const colCount = COL_WIDTHS.length + 1;
  // แถวว่างที่บันทึกแล้วแสดงเป็นข้อความปกติ; ดับเบิลคลิกเพื่อเปิดช่องแก้ทั้งแถว
  const gapOpen = (row: SummaryRow) => !!drafts[row.sortKey] || !Object.values(gapValues?.get(row.sortKey) ?? {}).some(Boolean);

  // แถวจริง: ดับเบิลคลิกช่องเพื่อแก้ แล้วกดบันทึกท้ายแถว; เลขที่ตัวอย่างคลิกเพื่อเปิดผล Lab
  const startEdit = (row: SummaryRow, k: CellKey) => setDrafts((d) => ({
    ...d, [row.sortKey]: { ...d[row.sortKey], [k]: d[row.sortKey]?.[k] ?? (k === "aiSub" ? row.aiSub.join(" ") : row[k]) },
  }));
  const draftEditors = (row: SummaryRow): Partial<Record<CellKey, ReactNode>> => {
    const d = drafts[row.sortKey] ?? {};
    const out: Partial<Record<CellKey, ReactNode>> = {
      sampleNo: <button type="button" className="text-primary hover:underline" onClick={() => navigate(`/lab-results/${row.petitionId}`)}>{row.sampleNo}</button>,
    };
    for (const k of Object.keys(d) as CellKey[]) {
      out[k] = <Input autoFocus value={d[k]} aria-label={k} className="h-8 w-full min-w-0 px-1.5 text-xs"
        onChange={(e) => setDraft(row.sortKey, k, e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter") saveDraft(row.sortKey); if (e.key === "Escape") dropDraft(row.sortKey); }} />;
    }
    return out;
  };
  const th = "border-b border-border bg-muted px-1.5 py-2 text-center text-xs text-muted-foreground";

  return (
    <AppLayout>
      <div className="space-y-4">
        <PageHeader title="สรุปผลการวิเคราะห์" description="ตัวอย่างที่หัวหน้า Lab ออกผลแล้ว เรียงตามเลขที่ตัวอย่าง"
          actions={<Button onClick={() => setPrintOpen(true)} disabled={busy || rows.length === 0}><Printer className="h-4 w-4" />พิมพ์</Button>}
        />
        <div className="overflow-x-auto rounded-lg border bg-card text-card-foreground shadow-sm">
          <table className="w-full table-fixed text-xs">
            <colgroup>{COL_WIDTHS.map((w, j) => <col key={j} style={{ width: `${(w / COL_TOTAL) * 94}%` }} />)}<col style={{ width: "6%" }} /></colgroup>
            <SummaryTableHead className={th}><th rowSpan={2} scope="col" className={th}><span className="sr-only">บันทึก</span></th></SummaryTableHead>
            <tbody className="divide-y divide-border">
              {busy && <tr><td colSpan={colCount} className="px-3 py-6 text-center text-muted-foreground">กำลังโหลด…</td></tr>}
              {!busy && rows.length === 0 && <tr><td colSpan={colCount} className="px-3 py-6 text-center text-muted-foreground">ยังไม่มีตัวอย่างที่หัวหน้า Lab ออกผล</td></tr>}
              {!busy && rows.map((row) => (
                <tr key={row.key} className="align-top hover:bg-accent">
                  <SummaryCells row={row} className="break-words px-1.5 py-2" center="whitespace-nowrap text-center"
                    edit={row.petitionId ? draftEditors(row) : gapOpen(row) ? gapEditors(row) : undefined}
                    onEdit={row.petitionId ? (k) => startEdit(row, k) : gapOpen(row) ? undefined : () => setDrafts((d) => ({ ...d, [row.sortKey]: {} }))} />
                  <td className="px-1 py-1.5 text-center">
                    {(drafts[row.sortKey] || (!row.petitionId && gapOpen(row))) &&
                      <Button type="button" size="sm" className="h-8 px-1.5 text-xs" disabled={!drafts[row.sortKey]} onClick={() => saveDraft(row.sortKey)}>บันทึก</Button>}
                  </td>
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


