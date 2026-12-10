import { Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';

export interface ReceiveBatchDraft {
  key: string;
  petitionId: string;
  petitionNo: string;
  label?: string;
  labelKeys?: string[];
  sampleNumbers?: Array<{ itemSeq: number; sampleId: string }>;
  additionalSampleId?: string;
  additionalSampleCode?: string;
  itemSeq?: number;
  error?: string;
  claimPending?: boolean;
}

export interface ReceiveBatchResult<T = unknown> {
  petitionId: string;
  ok: boolean;
  petition?: T;
  error?: string;
}

export function pairBatchResults<T>(drafts: ReceiveBatchDraft[], results: ReceiveBatchResult<T>[]) {
  return drafts.map((draft, index) => {
    const result = results[index];
    return result?.petitionId === draft.petitionId
      ? { draft, result }
      : { draft, result: { petitionId: draft.petitionId, ok: false, error: 'ผลตอบกลับไม่ตรงกับรายการที่ส่ง กรุณาลองใหม่' } as ReceiveBatchResult<T> };
  });
}

export function ReceiveBatchQueue({ drafts, busy, onRemove, onSubmit }: {
  drafts: ReceiveBatchDraft[];
  busy: boolean;
  onRemove: (key: string) => void;
  onSubmit: () => void;
}) {
  if (!drafts.length) return null;
  return (
    <div className="border-t border-border pt-4 space-y-3" aria-label="รายการรอยืนยัน">
      <div className="flex items-center justify-between">
        <p className="text-sm font-semibold text-foreground">รายการรอยืนยัน</p>
        <Badge variant="blue-soft">{drafts.length}</Badge>
      </div>
      <ul className="max-h-44 space-y-2 overflow-y-auto">
        {drafts.map((draft) => (
          <li key={draft.key} className="flex items-center gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm">
            <div className="min-w-0 flex-1">
              <p className="font-semibold text-foreground">{draft.petitionNo}</p>
              {draft.label && <p className="truncate text-xs text-muted-foreground">{draft.label}</p>}
              {draft.error && <p className="text-xs text-destructive">{draft.error}</p>}
            </div>
            <Button type="button" variant="ghost" size="icon" aria-label={`นำ ${draft.petitionNo} ออกจากรายการ`} onClick={() => onRemove(draft.key)}>
              <Trash2 className="h-4 w-4" />
            </Button>
          </li>
        ))}
      </ul>
      <Button type="button" variant="primary" className="w-full" disabled={busy || drafts.length > 50} onClick={onSubmit}>
        {busy ? 'กำลังยืนยัน...' : `ยืนยันรับทั้งหมด (${drafts.length})`}
      </Button>
    </div>
  );
}
