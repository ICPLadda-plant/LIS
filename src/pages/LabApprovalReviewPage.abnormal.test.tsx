import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import LabApprovalReviewPage from "./LabApprovalReviewPage";
import { api } from "@/lib/api";

vi.mock("@/components/lis/AppLayout", () => ({
  default: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));

vi.mock("@/components/lis/PageHeader", () => ({
  default: ({ title, actions }: { title: React.ReactNode; actions?: React.ReactNode }) => (
    <header>
      <h1>{title}</h1>
      {actions}
    </header>
  ),
}));

vi.mock("@/hooks/usePetition", () => ({
  usePetition: () => ({
    data: {
      _id: "p1",
      petitionNo: "P-2607-0002",
      dept: "rm",
      status: "inProgress",
      submittedBy: { name: "Requester A", submittedAt: "2026-07-13T00:00:00.000Z" },
      items: [{ seq: 1, sampleName: "Sample A", batchNo: "RM-1", sampleId: "S-1" }],
      createdAt: "2026-07-13T00:00:00.000Z",
      updatedAt: "2026-07-13T00:00:00.000Z",
    },
    loading: false,
    error: null,
  }),
  useLabRequestsByPetition: () => ({ data: [], refresh: vi.fn() }),
  saveLabAgreementReview: vi.fn(async () => ({})),
}));

vi.mock("@/lib/labAgreementReview", () => ({
  currentAgreementReview: () => null,
  isReviewFilled: () => true,
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { name: "Lab Head", roles: ["lab-head"] } }),
}));

vi.mock("@/context/ConfirmDialog", () => ({
  useConfirm: () => vi.fn(async () => true),
  releaseBodyPointerLock: vi.fn(),
}));

vi.mock("@/hooks/useCanAccessPath", () => ({
  useCanAccessPath: () => (path: string) => path === "/lab-approval",
}));

vi.mock("@/hooks/useItemGroupMembership", () => ({
  useItemGroupMembership: () => new Map(),
}));

vi.mock("@/lib/api", () => ({
  api: {
    getParameters: vi.fn(async () => []),
    getQCResults: vi.fn(async () => []),
    getAbnormalFlags: vi.fn(async () => ({ p1: false })),
    labApprovePetition: vi.fn(),
    labApproveSlip: vi.fn(),
    requestPetitionRecheck: vi.fn(async () => ({})),
  },
}));

vi.mock("@/lib/qcApprovalRows", () => ({
  buildApprovalGroups: () => [],
}));

vi.mock("@/components/petition/LabResultGroups", () => ({
  default: () => <section aria-label="lab result groups" />,
}));

vi.mock("@/components/review/LabAgreementReviewDialog", () => ({
  default: () => null,
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const abnormalError = () => Object.assign(new Error("ผลผิดปกติ"), {
  response: { data: { error: { code: "LAB_ABNORMAL_DECISION_REQUIRED", message: "ผลผิดปกติ" } } },
});

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/lab-approval/p1"]}>
      <Routes>
        <Route path="/lab-approval/:id" element={<LabApprovalReviewPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("LabApprovalReviewPage abnormal decision", () => {
  beforeEach(() => {
    vi.mocked(api.labApprovePetition).mockReset();
    vi.mocked(api.labApproveSlip).mockReset();
    vi.mocked(api.requestPetitionRecheck).mockClear();
  });

  it("shows recheck and approve-as-is buttons after 409 with a note that approve means confirming the value", async () => {
    vi.mocked(api.labApprovePetition).mockRejectedValueOnce(abnormalError());
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: /^ออกผล Lab$/ }));

    expect(await screen.findByText(/ผลผิดปกติ\/นอกเกณฑ์/)).toBeInTheDocument();
    expect(screen.getByText(/ยืนยันว่าผลได้ค่านี้จริง ไม่ใช่ตัดสินว่าผ่าน/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^ตรวจซ้ำ$/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^อนุมัติตามค่าที่ได้$/ })).toBeInTheDocument();
  });

  it("approve-as-is re-sends the request with confirmAbnormal true", async () => {
    vi.mocked(api.labApprovePetition)
      .mockRejectedValueOnce(abnormalError())
      .mockResolvedValueOnce({} as never);
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: /^ออกผล Lab$/ }));
    fireEvent.click(await screen.findByRole("button", { name: /^อนุมัติตามค่าที่ได้$/ }));

    await waitFor(() =>
      expect(api.labApprovePetition).toHaveBeenLastCalledWith("p1", expect.any(String), { confirmAbnormal: true }),
    );
  });

  it("recheck requires a reason before sending decision", async () => {
    vi.mocked(api.labApprovePetition).mockRejectedValueOnce(abnormalError());
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: /^ออกผล Lab$/ }));
    fireEvent.click(await screen.findByRole("button", { name: /^ตรวจซ้ำ$/ }));

    const send = await screen.findByRole("button", { name: /^ส่งตรวจซ้ำ$/ });
    expect(send).toBeDisabled();

    fireEvent.change(screen.getByLabelText(/เหตุผล/), { target: { value: "ค่าสูงผิดปกติ" } });
    fireEvent.click(send);

    await waitFor(() => expect(api.requestPetitionRecheck).toHaveBeenCalledWith("p1", "ค่าสูงผิดปกติ"));
  });
});
