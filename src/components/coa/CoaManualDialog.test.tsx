import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import type { CoaDocument } from "@/types/coa.types";
import CoaManualDialog from "./CoaManualDialog";

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { name: "QC Head", email: "qc@example.com", role: "qc-head" } }),
}));

vi.mock("@/lib/api", () => ({
  api: {
    getErpCoaAutofill: vi.fn(),
    getCoaLabAiByBatch: vi.fn().mockResolvedValue({ ai: null, results: [], analysisDate: "", match: null }),
    createErpManualCoaDocument: vi.fn(),
    updateCoaDocument: vi.fn(),
  },
}));

describe("CoaManualDialog", () => {
  it("does not overwrite the SO batch and production date with an autofill guess", async () => {
    const linkedRequest = {
      _id: "request-linked", externalRequestId: "request-linked", status: "requested", revision: 0,
      petitionId: "request-linked", petitionNoSnapshot: "SO-LINKED", selectedItemSeqs: [1],
      customerSnapshot: { name: "Customer A" }, resultSnapshots: [],
      sampleSnapshots: [{ itemSeq: 1, sampleName: "Trade SO", commonName: "PRODUCT 10% SL", batchNo: "B-SO", productionDate: "2026-12-14" }],
      createdAt: "2026-12-19", externalCoaRequest: { saleOrderNo: "SO-LINKED", line: 1 },
    } as CoaDocument;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    vi.mocked(api.getErpCoaAutofill).mockResolvedValueOnce({
      externalRequestId: linkedRequest._id, source: {},
      sample: { itemSeq: 1, sampleName: "Trade ERP", commonName: "PRODUCT 10% SL", batchNo: "B-GUESSED", productionDate: "2026-11-30" },
      results: [], match: null, candidates: [], stockCandidates: [], mfCandidates: [],
      form: { template: "liquid", aiCriteria: "", needsDensity: true },
      warnings: ["ไม่พบ Batch No. หรือวันที่ผลิตจริงจาก ERP"],
      dataSources: { erp: true, stock: false, mf: false, lab: false, density: false },
    });
    render(<QueryClientProvider client={client}><CoaManualDialog open onOpenChange={vi.fn()} request={linkedRequest} onSaved={vi.fn()} /></QueryClientProvider>);

    expect(await screen.findByDisplayValue("Trade ERP")).toBeInTheDocument();
    expect(screen.queryByLabelText("Lot No.")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("ผู้ผลิต")).not.toBeInTheDocument();
    expect(screen.getByDisplayValue("B-SO")).toBeInTheDocument();
    expect(screen.getByDisplayValue("2026-12-14")).toBeInTheDocument();
    expect(screen.queryByDisplayValue("B-GUESSED")).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("ไม่พบ Batch No. หรือวันที่ผลิตจริงจาก ERP");
  });
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("ค้นหาผลอัตโนมัติหลังมี Batch และไม่ให้ ERP ที่มาช้าล้างผล", async () => {
    let resolveAutofill: ((value: Awaited<ReturnType<typeof api.getErpCoaAutofill>>) => void) | undefined;
    vi.mocked(api.getErpCoaAutofill).mockReturnValue(new Promise((resolve) => { resolveAutofill = resolve; }));
    vi.mocked(api.getCoaLabAiByBatch).mockResolvedValueOnce({
      batchNo: "B-AUTO", commonName: "PRODUCT 10% GR",
      ai: { itemSeq: 1, testItem: "%AI content (W/W)", result: "10.20%", criteria: "10% ± 0.50" },
      results: [
        { itemSeq: 1, testItem: "Appearance", result: "Conform", criteria: "White granule" },
        { itemSeq: 1, testItem: "%AI content (W/W)", result: "10.20%", criteria: "10% ± 0.50" },
        { itemSeq: 1, testItem: "Date of analysis", result: "2026-12-22", criteria: "-" },
      ],
      analysisDate: "2026-12-22", match: { petitionId: "p1", petitionNo: "P1", itemSeq: 1, batchNo: "B-AUTO", matchKind: "exact" },
    });
    const request = {
      _id: "request-auto", externalRequestId: "request-auto", revision: 0, status: "requested",
      petitionId: "", petitionNoSnapshot: "SO-AUTO", selectedItemSeqs: [1], resultSnapshots: [],
      sampleSnapshots: [{ itemSeq: 1, sampleName: "Trade", commonName: "PRODUCT 10% GR", batchNo: "B-AUTO" }],
    } as CoaDocument;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(<QueryClientProvider client={client}><CoaManualDialog open onOpenChange={vi.fn()} request={request} onSaved={vi.fn()} /></QueryClientProvider>);

    await waitFor(() => expect(api.getCoaLabAiByBatch).toHaveBeenCalledWith({ batchNo: "B-AUTO", commonName: "PRODUCT 10% GR", sampleName: "Trade" }));
    expect(await screen.findByLabelText("%AI content (W/W) *")).toHaveValue("10.20%");
    expect(screen.getByLabelText("Appearance *")).toHaveValue("White granule");

    resolveAutofill?.({
      externalRequestId: request._id, source: {}, sample: request.sampleSnapshots[0], results: [], match: null,
      candidates: [], stockCandidates: [], mfCandidates: [], form: { template: "grWpSp", aiCriteria: "", needsDensity: false },
      warnings: [], dataSources: { erp: true, stock: false, mf: false, lab: false, density: false },
    });

    await waitFor(() => expect(screen.getByLabelText("%AI content (W/W) *")).toHaveValue("10.20%"));
    expect(screen.getByLabelText("Appearance *")).toHaveValue("White granule");
  });

  it("เพิ่มช่อง Batch ได้เมื่อคำขอมีหลาย Batch แต่ ERP ส่งมาไม่ครบ", async () => {
    const request = {
      _id: "request-add-batch", sourceType: "erp", externalRequestId: "request-add-batch", revision: 0, status: "requested",
      petitionId: "", petitionNoSnapshot: "SO-ADD-BATCH", selectedItemSeqs: [1],
      sampleSnapshots: [{ itemSeq: 1, sampleName: "Trade A", commonName: "PRODUCT 10% GR" }], resultSnapshots: [],
    } as CoaDocument;
    vi.mocked(api.getErpCoaAutofill).mockResolvedValue({
      externalRequestId: request._id, source: {}, sample: request.sampleSnapshots[0], results: [], match: null,
      candidates: [], stockCandidates: [], mfCandidates: [], form: { template: "grWpSp", aiCriteria: "10% ± 0.50", needsDensity: false },
      warnings: [], dataSources: { erp: true, stock: false, mf: false, lab: false, density: false },
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(<QueryClientProvider client={client}><CoaManualDialog open onOpenChange={vi.fn()} request={request} onSaved={vi.fn()} /></QueryClientProvider>);
    fireEvent.click(screen.getByRole("button", { name: "เพิ่ม Batch" }));

    expect(screen.getByText("Batch 2 จาก 2")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Batch 2" })).toBeInTheDocument();
    expect(screen.getByLabelText("ชื่อการค้า *")).toHaveValue("Trade A");
    expect(screen.getByLabelText("ชื่อสามัญ *")).toHaveValue("PRODUCT 10% GR");
    expect(screen.getByLabelText("Batch No. *")).toHaveValue("");
  });

  it("ดึงผล Lab แยกตาม itemSeq ให้ครบทุกใบในคำขอเดียว", async () => {
    vi.mocked(api.getErpCoaAutofill).mockImplementation(async (_id, itemSeq) => ({
      externalRequestId: "request-multi", source: {},
      sample: { itemSeq: itemSeq || 1, sampleName: `Trade ${itemSeq}`, commonName: "PRODUCT 10% SL", batchNo: `B-${itemSeq}`, productionDate: "2026-11-19" },
      results: [{ itemSeq: itemSeq || 1, testItem: "%AI content (W/V)", result: itemSeq === 2 ? "10.20%" : "10.10%", criteria: "10% ± 0.50" }],
      match: null, candidates: [], stockCandidates: [], mfCandidates: [],
      form: { template: "liquid", aiCriteria: "10% ± 0.50", needsDensity: true }, warnings: [],
      dataSources: { erp: true, stock: false, mf: false, lab: true, density: false },
    }));
    const request = {
      _id: "request-multi", sourceType: "erp", externalRequestId: "request-multi", revision: 0, status: "requested", petitionId: "", petitionNoSnapshot: "SO-MULTI", selectedItemSeqs: [1, 2],
      sampleSnapshots: [1, 2].map((itemSeq) => ({ itemSeq, sampleName: `Trade ${itemSeq}`, commonName: "PRODUCT 10% SL" })), resultSnapshots: [],
    } as CoaDocument;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(<QueryClientProvider client={client}><CoaManualDialog open onOpenChange={vi.fn()} request={request} onSaved={vi.fn()} /></QueryClientProvider>);

    await waitFor(() => expect(api.getErpCoaAutofill).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByLabelText("%AI content (W/V) *")).toHaveValue("10.10%"));
    fireEvent.click(screen.getByRole("button", { name: "B-2" }));
    await waitFor(() => expect(screen.getByLabelText("%AI content (W/V) *")).toHaveValue("10.20%"));
  });

  it("keeps the request production date when ERP autofill has no date", async () => {
    vi.mocked(api.getErpCoaAutofill).mockResolvedValue({
      externalRequestId: "request-ffo50", source: {},
      sample: {
        itemSeq: 10000, sampleName: "ฟีโฟร์ 50", commonName: "PROFENOFOS 50% W/V EC",
        batchNo: "26S-PFN50-017", lotNo: "26S-PFN50-017", productionDate: "",
      },
      results: [], match: null, candidates: [], stockCandidates: [], mfCandidates: [],
      form: { template: "liquid", aiCriteria: "", needsDensity: true }, warnings: [],
      dataSources: { erp: true, stock: false, mf: false, lab: false, density: false },
    });
    const request = {
      _id: "request-ffo50", sourceType: "erp", externalRequestId: "request-ffo50",
      revision: 0, status: "requested", petitionId: "", petitionNoSnapshot: "SO26100219",
      selectedItemSeqs: [10000],
      sampleSnapshots: [{
        itemSeq: 10000, sampleName: "ฟีโฟร์ 50", commonName: "PROFENOFOS 50% W/V EC",
        batchNo: "26S-PFN50-017", lotNo: "26S-PFN50-017", productionDate: "2026-11-26",
      }],
      resultSnapshots: [],
    } as CoaDocument;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(<QueryClientProvider client={client}><CoaManualDialog open onOpenChange={vi.fn()} request={request} onSaved={vi.fn()} /></QueryClientProvider>);

    await waitFor(() => expect(screen.getByLabelText("วันที่ผลิต *")).toHaveValue("2026-11-26"));
  });

  it("uses the plus-minus criterion from the common name instead of a legacy range", async () => {
    const request = {
      _id: "manual-coa-criteria",
      sourceType: "erpManual",
      externalRequestId: "external-coa-request-SO-CRITERIA-10000",
      revision: 0,
      status: "draft",
      petitionId: "",
      petitionNoSnapshot: "SO-CRITERIA",
      selectedItemSeqs: [10000],
      sampleSnapshots: [{
        itemSeq: 10000,
        sampleName: "Trade A",
        commonName: "PRODUCT 5% SL",
        batchNo: "B-1",
        productionDate: "2026-10-01",
      }],
      resultSnapshots: [{
        itemSeq: 10000,
        testItem: "%AI content",
        result: "5.02%",
        criteria: "4.50-5.50",
        unit: "%",
      }],
    } as CoaDocument;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={client}>
        <CoaManualDialog open onOpenChange={vi.fn()} request={request} onSaved={vi.fn()} />
      </QueryClientProvider>,
    );

    await waitFor(() => expect(screen.getByLabelText("เกณฑ์ความคลาดเคลื่อน *")).toHaveValue("5% ± 0.50"));
    expect(screen.getByLabelText("Density at 30°C (g/cm³) *")).toBeInTheDocument();
  });

  it("does not show or save Density for a dry formulation", async () => {
    vi.mocked(api.updateCoaDocument).mockResolvedValue({} as CoaDocument);
    const request = {
      _id: "manual-coa-dry",
      sourceType: "erpManual",
      externalRequestId: "external-coa-request-SO-DRY-10000",
      revision: 0,
      status: "draft",
      petitionId: "",
      petitionNoSnapshot: "SO-DRY",
      selectedItemSeqs: [10000],
      sampleSnapshots: [{
        itemSeq: 10000,
        sampleName: "Dry Product",
        commonName: "PRODUCT 10% SP",
        batchNo: "B-100",
        productionDate: "2026-10-19",
      }],
      resultSnapshots: [
        { itemSeq: 10000, testItem: "Appearance", result: "Conform", criteria: "White powder" },
        { itemSeq: 10000, testItem: "%AI content (W/W)", result: "10.1%", criteria: "10% ± 0.50" },
        { itemSeq: 10000, testItem: "Density at 30°C (g/cm³)", result: "1.120", criteria: "-" },
        { itemSeq: 10000, testItem: "Date of analysis", result: "2026-10-19", criteria: "-" },
      ],
    } as CoaDocument;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <CoaManualDialog open onOpenChange={vi.fn()} request={request} onSaved={vi.fn()} />
      </QueryClientProvider>,
    );

    await waitFor(() => expect(screen.getByLabelText("%AI content (W/W) *")).toHaveValue("10.10%"));
    expect(screen.queryByLabelText("Density at 30°C (g/cm³) *")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "บันทึกร่าง COA" }));

    await waitFor(() => expect(api.updateCoaDocument).toHaveBeenCalledTimes(1));
    const savedBody = vi.mocked(api.updateCoaDocument).mock.calls[0][1];
    expect(savedBody.results.map((row) => row.testItem)).toEqual([
      "Appearance",
      "%AI content (W/W)",
      "Date of analysis",
    ]);
  });

  it("shows and saves rodent block weight instead of Density for Bromadiolone 0.005%", async () => {
    vi.mocked(api.updateCoaDocument).mockResolvedValue({} as CoaDocument);
    const request = {
      _id: "manual-coa-bromadiolone",
      sourceType: "erpManual",
      externalRequestId: "external-coa-request-SO-BROM-10000",
      revision: 0,
      status: "draft",
      petitionId: "",
      petitionNoSnapshot: "SO-BROM",
      selectedItemSeqs: [10000],
      sampleSnapshots: [{
        itemSeq: 10000,
        sampleName: "โบรมาดิโอการ์ด",
        commonName: "BROMADIOLONE 0.005% W/W (PUBLIC HEALTH)",
        batchNo: "26S-BRM0.005-GMP(R)-240",
        productionDate: "2026-11-06",
      }],
      resultSnapshots: [
        { itemSeq: 10000, testItem: "Wax block size", result: "5.89", criteria: "5.88 gm ± 5%", unit: "g" },
      ],
    } as CoaDocument;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={client}>
        <CoaManualDialog open onOpenChange={vi.fn()} request={request} onSaved={vi.fn()} />
      </QueryClientProvider>,
    );

    expect(await screen.findByLabelText("น้ำหนักก้อนยาหนู *")).toHaveValue("5.89");
    expect(screen.getByLabelText("เกณฑ์น้ำหนักต่อก้อน *")).toHaveValue("5.88 gm ± 5%");
    expect(screen.queryByLabelText("Density at 30°C (g/cm³) *")).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Date of analysis *"), { target: { value: "2026-11-06" } });
    fireEvent.change(screen.getByLabelText("เกณฑ์ความคลาดเคลื่อน *"), { target: { value: "0.005% ± 0.00125" } });
    fireEvent.change(screen.getByLabelText("%AI content (W/V) *"), { target: { value: "0.0051" } });
    fireEvent.change(screen.getByLabelText("Appearance *"), { target: { value: "Red wax block" } });
    fireEvent.click(screen.getByRole("button", { name: "บันทึกร่าง COA" }));

    await waitFor(() => expect(api.updateCoaDocument).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.updateCoaDocument).mock.calls[0][1].results).toContainEqual(expect.objectContaining({
      testItem: "Wax block size",
      result: "5.89",
      criteria: "5.88 gm ± 5%",
      unit: "g",
    }));
  });

  it("shows the production date from an existing draft Lot No.", async () => {
    const request = {
      _id: "manual-coa-1",
      sourceType: "erpManual",
      externalRequestId: "external-coa-request-SO-1-10000",
      revision: 0,
      status: "draft",
      petitionId: "",
      petitionNoSnapshot: "SO-1",
      selectedItemSeqs: [10000],
      sampleSnapshots: [{
        itemSeq: 10000,
        sampleName: "Trade A",
        commonName: "PACLOBUTRAZOL 25% SC",
        batchNo: "480",
        lotNo: "26S-PCB25-480-091069",
        productionDate: "2026-06-18",
      }],
      resultSnapshots: [],
    } as CoaDocument;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={client}>
        <CoaManualDialog open onOpenChange={vi.fn()} request={request} onSaved={vi.fn()} />
      </QueryClientProvider>,
    );

    await waitFor(() => expect(screen.getByLabelText("วันที่ผลิต *")).toHaveValue("2026-10-09"));
    expect(api.getErpCoaAutofill).not.toHaveBeenCalled();
  });

  it("uses the date encoded in Batch No. instead of a stale production date", async () => {
    const request = {
      _id: "manual-coa-fg-batch",
      sourceType: "erpManual",
      externalRequestId: "external-coa-request-SO-FG-10000",
      revision: 0,
      status: "draft",
      petitionId: "",
      petitionNoSnapshot: "SO-FG",
      selectedItemSeqs: [10000],
      sampleSnapshots: [{
        itemSeq: 10000,
        sampleName: "Trade FG",
        commonName: "PRODUCT 10% SP",
        batchNo: "FG260505-002",
        productionDate: "2026-04-01",
      }],
      resultSnapshots: [],
    } as CoaDocument;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={client}>
        <CoaManualDialog open onOpenChange={vi.fn()} request={request} onSaved={vi.fn()} />
      </QueryClientProvider>,
    );

    await waitFor(() => expect(screen.getByLabelText("วันที่ผลิต *")).toHaveValue("2026-05-05"));
    fireEvent.change(screen.getByLabelText("Batch No. *"), { target: { value: "FG260601-003" } });
    expect(screen.getByLabelText("วันที่ผลิต *")).toHaveValue("2026-06-01");
  });

  it("ดึงผลวิเคราะห์ใหม่ทันทีเมื่อแก้ Batch ที่ระบบเลือกผิด", async () => {
    vi.mocked(api.getCoaLabAiByBatch).mockImplementation(async ({ batchNo }) => ({
      batchNo, commonName: "PRODUCT 5% SL",
      ai: { testItem: "%AI content (W/V)", result: batchNo === "B-101" ? "5.01%" : "4.98%", criteria: "5% ± 0.50" },
      results: [{ itemSeq: 1, testItem: "%AI content (W/V)", result: batchNo === "B-101" ? "5.01%" : "4.98%", criteria: "5% ± 0.50" }],
      analysisDate: batchNo === "B-101" ? "2026-12-01" : "2026-11-30",
      match: { batchNo, matchKind: "exact" },
    }));
    const request = {
      _id: "manual-coa-batch-correction", sourceType: "erpManual", externalRequestId: "external-batch-correction",
      revision: 0, status: "draft", petitionId: "", petitionNoSnapshot: "SO-BATCH", selectedItemSeqs: [1],
      sampleSnapshots: [{ itemSeq: 1, sampleName: "Trade A", commonName: "PRODUCT 5% SL", batchNo: "B-100", productionDate: "2026-11-30" }],
      resultSnapshots: [{ itemSeq: 1, testItem: "%AI content (W/V)", result: "4.98%", criteria: "5% ± 0.50" }],
    } as CoaDocument;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(<QueryClientProvider client={client}><CoaManualDialog open onOpenChange={vi.fn()} request={request} onSaved={vi.fn()} /></QueryClientProvider>);

    await waitFor(() => expect(screen.getByLabelText("%AI content (W/V) *")).toHaveValue("4.98%"));
    fireEvent.change(screen.getByLabelText("Batch No. *"), { target: { value: "B-101" } });
    await waitFor(() => expect(screen.getByLabelText("%AI content (W/V) *")).toHaveValue("5.01%"));
    expect(screen.getByLabelText("Date of analysis *")).toHaveValue("2026-12-01");

    fireEvent.change(screen.getByLabelText("%AI content (W/V) *"), { target: { value: "30.94" } });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.getByLabelText("%AI content (W/V) *")).toHaveValue("30.94");
  });
});
