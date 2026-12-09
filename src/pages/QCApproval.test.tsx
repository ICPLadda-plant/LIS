import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import QCApproval from "./QCApproval";

const { navigateMock, deniedTabs } = vi.hoisted(() => ({
  navigateMock: vi.fn(),
  deniedTabs: new Set<string>(),
}));

vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual<typeof import("react-router-dom")>("react-router-dom");
  return {
    ...actual,
    useNavigate: () => navigateMock,
  };
});

vi.mock("@/components/lis/AppLayout", () => ({
  default: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));

vi.mock("@/components/lis/PageHeader", () => ({
  default: ({ title, description }: { title: React.ReactNode; description?: React.ReactNode }) => (
    <header>
      <h1>{title}</h1>
      {description}
    </header>
  ),
}));

vi.mock("@/hooks/usePetition", () => ({
  usePetitionList: () => ({
    data: {
      items: [
        {
          _id: "p1",
          petitionNo: "P-2608-0001",
          dept: "rm",
          status: "inProgress",
          routeTargets: ["qc", "lab"],
          submittedBy: { name: "ผู้ยื่น A" },
          qcCompletedAt: "2026-08-05T01:00:00.000Z",
          labCompletedAt: null,
          completedAt: "2026-08-05T00:00:00.000Z",
          items: [{ seq: 1, sampleName: "ตัวอย่าง A", sendToQc: true, sendToLab: true }],
          createdAt: "2026-08-05T00:00:00.000Z",
          updatedAt: "2026-08-05T00:00:00.000Z",
        },
        {
          _id: "p2",
          petitionNo: "P-2608-0002",
          dept: "rm",
          status: "inProgress",
          routeTargets: ["qc", "lab"],
          submittedBy: { name: "ผู้ยื่น B" },
          qcCompletedAt: "2026-08-05T01:00:00.000Z",
          labCompletedAt: "2026-08-05T02:00:00.000Z",
          labApprovedAt: "2026-08-05T03:00:00.000Z",
          items: [{ seq: 1, sampleName: "ตัวอย่าง B", sendToQc: true, sendToLab: true }],
          createdAt: "2026-08-05T00:00:00.000Z",
          updatedAt: "2026-08-05T00:00:00.000Z",
          itemApprovals: [{ seq: 1, side: "qc", status: "approved", conclusion: "pass", by: "QC Approver A", at: "2026-08-05T01:30:00.000Z" }],
        },
        {
          _id: "p3",
          petitionNo: "P-2608-0003",
          dept: "rm",
          status: "inProgress",
          routeTargets: ["qc"],
          submittedBy: { name: "ผู้ยื่น C" },
          qcCompletedAt: "2026-08-05T01:00:00.000Z",
          items: [{ seq: 1, sampleName: "ตัวอย่าง C", sendToQc: true }],
          itemApprovals: [{ seq: 1, side: "qc", status: "approved", conclusion: "pass", by: "QC Approver A" }],
          createdAt: "2026-08-05T00:00:00.000Z",
          updatedAt: "2026-08-05T00:00:00.000Z",
        },
        {
          // 2 ชุดใบนำส่ง: P417+L207 (L ออกผลแล้ว, P ยังไม่บันทึก) และ P418+L208 (ยังไม่มีผล)
          _id: "p4",
          petitionNo: "P-2608-0004",
          dept: "rm",
          status: "inProgress",
          routeTargets: ["qc", "lab"],
          submittedBy: { name: "ผู้ยื่น D" },
          sampleLabelNumbers: { year: 2569, groups: [{ key: "A|", qc: "P417", lab: "L207" }, { key: "B|", qc: "P418", lab: "L208" }] },
          labCompletedSlips: [{ slip: "L207/69", itemSeqs: [1], completedAt: "2026-08-04T01:00:00.000Z", approvedAt: "2026-08-04T02:00:00.000Z" }],
          items: [
            { seq: 1, batchNo: "A", sampleName: "ตัวอย่าง D1", sendToQc: true, sendToLab: true, labelSampledDate: "2026-08-04" },
            { seq: 2, batchNo: "B", sampleName: "ตัวอย่าง D2", sendToQc: true, sendToLab: true, labelSampledDate: "2026-08-01" },
          ],
          createdAt: "2026-08-01T00:00:00.000Z",
          updatedAt: "2026-08-05T00:00:00.000Z",
        },
        {
          _id: "p5",
          petitionNo: "P-2608-0005",
          dept: "rm",
          priority: 1,
          status: "inProgress",
          routeTargets: ["qc"],
          submittedBy: { name: "ผู้ยื่น E" },
          qcCompletedAt: "2026-08-06T01:00:00.000Z",
          items: [{ seq: 1, sampleName: "ตัวอย่างด่วน", sendToQc: true, labelSampledDate: "2026-08-06" }],
          createdAt: "2026-08-06T00:00:00.000Z",
          updatedAt: "2026-08-06T00:00:00.000Z",
        },
      ],
    },
    loading: false,
  }),
}));

vi.mock("@/lib/api", () => ({
  api: {
    getAbnormalFlags: vi.fn(async () => ({})),
    getReturnedFlags: vi.fn(async () => ({})),
    getParameters: vi.fn(async () => []),
    getQCResultsByPetitions: vi.fn(async () => []),
  },
}));

vi.mock("@/lib/approvalSlipSets", async () => ({
  ...(await vi.importActual<typeof import("@/lib/approvalSlipSets")>("@/lib/approvalSlipSets")),
  qcAiSummary: () => "4.01 ปกติ",
}));

vi.mock("@/hooks/useItemGroupMembership", () => ({
  useItemGroupMembership: () => new Map(),
}));

vi.mock("@/lib/aiApi", () => ({
  getAiStatus: vi.fn(async () => ({ available: false })),
  streamDraftNote: vi.fn(),
}));

vi.mock("@/hooks/useAccessibleTabs", () => ({
  useAccessibleTabs: () => ({ isVisible: (key: string) => !deniedTabs.has(key) }),
}));

const openWaitingTab = () => fireEvent.mouseDown(screen.getByRole("tab", { name: /รอผล Lab \/ QC/ }), { button: 0, ctrlKey: false });

function renderPage() {
  return render(
    <MemoryRouter>
      <QCApproval />
    </MemoryRouter>,
  );
}

describe("QCApproval", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    deniedTabs.clear();
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      json: async () => ({ p1: ["Tester A"] }),
    })));
  });

  it("offers only a details button and shows that Lab results are still pending", async () => {
    renderPage();
    // QC มีผลแล้วแต่ Lab ยังไม่มี → อยู่แท็บรอผล
    openWaitingTab();

    const row = screen.getByRole("row", { name: /P-2608-0001/ });
    expect(within(row).queryByRole("button", { name: "อนุมัติ" })).not.toBeInTheDocument();
    expect(within(row).getByText("รอผล Lab")).toBeInTheDocument();

    fireEvent.click(within(row).getByRole("button", { name: "ดูรายละเอียด" }));
    await waitFor(() => expect(navigateMock).toHaveBeenCalledWith("/qc-approval/p1?tab=qc&set="));
  });

  it("hides %AI until Lab issues results, shows it once Lab is pending approval", () => {
    renderPage();
    expect(within(screen.getByRole("row", { name: /P-2608-0002/ })).getByText("4.01 ปกติ")).toBeInTheDocument();
    openWaitingTab();
    const waiting = screen.getByRole("row", { name: /P-2608-0001/ });
    expect(within(waiting).getByText("รอผล Lab")).toBeInTheDocument();
    expect(within(waiting).queryByText("4.01 ปกติ")).not.toBeInTheDocument();
  });

  it("shows the substance name and batch in the delivery-slip column, legacy rows included", () => {
    renderPage();
    openWaitingTab();
    const setA = screen.getByRole("row", { name: /P417\/69, L207\/69/ });
    expect(within(setA).getByText(/Batch: A$/)).toBeInTheDocument();
    expect(within(setA).getByText(/^ชื่อสาร: /)).toBeInTheDocument();
    const legacy = screen.getByRole("row", { name: /P-2608-0001/ });
    expect(within(legacy).getByText(/^ชื่อสาร: /)).toBeInTheDocument();
  });

  it("removes the submitter column", () => {
    renderPage();
    expect(screen.queryByRole("columnheader", { name: "ผู้นำส่ง" })).not.toBeInTheDocument();
    expect(screen.queryByText("ผู้ยื่น A")).not.toBeInTheDocument();
  });

  it("shows one row per delivery-slip set and lets the L part be approved before P", () => {
    renderPage();
    // L207 มีผลแล้วแต่ P417 ยังไม่มี → อยู่แท็บรอผล
    openWaitingTab();

    const setA = screen.getByRole("row", { name: /P417\/69, L207\/69/ });
    expect(within(setA).getByText("P-2608-0004")).toBeInTheDocument();
    fireEvent.click(within(setA).getByRole("button", { name: "ดูรายละเอียด" }));
    expect(navigateMock).toHaveBeenCalledWith("/qc-approval/p4?tab=lab&set=A%7C");
    // ชุด P418/L208 ยังไม่มีผลทั้งสองฝั่ง → อยู่แท็บรอผลเหมือนเดิม
    expect(screen.getByRole("row", { name: /P418\/69, L208\/69/ })).toBeInTheDocument();
  });

  it("sorts urgent rows to the top of the pending queue", () => {
    renderPage();
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows[0].textContent).toContain("P-2608-0005");
  });

  it("filters rows by the delivery-slip send date", () => {
    renderPage();
    fireEvent.change(screen.getByLabelText("วันที่ส่งตั้งแต่"), { target: { value: "2026-08-05" } });
    expect(screen.queryByRole("row", { name: /P417\/69/ })).not.toBeInTheDocument();
    expect(screen.getByRole("row", { name: /P-2608-0005/ })).toBeInTheDocument();
  });

  it("keeps Pre Result requests in the QC head queue until the Final Report is issued", () => {
    renderPage();

    const row = screen.getByRole("row", { name: /P-2608-0003/ });
    expect(within(row).getByText("Pre Result · รอออก Final Report")).toBeInTheDocument();
  });

  it("shows only physical status to a QC Approver", () => {
    deniedTabs.add("lab");
    renderPage();

    expect(screen.queryByRole("columnheader", { name: "ผู้ทดสอบ" })).not.toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "กายภาพ" })).toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "AI" })).not.toBeInTheDocument();
    // คำร้องที่กายภาพผ่านแล้วไม่ต้องรอ QC Approver อีก
    expect(screen.queryByRole("row", { name: /P-2608-0002/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("row", { name: /P-2608-0003/ })).not.toBeInTheDocument();
  });
});
