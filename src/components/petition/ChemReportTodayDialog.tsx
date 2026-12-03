import { useMemo, useState } from 'react';
import { Loader2, Printer } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import PrintPreviewDialog from '@/components/lis/PrintPreviewDialog';
import ChemAnalysisReportTemplate, { CHEM_ANALYSIS_REPORT_CSS } from '@/components/petition/ChemAnalysisReportTemplate';
import { api, type ParameterItem } from '@/lib/api';
import { fetchLabRequestsByPetition, usePetitionList } from '@/hooks/usePetition';
import { buildLabResultReportPages } from '@/lib/labResultReport';
import { buddhistDate } from '@/lib/labReport';
import { buildChemAnalysisSheets, type ChemReportSheet } from '@/lib/chemAnalysisReport';
import { itemRequiresSide } from '@/lib/itemApprovals';
import { formatLabSampleNo, sampleLabelGroupKey } from '@/lib/petitionSampler';
import { labReceivedAt } from '@/lib/receiveStatus';
import { bangkokDayKey, petitionSendDayKey, toDayKey } from '@/lib/petitionQueueVisibility';
import type { Petition, PetitionItem } from '@/types/petition.types';

const itemKey = (petition: Petition, seq: number) => petition._id + ':' + seq;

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
}

/** พิมพ์ใบรายงานผลการวิเคราะห์ (F-CHM-01-01) ของตัวอย่างที่เข้าวันนี้ ไม่ต้องรอผลอนุมัติ — ช่องที่ยังไม่มีผลเว้นว่าง */
export default function ChemReportTodayDialog({ open, onOpenChange, petitions, parameters, groupMembership, todayKey, adminOnly }: Props) {
  // คำร้องที่ไปสถานะอื่นแล้ว (รออนุมัติ/อนุมัติแล้ว) ไม่อยู่ในคิว assign — ดึงล่าสุดทุกสถานะเพิ่ม
  // ponytail: 100 ใบล่าสุดตามวันที่สร้าง พอสำหรับงานต่อวัน ถ้าเกินให้เพิ่ม filter วันที่ใส่เลขตัวอย่างฝั่ง server
  const { data: recentData, loading: recentLoading } = usePetitionList({ page: 1, limit: 100, adminOnly });
  // รายการจากหลายสถานะอาจซ้ำกัน — กันซ้ำด้วย _id
  const rows = useMemo(() => [...new Map([...(recentData?.items ?? []), ...petitions].map((petition) => [petition._id, petition])).values()]
    .map((petition) => ({ petition, items: (petition.items ?? []).filter((item) => itemRequiresSide(petition, item, 'lab') && numberedOn(petition, item, todayKey)) }))
    .filter((row) => row.items.length > 0), [petitions, recentData?.items, todayKey]);
  const [unchecked, setUnchecked] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [sheets, setSheets] = useState<ChemReportSheet[] | null>(null);

  const selectedCount = rows.reduce((sum, row) => sum + row.items.filter((item) => !unchecked.has(itemKey(row.petition, item.seq))).length, 0);

  function toggle(key: string) {
    setUnchecked((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  }

  async function preview() {
    setLoading(true);
    try {
      const built = await Promise.all(rows.map(async ({ petition, items }) => {
        const keep = (petition.items ?? []).map((item) => items.includes(item) && !unchecked.has(itemKey(petition, item.seq)));
        if (!keep.some(Boolean)) return [];
        const [labRequests, qcResults] = await Promise.all([fetchLabRequestsByPetition(petition._id), api.getQCResults(petition._id)]);
        const pages = buildLabResultReportPages({ petition, labRequests, parameters, qcResults, groupMembership });
        // ตัดเฉพาะยาที่เลือก โดยคงลำดับ items/pages ให้ตรงกัน
        const picked = { ...petition, items: (petition.items ?? []).filter((_, index) => keep[index]) };
        return buildChemAnalysisSheets(picked, pages.filter((_, index) => keep[index]), qcResults);
      }));
      // ยังไม่อนุมัติจึงยังไม่มีวันที่รายงาน — ใช้วันที่พิมพ์แทน
      const today = buddhistDate(new Date().toISOString());
      setSheets(built.flat().map((sheet) => sheet.lab.reportDate ? sheet : { ...sheet, lab: { ...sheet.lab, reportDate: today } }));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'โหลดข้อมูลใบรายงานไม่สำเร็จ');
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <Dialog open={open && !sheets} onOpenChange={onOpenChange}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>ใบรายงานผลการวิเคราะห์</DialogTitle>
            <DialogDescription>เลือกยาที่ใส่เลขตัวอย่างวันนี้เพื่อพิมพ์ F-CHM-01-01 ช่องที่ยังไม่มีผลจะเว้นว่าง</DialogDescription>
          </DialogHeader>
          {rows.length === 0 && recentLoading ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />กำลังโหลด...</p>
          ) : rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">วันนี้ยังไม่มีตัวอย่างที่ใส่เลขตัวอย่าง</p>
          ) : (
            <div className="space-y-3">
              {rows.map(({ petition, items }) => (
                <div key={petition._id} className="rounded-lg border bg-card p-3">
                  <p className="text-sm font-semibold text-foreground">{petition.petitionNo}</p>
                  <div className="mt-2 space-y-2">
                    {items.map((item) => {
                      const key = itemKey(petition, item.seq);
                      return (
                        <label key={key} className="flex cursor-pointer items-start gap-2 text-sm">
                          <Checkbox className="mt-0.5" checked={!unchecked.has(key)} onCheckedChange={() => toggle(key)} />
                          <span className="min-w-0">
                            <span className="font-medium text-foreground">{item.commonName || item.sampleName || '-'}</span>
                            <span className="block text-xs text-muted-foreground">
                              เลขที่ {formatLabSampleNo(petition, item.sampleId)} · Batch {item.batchNo || '-'}
                            </span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
          <div className="flex justify-end gap-2">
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
          onOpenChange={(next) => { if (!next) setSheets(null); }}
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
