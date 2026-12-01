import type { LabAgreementReview } from '@/types/labRequest.types';
import { formatDateTime } from '@/lib/dateTime';
import {
  PERSONNEL_ABLE_REASON_LABELS, PERSONNEL_UNABLE_REASON_LABELS,
  WORKLOAD_LABELS, EQUIP_READY_REASON_LABELS, EQUIP_NOT_READY_REASON_LABELS,
} from '@/lib/labAgreementReview';

const Line = ({ label, value }: { label: string; value?: string }) =>
  value ? (
    <div className="rounded-lg border bg-card p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-sm font-medium text-foreground break-words">{value}</p>
    </div>
  ) : null;

function joinLabels<T extends string>(keys: T[] | undefined, map: Record<T, string>): string {
  return (keys ?? []).map((k) => map[k]).filter(Boolean).join(', ');
}

export default function LabAgreementReviewView({ data }: { data: LabAgreementReview }) {
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {data.personnel && (
        <Line
          label="บุคลากร"
          value={data.personnel === 'able'
            ? `ทำได้ (${joinLabels(data.personnelAbleReasons, PERSONNEL_ABLE_REASON_LABELS) || '-'})`
            : `ไม่สามารถทำได้ (${joinLabels(data.personnelUnableReasons, PERSONNEL_UNABLE_REASON_LABELS) || '-'})`}
        />
      )}
      {data.workload && <Line label="ปริมาณงาน" value={WORKLOAD_LABELS[data.workload]} />}
      {data.subcontractor && (
        <Line label="ผู้รับเหมาช่วง"
          value={data.subcontractor === 'none' ? 'ไม่ใช้' : `ใช้: ${data.subcontractorName || '-'}`} />
      )}
      {data.methodSuitable !== undefined && (
        <Line label="พิจารณาวิธีเฉพาะ"
          value={data.methodSuitable ? 'เหมาะสม' : `ไม่เหมาะสม (${data.methodSuitableReason || '-'})`} />
      )}
      {data.equipment && (
        <Line label={`เครื่องมือ${data.equipmentName ? ` (${data.equipmentName})` : ''}`}
          value={data.equipment === 'ready'
            ? `พร้อม (${joinLabels(data.equipmentReadyReasons, EQUIP_READY_REASON_LABELS) || '-'})`
            : `ไม่พร้อม (${joinLabels(data.equipmentNotReadyReasons, EQUIP_NOT_READY_REASON_LABELS) || '-'})`} />
      )}
      {data.acceptable !== undefined && (
        <Line label="สรุป"
          value={data.acceptable ? 'พร้อมรับงาน' : `ไม่พร้อมรับงาน (${data.notAcceptableReason || '-'})`} />
      )}
      <Line label="หมายเหตุ" value={data.remark} />
    </div>
      <p className="text-xs text-muted-foreground">
        โดย {data.reviewedBy} ·{' '}
        {formatDateTime(data.reviewedAt)}
      </p>
    </div>
  );
}
