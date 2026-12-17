import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import AppLayout from "@/components/lis/AppLayout";
import PageHeader from "@/components/lis/PageHeader";
import { ResponsiveDataTable, useViewportBand, type ResponsiveDataTableColumn } from "@/components/lis/ResponsiveDataTable";
import { usePetitionList } from "@/hooks/usePetition";
import { displayDrugName } from "@/lib/drugDisplayName";
import { fullThaiTitle } from "@/lib/labReport";
import { petitionDepartmentLabel } from "@/lib/petitionDepartment";
import { shouldSendItemToLab } from "@/lib/petitionRouting";
import { formatLabSampleNo, itemSampleLabelNumbers } from "@/lib/petitionSampler";
import type { Petition } from "@/types/petition.types";

type ResultRow = {
  key: string;
  href: string;
  labNo: string;
  sampleNo: string;
  name: string;
  batch: string;
  department: string;
  submitter: string;
  tester: string;
  searchText: string;
};

const MOBILE_COLUMNS: ResponsiveDataTableColumn<ResultRow>[] = [
  { key: "no", header: "เลขที่คำร้อง", card: "title", cell: (row) => row.labNo },
  { key: "dept", header: "แผนก", cell: (row) => row.department },
  { key: "submitter", header: "ผู้นำส่ง", cell: (row) => row.submitter },
  { key: "tester", header: "ผู้ทดสอบ", cell: (row) => row.tester },
  {
    key: "sample",
    header: "ตัวอย่าง",
    card: "body",
    cell: (row) => (
      <div className="min-w-0">
        <div className="font-semibold text-primary">{row.sampleNo}</div>
        <div className="break-words font-medium text-foreground">{row.name}</div>
        <div className="text-xs text-muted-foreground">Batch: {row.batch}</div>
      </div>
    ),
  },
];

const sampleOrder = (row: ResultRow) => {
  const [seq, year] = row.sampleNo.split("/");
  return [(Number(year) || 0), (Number(seq) || 0)] as const;
};

export default function LabResults() {
  const navigate = useNavigate();
  const band = useViewportBand();
  const [search, setSearch] = useState("");
  const { data, loading } = usePetitionList({ labApproved: true, limit: 100 });

  const rows = useMemo(() => ((data?.items ?? []) as Petition[]).flatMap((p) => (p.items ?? []).flatMap((item): ResultRow[] => {
    if (!shouldSendItemToLab(item) || !item.sampleId?.trim()) return [];
    const slip = (p.labCompletedSlips ?? []).find((entry) => entry.approvedAt && entry.itemSeqs?.some((seq) => Number(seq) === Number(item.seq)));
    if (!p.labApprovedAt && !slip) return [];

    const labels = itemSampleLabelNumbers(p, item);
    const labNo = slip?.slip || itemSampleLabelNumbers(p, item, ["lab"])[0] || "-";
    const sampleNo = formatLabSampleNo(p, item.sampleId);
    const name = displayDrugName(item.sampleName || item.commonName || "-");
    const batch = item.batchNo || "-";
    const department = petitionDepartmentLabel(p);
    const submitter = p.submittedBy?.name || "-";
    const completedBy = slip ? slip.completedBy : p.labCompletedBy;
    const tester = fullThaiTitle(completedBy) || "-";

    return [{
      key: `${p._id}:${item.seq}`,
      href: `/lab-results/${p._id}?itemSeq=${encodeURIComponent(item.seq)}`,
      labNo, sampleNo, name, batch, department, submitter, tester,
      searchText: [p.petitionNo, item.itemNo, item.submissionNo, labNo, ...labels, sampleNo, item.sampleId,
        name, displayDrugName(item.commonName ?? ""), batch, department, submitter, tester, completedBy].join(" ").toLowerCase(),
    }];
  })).sort((a, b) => {
    const [aYear, aSeq] = sampleOrder(a);
    const [bYear, bSeq] = sampleOrder(b);
    return bYear - aYear || bSeq - aSeq;
  }), [data]);

  const query = search.trim().toLowerCase();
  const visibleRows = query ? rows.filter((row) => row.searchText.includes(query)) : rows;
  const emptyTitle = query ? "ไม่พบตัวอย่างที่ตรงกับการค้นหา" : "ยังไม่มีตัวอย่างที่หัวหน้า Lab ออกผล";

  return (
    <AppLayout>
      <div className="space-y-4">
        <PageHeader title="ผลวิเคราะห์ Lab" description="ตัวอย่างที่หัวหน้าห้องปฏิบัติการออกผลแล้ว" />

        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label="ค้นหาตัวอย่างที่ออกผล"
          placeholder="ค้นหาเลขคำร้อง / เลขใบนำส่ง / เลขที่ตัวอย่าง / ชื่อยา / Batch / ผู้ทดสอบ"
          className="w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring sm:max-w-lg"
        />

        {band === "mobile" ? (
          <ResponsiveDataTable
            band="mobile"
            columns={MOBILE_COLUMNS}
            data={visibleRows}
            rowKey={(row) => row.key}
            isLoading={loading}
            emptyTitle={emptyTitle}
            onRowClick={(row) => navigate(row.href)}
          />
        ) : (
          <div className="overflow-x-auto rounded-lg border bg-card text-card-foreground shadow-sm">
            <table className="w-full text-sm">
              <thead className="bg-muted text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2">เลขที่คำร้อง</th>
                  <th className="px-3 py-2">เลขที่ตัวอย่าง</th>
                  <th className="px-3 py-2">ชื่อยา / Batch</th>
                  <th className="px-3 py-2">แผนก / ผู้นำส่ง</th>
                  <th className="hidden px-3 py-2 lg:table-cell">ผู้ทดสอบ</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {loading ? (
                  <tr><td colSpan={5} className="px-3 py-6 text-center text-muted-foreground">กำลังโหลด…</td></tr>
                ) : visibleRows.length === 0 ? (
                  <tr><td colSpan={5} className="px-3 py-6 text-center text-muted-foreground">{emptyTitle}</td></tr>
                ) : visibleRows.map((row) => (
                  <tr key={row.key} onClick={() => navigate(row.href)} className="cursor-pointer hover:bg-accent">
                    <td className="px-3 py-2 align-top font-medium">
                      <span className="whitespace-nowrap">{row.labNo}</span>
                      <div className="text-xs font-normal text-muted-foreground lg:hidden">{row.tester}</div>
                    </td>
                    <td className="px-3 py-2 align-top">
                      <Link to={row.href} onClick={(e) => e.stopPropagation()} className="whitespace-nowrap font-semibold text-primary hover:underline">{row.sampleNo}</Link>
                    </td>
                    <td className="px-3 py-2 align-top">
                      <div className="font-medium text-foreground">{row.name}</div>
                      <div className="text-xs text-muted-foreground">Batch: {row.batch}</div>
                    </td>
                    <td className="px-3 py-2 align-top">
                      <div>{row.department}</div>
                      <div className="text-muted-foreground">{row.submitter}</div>
                    </td>
                    <td className="hidden px-3 py-2 align-top lg:table-cell">{row.tester}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </AppLayout>
  );
}
