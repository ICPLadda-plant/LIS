import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import AppLayout from "@/components/lis/AppLayout";
import PageHeader from "@/components/lis/PageHeader";
import { usePetitionList } from "@/hooks/usePetition";
import { useItemGroupMembership } from "@/hooks/useItemGroupMembership";
import { api, type ParameterItem } from "@/lib/api";
import { buildLabResultReportPages } from "@/lib/labResultReport";
import { buddhistDate, labReceiptForItem } from "@/lib/labReport";
import { withApprovedLabItems } from "@/lib/petitionPrintability";
import { shouldSendItemToLab } from "@/lib/petitionRouting";
import { formatLabSampleNo } from "@/lib/petitionSampler";
import { displayDrugName } from "@/lib/drugDisplayName";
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
  sampleName: string;
  ai: string[];
  analyst: string;
  analyzedDate: string;
  machines: { code: string; name: string }[];
};

function summaryRows(raw: Petition, parameters: ParameterItem[], results: QCTestResult[], groupMembership: Map<string, string[]>): SummaryRow[] {
  const petition = withApprovedLabItems(raw);
  // ponytail: ไม่ยืม ถ.พ. จากคำร้อง QC อื่นใน batch เดียวกัน (หน้ารายละเอียดยืม) — รายการแบบนั้นอาจขึ้น %W/W แทน %W/V
  const pages = buildLabResultReportPages({ petition, labRequests: [], parameters, qcResults: results, groupMembership });
  const machines = petition.assignedMachines ?? [];
  return (petition.items ?? []).flatMap((item, index) => {
    if (!shouldSendItemToLab(item) || !item.sampleId?.trim()) return [];
    const page = pages[index];
    const aiRows = (page?.rows ?? []).filter((row) => /%W\/[VW]/.test(row.result));
    const slip = petition.labCompletedSlips?.find((s) => s.itemSeqs?.map(Number).includes(Number(item.seq)));
    // เครื่องผูกตามสาร (sampleName + commonName); คำร้องเก่าผูกทั้งคำร้อง
    const sameSubstance = machines.filter((m) => m.sampleName && m.sampleName === item.sampleName && (m.commonName ?? "") === (item.commonName ?? ""));
    return [{
      key: `${petition._id}-${item.seq}`,
      petitionId: petition._id,
      sortKey: (petition.sampleLabelNumbers?.year ?? 0) * 1e6 + (Number(item.sampleId) || 0),
      sampleNo: formatLabSampleNo(petition, item.sampleId),
      receivedDate: buddhistDate(labReceiptForItem(petition, item)?.receivedAt) || page?.sample.receivedDate || "-",
      sampleName: displayDrugName(item.sampleName || item.commonName || "-"),
      ai: aiRows.map((row) => (aiRows.length > 1 ? `${row.testItem} ${row.result}` : row.result)),
      analyst: page?.analystName || "-",
      analyzedDate: buddhistDate(slip?.completedAt) || page?.sample.testedDate || "-",
      machines: (sameSubstance.length ? sameSubstance : machines.filter((m) => !m.sampleName)).map((m) => ({ code: m.code, name: m.name })),
    }];
  });
}

export default function LabResultSummary() {
  const navigate = useNavigate();
  const groupMembership = useItemGroupMembership();
  // ponytail: ช่วงข้อมูลเท่ากับหน้าผลวิเคราะห์ Lab (100 คำร้องล่าสุด); ต้องการย้อนหลังมากกว่านี้ค่อยเพิ่มตัวกรองวันที่ + ดึงจาก server
  const { data, loading } = usePetitionList({ labApproved: true, limit: 100 });
  const petitions = useMemo(() => (data?.items ?? []) as Petition[], [data]);
  const [parameters, setParameters] = useState<ParameterItem[] | null>(null);
  const [results, setResults] = useState<QCTestResult[] | null>(null);

  useEffect(() => {
    api.getParameters().then((all) => setParameters(all.filter(isReportParameter))).catch(() => setParameters([]));
  }, []);

  useEffect(() => {
    if (!parameters || loading) return;
    let alive = true;
    setResults(null);
    api.getQCResultsByPetitions(petitions.map((p) => p._id), parameters.map((p) => String(p._id)))
      .then((res) => { if (alive) setResults(res); })
      .catch(() => { if (alive) setResults([]); });
    return () => { alive = false; };
  }, [petitions, parameters, loading]);

  const rows = useMemo(() => {
    if (!parameters || !results) return [];
    const byPetition = new Map<string, QCTestResult[]>();
    results.forEach((r) => byPetition.set(r.petitionId, [...(byPetition.get(r.petitionId) ?? []), r]));
    return petitions
      .flatMap((p) => summaryRows(p, parameters, byPetition.get(p._id) ?? [], groupMembership))
      .sort((a, b) => a.sortKey - b.sortKey);
  }, [petitions, parameters, results, groupMembership]);

  const busy = loading || !parameters || !results;
  const headers = ["เลขที่ตัวอย่าง", "วันที่รับตัวอย่าง", "ชื่อตัวอย่าง", "ผล %AI", "ผู้วิเคราะห์", "วันที่วิเคราะห์", "เครื่องที่ใช้วิเคราะห์"];

  return (
    <AppLayout>
      <div className="space-y-4">
        <PageHeader title="สรุปผลการวิเคราะห์" description="ตัวอย่างที่หัวหน้า Lab ออกผลแล้ว เรียงตามเลขที่ตัวอย่าง" />
        <div className="overflow-x-auto rounded-lg border bg-card text-card-foreground shadow-sm">
          <table className="w-full text-sm">
            <thead className="bg-muted text-left text-xs text-muted-foreground">
              <tr>{headers.map((h) => <th key={h} scope="col" className="whitespace-nowrap px-3 py-2">{h}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-border">
              {busy && <tr><td colSpan={headers.length} className="px-3 py-6 text-center text-muted-foreground">กำลังโหลด…</td></tr>}
              {!busy && rows.length === 0 && <tr><td colSpan={headers.length} className="px-3 py-6 text-center text-muted-foreground">ยังไม่มีตัวอย่างที่หัวหน้า Lab ออกผล</td></tr>}
              {!busy && rows.map((row) => (
                <tr key={row.key} onClick={() => navigate(`/lab-results/${row.petitionId}`)} className="cursor-pointer align-top hover:bg-accent">
                  <td className="whitespace-nowrap px-3 py-2 font-semibold text-primary">{row.sampleNo}</td>
                  <td className="whitespace-nowrap px-3 py-2">{row.receivedDate}</td>
                  <td className="px-3 py-2 font-medium text-foreground">{row.sampleName}</td>
                  <td className="whitespace-nowrap px-3 py-2">{row.ai.length ? row.ai.map((v) => <div key={v}>{v}</div>) : "-"}</td>
                  <td className="whitespace-nowrap px-3 py-2">{row.analyst}</td>
                  <td className="whitespace-nowrap px-3 py-2">{row.analyzedDate}</td>
                  <td className="px-3 py-2">
                    {row.machines.length ? row.machines.map((m) => (
                      <div key={m.code}>{m.code}{m.name && <span className="text-xs text-muted-foreground"> · {m.name}</span>}</div>
                    )) : "-"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </AppLayout>
  );
}

