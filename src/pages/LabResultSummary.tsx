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
import { IMPORTED_DRUG_SUPPLIERS, suppliersFor } from "@/lib/importedDrugSuppliers";
import { normalizeKey, splitMasterCommonName } from "@/lib/commonNameOverride";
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

// พื้นที่ในหน้า A4 แนวนอน (px ที่ 96dpi): สูง 210mm − padding บน 10mm − ล่าง 7mm (ต้องตรงกับ .lrs-page)
const PAGE_INNER_PX = ((210 - 17) * 96) / 25.4;

/** แบ่ง index แถวเป็นหน้าตามความสูงจริง ใส่ให้เต็มที่สุดโดยไม่เกิน budget; แถวที่สูงเกินหน้าได้หน้าเดียวของมันเอง */
export function packRows(heights: number[], budget: number): number[][] {
  const pages: number[][] = [[]];
  let used = 0;
  heights.forEach((h, i) => {
    if (used + h > budget && pages.at(-1)!.length) { pages.push([]); used = 0; }
    pages.at(-1)!.push(i);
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
.lrs,.lrs *{font-family:${A4_PRINT_FONT_FAMILY};font-size:10pt!important;line-height:1.15;}
.lrs .lrs-title{font-size:${A4_PRINT_FONT_SIZE}!important;}
.lrs sub,.lrs sup{font-size:8pt!important;}
.lrs-page{width:297mm;height:210mm;padding:10mm 10mm 7mm;overflow:hidden;display:flex;flex-direction:column;box-sizing:border-box;break-after:page;page-break-after:always;}
.lrs-page:last-child{break-after:auto;page-break-after:auto;}
.lrs-head{position:relative;display:flex;align-items:center;margin-bottom:6px;}
.lrs-head img{height:44px;}
.lrs-title{position:absolute;left:0;right:0;text-align:center;font-weight:${A4_PRINT_HEADING_FONT_WEIGHT}!important;}
.lrs table{border-collapse:collapse;width:100%;table-layout:fixed;}
.lrs th,.lrs td{border:1px solid #000;padding:2px 4px;vertical-align:middle;word-break:break-word;}
.lrs th{text-align:center;vertical-align:middle;font-weight:${A4_PRINT_HEADING_FONT_WEIGHT}!important;}
.lrs td.c{text-align:center;}
.lrs td.nw{white-space:nowrap;}
.lrs-foot{padding-top:4mm;display:flex;justify-content:space-between;}
.lrs-page.lrs-measure{height:auto;}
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
        <th rowSpan={2} scope="col" className={className}>Density <span className="whitespace-nowrap" style={{ whiteSpace: "nowrap" }}>(T<sub>30&nbsp;°C</sub>)</span><br />g/cm<sup>3</sup></th>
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
  // รอบแรกวางทุกแถวในหน้าเดียว (ไม่จำกัดความสูง) เพื่อวัดความสูงจริงของแต่ละแถว แล้วค่อยแบ่งหน้า; วัดใหม่เมื่อข้อมูลหรือฟอนต์เปลี่ยน
  const ref = useRef<HTMLDivElement>(null);
  const [fontTick, setFontTick] = useState(0);
  const [fit, setFit] = useState<{ rows: SummaryRow[]; tick: number; pages: SummaryRow[][] } | null>(null);
  useEffect(() => { void document.fonts?.ready.then(() => setFontTick(1)); }, []);
  const measuring = !fit || fit.rows !== rows || fit.tick !== fontTick;
  useLayoutEffect(() => {
    if (!measuring) return;
    const page = ref.current?.querySelector<HTMLElement>(".lrs-page");
    if (!page) return;
    const h = (sel: string) => page.querySelector<HTMLElement>(sel)?.offsetHeight ?? 0;
    const fixed = h(".lrs-head") + 6 + h("thead") + h(".lrs-foot") + 4; // 6 = margin ใต้หัว, 4 = กันเศษเส้นขอบ
    const heights = Array.from(page.querySelectorAll<HTMLElement>("tbody tr"), (tr) => tr.offsetHeight);
    setFit({ rows, tick: fontTick, pages: packRows(heights, PAGE_INNER_PX - fixed).map((g) => g.map((i) => rows[i])) });
  });
  const pages = measuring ? [rows] : fit.pages;
  return (
    <div ref={ref} className="lrs bg-white text-black">
      {pages.map((chunk, i) => (
        <section key={i} className={measuring ? "lrs-page lrs-measure" : "lrs-page"}>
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
    // รับทีละป้าย L ใช้เวลาของป้าย; รับทั้งคำร้องแบบเดิมไม่มีบันทึกรายป้าย ใช้เวลารับระดับคำร้อง (เหมือนวันที่ในใบรายงาน)
    const receivedAt = petition.labelReceipts?.some((r) => r.side === "lab" && r.receivedAt)
      ? labReceiptForItem(petition, item)?.receivedAt
      : petition.labReceivedAt || petition.receivedAt || petition.sampleSentAt;
    return [{
      key: `${petition._id}-${item.seq}`,
      petitionId: petition._id,
      sortKey: (petition.sampleLabelNumbers?.year ?? 0) * 1e6 + (Number(item.sampleId) || 0),
      sampleNo: formatLabSampleNo(petition, item.sampleId),
      receivedDate: buddhistDate(receivedAt ?? undefined) || page?.sample.receivedDate || "-",
      receivedTime: receiptTime(receivedAt ?? undefined),
      sampleName: displayDrugName(item.sampleName || item.commonName || "-"),
      productionDate: buddhistDate(item.productionDate ?? undefined) || "-",
      batchNo: dash(item.batchNo),
      aiMain: aiRows[0] ? aiLabel(aiRows[0]) : "-",
      aiSub: aiRows.length > 1 ? aiRows.slice(1).map(aiLabel) : ["-"],
      density: dash(density?.replace(/\s*g\s*\/\s*(cm|ml).*$/i, "")), // หน่วยอยู่ที่หัวคอลัมน์แล้ว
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
const DRAFTS_KEY = "lis:lab-summary-drafts";
const uniqSorted = (values: (string | undefined)[]) =>
  [...new Set(values.map((v) => v?.trim() ?? "").filter((v) => v && v !== "-"))].sort((a, b) => a.localeCompare(b, "th", { numeric: true }));
const gapSampleNo = (sortKey: number) => `${sortKey % 1e6}/${String(Math.floor(sortKey / 1e6)).slice(-2)}`;
// สารที่มีในไฟล์: แสดงเฉพาะผู้ผลิต/ผู้ขายของสารนั้น (ยังพิมพ์ค่าอื่นเองได้); ไม่มีในไฟล์: แสดงทั้งหมด
const matchedOr = (matched: string[], all: string[]) => (matched.length ? matched : all);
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
      // รายชื่อเดียวกับแท็บ "ชื่อสามัญ" หน้า Master Items (แยกสูตรผสม, ไม่ซ้ำแบบไม่สนตัวพิมพ์/ช่องว่าง)
      const byKey = new Map<string, string>();
      buildPetitionMasterItemOptions(normalizeMasterItemPayload(res.data.data))
        .flatMap((o) => splitMasterCommonName(o.commonName))
        .forEach((n) => { if (!byKey.has(normalizeKey(n))) byKey.set(normalizeKey(n), n); });
      return [...byKey.values()].sort((a, b) => a.localeCompare(b, "th"));
    },
  });
  const { data: gapValues } = useQuery({
    queryKey: ["lab-summary-gaps"],
    queryFn: async () => new Map(((await api.get<{ sortKey: number; values: GapValues }[]>("/lab-summary-gaps")).data.data ?? []).map((g) => [g.sortKey, g.values ?? {}])),
  });
  // ค่าที่กำลังกรอก (ยังไม่กดบันทึก) เก็บใน localStorage กันรีเฟรชแล้วหาย
  // ponytail: เก็บเฉพาะเครื่อง/เบราว์เซอร์นี้; ต้องการเห็นข้ามเครื่องค่อยบันทึก draft ขึ้น server
  const [drafts, setDrafts] = useState<Record<number, GapValues>>(() => {
    try { return JSON.parse(localStorage.getItem(DRAFTS_KEY) ?? "{}") ?? {}; } catch { return {}; }
  });
  useEffect(() => { localStorage.setItem(DRAFTS_KEY, JSON.stringify(drafts)); }, [drafts]);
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
      manufacturer: uniqSorted([...IMPORTED_DRUG_SUPPLIERS.map(([, , m]) => m), ...items.map(({ p, item }) => labelManufacturerName(p, item))]),
      seller: uniqSorted([...IMPORTED_DRUG_SUPPLIERS.map(([, s]) => s), ...items.map(({ item }) => item.labelSeller)]),
    } satisfies Partial<Record<GapField, string[]>>;
  }, [rows, petitions, commonNames]);

  const gapEditors = (row: SummaryRow): Partial<Record<CellKey, ReactNode>> => {
    // แถวว่าง: แก้ค่าเข้า draft แล้วกดบันทึกท้ายแถว (เหมือนแถวจริง)
    const v: GapValues = { ...gapValues?.get(row.sortKey), ...drafts[row.sortKey] };
    const matched = suppliersFor(v.sampleName);
    const saveGap = (_: number, field: GapField, value: string) => {
      if (field !== "sampleName") return setDraft(row.sortKey, field, value);
      // เลือกชื่อสามัญแล้วเติมผู้ผลิต/ผู้ขายจากไฟล์ให้เลย ถ้าช่องยังว่างและมีค่าเดียว
      const hit = suppliersFor(value);
      setDrafts((all) => {
        const cur = { ...gapValues?.get(row.sortKey), ...all[row.sortKey] };
        const prev = suppliersFor(cur.sampleName);
        // เติมค่าแรกที่ตรงกับสารใหม่ ถ้าช่องว่างหรือยังเป็นค่าที่เติมจากสารเดิม (ไม่ทับค่าที่พิมพ์เอง)
        const fill = (f: "manufacturer" | "seller") => (!cur[f] || prev[f].includes(cur[f]!) ? { [f]: hit[f][0] ?? "" } : {});
        return { ...all, [row.sortKey]: { ...all[row.sortKey], sampleName: value, ...fill("manufacturer"), ...fill("seller") } };
      });
    };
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
      note: <div className="space-y-1">{text("note", "หมายเหตุ")}{combo("manufacturer", "ผู้ผลิต", matchedOr(matched.manufacturer, gapOptions.manufacturer))}{combo("seller", "ผู้ขาย", matchedOr(matched.seller, gapOptions.seller))}</div>,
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


