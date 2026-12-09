import { describe, expect, it } from "vitest";
import type { Petition } from "@/types/petition.types";
import type { ApprovalItemGroup, ApprovalFieldRow } from "@/lib/qcApprovalRows";
import { approvalSlipSets, isItemSideReady, physicalSummary, qcAiSummary, setApprovalView, setSideKind } from "./approvalSlipSets";

function row(over: Partial<ApprovalFieldRow>): ApprovalFieldRow {
  return { key: "k", label: "สี", value: "ใส", standardText: "", abnormal: false, note: "", phase: 1, ...over };
}

function group(params: ApprovalItemGroup["params"]): ApprovalItemGroup {
  return { seq: 1, sampleName: "x", params, unmatched: false };
}

const petition = {
  _id: "p",
  petitionNo: "P-1",
  status: "inProgress",
  routeTargets: ["qc", "lab"],
  submittedBy: { name: "ผลิต", department: "ผลิต 01" },
  sampleLabelNumbers: { year: 2569, groups: [{ key: "A|", qc: "P417", lab: "L207" }, { key: "B|", qc: "P418" }] },
  labCompletedSlips: [{ slip: "L207/69", itemSeqs: [1], completedAt: "x", approvedAt: "y" }],
  items: [
    { seq: 1, batchNo: "A", sampleName: "a", sendToQc: true, sendToLab: true },
    { seq: 2, batchNo: "B", sampleName: "b", sendToQc: true, sendToLab: false },
  ],
} as unknown as Petition;

describe("approvalSlipSets", () => {
  it("groups items into P+L sets by batch and part", () => {
    expect(approvalSlipSets(petition)).toEqual([
      { key: "A|", labels: ["P417/69", "L207/69"], itemSeqs: [1] },
      { key: "B|", labels: ["P418/69"], itemSeqs: [2] },
    ]);
  });

  it("treats a legacy petition as one set", () => {
    expect(approvalSlipSets({ ...petition, sampleLabelNumbers: undefined })).toEqual([{ key: "", labels: [], itemSeqs: [1, 2] }]);
  });

  it("lets the L part be decided once its slip is approved by the Lab head, before P", () => {
    const [setA] = approvalSlipSets(petition);
    expect(isItemSideReady(petition, 1, "lab")).toBe(true);
    expect(isItemSideReady(petition, 1, "qc")).toBe(false);
    expect(setSideKind(petition, setA, "lab")).toBe("pending");
    expect(setSideKind(petition, setA, "qc")).toBe("waiting-result");
  });
});

describe("column summaries", () => {
  const qcParam = (rows: ApprovalFieldRow[], name = "กายภาพ") => ({ parameterId: name, parameterName: name, scope: "qc" as const, hasPhases: false, rows });

  it("physical: ปกติ / มีค่าผิดปกติ", () => {
    expect(physicalSummary([group([qcParam([row({}), row({ label: "กลิ่น" })])])])).toBe("ปกติ");
    expect(physicalSummary([group([qcParam([row({}), row({ abnormal: true })])])])).toBe("มีค่าผิดปกติ");
    expect(physicalSummary([])).toBeNull();
  });

  it("AI: three verdict texts per substance joined by ·", () => {
    const ai = qcParam([
      row({ label: "%AI — ABAMECTIN", value: "1.82" }),
      row({ label: "%AI — EMAMECTIN", value: "2.10", statusText: "ไม่ผ่านเกณฑ์ 25% ต่าง +0.1", toleranceDirection: "over" }),
      row({ label: "%AI — Y", value: "1.40", statusText: "ไม่ผ่านเกณฑ์ 25% ต่าง -0.1", toleranceDirection: "under" }),
      row({ label: "%AI — X", value: "0.50", abnormal: true }),
    ], "%AI");
    expect(qcAiSummary([group([ai])])).toBe(
      "1.82 ปกติ · 2.10 เกินกว่าเกณฑ์ 25% · 1.40 น้อยกว่าเกณฑ์ 25% · 0.50 ผิดปกติ",
    );
  });

  it("AI: reads %AI with scope lab too, physical ignores it", () => {
    const rows = [row({ label: "%AI - 2,4-D-BUTYL", value: "4.01" }), row({ label: "%AI - ANILOFOS", value: "1.65" })];
    const lab = { ...qcParam(rows, "%AI"), scope: "lab" as const };
    expect(qcAiSummary([group([lab])])).toBe(qcAiSummary([group([qcParam(rows, "%AI")])]));
    expect(qcAiSummary([group([lab])])).toMatch(/^4\.01 .* 1\.65 /);
    expect(physicalSummary([group([lab])])).toBeNull();
  });
});

describe("setApprovalView (แท็บรอตัดสิน / รอผล)", () => {
  const base = { _id: "p", petitionNo: "P-2", status: "inProgress", routeTargets: ["qc", "lab"], submittedBy: { name: "x", department: "x" } };
  const both = { seq: 1, batchNo: "A", sampleName: "a", sendToQc: true, sendToLab: true };
  const set = { key: "", labels: [], itemSeqs: [1] };
  const qcDone = { qcCompletedSlips: [{ slip: "P1/69", itemSeqs: [1] }] };
  const labDone = { labCompletedSlips: [{ slip: "L1/69", itemSeqs: [1], completedAt: "x", approvedAt: "y" }] };
  const view = (over: object, item = both) => setApprovalView({ ...base, items: [item], ...over } as unknown as Petition, set);
  it("QC + Lab มีผลครบ → รอตัดสิน", () => expect(view({ ...qcDone, ...labDone })).toBe("pending"));
  it("QC มีผล Lab ยังไม่มี → รอผล", () => expect(view(qcDone)).toBe("waiting"));
  it("Lab มีผล QC ยังไม่มี → รอผล", () => expect(view(labDone)).toBe("waiting"));
  it("QC อย่างเดียวมีผล → รอตัดสิน", () => expect(view(qcDone, { ...both, sendToLab: false })).toBe("pending"));
});
