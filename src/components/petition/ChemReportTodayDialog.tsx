import { useEffect, useMemo, useState } from 'react';
import { CalendarIcon, Eraser, Loader2, Pencil, Printer, Save } from 'lucide-react';
import { format } from 'date-fns';
import { th } from 'date-fns/locale';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import PrintPreviewDialog from '@/components/lis/PrintPreviewDialog';
import ChemAnalysisReportTemplate, { CHEM_ANALYSIS_REPORT_CSS } from '@/components/petition/ChemAnalysisReportTemplate';
import { api, type ParameterItem } from '@/lib/api';
import { fetchLabRequestsByPetition, usePetitionList } from '@/hooks/usePetition';
import { buildLabResultReportPages } from '@/lib/labResultReport';
import { buddhistDate, labReceiptForItem, labRunNoForItem } from '@/lib/labReport';
import { buildChemAnalysisSheets, CHEM_REPORT_SAMPLES_PER_SHEET, type ChemReportSheet } from '@/lib/chemAnalysisReport';
import { itemRequiresSide } from '@/lib/itemApprovals';
import { formatLabSampleNo, sampleLabelGroupKey } from '@/lib/petitionSampler';
import { labReceivedAt } from '@/lib/receiveStatus';
import { bangkokDayKey, petitionSendDayKey, toDayKey } from '@/lib/petitionQueueVisibility';
import type { Petition, PetitionItem } from '@/types/petition.types';

import { displayDrugName } from '@/lib/drugDisplayName';
const itemKey = (petition: Petition, seq: number) => petition._id + ':' + seq;
// ยาตัวเดียวกัน % เดียวกัน = ชื่อยาตรงกันทุกตัวอักษร (ไม่สนช่องว่างซ้ำ/ตัวพิมพ์)
const drugKey = (item: PetitionItem) => (item.commonName || item.sampleName || '').trim().replace(/\s+/g, ' ').toUpperCase();
const joinUnique = (values: Array<string | undefined>) => [...new Set(values.flatMap((v) => (v ?? '').split(', ')).filter(Boolean))].join(', ');
// คนเดียวกันอาจมาเป็นชื่ออังกฤษล้วนในคำร้องหนึ่ง ชื่อไทยในอีกคำร้อง — มีชื่อไทยเมื่อไรใช้เฉพาะชื่อไทย
const recipientNames = (values: string[]) => {
  const names = joinUnique(values).split(', ').filter(Boolean);
  const thai = names.filter((name) => /[\u0E00-\u0E7F]/.test(name));
  return (thai.length ? thai : names).join(', ');
};
// "ผลิต 02" กับ "ผลิต 2" คือหน่วยงานเดียวกัน — เทียบโดยตัดเลข 0 นำหน้า
const sameDept = (values: string[]) => [...new Map(values.filter(Boolean).map((v) => [v.replace(/\b0+(\d)/g, '$1').replace(/\s+/g, ''), v.replace(/\b0+(\d)/g, '$1')])).values()].join(', ');
// ponytail: แทน Map.groupBy (ต้อง lib ES2024) เปลี่ยนเป็น Map.groupBy เมื่อ tsconfig อัปเป็น ES2024
function groupBy<T>(list: T[], keyOf: (value: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  list.forEach((value) => groups.set(keyOf(value), [...(groups.get(keyOf(value)) ?? []), value]));
  return groups;
}

/** รวมใบละ 1 ตัวอย่าง (อาจมาจากหลายคำร้อง) เป็นใบละไม่เกิน CHEM_REPORT_SAMPLES_PER_SHEET ตัวอย่าง */
// eslint-disable-next-line react-refresh/only-export-components -- export เพื่อทดสอบว่าพรีวิว Today ไม่จับคู่วันกับเวลาคนละ scan
export function mergeSheets(single: ChemReportSheet[]): ChemReportSheet[] {
  const merged: ChemReportSheet[] = [];
  for (let start = 0; start < single.length; start += CHEM_REPORT_SAMPLES_PER_SHEET) {
    const chunk = single.slice(start, start + CHEM_REPORT_SAMPLES_PER_SHEET);
    const [first] = chunk;
    const join = (get: (sheet: ChemReportSheet) => string | undefined) => joinUnique(chunk.map(get));
    // วันที่และเวลาต้องมาจาก Scanner V เหตุการณ์เดียวกันที่เก่าสุดในแผ่น
    const earliestSent = chunk.filter((s) => s.customer.sentAt).sort((a, b) => String(a.customer.sentAt).localeCompare(String(b.customer.sentAt)))[0] ?? first;
    merged.push({
      runNo: join((s) => s.runNo),
      customer: {
        recipientName: recipientNames(chunk.map((s) => s.customer.recipientName)),
        department: sameDept(chunk.map((s) => s.customer.department)),
        sampleName: first.customer.sampleName,
        sampleCount: String(chunk.length),
        submissionNo: join((s) => s.customer.submissionNo),
        sentAt: earliestSent.customer.sentAt,
        sentDate: earliestSent.customer.sentDate,
        sentTime: earliestSent.customer.sentTime,
        importDate: join((s) => s.customer.importDate),
        batchNo: join((s) => s.customer.batchNo),
        testRound: join((s) => s.customer.testRound),
        importedFrom: join((s) => s.customer.importedFrom),
      },
      lab: {
        sampleNo: join((s) => s.lab.sampleNo),
        reportDate: first.lab.reportDate,
        samples: chunk.flatMap((s) => s.lab.samples),
        criteria: join((s) => s.lab.criteria),
        analystName: join((s) => s.lab.analystName),
        labHeadName: join((s) => s.lab.labHeadName),
      },
      qc: {
        remark: joinUnique(chunk.map((s) => s.qc.remark)).replace(/, /g, ' / '),
        qcHeadName: join((s) => s.qc.qcHeadName),
      },
    });
  }
  return merged;
}

// ตัวอย่างของวันนี้ = วันที่ส่งเป็นวันนี้ (ยังไม่มีเลขตัวอย่างก็ได้) หรือใส่เลขตัวอย่างวันนี้
// ponytail: รายการเก่าที่ยังไม่มี sampleIdAt ใช้เวลารับป้าย Lab/เวลารับของคำร้องแทน
function numberedOn(petition: Petition, item: PetitionItem, dayKey: string): boolean {
  if ((toDayKey(item.labelSampledDate) ?? petitionSendDayKey(petition)) === dayKey) return true;
  if (!item.sampleId) return false;
  const receipt = petition.labelReceipts?.find((r) => r.side === 'lab' && r.key === sampleLabelGroupKey(item));
  const at = item.sampleIdAt || receipt?.receivedAt || labReceivedAt(petition);
  return Boolean(at) && bangkokDayKey(new Date(at as string)) === dayKey;
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  petitions: Petition[];
  parameters: ParameterItem[];
  groupMembership: Map<string, string[]>;
  todayKey: string;
  adminOnly?: boolean;
  /** เปิดจากหน้ารายละเอียดคำร้องเดียว: แสดงเฉพาะ petitions ที่ส่งมา ไม่ดึง 100 ใบล่าสุด และไม่ตัดด้วยวันนี้ */
  singlePetitionOnly?: boolean;
  /** จำกัดเฉพาะรายการ (seq) ที่ส่งมา — ไม่ส่ง = ทุกรายการของคำร้อง */
  itemSeqs?: number[];
  /** ข้ามขั้นเลือกยา: สร้างใบตัวอย่างทันทีเมื่อเปิด (ใช้กับรายการที่เปิดอยู่) */
  skipSelection?: boolean;
}

/** พิมพ์ใบรายงานผลการวิเคราะห์ (F-CHM-01-01) ของตัวอย่างที่เข้าวันนี้ ไม่ต้องรอผลอนุมัติ — ช่องที่ยังไม่มีผลเว้นว่าง */
export default function ChemReportTodayDialog({ open, onOpenChange, petitions, parameters, groupMembership, todayKey, adminOnly, singlePetitionOnly, itemSeqs, skipSelection }: Props) {
  // คำร้องที่ไปสถานะอื่นแล้ว (รออนุมัติ/อนุมัติแล้ว) ไม่อยู่ในคิว assign — ดึงล่าสุดทุกสถานะเพิ่ม
  // ponytail: 100 ใบล่าสุดตามวันที่สร้าง พอสำหรับงานต่อวัน ถ้าเกินให้เพิ่ม filter วันที่ใส่เลขตัวอย่างฝั่ง server
  // โหมดคำร้องเดียว: petitions ที่ส่งมาครบแล้ว ไม่ต้องดึงเพิ่ม
  const { data: recentData, loading: recentLoading } = usePetitionList({ page: 1, limit: 100, adminOnly }, { enabled: !singlePetitionOnly });
  // วันออกรายงาน: ค่าเริ่มต้นวันนี้ เลือกย้อนหลังได้ — ใช้ทั้งกรองตัวอย่างของวันนั้นและเป็นวันที่รายงานของใบที่ยังไม่อนุมัติ
  // ponytail: ย้อนหลังได้เฉพาะคำร้องใน 100 ใบล่าสุด ถ้าย้อนไกลกว่านั้นให้เพิ่ม filter วันที่ฝั่ง server
  const [dayKey, setDayKey] = useState(todayKey);
  const [dayOpen, setDayOpen] = useState(false);
  const dayDate = new Date(`${dayKey}T12:00:00+07:00`);
  // คำร้องที่แก้เลขลำดับแล้ว (ค่าจาก server) ทับข้อมูลเดิม
  const [saved, setSaved] = useState<Petition[]>([]);
  // รายการจากหลายสถานะอาจซ้ำกัน — กันซ้ำด้วย _id
  const rows = useMemo(() => [...new Map([...(singlePetitionOnly ? [] : recentData?.items ?? []), ...petitions, ...saved].map((petition) => [petition._id, petition])).values()]
    // โหมดคำร้องเดียว: แสดงทุกยาที่ต้องตรวจฝั่ง lab ของคำร้องนั้น ไม่ตัดด้วยเงื่อนไข "วันนี้"
    .map((petition) => ({ petition, items: (petition.items ?? []).filter((item) => itemRequiresSide(petition, item, 'lab') && (singlePetitionOnly || numberedOn(petition, item, dayKey)) && (!itemSeqs || itemSeqs.includes(item.seq))) }))
    // P เดียวกันแต่คนละป้าย L ที่ Lab รับแยก = คนละการ์ด คนละเลขลำดับ
    .flatMap(({ petition, items }) => [...groupBy(items, (item) => labReceiptForItem(petition, item)?.key ?? '')]
      .map(([labelKey, groupItems]) => ({ petition, labelKey, items: groupItems, runNo: labRunNoForItem(petition, groupItems[0]) })))
    // เรียงตามเลขรันมุมขวาบน (01, 02, ...) — ยังไม่มีเลขไว้ท้ายสุด
    .sort((a, b) => (Number(a.runNo) || Infinity) - (Number(b.runNo) || Infinity)), [petitions, saved, recentData?.items, dayKey, singlePetitionOnly, itemSeqs]);
  const [unchecked, setUnchecked] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<{ cardKey: string; value: string } | null>(null);
  const [savingRunNo, setSavingRunNo] = useState(false);
  const [loading, setLoading] = useState(false);
  const [sheets, setSheets] = useState<ChemReportSheet[] | null>(null);

  // บันทึกเลขลำดับที่พิมพ์เอง — จำไว้ในคำร้องเพื่อใช้ออกใบรายงาน/COA ครั้งต่อไป
  async function saveRunNo(petition: Petition, labelKey: string, value: string) {
    const runNo = value.trim();
    if (!/^\d{1,3}$/.test(runNo) || Number(runNo) < 1) { toast.error('เลขลำดับต้องเป็นตัวเลข 1-999'); return; }
    setSavingRunNo(true);
    try {
      const doc = (await api.patch<Petition>(`/petitions/${petition._id}/lab-run-no`, { runNo, ...(labelKey ? { key: labelKey } : {}) })).data.data;
      setSaved((prev) => [...prev.filter((p) => p._id !== doc._id), doc]);
      setEditing(null);
      toast.success('บันทึกเลขลำดับแล้ว');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'บันทึกเลขลำดับไม่สำเร็จ');
    } finally {
      setSavingRunNo(false);
    }
  }

  const selectedCount = rows.reduce((sum, row) => sum + row.items.filter((item) => !unchecked.has(itemKey(row.petition, item.seq))).length, 0);
  function clearAll() {
    setUnchecked(new Set(rows.flatMap((row) => row.items.map((item) => itemKey(row.petition, item.seq)))));
  }

  function toggle(key: string) {
    setUnchecked((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  }

  async function preview(): Promise<boolean> {
    setLoading(true);
    try {
      // การ์ดแยกตามป้าย L แต่ข้อมูลรายงานสร้างทีละคำร้อง
      const byPetition = [...groupBy(rows, (row) => row.petition._id).values()].map((group) => ({ petition: group[0].petition, items: group.flatMap((row) => row.items) }));
      const built = await Promise.all(byPetition.map(async ({ petition, items }) => {
        const keep = (petition.items ?? []).map((item) => items.includes(item) && !unchecked.has(itemKey(petition, item.seq)));
        if (!keep.some(Boolean)) return [];
        const [labRequests, qcResults] = await Promise.all([fetchLabRequestsByPetition(petition._id), api.getQCResults(petition._id)]);
        const pages = buildLabResultReportPages({ petition, labRequests, parameters, qcResults, groupMembership });
        // สร้างทีละตัวอย่าง แล้วค่อยรวมข้ามคำร้อง เฉพาะยาเดียวกัน % เดียวกัน
        return (petition.items ?? []).flatMap((item, index) => keep[index]
          ? buildChemAnalysisSheets({ ...petition, items: [item] }, [pages[index]], qcResults).map((sheet) => ({ key: drugKey(item), sheet }))
          : []);
      }));
      const byDrug = new Map<string, ChemReportSheet[]>();
      built.flat().forEach(({ key, sheet }) => byDrug.set(key, [...(byDrug.get(key) ?? []), sheet]));
      // ยังไม่อนุมัติจึงยังไม่มีวันที่รายงาน — ใช้วันออกรายงานที่เลือก (เที่ยงวันเวลาไทย กันวันเลื่อน)
      const today = buddhistDate(dayDate.toISOString());
      // เรียงตามเลขที่ตัวอย่างน้อยไปมาก (3715/69 ก่อน 3717/69) ยังไม่มีเลขไว้ท้าย แล้วค่อยเรียงตาม Batch
      const sortKey = (s: ChemReportSheet) => `${s.lab.samples[0]?.sampleNo || '\uffff'} ${s.lab.samples[0]?.batchNo ?? ''}`;
      const bySampleNo = (a: ChemReportSheet, b: ChemReportSheet) => sortKey(a).localeCompare(sortKey(b), undefined, { numeric: true });
      setSheets([...byDrug.values()].flatMap((group) => mergeSheets([...group].sort(bySampleNo))).map((sheet) => sheet.lab.reportDate ? sheet : { ...sheet, lab: { ...sheet.lab, reportDate: today } }));
      return true;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'โหลดข้อมูลใบรายงานไม่สำเร็จ');
      return false;
    } finally {
      setLoading(false);
    }
  }

  // ข้ามขั้นเลือกยา: สร้างใบทันที ถ้าสร้างไม่สำเร็จให้ปิด dialog (แจ้ง error แล้วใน preview)
  useEffect(() => {
    if (!open || !skipSelection || sheets || loading) return;
    void preview().then((ok) => { if (!ok) onOpenChange(false); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, skipSelection]);

  return (
    <>
      {skipSelection && !sheets && loading && open && (
        <p role="status" className="fixed bottom-4 right-4 z-50 flex items-center gap-2 rounded-md bg-card px-3 py-2 text-sm shadow"><Loader2 className="h-4 w-4 animate-spin" />กำลังสร้างใบรายงาน...</p>
      )}
      <Dialog open={open && !sheets && !skipSelection} onOpenChange={onOpenChange}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>ใบรายงานผลการวิเคราะห์</DialogTitle>
            <DialogDescription>
              {singlePetitionOnly
                ? 'เลือกยาของคำร้องนี้เพื่อพิมพ์ F-CHM-01-01 ช่องที่ยังไม่มีผลจะเว้นว่าง'
                : 'เลือกยาที่ใส่เลขตัวอย่างในวันที่เลือกเพื่อพิมพ์ F-CHM-01-01 ช่องที่ยังไม่มีผลจะเว้นว่าง'}
            </DialogDescription>
          </DialogHeader>
          {/* ใช้ปฏิทินแทน input date เพื่อแสดงเดือนเป็นชื่อย่อไทย (ธ.ค.) ไม่สับสนวัน/เดือน */}
          <Popover open={dayOpen} onOpenChange={setDayOpen}>
            <PopoverTrigger asChild>
              <Button type="button" variant="outline" aria-label="วันออกรายงาน" className="w-fit justify-start gap-2 font-normal">
                <CalendarIcon className="h-4 w-4 text-muted-foreground" />
                <span className="text-muted-foreground">วันออกรายงาน:</span>
                {dayDate.toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric' })}
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-auto p-0" align="start">
              <Calendar
                mode="single"
                locale={th}
                selected={dayDate}
                defaultMonth={dayDate}
                disabled={{ after: new Date(`${todayKey}T12:00:00+07:00`) }}
                onSelect={(date) => { if (date) setDayKey(format(date, 'yyyy-MM-dd')); setDayOpen(false); }}
                initialFocus
              />
            </PopoverContent>
          </Popover>
          {rows.length === 0 && recentLoading ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />กำลังโหลด...</p>
          ) : rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">{singlePetitionOnly ? 'คำร้องนี้ยังไม่มีรายการที่ต้องตรวจฝั่ง Lab' : 'วันที่เลือกยังไม่มีตัวอย่างที่ใส่เลขตัวอย่าง'}</p>
          ) : (
            <div className="space-y-3">
              {rows.map(({ petition, labelKey, items, runNo }) => {
                const cardKey = petition._id + labelKey;
                const isEditing = editing?.cardKey === cardKey;
                return (
                <div key={cardKey} className="rounded-lg border bg-card p-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-foreground">{petition.petitionNo}</p>
                    <div className="flex items-center gap-1 text-xs text-muted-foreground">
                      ลำดับ
                      {isEditing ? (
                        <>
                          <Input
                            autoFocus
                            onFocus={(e) => e.currentTarget.select()}
                            aria-label={`ลำดับ ${petition.petitionNo}`}
                            inputMode="numeric"
                            maxLength={3}
                            className="h-7 w-14 text-center text-sm"
                            value={editing.value}
                            onChange={(e) => setEditing({ cardKey, value: e.target.value.replace(/\D/g, '') })}
                            onKeyDown={(e) => { if (e.key === 'Enter') void saveRunNo(petition, labelKey, editing.value); if (e.key === 'Escape') setEditing(null); }}
                          />
                          <Button type="button" variant="ghost" size="icon" className="h-7 w-7" aria-label="บันทึกเลขลำดับ" disabled={savingRunNo} onClick={() => void saveRunNo(petition, labelKey, editing.value)}>
                            {savingRunNo ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                          </Button>
                        </>
                      ) : (
                        <>
                          <span className="font-semibold text-foreground">{runNo || '-'}</span>
                          <Button type="button" variant="ghost" size="icon" className="h-7 w-7" aria-label="แก้เลขลำดับ" onClick={() => setEditing({ cardKey, value: runNo ?? '' })}>
                            <Pencil className="h-4 w-4" />
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="mt-2 space-y-2">
                    {items.map((item) => {
                      const key = itemKey(petition, item.seq);
                      return (
                        <label key={key} className="flex cursor-pointer items-start gap-2 text-sm">
                          <Checkbox className="mt-0.5" checked={!unchecked.has(key)} onCheckedChange={() => toggle(key)} />
                          <span className="min-w-0">
                            <span className="font-medium text-foreground">{displayDrugName(item.commonName || item.sampleName || '-')}</span>
                            <span className="block text-xs text-muted-foreground">
                              เลขที่ {formatLabSampleNo(petition, item.sampleId)} · Batch {item.batchNo || '-'}
                            </span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
                );
              })}
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="outline" className="mr-auto gap-2 border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive" disabled={!selectedCount} onClick={clearAll}>
              <Eraser className="h-4 w-4" />
              ล้างการเลือกทั้งหมด
            </Button>
            <Button variant="outline" onClick={() => onOpenChange(false)}>ยกเลิก</Button>
            <Button className="gap-2" disabled={!selectedCount || loading} onClick={preview}>
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Printer className="h-4 w-4" />}
              ดูตัวอย่างก่อนพิมพ์ ({selectedCount})
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      {sheets && (
        <PrintPreviewDialog
          open
          onOpenChange={(next) => { if (!next) { setSheets(null); onOpenChange(false); } }}
          docType="coa"
          title="ใบรายงานผลการวิเคราะห์"
          css={CHEM_ANALYSIS_REPORT_CSS}
        >
          <ChemAnalysisReportTemplate sheets={sheets} />
        </PrintPreviewDialog>
      )}
    </>
  );
}
