import type { ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { StatusStepBadge } from "@/components/lis/StatusStepBadge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ArrowRight, Inbox } from "lucide-react";
import { cn } from "@/lib/utils";
import { petitionDepartmentLabel } from "@/lib/petitionDepartment";
import {
  PETITION_STATUS_CONFIG,
  type Petition,
  type StatusBadgeVariant,
} from "@/types/petition.types";
import { ageHours } from "@/lib/dashboardMetrics";
import { formatDateTime, formatTime } from "@/lib/dateTime";

const OLD_AGE_HOURS = 48;

// ชื่อยา (Batch) ของทุกตัวอย่างในคำร้อง ไม่ซ้ำกัน
const itemsText = (p: Petition) => [...new Set((p.items ?? []).map((it) => {
  const name = it.commonName || it.sampleName || "-";
  return it.batchNo ? `${name} (${it.batchNo})` : name;
}))].join(", ");

// เวลาที่ถูก assign: วันนี้แสดงแค่เวลา วันอื่นแสดงวันที่ด้วย
const assignedText = (p: Petition) => {
  const at = p.assignedTo?.assignedAt ?? p.substanceAssignments?.find((a) => a.assignedAt)?.assignedAt;
  if (!at) return null;
  const today = new Date(at).toDateString() === new Date().toDateString();
  return `Assign แล้ว ${today ? formatTime(at) : formatDateTime(at)} น.`;
};

interface Props {
  petitions: Petition[];
  actionLabel: string;
  actionPathPrefix: string;
  urgentIds: Set<string>;
  title?: string;
  emptyMessage?: string;
  sortRows?: boolean;
  footer?: ReactNode;
  statusBadge?: (petition: Petition) => { label: string; variant: StatusBadgeVariant };
}

export default function ActionTable({
  petitions,
  actionLabel,
  actionPathPrefix,
  urgentIds,
  title = "ต้องดำเนินการ",
  emptyMessage,
  sortRows = true,
  footer,
  statusBadge,
}: Props) {
  const navigate = useNavigate();
  const now = Date.now();
  const firstTs = (p: Petition) => p.sampleSentAt ?? p.receivedAt ?? p.createdAt;
  const rows = sortRows
    ? [...petitions].sort((a, b) => {
      const urgency = Number(urgentIds.has(b._id)) - Number(urgentIds.has(a._id));
      return urgency || (ageHours(firstTs(b), now) ?? 0) - (ageHours(firstTs(a), now) ?? 0);
    })
    : petitions;

  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between space-y-0 pb-4">
        <CardTitle className="text-base font-semibold">{title}</CardTitle>
      </CardHeader>
      <CardContent className="p-0">
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/50 hover:bg-muted/50">
                <TableHead className="h-9 pl-6 text-xs font-medium text-muted-foreground">คำร้อง</TableHead>
                <TableHead className="hidden h-9 text-xs font-medium text-muted-foreground sm:table-cell">ผู้ขอ</TableHead>
                <TableHead className="h-9 text-xs font-medium text-muted-foreground">ขั้นตอน</TableHead>
                <TableHead className="h-9 text-xs font-medium text-muted-foreground">ความสำคัญ</TableHead>
                <TableHead className="h-9 text-right text-xs font-medium text-muted-foreground">อายุงาน</TableHead>
                <TableHead className="h-9 w-28 pr-6" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 ? (
                <TableRow className="hover:bg-transparent">
                  <TableCell colSpan={6} className="py-14">
                    <div className="flex flex-col items-center gap-3 text-center">
                      <span className="flex h-12 w-12 items-center justify-center rounded-full bg-muted">
                        <Inbox className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
                      </span>
                      <p className="text-sm text-muted-foreground">{emptyMessage ?? "ไม่มีรายการที่ต้องดำเนินการ"}</p>
                    </div>
                  </TableCell>
                </TableRow>
              ) : rows.map((p) => {
                const age = ageHours(firstTs(p), now);
                const urgent = urgentIds.has(p._id);
                const old = (age ?? 0) >= OLD_AGE_HOURS;
                const status = statusBadge?.(p) ?? PETITION_STATUS_CONFIG[p.status];
                return (
                  <TableRow
                    key={p._id}
                    className="group cursor-pointer hover:bg-accent"
                    onClick={() => navigate(`${actionPathPrefix}/${p._id}`)}
                  >
                    <TableCell className="relative py-4 pl-6">
                      {urgent || old ? <span className="absolute inset-y-3 left-0 w-1 rounded-r-full bg-destructive" aria-hidden="true" /> : null}
                      <div className="font-semibold whitespace-nowrap text-foreground">{p.petitionNo}</div>
                      {itemsText(p) ? <div className="max-w-xs text-sm text-foreground">{itemsText(p)}</div> : null}
                      <div className="text-xs text-muted-foreground">{petitionDepartmentLabel(p)}</div>
                    </TableCell>
                    <TableCell className="hidden sm:table-cell">
                      <div className="flex items-center gap-2">
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium text-muted-foreground" aria-hidden="true">
                          {(p.submittedBy?.name ?? "-").trim().charAt(0).toUpperCase()}
                        </span>
                        <span className="truncate text-sm">{p.submittedBy?.name ?? "-"}</span>
                      </div>
                    </TableCell>
                    <TableCell>
                      <StatusStepBadge label={status?.label ?? "-"} variant={status?.variant ?? "gray-soft"} status={p.status} />
                      {assignedText(p) ? <div className="mt-1 whitespace-nowrap text-xs text-muted-foreground">{assignedText(p)}</div> : null}
                    </TableCell>
                    <TableCell>
                      {urgent
                        ? <span className="inline-flex items-center gap-1.5 rounded-full bg-destructive/10 px-2.5 py-0.5 text-xs font-medium text-destructive"><span className="h-1.5 w-1.5 rounded-full bg-destructive" aria-hidden="true" />ด่วน</span>
                        : <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"><span className="h-1.5 w-1.5 rounded-full bg-muted-foreground/40" aria-hidden="true" />ปกติ</span>}
                    </TableCell>
                    <TableCell className={cn("text-right tabular-nums text-sm text-muted-foreground", old && "font-semibold text-destructive")}>
                      {age === null ? "—" : `${age} ชม.`}
                    </TableCell>
                    <TableCell className="pr-6">
                      <Button size="sm" variant="ghost" className="h-8 w-full gap-1 text-primary hover:bg-primary/10 hover:text-primary"
                        onClick={(e) => { e.stopPropagation(); navigate(`${actionPathPrefix}/${p._id}`); }}>
                        {actionLabel}
                        <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
        {footer ? <div className="border-t px-6 py-3">{footer}</div> : null}
      </CardContent>
    </Card>
  );
}
