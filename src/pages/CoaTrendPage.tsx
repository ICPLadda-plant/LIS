import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { TrendingUp } from "lucide-react";
import { useNavigate } from "react-router-dom";
import AppLayout from "@/components/lis/AppLayout";
import PageHeader from "@/components/lis/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { buildCoaRequestTrend, formatCoaTrendPercent } from "@/lib/coaTrend";
import type { CoaDocument } from "@/types/coa.types";

import { displayDrugName } from '@/lib/drugDisplayName';
function documentYear(doc: CoaDocument) {
  if (doc.coaYear) return doc.coaYear;
  const year = new Date(doc.createdAt || "").getFullYear();
  return Number.isFinite(year) ? year : new Date().getFullYear();
}

export default function CoaTrendPage() {
  const navigate = useNavigate();
  const [activeYear, setActiveYear] = useState<number | null>(null);
  const { data, isLoading } = useQuery({
    queryKey: ["coa", "documents"],
    queryFn: () => api.getCoaDocuments(),
    refetchInterval: 30_000,
  });
  const items = useMemo(() => data?.items ?? [], [data]);
  const years = useMemo(() => Array.from(new Set(items.map(documentYear))).sort((a, b) => b - a), [items]);
  const selectedYear = activeYear && years.includes(activeYear) ? activeYear : years[0] ?? new Date().getFullYear();
  const trend = useMemo(
    () => buildCoaRequestTrend(items.filter((doc) => documentYear(doc) === selectedYear)),
    [items, selectedYear],
  );
  const total = trend.reduce((sum, entry) => sum + entry.requestCount, 0);
  const max = trend[0]?.requestCount || 1;
  const top = trend[0];

  return (
    <AppLayout>
      <div data-testid="coa-trend-page" className="space-y-4">
        <PageHeader
          title="เทรนด์การขอ COA (%AI)"
          description="สรุปความถี่การขอ COA แยกตามชื่อยา พร้อม %AI จากฉลากและผลวิเคราะห์"
          onBack={() => navigate("/coa")}
          backLabel="กลับหน้า COA"
        />

        <div className="flex flex-wrap gap-2" aria-label="เลือกปีของเทรนด์ COA">
          {years.map((year) => (
            <Button key={year} type="button" size="sm" variant={selectedYear === year ? "default" : "outline"} onClick={() => setActiveYear(year)}>
              ปี {year}
            </Button>
          ))}
        </div>

        <div data-testid="coa-request-trend" className="rounded-lg border bg-card p-4 text-card-foreground shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-primary-50 text-primary-500">
                <TrendingUp className="h-5 w-5" />
              </span>
              <div>
                <h2 className="text-base font-semibold text-foreground">Trend การขอ COA (%AI)</h2>
                <p className="text-sm text-muted-foreground">เก็บจาก COA ที่บันทึกในปี {selectedYear}</p>
              </div>
            </div>
            <Badge variant="blue-soft">รวม {total} รายการยา</Badge>
          </div>

          {isLoading ? (
            <div className="mt-4 rounded-md border border-dashed bg-muted px-4 py-6 text-center text-sm text-muted-foreground">กำลังโหลดข้อมูลเทรนด์...</div>
          ) : trend.length === 0 ? (
            <div className="mt-4 rounded-md border border-dashed bg-muted px-4 py-6 text-center text-sm text-muted-foreground">ยังไม่มีข้อมูล Trend จาก COA ในปีนี้</div>
          ) : (
            <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_280px]">
              <div className="overflow-hidden rounded-lg border bg-muted/30">
                <div className="hidden grid-cols-[minmax(14rem,1fr)_minmax(12rem,2fr)_5rem] gap-4 border-b bg-muted px-4 py-2 text-xs font-semibold text-muted-foreground md:grid">
                  <span>ชื่อยาและผล %AI</span><span>ความถี่เทียบกับอันดับสูงสุด</span><span className="text-right">สัดส่วน</span>
                </div>
                <div className="divide-y">
                  {trend.map((entry, index) => (
                    <div key={entry.key} className="grid gap-3 bg-card px-4 py-3 md:grid-cols-[minmax(14rem,1fr)_minmax(12rem,2fr)_5rem] md:items-center md:gap-4">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                          <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary-50 px-1.5 text-xs text-primary-600">{index + 1}</span>
                          <span className="truncate">{displayDrugName(entry.commonName)}</span>
                        </div>
                        <div className="mt-1 flex flex-wrap gap-2 text-xs text-muted-foreground">
                          <span>Label %AI {formatCoaTrendPercent(entry.labelAiPercent)}</span>
                          <span>Avg %AI {formatCoaTrendPercent(entry.averageAiPercent, 4)}</span>
                          {entry.latestAiResult && <span>ล่าสุด {entry.latestAiResult}</span>}
                        </div>
                      </div>
                      <div className="min-w-0">
                        <div className="mb-1.5 flex items-center justify-between text-xs md:hidden"><span className="text-muted-foreground">ความถี่</span><span className="font-semibold text-primary">{entry.requestCount} ครั้ง</span></div>
                        <div role="progressbar" aria-label={`${displayDrugName(entry.commonName)} ขอ ${entry.requestCount} ครั้ง`} aria-valuemin={0} aria-valuemax={max} aria-valuenow={entry.requestCount} className="relative h-8 overflow-hidden rounded-md bg-muted">
                          <div className="flex h-full min-w-10 items-center justify-end rounded-md bg-primary-500 px-2 text-xs font-bold text-primary-foreground" style={{ width: `${(entry.requestCount / max) * 100}%` }}>{entry.requestCount} ครั้ง</div>
                        </div>
                      </div>
                      <div className="flex items-baseline justify-between gap-2 md:block md:text-right"><span className="text-xs text-muted-foreground md:hidden">สัดส่วนทั้งหมด</span><span className="text-sm font-semibold text-foreground">{formatCoaTrendPercent(entry.sharePercent, 1)}</span></div>
                    </div>
                  ))}
                </div>
              </div>
              {top && (
                <div className="rounded-lg border border-primary-100 bg-primary-50 p-4 text-sm text-primary-700">
                  <div className="font-semibold">ยาที่ถูกขอมากที่สุด</div>
                  <div className="mt-2 text-lg font-bold">{displayDrugName(top.commonName)}</div>
                  <dl className="mt-4 space-y-2">
                    <div className="flex justify-between gap-3"><dt className="text-primary-600">ความถี่ที่ขอ</dt><dd className="font-semibold">{top.requestCount} ครั้ง</dd></div>
                    <div className="flex justify-between gap-3"><dt className="text-primary-600">%AI ฉลาก</dt><dd className="font-semibold">{formatCoaTrendPercent(top.labelAiPercent)}</dd></div>
                    <div className="flex justify-between gap-3"><dt className="text-primary-600">%AI เฉลี่ย</dt><dd className="font-semibold">{formatCoaTrendPercent(top.averageAiPercent, 4)}</dd></div>
                  </dl>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </AppLayout>
  );
}
