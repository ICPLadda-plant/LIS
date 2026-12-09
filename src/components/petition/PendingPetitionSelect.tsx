import { useState } from 'react';
import type { Petition } from '@/types/petition.types';
import { bangkokDayKey, petitionSendDayKey } from '@/lib/petitionQueueVisibility';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { isLabelKeyDelivered, pendingSideLabels } from '@/lib/labelReceipt';
import type { SampleLabelSide } from '@/lib/petitionSampler';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

interface Props {
  /** คำร้องที่ยังรอรับ — component เรียงงานที่มาล่าสุดขึ้นก่อนเอง */
  petitions: Petition[];
  onPick: (petitionNo: string) => void;
  placeholder?: string;
  /** ฝั่งที่รับ — ระบุแล้วแสดงตัวเลือกตามเลขนำส่ง (P/L) ของฝั่งนั้น โดยมีเลขคำร้องเป็นอ้างอิง */
  side?: SampleLabelSide;
}

/** เลข batch + ชื่อ common name ของป้าย (key = "BATCH|ส่วน"); ไม่มี key ใช้ทุกรายการในคำร้อง */
function batchInfo(p: Petition, key: string): string {
  const batch = key.split('|')[0]?.trim();
  const items = (p.items ?? []).filter((it) => !batch || it.batchNo?.trim() === batch);
  const batches = [...new Set(items.map((it) => it.batchNo).filter(Boolean))];
  const names = [...new Set(items.map((it) => it.commonName || it.sampleName).filter(Boolean))];
  return [batches.join(', ') || batch, names.join(', ')].filter(Boolean).join(' · ') || '-';
}

/** Dropdown เลือกงานที่รอรับ ใช้คู่กับช่องพิมพ์เลขและการสแกน QR ใน popup รับงาน */
export default function PendingPetitionSelect({ petitions, onPick, placeholder, side }: Props) {
  // งานที่ยังไม่ถูกสแกนส่ง (กำลังส่งตัวอย่าง) ยังไม่ขึ้นใน Dropdown ของทั้ง Lab และ QC
  // ส่งทีละใบนำส่ง: ใบที่สแกนส่งแล้วขึ้นได้เลย ไม่ต้องรอส่งครบทั้งคำร้อง
  const scanned = petitions.filter((p) => p.status !== 'deliveringQC' || !!p.sampleSentAt || (p.labelDeliveries?.length ?? 0) > 0);
  const newestFirst = [...scanned].sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')));
  // มาก่อนกำหนด = วันที่ส่งเกินพรุ่งนี้ (ยาที่มาถึงก่อนวันส่ง) แยกไว้อีก tab
  const tomorrowKey = bangkokDayKey(new Date(Date.now() + 24 * 60 * 60 * 1000));
  const isEarly = (p: Petition) => (petitionSendDayKey(p) ?? '') > tomorrowKey;
  const allOptions = newestFirst.flatMap((p) => {
    const pending = side ? pendingSideLabels(p, side) : [];
    const labels = pending.filter((label) => !label.key || isLabelKeyDelivered(p, label.key));
    const early = isEarly(p);
    // มีใบนำส่งแต่ยังไม่สแกนส่งสักใบ → ไม่ขึ้น (ไม่ fallback เป็นเลขคำร้องทั้งใบ)
    if (!labels.length && pending.length) return [];
    if (!labels.length && side && p.status === 'deliveringQC' && !p.sampleSentAt) return [];
    if (!labels.length) return [{ key: p._id, value: p.petitionNo, title: p.petitionNo, info: batchInfo(p, ''), early }];
    return labels.map((label) => ({ key: p._id + ':' + label.label, value: label.label, title: label.label, info: batchInfo(p, label.key), early }));
  });
  const dueCount = allOptions.filter((o) => !o.early).length;
  const earlyCount = allOptions.length - dueCount;
  const [chosenTab, setChosenTab] = useState<'due' | 'early' | null>(null);
  const tab = chosenTab ?? (dueCount === 0 && earlyCount > 0 ? 'early' : 'due');
  const options = allOptions.filter((o) => (tab === 'early') === o.early);
  const empty = options.length === 0;
  const text = placeholder ?? (side ? 'เลือกเลขนำส่งที่รอรับ' : 'เลือกคำร้องที่รอรับ');
  return (
    <div className="space-y-1">
      {earlyCount > 0 && (
        <Tabs value={tab} onValueChange={(v) => setChosenTab(v as 'due' | 'early')}>
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="due">ถึงกำหนดพรุ่งนี้ ({dueCount})</TabsTrigger>
            <TabsTrigger value="early">มาก่อนกำหนด ({earlyCount})</TabsTrigger>
          </TabsList>
        </Tabs>
      )}
      <Select
        value=""
        disabled={empty}
        onValueChange={(petitionNo) => { if (petitionNo) onPick(petitionNo); }}
      >
        <SelectTrigger aria-label={text}>
          <SelectValue placeholder={empty ? 'ไม่มีงานที่รอรับ' : `${text} (${options.length})`} />
        </SelectTrigger>
        <SelectContent className="max-h-72">
          {options.map(({ key, value, title, info }) => (
            <SelectItem key={key} value={value}>
              <span className="font-semibold">{title}</span>
              <span className="text-muted-foreground">{' · '}{info}</span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

