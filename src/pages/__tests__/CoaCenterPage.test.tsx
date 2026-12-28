import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import CoaCenterPage from "../CoaCenterPage";
import type { CoaDocument, CoaErpAutofill, CoaLabAiLookup } from "@/types/coa.types";

const authMock = vi.hoisted(() => ({
  current: {
    name: "QC Head User",
    email: "qc-head@example.com",
    role: "qc-head",
    roles: ["qc-head"],
    permissions: ["coa.approve"],
  },
}));

vi.mock("@/components/lis/AppLayout", () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: authMock.current }),
}));
vi.mock("@/lib/api", () => ({
  api: {
    getCoaDocuments: vi.fn().mockResolvedValue({
      items: [
        {
          _id: "c1",
          coaNo: "00012026",
          coaYear: new Date().getFullYear(),
          revision: 0,
          status: "draft",
          petitionId: "p1",
          petitionNoSnapshot: "P-2608-0001",
          createdBy: { name: "COA Creator", email: "creator@example.com", role: "lab-staff" },
          customerSnapshot: { name: "Customer A" },
          selectedItemSeqs: [1],
          sampleSnapshots: [{ itemSeq: 1, sampleId: "ITEM-1", sampleName: "Trade A", commonName: "Common A", batchNo: "B-001", lotNo: "L-001", productionDate: "2026-08-01" }],
          resultSnapshots: [],
          print: { printCount: 0 },
          createdAt: new Date().toISOString(),
        },
        {
          _id: "c2",
          coaNo: "00022026",
          coaYear: new Date().getFullYear(),
          revision: 1,
          status: "pendingApproval",
          petitionId: "p2",
          petitionNoSnapshot: "P-2608-0002",
          sourceCoaId: "c2-source",
          createdBy: { name: "COA Creator", email: "creator@example.com", role: "lab-staff" },
          customerSnapshot: { company: "Customer B" },
          selectedItemSeqs: [1],
          sampleSnapshots: [{ itemSeq: 1, sampleName: "Trade B", commonName: "Common B", batchNo: "B-002", productionDate: "2026-07-30" }],
          resultSnapshots: [],
          print: { printCount: 0 },
          createdAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString(),
        },
        {
          _id: "c3",
          coaNo: "00012025",
          coaYear: new Date().getFullYear() - 1,
          revision: 0,
          status: "approved",
          petitionId: "p3",
          petitionNoSnapshot: "P-2508-0001",
          customerSnapshot: { name: "Customer C" },
          selectedItemSeqs: [1],
          sampleSnapshots: [{ itemSeq: 1, sampleName: "Trade C", commonName: "Common C", batchNo: "B-003", productionDate: "2025-08-01" }],
          resultSnapshots: [],
          print: { printCount: 0 },
          createdAt: new Date(new Date().getFullYear() - 1, 7, 1).toISOString(),
        },
        {
          _id: "c4",
          coaNo: "00032026",
          coaYear: new Date().getFullYear(),
          revision: 0,
          status: "approved",
          petitionId: "p4",
          petitionNoSnapshot: "P-2608-0003",
          customerSnapshot: { name: "Customer D" },
          selectedItemSeqs: [1],
          sampleSnapshots: [{ itemSeq: 1, sampleName: "Trade D", commonName: "GLYPHOSATE 48% SL", batchNo: "B-004", productionDate: "2026-08-01" }],
          resultSnapshots: [{ itemSeq: 1, testItem: "%AI content (W/V)", result: "47.9%" }],
          print: { printCount: 0 },
          createdAt: new Date().toISOString(),
        },
        {
          _id: "c5",
          coaNo: null,
          coaYear: new Date().getFullYear(),
          revision: 0,
          status: "requested",
          petitionId: "p5",
          petitionNoSnapshot: "P-2608-0004",
          customerSnapshot: { name: "Customer E" },
          selectedItemSeqs: [1],
          sampleSnapshots: [{ itemSeq: 1, sampleName: "Trade E", commonName: "Common A", batchNo: "B-001", productionDate: "2026-08-01" }],
          resultSnapshots: [],
          print: { printCount: 0 },
          createdAt: new Date().toISOString(),
        },
        {
          _id: "c-correction",
          coaNo: "00062026",
          coaYear: new Date().getFullYear(),
          revision: 0,
          status: "draft",
          petitionId: "p6",
          petitionNoSnapshot: "P-2608-0005",
          customerSnapshot: { name: "Customer F" },
          selectedItemSeqs: [1],
          sampleSnapshots: [{ itemSeq: 1, sampleName: "Trade F", commonName: "Common F", batchNo: "B-006", lotNo: "L-006", productionDate: "2026-08-02" }],
          resultSnapshots: [],
          approval: { rejectedAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(), rejectReason: "แก้ไข Lot ใหม่" },
          print: { printCount: 0 },
          createdAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString(),
          updatedAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
        },
      ],
    }),
    getEligibleCoaPetitions: vi.fn().mockResolvedValue({ items: [] }),
    getCoaSourceData: vi.fn().mockResolvedValue({ results: [] }),
    getErpCoaAutofill: vi.fn().mockResolvedValue({
      sample: { itemSeq: 10000 }, results: [], match: null, candidates: [], stockCandidates: [], mfCandidates: [],
      form: { template: "standard", aiCriteria: "", needsDensity: false }, warnings: [],
      dataSources: { erp: true, stock: false, mf: false, lab: false, density: false },
    }),
    getCoaLabAiByBatch: vi.fn().mockImplementation(({ batchNo, commonName }: { batchNo: string; commonName: string }) => Promise.resolve({
      batchNo, commonName, ai: null, analysisDate: "", match: null,
    })),
    createCoaDocument: vi.fn().mockResolvedValue({}),
    createManualCoaDocument: vi.fn().mockResolvedValue({}),
    createErpManualCoaDocument: vi.fn().mockResolvedValue({}),
    updateCoaDocument: vi.fn().mockResolvedValue({}),
    reviseCoaDocument: vi.fn().mockResolvedValue({ _id: "c6" }),
    submitCoaDocument: vi.fn().mockResolvedValue({}),
    approveCoaDocument: vi.fn().mockResolvedValue({}),
    rejectCoaDocument: vi.fn().mockResolvedValue({}),
    deleteCoaDocument: vi.fn().mockResolvedValue({ ok: true }),
    dismissExternalCoaRequest: vi.fn().mockResolvedValue({ ok: true }),
    getPrinterConfigs: vi.fn().mockResolvedValue([]),
  },
}));

function renderPage(initialEntry = "/coa") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/coa" element={<CoaCenterPage />} />
          <Route path="/coa/:id" element={<div>หน้าดำเนินการ COA</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("CoaCenterPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authMock.current = {
      name: "QC Head User",
      email: "qc-head@example.com",
      role: "qc-head",
      roles: ["qc-head"],
      permissions: ["coa.approve"],
    };
  });

  it("returns a created draft to the in-progress tab", async () => {
    vi.mocked(api.getEligibleCoaPetitions).mockResolvedValueOnce({ items: [{
      _id: "p5", petitionNo: "P-2608-0004",
      items: [{ seq: 1, sampleName: "Trade E", commonName: "Glyphosate 48% SL", batchNo: "B-001", productionDate: "2026-09-01" }],
    }] });
    vi.mocked(api.getCoaSourceData).mockResolvedValueOnce({ results: [{
      itemSeq: 1, kind: "ai", key: "ai", label: "%AI", result: "48.1%",
    }] });
    const createdDoc: CoaDocument = {
      _id: "new-draft", revision: 0, status: "draft", petitionId: "p5", selectedItemSeqs: [1],
      coaYear: new Date().getFullYear(), createdAt: new Date().toISOString(),
      petitionNoSnapshot: "P-2608-0004", sampleSnapshots: [{ itemSeq: 1, sampleName: "Trade E", commonName: "Glyphosate 48% SL" }],
      resultSnapshots: [{ itemSeq: 1, testItem: "pH", result: "7.1" }],
      formSelections: [{ itemSeq: 1, resultKeys: ["ph"] }],
    };
    vi.mocked(api.createManualCoaDocument).mockResolvedValueOnce(createdDoc);
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "สถานะ ขอ COA" }));
    fireEvent.change(screen.getByPlaceholderText("ค้นหา COA / คำร้อง"), { target: { value: "P-2608-0004" } });
    fireEvent.click(await screen.findByRole("button", { name: "สร้าง COA P-2608-0004" }));
    await screen.findByDisplayValue("48.10%");
    fireEvent.click(screen.getByRole("button", { name: "สร้างร่าง COA" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "สถานะ ดำเนินการแล้ว" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("row", { name: /Trade E/ })).toBeInTheDocument();
  });

  it("starts each year with an empty current-year folder and keeps older COAs archived", async () => {
    const currentYear = new Date().getFullYear();
    const previousYear = currentYear - 1;
    vi.mocked(api.getCoaDocuments).mockResolvedValueOnce({ items: [{
      _id: "old-coa", coaNo: "OLD-001", coaYear: previousYear, revision: 0, status: "approved",
      petitionId: "old-petition", petitionNoSnapshot: "P-OLD", selectedItemSeqs: [1],
      sampleSnapshots: [{ itemSeq: 1, sampleName: "สินค้าเก่า" }], resultSnapshots: [],
      createdAt: `${previousYear}-12-31T10:00:00.000Z`,
    }] });

    renderPage();

    expect(await screen.findByRole("button", { name: `แฟ้มปี ${currentYear}` })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("ยังไม่มีเอกสาร COA")).toBeInTheDocument();
    expect(screen.queryByText("OLD-001")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: `แฟ้มปี ${previousYear}` }));
    expect(await screen.findByText("OLD-001")).toBeInTheDocument();
  });

  it.each(["coaNo", "petitionNoSnapshot", "lotNo", "batchNo"])("ranks %s before names within the selected date scope", async (field) => {
    const makeDocument = (id: string, code: string): CoaDocument => ({
      _id: id, coaNo: id, petitionId: id, petitionNoSnapshot: id,
      coaYear: new Date().getFullYear(), revision: 0, status: "draft", selectedItemSeqs: [1],
      customerSnapshot: { name: id === "name" ? "AB" : "Customer" },
      sampleSnapshots: [{ itemSeq: 1, sampleName: "Trade", commonName: "Common",
        ...(field === "lotNo" || field === "batchNo" ? { [field]: code } : {}),
      }],
      resultSnapshots: [], createdAt: new Date().toISOString(),
      ...(field === "coaNo" || field === "petitionNoSnapshot" ? { [field]: code } : {}),
    });
    const documents = [
      makeDocument("name", "other"), makeDocument("later", "XXAB"), makeDocument("earlier", "XAB"),
      makeDocument("prefix", "AB1"), makeDocument("exact", "AB"),
    ];
    vi.mocked(api.getCoaDocuments).mockResolvedValueOnce({ items: [
      ...documents,
      { ...makeDocument("old", "AB"), createdAt: new Date(Date.now() - 86400000).toISOString() },
    ] });
    const { container } = renderPage();
    const input = await screen.findByPlaceholderText("ค้นหา COA / คำร้อง");
    await screen.findByRole("row", { name: /prefix/ });
    const rowText = () => Array.from(container.querySelectorAll("tbody tr"), (row) => row.textContent ?? "");
    const original = rowText();
    expect(original).toHaveLength(5);
    fireEvent.change(input, { target: { value: "ab" } });
    expect(rowText()).toHaveLength(5);
    ["exact", "prefix", "earlier", "later", "name"].forEach((id, index) => {
      expect(rowText()[index]).toContain(id);
    });
    fireEvent.change(input, { target: { value: "   " } });
    expect(rowText()).toEqual(original);
  });

  it("uses sample names as primary fields when document and lot codes are absent", async () => {
    const base: CoaDocument = {
      _id: "customer", petitionId: "petition", coaYear: new Date().getFullYear(), revision: 0,
      status: "draft", selectedItemSeqs: [1], resultSnapshots: [],
      customerSnapshot: { name: "AB" }, sampleSnapshots: [{ itemSeq: 1, sampleName: "Other trade" }],
      createdAt: new Date().toISOString(),
    };
    vi.mocked(api.getCoaDocuments).mockResolvedValueOnce({ items: [base, {
      ...base, _id: "sample", customerSnapshot: { name: "Other customer" },
      sampleSnapshots: [{ itemSeq: 1, sampleName: "AB" }],
    }] });
    const { container } = renderPage();
    await screen.findByText("Other customer");
    fireEvent.change(screen.getByPlaceholderText("ค้นหา COA / คำร้อง"), { target: { value: "AB" } });
    expect(container.querySelectorAll("tbody tr")).toHaveLength(2);
    expect(container.querySelector("tbody tr")).toHaveTextContent("Other customer");
  });

  it("renders COA list and create action", async () => {
    const { container } = renderPage();

    expect(await screen.findByText("ออกเอกสาร COA")).toBeInTheDocument();
    expect(await screen.findByText("00012026")).toBeInTheDocument();
    expect(screen.getByTestId("coa-center-page")).toHaveClass("space-y-4");
    const notificationButton = screen.getByRole("button", { name: "แจ้งเตือน COA 5 รายการ" });
    expect(notificationButton).toHaveAttribute("aria-controls", "coa-notification-panel");
    expect(screen.queryByRole("button", { name: /สร้าง COA/ })).not.toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Document No" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "COA No" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "ชื่อลูกค้า" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Item No." })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "ชื่อการค้า" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "ชื่อสามัญ" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "BATCH No. (แบช + วันที่ผลิตตามฉลาก)" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "สถานะ" })).toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "พิมพ์" })).not.toBeInTheDocument();
    expect(screen.getByText("Customer A")).toBeInTheDocument();
    expect(screen.getAllByText("ITEM-1").length).toBeGreaterThan(0);
    expect(screen.getByText("Trade A")).toBeInTheDocument();
    expect(screen.getAllByText("Common A").length).toBeGreaterThan(0);
    expect(screen.getAllByText("B-001 / 01/08/2026").length).toBeGreaterThan(0);
    expect(screen.queryByText(/L-001 \/ B-001/)).not.toBeInTheDocument();
    expect(screen.getAllByText("ดำเนินการแล้ว").length).toBeGreaterThan(0);
  });

  it("links to the separate COA trend page", async () => {
    renderPage();

    expect(await screen.findByRole("button", { name: "เทรนด์ COA" })).toBeInTheDocument();
    expect(screen.queryByTestId("coa-request-trend")).not.toBeInTheDocument();
  });

  it("alerts COAs waiting for approval and COAs that need correction", async () => {
    renderPage();

    expect(await screen.findByText("แจ้งเตือนเอกสาร COA")).toBeInTheDocument();
    expect(screen.getByText("รออนุมัติ 1 รายการ")).toBeInTheDocument();
    expect(screen.getByText("ต้องแก้ไขข้อมูลใหม่ 1 รายการ")).toBeInTheDocument();
    expect(screen.getByText("ขอใบซ้ำ 1 รายการ")).toBeInTheDocument();
    expect(screen.getByText("ชื่อสามัญซ้ำ 1 กลุ่ม")).toBeInTheDocument();
    expect(screen.getByText("Batch/วันที่ผลิตซ้ำ 1 กลุ่ม")).toBeInTheDocument();
    expect(screen.getByText("อนุมัติแล้ว 1 รายการ")).toBeInTheDocument();
    expect(screen.getByText("งานที่ต้องดำเนินการ")).toBeInTheDocument();
    expect(screen.getByText("ข้อมูลซ้ำที่ต้องตรวจสอบ")).toBeInTheDocument();
    expect(screen.queryByText("ภาพรวมเอกสาร")).not.toBeInTheDocument();
    expect(screen.getByTestId("coa-action-required-section")).toBeInTheDocument();
    expect(screen.getByTestId("coa-duplicate-check-section")).toBeInTheDocument();
    expect(screen.queryByTestId("coa-overview-section")).not.toBeInTheDocument();
    expect(screen.queryByText("00022026 · P-2608-0002")).not.toBeInTheDocument();
    expect(screen.queryByText("00062026 · P-2608-0005")).not.toBeInTheDocument();
    expect(screen.queryByText("แก้ไข Lot ใหม่")).not.toBeInTheDocument();
    expect(screen.getAllByText("Common A").length).toBeGreaterThan(0);
    expect(screen.getByText("Batch B-001 · ผลิต 01/08/2026")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "ดูรายการรออนุมัติ" }));
    expect(await screen.findByRole("row", { name: /00022026/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "ดูรายการต้องแก้ไข" }));
    const correctionRow = await screen.findByRole("row", { name: /00062026/ });
    expect(within(correctionRow).getByText("ต้องแก้ไขข้อมูลใหม่")).toBeInTheDocument();
    expect(within(correctionRow).getByRole("button", { name: "แก้ไข COA 00062026" })).toBeInTheDocument();
  });

  it("shows all requests for the selected year without a separate all-requests tab", async () => {
    renderPage();

    expect(screen.queryByRole("button", { name: /คำขอ COA วันนี้/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /คำขอ COA ทั้งหมด/ })).not.toBeInTheDocument();
    expect(await screen.findByText("00022026")).toBeInTheDocument();
    expect(screen.getByText("00012026")).toBeInTheDocument();
    expect(screen.queryByText("00012025")).not.toBeInTheDocument();
  });

  it("indicates and filters COA workflow status", async () => {
    renderPage();

    expect(await screen.findByRole("button", { name: "สถานะ ขอ COA" })).toHaveTextContent("1");
    expect(screen.getByRole("button", { name: "สถานะ ดำเนินการแล้ว" })).toHaveTextContent("2");
    expect(screen.getByRole("button", { name: "สถานะ รออนุมัติ" })).toHaveTextContent("1");
    expect(screen.getByRole("button", { name: "สถานะ อนุมัติแล้ว" })).toHaveTextContent("1");

    fireEvent.click(screen.getByRole("button", { name: "สถานะ รออนุมัติ" }));

    expect(await screen.findByText("00022026")).toBeInTheDocument();
    expect(screen.queryByText("00012026")).not.toBeInTheDocument();
    expect(screen.queryByText("00032026")).not.toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "Document No" })).not.toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "ชื่อลูกค้า" })).not.toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "คำสั่ง" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "เปิดดูไฟล์ COA 00022026" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "อนุมัติ COA 00022026" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "ไม่อนุมัติ COA 00022026" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "เปิดดูไฟล์ COA 00022026" }));
    const preview = await screen.findByRole("dialog", { name: /ตัวอย่างเอกสาร/ });
    expect(within(preview).getByRole("button", { name: "อนุมัติ" })).toBeInTheDocument();
    expect(within(preview).getByRole("button", { name: "ไม่อนุมัติ" })).toBeInTheDocument();
    fireEvent.click(within(preview).getByRole("button", { name: "ไม่อนุมัติ" }));
    const rejectDialog = await screen.findByRole("dialog", { name: /ไม่อนุมัติ COA 00022026/ });
    fireEvent.change(within(rejectDialog).getByPlaceholderText("เหตุผลที่ไม่อนุมัติ"), { target: { value: "แก้ไขข้อมูลลูกค้า" } });
    fireEvent.click(within(rejectDialog).getByRole("button", { name: "ยืนยันไม่อนุมัติ" }));
    await waitFor(() => expect(api.rejectCoaDocument).toHaveBeenCalledWith(
      "c2",
      expect.objectContaining({ reason: "แก้ไขข้อมูลลูกค้า" }),
    ));

    fireEvent.click(screen.getByRole("button", { name: "สถานะ อนุมัติแล้ว" }));

    expect(await screen.findByText("00032026")).toBeInTheDocument();
    expect(screen.queryByRole("row", { name: /00022026/ })).not.toBeInTheDocument();
  });

  it("allows QC Head to review the document from the preview", async () => {
    authMock.current = {
      name: "QC Head",
      email: "head@example.com",
      role: "qc-head",
      roles: ["qc-head"],
      permissions: [],
    };
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "สถานะ รออนุมัติ" }));
    fireEvent.click(await screen.findByRole("button", { name: "เปิดดูไฟล์ COA 00022026" }));

    const preview = await screen.findByRole("dialog", { name: /ตัวอย่างเอกสาร/ });
    fireEvent.click(within(preview).getByRole("button", { name: "อนุมัติ" }));

    await waitFor(() => expect(api.approveCoaDocument).toHaveBeenCalledWith(
      "c2",
      expect.objectContaining({ _user: expect.objectContaining({ email: "head@example.com" }) }),
    ));
  });

  it("shows the create COA action in a command column for requested COAs", async () => {
    renderPage();

    expect(await screen.findByText("00012026")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /สร้าง COA/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "สถานะ ขอ COA" }));

    const requestedRow = await screen.findByRole("row", { name: /P-2608-0004/ });
    expect(screen.getByRole("columnheader", { name: "คำสั่ง" })).toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "สถานะ" })).not.toBeInTheDocument();
    expect(within(requestedRow).queryByText("ขอ COA")).not.toBeInTheDocument();
    expect(within(requestedRow).getByRole("button", { name: /สร้าง COA/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "สถานะ ดำเนินการแล้ว" }));

    expect(screen.queryByRole("button", { name: /สร้าง COA/ })).not.toBeInTheDocument();
  });

  it("opens manual creation for ERP requests without loading Lab petitions", async () => {
    vi.mocked(api.getCoaDocuments).mockResolvedValueOnce({
      items: [{
        _id: "external-coa-request-SO26040020-10000",
        coaNo: null,
        coaYear: new Date().getFullYear(),
        revision: 0,
        status: "requested",
        petitionId: "external-coa-request-SO26040020-10000",
        petitionNoSnapshot: "SO26040020",
        customerSnapshot: { name: "Customer A", company: "ICPL" },
        selectedItemSeqs: [10000],
        sampleSnapshots: [{ itemSeq: 10000, sampleName: "Carval", commonName: "THIAMETHOXAM 25% WG", sampleId: "FC-CAVAL-1X16", condition: "16*1 L" }],
        resultSnapshots: [],
        print: { printCount: 0 },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        externalCoaRequest: { saleOrderNo: "SO26040020", pendingStatus: "pending shipment", shipmentDate: "2026-05-26T00:00:00.000Z" },
      }],
    });

    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "สถานะ ขอ COA" }));

    const requestedRow = await screen.findByRole("row", { name: /SO26040020/ });
    expect(within(requestedRow).getByText("คำขอจาก ERP")).toBeInTheDocument();
    expect(within(requestedRow).getByText("pending shipment")).toBeInTheDocument();
    expect(within(requestedRow).getByText("ERP")).toBeInTheDocument();
    expect(within(requestedRow).getByRole("button", { name: /สร้าง COA/ })).toBeInTheDocument();
    expect(within(requestedRow).getByRole("button", { name: /ลบคำขอ ERP/ })).toBeInTheDocument();

    fireEvent.click(requestedRow);

    expect(await screen.findByRole("dialog")).toHaveTextContent("สร้าง COA แบบกรอกเอง");
    expect(screen.getByLabelText("ชื่อการค้า *")).toHaveValue("Carval");
    expect(screen.getByLabelText("ชื่อสามัญ *")).toHaveValue("THIAMETHOXAM 25% WG");
    fireEvent.change(screen.getByLabelText("Batch No. *"), { target: { value: "B-ERP-1" } });
    fireEvent.change(screen.getByLabelText("วันที่ผลิต *"), { target: { value: "2026-10-01" } });
    fireEvent.change(screen.getByLabelText("Date of analysis *"), { target: { value: "2026-10-08" } });
    fireEvent.change(screen.getByLabelText("เกณฑ์ความคลาดเคลื่อน *"), { target: { value: "25% ± 1.30" } });
    fireEvent.change(screen.getByLabelText("%AI content (W/W) *"), { target: { value: "25" } });
    fireEvent.change(screen.getByLabelText("Appearance *"), { target: { value: "Off-white cylinder granule" } });
    vi.mocked(api.createErpManualCoaDocument).mockRejectedValueOnce(new Error("บันทึกไม่สำเร็จ"));
    fireEvent.click(screen.getByRole("button", { name: "บันทึกร่าง COA" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("บันทึกไม่สำเร็จ");
    expect(api.createErpManualCoaDocument).toHaveBeenCalledWith(expect.objectContaining({
      externalRequestId: "external-coa-request-SO26040020-10000",
      samples: [expect.objectContaining({ batchNo: "B-ERP-1", productionDate: "2026-10-01" })],
      results: expect.arrayContaining([
        expect.objectContaining({ testItem: "Appearance", criteria: "Off-white cylinder granule", result: "Conform" }),
        expect.objectContaining({ testItem: "%AI content (W/W)", criteria: "25% ± 1.30", result: "25.00%" }),
        expect.objectContaining({ testItem: "Date of analysis", result: "2026-10-08" }),
      ]),
    }));
    const entered = vi.mocked(api.createErpManualCoaDocument).mock.calls.at(-1)![0];
    vi.mocked(api.createErpManualCoaDocument).mockResolvedValueOnce({
      _id: "manual-coa-1", sourceType: "erpManual", externalRequestId: entered.externalRequestId,
      status: "draft", revision: 0, petitionId: "", petitionNoSnapshot: "SO26040020",
      selectedItemSeqs: [10000], sampleSnapshots: entered.samples, resultSnapshots: entered.results,
      createdAt: new Date().toISOString(),
    });
    fireEvent.click(screen.getByRole("button", { name: "บันทึกร่าง COA" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "สถานะ ดำเนินการแล้ว" })).toHaveAttribute("aria-pressed", "true");
    expect(await screen.findByRole("row", { name: /Carval.*B-ERP-1/ })).toBeInTheDocument();

    expect(api.getEligibleCoaPetitions).not.toHaveBeenCalled();
    expect(api.getCoaSourceData).not.toHaveBeenCalled();
  });

  it("shows every matched ERP batch separately when one item code has multiple lots", async () => {
    vi.mocked(api.getCoaDocuments).mockResolvedValueOnce({
      items: [{
        _id: "external-coa-request-SO-MULTI-10000", coaNo: null, coaYear: new Date().getFullYear(),
        revision: 0, status: "requested", petitionId: "external-coa-request-SO-MULTI-10000",
        petitionNoSnapshot: "SO-MULTI", customerSnapshot: { name: "Customer A" },
        selectedItemSeqs: [10000, 10001],
        sampleSnapshots: [
          { itemSeq: 10000, sampleId: "ITEM-A", sampleName: "Trade A", commonName: "PRODUCT A", batchNo: "B-001", productionDate: "2026-12-14" },
          { itemSeq: 10001, sourceItemSeq: 10000, sampleId: "ITEM-A", sampleName: "Trade A", commonName: "PRODUCT A", batchNo: "B-002", productionDate: "2026-12-15" },
        ],
        resultSnapshots: [], print: { printCount: 0 }, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
        externalCoaRequest: { saleOrderNo: "SO-MULTI", line: 10000, itemNo: "ITEM-A" },
      }],
    });

    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "สถานะ ขอ COA" }));

    const row = await screen.findByRole("row", { name: /SO-MULTI/ });
    expect(within(row).getByText("พบ 2 แบชจากรหัสสินค้าเดียวกัน")).toBeInTheDocument();
    expect(within(row).getByText("แบช 1: B-001 / 14/12/2026")).toBeInTheDocument();
    expect(within(row).getByText("แบช 2: B-002 / 15/12/2026")).toBeInTheDocument();
  });

  it("prefills ERP COA fields from the shared ERP and Lab autofill endpoint", async () => {
    vi.mocked(api.getCoaDocuments).mockResolvedValueOnce({
      items: [{
        _id: "external-coa-request-SO-AUTO-1-10000", coaNo: null, coaYear: 2026, revision: 0, status: "requested",
        petitionId: "external-coa-request-SO-AUTO-1-10000", petitionNoSnapshot: "SO-AUTO-1", selectedItemSeqs: [10000],
        customerSnapshot: { name: "Customer A" },
        sampleSnapshots: [{ itemSeq: 10000, sampleName: "Test Trade", commonName: "THIAMETHOXAM 25% WG" }],
        resultSnapshots: [], externalRequestId: "external-coa-request-SO-AUTO-1-10000",
        externalCoaRequest: { saleOrderNo: "SO-AUTO-1", line: 10000 },
      }],
    });
    vi.mocked(api.getErpCoaAutofill).mockResolvedValueOnce({
      externalRequestId: "external-coa-request-SO-AUTO-1-10000",
      source: {},
      sample: {
        itemSeq: 10000, sampleName: "Test Trade", commonName: "THIAMETHOXAM 25% WG",
        batchNo: "FG260902-008", lotNo: "FG260902-008", productionDate: "2026-09-02",
      },
      results: [{ itemSeq: 10000, testItem: "%AI content", criteria: "25% ± 1.30", result: "24.305%", unit: "%" }],
      match: { petitionId: "p1", petitionNo: "P-AUTO-1", itemSeq: 1, batchNo: "FG260902-008", matchKind: "exact", batchScore: 1 },
      candidates: [],
      stockCandidates: [{
        lotNo: "26S-PCB25-480-091069", batchNo: "480", productionDate: "2026-06-18",
        quantity: 100, itemNo: "F-TWI25-1000X12",
      }],
      mfCandidates: [], form: { template: "grWpSp", aiCriteria: "25% ± 1.30", needsDensity: false },
      warnings: [], dataSources: { erp: true, stock: true, mf: true, lab: true, density: false },
    });

    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "สถานะ ขอ COA" }));
    const requestedRow = await screen.findByRole("row", { name: /SO-AUTO-1/ });
    fireEvent.click(requestedRow);

    await waitFor(() => expect(screen.getByLabelText("Batch No. *")).toHaveValue("FG260902-008"));
    expect(screen.getByLabelText("วันที่ผลิต *")).toHaveValue("2026-09-02");
    expect(screen.getByLabelText("%AI content (W/W) *")).toHaveValue("24.31%");
    expect(screen.getByText("แบบฟอร์ม: WG / WP / ST / GR / DS / SP / SG / GB")).toBeInTheDocument();

    fireEvent.change(within(screen.getByRole("dialog")).getByRole("combobox"), {
      target: { value: "26S-PCB25-480-091069" },
    });
    expect(screen.getByLabelText("Batch No. *")).toHaveValue("480");
    expect(screen.getByLabelText("วันที่ผลิต *")).toHaveValue("2026-10-09");
    expect(screen.getByLabelText("Lot No.")).toHaveValue("26S-PCB25-480-091069");
  });

  it("reviews selected ERP rows and retries only the failed draft", async () => {
    const request = (id: string, shipmentDate: string, batchNo: string) => ({
      _id: id, coaNo: null, coaYear: 2026, revision: 0, status: "requested" as const,
      petitionId: id, petitionNoSnapshot: id, selectedItemSeqs: [10000],
      customerSnapshot: { name: "Customer" },
      sampleSnapshots: [{
        itemSeq: 10000, sampleName: "Trade", commonName: "PRODUCT 25% WG",
        batchNo, productionDate: "2026-09-01",
      }],
      resultSnapshots: [], externalRequestId: id,
      externalCoaRequest: { saleOrderNo: id, shipmentDate, hasInventory: true },
    });
    vi.mocked(api.getCoaDocuments).mockResolvedValueOnce({
      items: [request("later", "2026-12-20", "B-2"), request("first", "2026-12-10", "B-1"),
        request("incomplete", "2026-12-15", "B-3"), request("unselected", "2026-12-25", "B-4")],
    });
    vi.mocked(api.getErpCoaAutofill).mockImplementation(async (id) => ({
      externalRequestId: id, source: {},
      sample: { itemSeq: 10000, sampleName: "Trade", commonName: "PRODUCT 25% WG", batchNo: id, productionDate: "2026-09-01" },
      results: id === "incomplete" ? [] : [
        { itemSeq: 10000, testItem: "Appearance", criteria: "White", result: "Conform" },
        { itemSeq: 10000, testItem: "%AI content", criteria: "25% ± 1.30", result: "25%" },
        { itemSeq: 10000, testItem: "Date of analysis", criteria: "-", result: "2026-12-01" },
      ],
      match: { petitionId: "p1", itemSeq: 1, batchNo: id, matchKind: "exact", batchScore: 1 }, candidates: [], stockCandidates: [], mfCandidates: [],
      form: { template: "grWpSp", aiCriteria: "25% ± 1.30", needsDensity: false }, warnings: [],
      dataSources: { erp: true, stock: true, mf: true, lab: true, density: false },
    }));
    vi.mocked(api.createErpManualCoaDocument).mockRejectedValueOnce(new Error("บันทึกไม่สำเร็จ")).mockImplementation(async (body) => ({
      _id: `coa-${body.externalRequestId}`, sourceType: "erpManual", externalRequestId: body.externalRequestId,
      status: "draft", revision: 0, petitionId: "", petitionNoSnapshot: body.externalRequestId,
      selectedItemSeqs: [10000], sampleSnapshots: body.samples || [], resultSnapshots: body.results,
    }));
    vi.mocked(api.submitCoaDocument).mockImplementation(async (id) => ({ _id: id, status: "pendingApproval" } as never));
    vi.mocked(api.approveCoaDocument).mockImplementation(async (id) => ({ _id: id, status: "approved", coaNo: id } as never));

    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "สถานะ ขอ COA" }));
    expect(await screen.findByRole("button", { name: "สร้างร่าง COA จาก ERP (0)" })).toBeDisabled();
    for (const id of ["first", "later", "incomplete"]) {
      fireEvent.click(screen.getByRole("checkbox", { name: new RegExp("เลือกคำขอ ERP " + id) }));
    }
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(api.getErpCoaAutofill).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "สร้างร่าง COA จาก ERP (3)" }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(await dialog.findByText("ข้อมูลหรือผลวิเคราะห์ไม่ครบตามเงื่อนไข")).toBeInTheDocument();
    expect(dialog.getByRole("button", { name: "เปิดแบบฟอร์มรายรายการ" })).toBeEnabled();
    expect(api.createErpManualCoaDocument).not.toHaveBeenCalled();
    const confirm = await dialog.findByRole("button", { name: "ยืนยันสร้างร่าง COA 2 รายการ" });
    expect(confirm).toBeDisabled();
    expect(dialog.getAllByText(/Appearance: Conform.*ค่าเริ่มต้นจากระบบ/)).toHaveLength(2);
    fireEvent.click(dialog.getByRole("checkbox", { name: /ตรวจสอบผลที่แสดง/ }));
    fireEvent.click(confirm);
    expect(await dialog.findByText("สร้างไม่สำเร็จ: บันทึกไม่สำเร็จ")).toBeInTheDocument();
    expect(await dialog.findByText("สร้างร่างแล้ว")).toBeInTheDocument();
    const retryCheck = await dialog.findByRole("checkbox", { name: /ตรวจสอบผลที่แสดง/ });
    await waitFor(() => expect(retryCheck).toBeEnabled());
    fireEvent.click(retryCheck);
    fireEvent.click(dialog.getByRole("button", { name: "ลองสร้างรายการที่เหลืออีกครั้ง" }));
    await waitFor(() => expect(dialog.getAllByText("สร้างร่างแล้ว")).toHaveLength(2));
    expect(screen.getByRole("button", { name: "สถานะ ดำเนินการแล้ว", hidden: true })).toHaveAttribute("aria-pressed", "true");
    expect(vi.mocked(api.createErpManualCoaDocument).mock.calls.map(([body]) => body.externalRequestId))
      .toEqual(["first", "later", "first"]);
    expect(api.getErpCoaAutofill).not.toHaveBeenCalledWith("unselected", expect.anything(), expect.anything(), expect.anything());
    expect(vi.mocked(api.createErpManualCoaDocument).mock.calls.every(([body]) => !("autoAssignNumber" in body))).toBe(true);
    expect(api.submitCoaDocument).not.toHaveBeenCalled();
    expect(api.approveCoaDocument).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole("button", { name: "เปิดแบบฟอร์มรายรายการ" }));
    expect(await screen.findByRole("dialog", { name: "สร้าง COA แบบกรอกเอง" })).toHaveTextContent("incomplete");
  });

  it("keeps the averaged AI visible when an older batch lookup finishes late", async () => {
    vi.mocked(api.getCoaDocuments).mockResolvedValueOnce({
      items: [{
        _id: "external-coa-request-SO-AI-AVERAGE-10000", coaNo: null, coaYear: 2026, revision: 0, status: "requested",
        petitionId: "external-coa-request-SO-AI-AVERAGE-10000", petitionNoSnapshot: "SO-AI-AVERAGE", selectedItemSeqs: [10000],
        customerSnapshot: { name: "Customer AI" },
        sampleSnapshots: [{
          itemSeq: 10000, sampleName: "Test Trade", commonName: "THIAMETHOXAM 25% WG",
          batchNo: "OLD-BATCH", productionDate: "2026-09-01",
        }],
        resultSnapshots: [], externalRequestId: "external-coa-request-SO-AI-AVERAGE-10000",
        externalCoaRequest: { saleOrderNo: "SO-AI-AVERAGE", line: 10000 },
      }],
    });
    let resolveAutofill: ((value: CoaErpAutofill) => void) | undefined;
    const pendingAutofill = new Promise<CoaErpAutofill>((resolve) => { resolveAutofill = resolve; });
    let resolveOldLookup: ((value: CoaLabAiLookup) => void) | undefined;
    const pendingOldLookup = new Promise<CoaLabAiLookup>((resolve) => { resolveOldLookup = resolve; });
    vi.mocked(api.getErpCoaAutofill).mockReturnValueOnce(pendingAutofill);
    vi.mocked(api.getCoaLabAiByBatch).mockImplementation(({ batchNo, commonName }) => {
      if (batchNo === "OLD-BATCH") return pendingOldLookup;
      return Promise.resolve({ batchNo, commonName, ai: null, analysisDate: "", match: null });
    });

    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "สถานะ ขอ COA" }));
    fireEvent.click(await screen.findByRole("row", { name: /SO-AI-AVERAGE/ }));
    await waitFor(() => expect(api.getCoaLabAiByBatch).toHaveBeenCalledWith(expect.objectContaining({ batchNo: "OLD-BATCH" })));

    resolveAutofill?.({
      externalRequestId: "external-coa-request-SO-AI-AVERAGE-10000", source: {},
      sample: {
        itemSeq: 10000, sampleName: "Test Trade", commonName: "THIAMETHOXAM 25% WG",
        batchNo: "NEW-BATCH", productionDate: "2026-09-02",
      },
      results: [{ itemSeq: 10000, testItem: "%AI content", criteria: "25% ± 1.30", result: "24.305%", unit: "%" }],
      match: { petitionId: "p-ai", petitionNo: "P-AI", itemSeq: 1, batchNo: "NEW-BATCH", matchKind: "exact", batchScore: 1 },
      candidates: [], stockCandidates: [], mfCandidates: [],
      form: { template: "grWpSp", aiCriteria: "25% ± 1.30", needsDensity: false }, warnings: [],
      dataSources: { erp: true, stock: false, mf: false, lab: true, density: false },
    });
    await waitFor(() => expect(screen.getByLabelText("%AI content (W/W) *")).toHaveValue("24.31%"));

    resolveOldLookup?.({ batchNo: "OLD-BATCH", commonName: "THIAMETHOXAM 25% WG", ai: null, analysisDate: "", match: null });
    await waitFor(() => expect(api.getCoaLabAiByBatch).toHaveBeenCalledWith(expect.objectContaining({ batchNo: "NEW-BATCH" })));
    expect(screen.getByLabelText("%AI content (W/W) *")).toHaveValue("24.31%");
  });

  it("refreshes %AI from the entered batch in real time", async () => {
    vi.mocked(api.getCoaDocuments).mockResolvedValueOnce({
      items: [{
        _id: "external-coa-request-SO-AI-LOOKUP-10000", coaNo: null, coaYear: 2026, revision: 0, status: "requested",
        petitionId: "external-coa-request-SO-AI-LOOKUP-10000", petitionNoSnapshot: "SO-AI-LOOKUP", selectedItemSeqs: [10000],
        customerSnapshot: { name: "Customer AI" },
        sampleSnapshots: [{ itemSeq: 10000, sampleName: "ช้างมาร์กี้", commonName: "GLYPHOSATE 48% W/V SL" }],
        resultSnapshots: [], externalRequestId: "external-coa-request-SO-AI-LOOKUP-10000",
        externalCoaRequest: { saleOrderNo: "SO-AI-LOOKUP", line: 10000 },
      }],
    });
    vi.mocked(api.getErpCoaAutofill).mockResolvedValueOnce({
      externalRequestId: "external-coa-request-SO-AI-LOOKUP-10000", source: {},
      sample: { itemSeq: 10000, sampleName: "ช้างมาร์กี้", commonName: "GLYPHOSATE 48% W/V SL", batchNo: "080", productionDate: "2026-10-01" },
      results: [], match: null, candidates: [], stockCandidates: [], mfCandidates: [],
      form: { template: "liquid", aiCriteria: "48% ± 2.40", needsDensity: true }, warnings: [],
      dataSources: { erp: true, stock: false, mf: false, lab: false, density: false },
    });
    vi.mocked(api.getCoaLabAiByBatch).mockImplementation(async ({ batchNo, commonName }) => ({
      batchNo, commonName,
      ai: batchNo === "080" ? { testItem: "%AI content", result: "48.15%", criteria: "48% ± 2.40", unit: "%" } : null,
      analysisDate: batchNo === "080" ? "2026-10-08" : "",
      match: batchNo === "080" ? { petitionId: "p-ai", petitionNo: "P-AI-LOOKUP", itemSeq: 1, batchNo: "080" } : null,
    }));

    renderPage();
    const statusButton = await waitFor(() => {
      const button = screen.getAllByRole("button").find((candidate) => {
        const label = candidate.getAttribute("aria-label") || "";
        return label.includes("COA") && !label.includes("คำขอ") && !label.includes("แจ้งเตือน");
      });
      expect(button).toBeTruthy();
      return button as HTMLElement;
    });
    fireEvent.click(statusButton);
    fireEvent.click(await screen.findByRole("row", { name: /SO-AI-LOOKUP/ }));
    await waitFor(() => expect(screen.getByLabelText("Batch No. *")).toHaveValue("080"));
    await waitFor(() => expect(api.getCoaLabAiByBatch).toHaveBeenCalledWith(expect.objectContaining({ batchNo: "080", commonName: "GLYPHOSATE 48% W/V SL" })));
    await waitFor(() => expect(screen.getByLabelText("%AI content (W/V) *")).toHaveValue("48.15%"));
    expect(screen.getByLabelText("Date of analysis *")).toHaveValue("2026-10-08");

    fireEvent.change(screen.getByLabelText("Batch No. *"), { target: { value: "081" } });
    await waitFor(() => expect(api.getCoaLabAiByBatch).toHaveBeenCalledWith(expect.objectContaining({ batchNo: "081" })));
    await waitFor(() => expect(screen.getByLabelText("%AI content (W/V) *")).toHaveValue(""));
  });

  it("opens the clicked COA request with its common name and parameter sources selected", async () => {
    vi.mocked(api.getEligibleCoaPetitions).mockResolvedValueOnce({ items: [{
      _id: "p5", petitionNo: "P-2608-0004",
      items: [{ seq: 1, sampleName: "Trade E", commonName: "Glyphosate 48% SL", batchNo: "B-001" }],
    }] });
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "สถานะ ขอ COA" }));
    fireEvent.click(await screen.findByRole("button", { name: "สร้าง COA P-2608-0004" }));
    await waitFor(() => expect(api.getCoaSourceData).toHaveBeenCalledWith("p5", [1]));
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByRole("checkbox")).toBeChecked();
    expect(dialog.getByText("ชื่อสามัญ: Glyphosate 48% SL")).toBeInTheDocument();
  });

  it("warns on repeated common name and batch then sends existing COA to approval", async () => {
    vi.mocked(api.getEligibleCoaPetitions).mockResolvedValueOnce({
      items: [
        {
          _id: "p-dup",
          petitionNo: "P-2608-DUP",
          items: [
            {
              seq: 1,
              sampleName: "Trade Duplicate",
              commonName: "BROMADIOLONE 0.005%",
              batchNo: "B-DUP-001",
              activeCoa: {
                coaId: "coa-old",
                coaNo: "00052026",
                revision: 0,
                petitionNo: "P-2608-OLD",
                commonName: "BROMADIOLONE 0.005%",
                batchNo: "B-DUP-001",
              },
            },
          ],
        },
      ],
    });
    vi.mocked(api.reviseCoaDocument).mockResolvedValueOnce({ _id: "coa-revision" } as never);
    vi.mocked(api.submitCoaDocument).mockResolvedValueOnce({
      _id: "coa-revision",
      coaNo: "00052026",
      coaYear: new Date().getFullYear(),
      revision: 1,
      status: "pendingRevisionApproval",
      petitionId: "p-dup",
      petitionNoSnapshot: "P-2608-DUP",
      customerSnapshot: { name: "Customer Duplicate" },
      selectedItemSeqs: [1],
      sampleSnapshots: [{ itemSeq: 1, sampleName: "Trade Duplicate", commonName: "BROMADIOLONE 0.005%", batchNo: "B-DUP-001" }],
      resultSnapshots: [],
      print: { printCount: 0 },
      createdAt: new Date().toISOString(),
    } as never);

    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "สถานะ ขอ COA" }));
    fireEvent.click(await screen.findByRole("button", { name: /สร้าง COA P-2608-0004/ }));
    fireEvent.click(await screen.findByText("P-2608-DUP"));
    fireEvent.click(screen.getByText("Trade Duplicate"));

    expect(await screen.findByText("พบประวัติการทำ COA แล้ว")).toBeInTheDocument();
    expect(screen.getAllByText(/00052026/).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: "ส่งใบเดิมไปรออนุมัติ" }));

    expect(await screen.findByRole("button", { name: "สถานะ รออนุมัติ" })).toHaveAttribute("aria-pressed", "true");
    expect(await screen.findByRole("row", { name: /00052026/ })).toBeInTheDocument();
    expect(api.reviseCoaDocument).toHaveBeenCalledWith("coa-old", expect.any(Object));
    expect(api.submitCoaDocument).toHaveBeenCalledWith("coa-revision", expect.any(Object));
  });

  it("shows an admin edit action and focused COA columns for in-progress COAs", async () => {
    renderPage();

    expect(await screen.findByText("00012026")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "สถานะ ดำเนินการแล้ว" }));

    expect(await screen.findByText("00012026")).toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "Document No" })).not.toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "COA No" })).toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "ชื่อลูกค้า" })).not.toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "ชื่อการค้า" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "ชื่อสามัญ" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "BATCH No. (แบช + วันที่ผลิตตามฉลาก)" })).toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "สถานะ" })).not.toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "คำสั่ง" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "เปิดดูไฟล์ COA 00012026" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "แก้ไข COA 00012026" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "เสร็จสิ้น COA 00012026" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "ลบ COA 00012026" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "เสร็จสิ้น COA 00012026" }));
    await waitFor(() => expect(api.submitCoaDocument).toHaveBeenCalledWith("c1", expect.any(Object)));
    expect(screen.getByRole("button", { name: "สถานะ รออนุมัติ" })).toHaveAttribute("aria-pressed", "true");
  });

  it("simulates a BROMADIOLONE 0.005% COA through QC Head approval", async () => {
    renderPage("/coa?demoCoa=bromadiolone");

    expect(await screen.findByText("โหมดจำลอง")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "สถานะ ขอ COA" })).toHaveAttribute("aria-pressed", "true");

    const requestedRow = await screen.findByRole("row", { name: /P-2608-DEMO-001/ });
    expect(within(requestedRow).getByText("Red Wax Block")).toBeInTheDocument();
    expect(within(requestedRow).getByText("BROMADIOLONE 0.005%")).toBeInTheDocument();
    expect(within(requestedRow).getByText("B-DEMO-001 / 08/08/2026")).toBeInTheDocument();

    fireEvent.click(within(requestedRow).getByRole("button", { name: "สร้าง COA P-2608-DEMO-001" }));

    expect(screen.getByRole("button", { name: "สถานะ ดำเนินการแล้ว" })).toHaveAttribute("aria-pressed", "true");
    const inProgressRow = await screen.findByRole("row", { name: /13482026/ });
    expect(within(inProgressRow).getByRole("button", { name: "เปิดดูไฟล์ COA 13482026" })).toBeInTheDocument();
    expect(within(inProgressRow).getByRole("button", { name: "แก้ไข COA 13482026" })).toBeInTheDocument();
    expect(within(inProgressRow).getByRole("button", { name: "เสร็จสิ้น COA 13482026" })).toBeInTheDocument();
    expect(within(inProgressRow).getByRole("button", { name: "ลบ COA 13482026" })).toBeInTheDocument();

    fireEvent.click(within(inProgressRow).getByRole("button", { name: "เสร็จสิ้น COA 13482026" }));

    expect(screen.getByRole("button", { name: "สถานะ รออนุมัติ" })).toHaveAttribute("aria-pressed", "true");
    const pendingApprovalRow = await screen.findByRole("row", { name: /13482026/ });
    expect(within(pendingApprovalRow).getByRole("button", { name: "เปิดดูไฟล์ COA 13482026" })).toBeInTheDocument();
    expect(within(pendingApprovalRow).getByRole("button", { name: "อนุมัติ COA 13482026" })).toBeInTheDocument();
    expect(within(pendingApprovalRow).getByRole("button", { name: "ไม่อนุมัติ COA 13482026" })).toBeInTheDocument();

    fireEvent.click(within(pendingApprovalRow).getByRole("button", { name: "อนุมัติ COA 13482026" }));

    expect(screen.getByRole("button", { name: "สถานะ อนุมัติแล้ว" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("coa-center-page")).toHaveClass("space-y-4");
    const approvedRow = await screen.findByRole("row", { name: /13482026/ });
    expect(within(approvedRow).getByText("Red Wax Block")).toBeInTheDocument();
    expect(within(approvedRow).getByRole("button", { name: "พิมพ์ COA 13482026" })).toBeEnabled();
  });

  it("shows print and PDF commands with focused COA columns in the approved workflow tab", async () => {
    renderPage();

    expect(await screen.findByText("00012026")).toBeInTheDocument();
    expect(screen.getByTestId("coa-center-page")).toHaveClass("space-y-4");
    expect(screen.queryByRole("columnheader", { name: "พิมพ์" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "พิมพ์ COA 00032026" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "สถานะ อนุมัติแล้ว" }));

    expect(await screen.findByText("00032026")).toBeInTheDocument();
    expect(screen.getByTestId("coa-center-page")).toHaveClass("space-y-4");
    expect(screen.getByTestId("coa-center-page")).not.toHaveClass("bg-green-50");
    expect(screen.queryByRole("columnheader", { name: "Document No" })).not.toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "COA No" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "ชื่อการค้า" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "ชื่อลูกค้า" })).toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "ชื่อบริษัท" })).not.toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "ชื่อสามัญ" })).not.toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "BATCH No. (แบช + วันที่ผลิตตามฉลาก)" })).not.toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "สถานะ" })).not.toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "พิมพ์" })).not.toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "คำสั่ง" })).toBeInTheDocument();
    expect(screen.getByText("Customer D")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "พิมพ์ COA 00032026" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "บันทึกไฟล์ PDF COA 00032026" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "ส่งอีเมล COA 00032026" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "ลบ COA 00032026" })).toBeEnabled();
  });

  it("confirms before deleting an approved COA", async () => {
    vi.spyOn(window, "confirm").mockReturnValueOnce(true);
    renderPage();
    await screen.findByText("00012026");
    fireEvent.click(screen.getByRole("button", { name: "สถานะ อนุมัติแล้ว" }));
    fireEvent.click(await screen.findByRole("button", { name: "ลบ COA 00032026" }));
    await waitFor(() => expect(api.deleteCoaDocument).toHaveBeenCalledWith("c4", {
      _user: expect.objectContaining({ email: "qc-head@example.com" }),
    }));
  });

  it("lets the creator delete their own draft", async () => {
    authMock.current = {
      name: "COA Creator", email: "creator@example.com", role: "lab-staff",
      roles: ["lab-staff"], permissions: [],
    };
    vi.spyOn(window, "confirm").mockReturnValueOnce(true);
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "สถานะ ดำเนินการแล้ว" }));
    fireEvent.click(await screen.findByRole("button", { name: "ลบ COA 00012026" }));

    await waitFor(() => expect(api.deleteCoaDocument).toHaveBeenCalledWith("c1", {
      _user: expect.objectContaining({ email: "creator@example.com" }),
    }));
  });
});
