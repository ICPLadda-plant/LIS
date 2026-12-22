import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ParameterItem } from "@/lib/api";
import type { Petition, QCTestResult } from "@/types/petition.types";
import LabTestingDetailPage from "./LabTestingDetailPage";

const mockNavigate = vi.hoisted(() => vi.fn());
const mockSaveQCResult = vi.hoisted(() => vi.fn());
const mockCompleteLabSlip = vi.hoisted(() => vi.fn());
const mockCompletePetitionTrack = vi.hoisted(() => vi.fn());
const mockRefreshPetition = vi.hoisted(() => vi.fn());
const mockAuthRoles = vi.hoisted(() => ({ roles: ["admin"] as string[] }));
const mockLocation = vi.hoisted(() => ({ search: "" }));

const fixtures = vi.hoisted(() => {
  const petition: Petition = {
    _id: "petition-1",
    petitionNo: "LIS-001",
    dept: "rm",
    status: "inProgress",
    submittedBy: {
      name: "ผู้ส่งตัวอย่าง",
      submittedAt: "2026-07-13T01:00:00.000Z",
    },
    assignedTo: {
      employeeId: "11650",
      name: "พรหมพิริยะ ทองรุ่งรัตนกุล",
    },
    labReceivedAt: "2026-07-13T01:30:00.000Z",
    labReceivedBy: "พรหมพิริยะ ทองรุ่งรัตนกุล",
    items: [
      {
        seq: 1,
        sampleName: "ABAMECTIN 1.8% W/V EC",
        commonName: "ABAMECTIN 1.8% W/V EC",
        batchNo: "A1",
        testItems: "Active Ingredient",
      },
    ],
    createdAt: "2026-07-13T01:00:00.000Z",
    updatedAt: "2026-07-13T02:42:00.000Z",
  };

  const parameters: ParameterItem[] = [
    {
      _id: "param-1",
      name: "Active Ingredient",
      scope: "lab",
      applyAll: true,
      valueFields: [
        {
          label: "%AI",
          type: "number",
          unit: "%",
          labelToleranceMode: true,
          labelToleranceStandards: [
            { substance: "ABAMECTIN", autoPct: 2.5, headPct: 5 },
          ],
        },
      ],
    },
  ];

  const results: QCTestResult[] = [
    {
      petitionId: "petition-1",
      petitionNo: "LIS-001",
      itemSeq: 1,
      parameterId: "param-1",
      parameterName: "Active Ingredient",
      values: { "%AI::abamectin": "1.8" },
      updatedAt: "2026-07-13T02:42:00.000Z",
      updatedBy: { name: "พรหมพิริยะ ทองรุ่งรัตนกุล", email: "prompiriya.t@example.com" },
    },
  ];

  return { petition, parameters, results };
});

const researchFixtures = vi.hoisted(() => {
  const petition: Petition = {
    _id: "petition-rd",
    petitionNo: "LIS-RD-001",
    dept: "production",
    status: "inProgress",
    submittedBy: {
      name: "นักวิจัย",
      department: "R & D",
      submittedAt: "2026-07-13T01:00:00.000Z",
    },
    assignedTo: {
      employeeId: "11650",
      name: "พรหมพิริยะ ทองรุ่งรัตนกุล",
    },
    labReceivedAt: "2026-07-13T01:30:00.000Z",
    labReceivedBy: "พรหมพิริยะ ทองรุ่งรัตนกุล",
    items: [
      {
        seq: 1,
        sampleName: "R&D Sample",
        commonName: "R&D Active",
        batchNo: "",
      },
    ],
    createdAt: "2026-07-13T01:00:00.000Z",
    updatedAt: "2026-07-13T02:42:00.000Z",
  };

  const parameters: ParameterItem[] = [
    {
      _id: "lab-param",
      name: "Lab Assay",
      scope: "lab",
      applyAll: true,
      valueFields: [{ label: "Lab value", type: "text" }],
    },
    {
      _id: "qc-param",
      name: "QC Shared",
      scope: "qc",
      shareWithLab: true,
      applyAll: true,
      valueFields: [{ label: "QC value", type: "text" }],
    },
  ];

  return { petition, parameters, results: [] as QCTestResult[] };
});

const mockState = vi.hoisted(() => ({
  activeFixtures: fixtures,
  parametersError: false,
  includeActivePetitionInWorklist: false,
}));

vi.mock("react-router-dom", () => ({
  useParams: () => ({ id: "petition-1" }),
  useNavigate: () => mockNavigate,
  useLocation: () => ({ state: null, search: mockLocation.search }),
}));

vi.mock("@/components/lis/AppLayout", () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock("@/components/lis/PageHeader", () => ({
  default: ({ title, actions }: { title: React.ReactNode; actions?: React.ReactNode }) => (
    <header>
      <div>{title}</div>
      {actions}
    </header>
  ),
}));

vi.mock("@/components/lis/PrintPreviewDialog", () => ({
  default: ({ open, title, children, onOpenChange }: { open: boolean; title: string; children: React.ReactNode; onOpenChange?: (open: boolean) => void }) =>
    open ? <section aria-label={title}><button type="button" onClick={() => onOpenChange?.(false)}>ปิดตัวอย่าง</button>{children}</section> : null,
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: {
      name: "พรหมพิริยะ ทองรุ่งรัตนกุล",
      email: "prompiriya.t@example.com",
      roles: mockAuthRoles.roles,
    },
  }),
}));

vi.mock("@/hooks/useArrivalFlash", () => ({
  useArrivalFlash: () => "",
}));

vi.mock("@/context/ConfirmDialog", () => ({
  useConfirm: () => vi.fn().mockResolvedValue(true),
}));

vi.mock("@/hooks/useItemGroupMembership", () => ({
  useItemGroupMembership: () => ({
    get: () => [],
  }),
}));

vi.mock("@/hooks/usePetition", () => ({
  fetchLabRequestsByPetition: vi.fn().mockResolvedValue([]),
  usePetition: () => ({ data: mockState.activeFixtures.petition, loading: false, error: null, refresh: mockRefreshPetition }),
  usePetitionList: () => ({
    data: { items: mockState.includeActivePetitionInWorklist ? [mockState.activeFixtures.petition] : [] },
    loading: false,
    error: null,
  }),
}));

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...actual,
    api: {
      ...actual.api,
      getParameters: vi.fn().mockImplementation(() => mockState.parametersError
        ? Promise.reject(new Error('Parameter unavailable'))
        : Promise.resolve(mockState.activeFixtures.parameters)),
      getInstrumentSources: vi.fn().mockResolvedValue([]),
      getQCResults: vi.fn().mockImplementation(() => Promise.resolve(mockState.activeFixtures.results)),
      getReturnedFlags: vi.fn().mockResolvedValue({}),
      saveQCResult: mockSaveQCResult,
      patch: vi.fn().mockResolvedValue({ data: { data: mockState.activeFixtures.petition } }),
      completeLabSlip: mockCompleteLabSlip,
      completePetitionTrack: mockCompletePetitionTrack,
    },
  };
});

describe("LabTestingDetailPage", () => {
  // ค่า ถพ. ที่ QC บันทึกแล้ว เพื่อให้ Lab กรอก %AI ได้
  const savedDensity: QCTestResult = { petitionId: "petition-1", itemSeq: 1, parameterId: "density-param", values: { "ค่าถพ.": "1.005" } } as QCTestResult;

  beforeEach(() => {
    mockNavigate.mockClear();
    mockRefreshPetition.mockClear();
    mockAuthRoles.roles = ["admin"];
    mockLocation.search = "";
    mockState.activeFixtures = fixtures;
    mockState.parametersError = false;
    mockState.includeActivePetitionInWorklist = false;
    mockSaveQCResult.mockReset();
    mockSaveQCResult.mockResolvedValue({});
    mockCompleteLabSlip.mockReset();
    mockCompleteLabSlip.mockResolvedValue(fixtures.petition);
    mockCompletePetitionTrack.mockReset();
    mockCompletePetitionTrack.mockResolvedValue({
      ...fixtures.petition,
      labCompletedAt: "2026-07-13T03:00:00.000Z",
    });
  });

  it("ให้ admin กรอกผลของรายการที่มอบหมายให้ผู้อื่นได้", async () => {
    mockAuthRoles.roles = ["admin"];
    mockState.activeFixtures = {
      ...fixtures,
      petition: {
        ...fixtures.petition,
        assignedTo: { employeeId: "99999", name: "นายนคร อ่อนคง" },
      },
    };

    render(<LabTestingDetailPage />);

    expect((await screen.findAllByRole("spinbutton"))[0]).toBeEnabled();
  });

  // P-2612-0003: L174 รับแล้ว (กรอกครบ) L175 ยังไม่สแกนรับ → บันทึกเฉพาะใบ L174 ไม่เรียก /complete ทั้งคำร้อง
  it("บันทึกผลรายใบนำส่งได้ แม้ใบนำส่งอื่นของคำร้องยังไม่สแกนรับ", async () => {
    const item = { ...fixtures.petition.items[0], commonName: "CARTAP HYDROCHLORIDE 3% + FENOBUCARB 3% GR", sampleName: "CARTAP HYDROCHLORIDE 3% + FENOBUCARB 3% GR", sendToLab: true, sendToQc: false };
    const petition = {
      ...fixtures.petition,
      routeTargets: ["lab"],
      items: [{ ...item, seq: 1, batchNo: "B149" }, { ...item, seq: 2, batchNo: "B150" }],
      sampleLabelNumbers: { year: 2569, lab: "L174", groups: [{ key: "B149|", lab: "L174" }, { key: "B150|", lab: "L175" }] },
      labelReceipts: [{ key: "B149|", side: "lab" as const }],
      labReceivedAt: undefined,
    } as Petition;
    mockState.activeFixtures = {
      ...fixtures,
      petition,
      results: [{ petitionId: "petition-1", itemSeq: 1, parameterId: "param-1", values: { "%AI::cartap": "3.1", "%AI::fenobucarb": "3.05" } } as QCTestResult],
    };
    mockCompleteLabSlip.mockResolvedValue({ ...petition, labCompletedSlips: [{ slip: "L174/69", itemSeqs: [1] }] });
    render(<LabTestingDetailPage />);

    await screen.findAllByText(/L174\/69/);
    const save = await screen.findByRole("button", { name: "บันทึก" });
    fireEvent.click(save);
    await waitFor(() => expect(mockCompleteLabSlip).toHaveBeenCalledWith("petition-1", "L174/69", [1], expect.any(String)));
    expect(mockCompletePetitionTrack).not.toHaveBeenCalled();
  });

  it("บันทึกใบนำส่งปัจจุบันได้เมื่อกรอกครบทั้งคำร้อง แต่ใบอื่นยังรอยืนยันค่า ถพ.", async () => {
    const base = { ...fixtures.petition.items[0], sendToLab: true, sendToQc: true, sgConfirmedAt: "2026-12-09T01:00:00.000Z" };
    const petition = {
      ...fixtures.petition,
      dept: "production",
      sampleLabelNumbers: { year: 2569, groups: [{ key: "A1|", lab: "L227" }, { key: "A2|", lab: "L228" }] },
      labelReceipts: [{ key: "A1|", side: "lab" as const }, { key: "A2|", side: "lab" as const }],
      items: [{ ...base, seq: 1, batchNo: "A1" }, { ...base, seq: 2, batchNo: "A2", sgConfirmedAt: undefined }],
    } as Petition;
    mockState.activeFixtures = {
      ...fixtures,
      petition,
      results: [
        fixtures.results[0],
        { ...fixtures.results[0], itemSeq: 2, values: { "%AI::abamectin": "1.8" } },
      ],
    };
    mockCompleteLabSlip.mockResolvedValue({ ...petition, labCompletedSlips: [{ slip: "L227/69", itemSeqs: [1] }] });

    render(<LabTestingDetailPage />);

    const save = await screen.findByRole("button", { name: "บันทึก" });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);
    await waitFor(() => expect(mockCompleteLabSlip).toHaveBeenCalledWith("petition-1", "L227/69", [1], expect.any(String)));
    expect(mockCompletePetitionTrack).not.toHaveBeenCalled();
  });

  it("prints the analysis calculation sheet with the current form value", async () => {
    // ยาน้ำส่ง Lab+QC: QC ยืนยันค่า ถพ. แล้วจึงพิมพ์ใบคำนวณได้
    const confirmed = { ...fixtures.petition, items: [{ ...fixtures.petition.items[0], sgConfirmedAt: "2026-07-13T02:00:00.000Z" }] } as Petition;
    mockState.activeFixtures = { ...fixtures, petition: confirmed, results: [...fixtures.results, savedDensity] };
    render(<LabTestingDetailPage />);

    const label = await screen.findByText("เลขที่ Standard");
    let box: HTMLElement | null = label.parentElement;
    while (box && !box.querySelector("input")) box = box.parentElement;
    const standardInput = box!.querySelector("input")!;
    fireEvent.change(standardInput, { target: { value: "03458" } });
    await waitFor(() => expect(standardInput).toHaveValue("03458"));
    fireEvent.keyDown(screen.getByRole("button", { name: "พิมพ์เอกสาร" }), { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "ใบคำนวณ" }));

    const preview = screen.getByRole("region", { name: "ใบคำนวณผลวิเคราะห์" });
    expect(within(preview).getByText("03458")).toBeInTheDocument();
  });

  it("ใบรายงานผลการวิเคราะห์แสดงเฉพาะรายการที่หน้านี้เปิดอยู่", async () => {
    const two = { ...fixtures.petition, routeTargets: ["lab"], items: [
      { ...fixtures.petition.items[0], seq: 1, commonName: "ITEM ONE", sampleName: "ITEM ONE", batchNo: "478", sampleId: "3679", sendToLab: true, sendToQc: false },
      { ...fixtures.petition.items[0], seq: 2, commonName: "ITEM TWO", sampleName: "ITEM TWO", batchNo: "479", sampleId: "3680", sendToLab: true, sendToQc: false },
    ] } as Petition;
    mockState.activeFixtures = { ...fixtures, petition: two };
    render(<LabTestingDetailPage />);

    fireEvent.keyDown(await screen.findByRole("button", { name: "พิมพ์เอกสาร" }), { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "ใบรายงานผลการวิเคราะห์" }));

    const preview = await screen.findByRole("region", { name: "ใบรายงานผลการวิเคราะห์" });
    expect(within(preview).getByText("ITEM ONE")).toBeInTheDocument();
    expect(within(preview).queryByText("ITEM TWO")).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "ใบรายงานผลการวิเคราะห์" })).not.toBeInTheDocument();
  });

  it("ใบรายงานผลการวิเคราะห์เปิด-ปิด-เปิดซ้ำได้", async () => {
    const one = { ...fixtures.petition, routeTargets: ["lab"], items: [
      { ...fixtures.petition.items[0], seq: 1, commonName: "ITEM ONE", sampleName: "ITEM ONE", batchNo: "478", sendToLab: true, sendToQc: false },
    ] } as Petition;
    mockState.activeFixtures = { ...fixtures, petition: one };
    render(<LabTestingDetailPage />);

    for (let i = 0; i < 2; i += 1) {
      fireEvent.keyDown(await screen.findByRole("button", { name: "พิมพ์เอกสาร" }), { key: "Enter" });
      fireEvent.click(await screen.findByRole("menuitem", { name: "ใบรายงานผลการวิเคราะห์" }));
      const preview = await screen.findByRole("region", { name: "ใบรายงานผลการวิเคราะห์" });
      expect(within(preview).getByText("ITEM ONE")).toBeInTheDocument();
      fireEvent.click(within(preview).getByRole("button", { name: "ปิดตัวอย่าง" }));
      await waitFor(() => expect(screen.queryByRole("region", { name: "ใบรายงานผลการวิเคราะห์" })).not.toBeInTheDocument());
    }
  });

  it("QC ยังไม่ยืนยันค่า ถพ.: กรอกได้ แต่ใบคำนวณถูกปิดพร้อมข้อความรอยืนยันค่า ถพ. ส่วนใบรายงานยังเปิดได้", async () => {
    mockState.activeFixtures = { ...fixtures, results: [...fixtures.results, savedDensity] };
    render(<LabTestingDetailPage />);

    const label = await screen.findByText("เลขที่ Standard");
    let box: HTMLElement | null = label.parentElement;
    while (box && !box.querySelector("input")) box = box.parentElement;
    expect(box!.querySelector("input")).not.toBeDisabled();
    expect(screen.getByTestId("lab-sg-pending")).toHaveTextContent("รอยืนยันค่า ถพ.: ABAMECTIN 1.8% W/V EC (A1)");
    fireEvent.keyDown(screen.getByRole("button", { name: "พิมพ์เอกสาร" }), { key: "Enter" });
    expect(await screen.findByRole("menuitem", { name: "ใบคำนวณ" })).toHaveAttribute("data-disabled");
    expect(screen.getByRole("menuitem", { name: "ใบรายงานผลการวิเคราะห์" })).not.toHaveAttribute("data-disabled");
  });

  it("shows label-tolerance criteria and saved-by metadata beside the parameter field name", async () => {
    render(<LabTestingDetailPage />);

    const fieldName = await screen.findByText(/%AI — ABAMECTIN/);

    await waitFor(() => {
      expect(screen.getByText(/เกณฑ์กรม 1\.7100–1\.8900 %/)).toBeInTheDocument();
    });

    const headerRow = fieldName.closest("div");
    expect(headerRow).not.toBeNull();
    expect(within(headerRow as HTMLElement).getByText(/เกณฑ์กรม 1\.7100–1\.8900 %/)).toBeInTheDocument();
    expect(within(headerRow as HTMLElement).getByText(/กรอกโดย พรหมพิริยะ ทองรุ่งรัตนกุล เมื่อ/)).toBeInTheDocument();
    expect(screen.queryByText(/เกณฑ์กลาง 1\.7100–1\.8900 %/)).not.toBeInTheDocument();
  });

  it("shows a separate %AI input set for each substance of a mixed product", async () => {
    mockState.activeFixtures = {
      ...fixtures,
      petition: {
        ...fixtures.petition,
        items: [{ ...fixtures.petition.items[0], sampleName: "ABAMECTIN 1.8% + EMAMECTIN 2% W/V EC", commonName: "ABAMECTIN 1.8% + EMAMECTIN 2% W/V EC" }],
      },
      results: [{
        ...fixtures.results[0],
        values: {
          "Area Inj.1::abamectin": "10", "Area Inj.2::abamectin": "20", "Area Inj.3::abamectin": "30",
          "Area Inj.1::emamectin": "100", "Area Inj.2::emamectin": "200", "Area Inj.3::emamectin": "300",
        },
      }],
    };
    render(<LabTestingDetailPage />);

    const first = await screen.findByRole("region", { name: "ชุด %AI สารที่ 1: ABAMECTIN" });
    const second = screen.getByRole("region", { name: "ชุด %AI สารที่ 2: EMAMECTIN" });
    expect(within(first).getByText("Area Inj.1")).toBeInTheDocument();
    expect(within(first).getByText(/%AI — ABAMECTIN/)).toBeInTheDocument();
    expect(within(first).getByDisplayValue("20.00")).toBeInTheDocument();
    expect(within(second).getByText(/%AI — EMAMECTIN/)).toBeInTheDocument();
    expect(within(second).getByDisplayValue("200.00")).toBeInTheDocument();
    expect(within(second).queryByDisplayValue("20.00")).not.toBeInTheDocument();
    const abamectinSummary = screen.getByRole("complementary", { name: "ABAMECTIN" });
    const emamectinSummary = screen.getByRole("complementary", { name: "EMAMECTIN" });
    expect(within(within(abamectinSummary).getByText("Area Injection").closest("li")!).getByText(/^ครบ/)).toBeInTheDocument();
    expect(within(within(emamectinSummary).getByText("Area Injection").closest("li")!).getByText(/^ครบ/)).toBeInTheDocument();
  });

  it("แสดงเฉพาะชุดคำนวณของสารที่มอบหมายให้ผู้ใช้", async () => {
    const name = "CARTAP HYDROCHLORIDE 3% + FENOBUCARB 3% GR";
    const base = `${name.toLowerCase()}||${name.toLowerCase()}`;
    mockAuthRoles.roles = ["lab-analyze"];
    mockState.activeFixtures = {
      ...fixtures,
      petition: {
        ...fixtures.petition,
        items: [{ ...fixtures.petition.items[0], sampleName: name, commonName: name, sendToLab: true }],
        substanceAssignments: [
          { employeeId: "11650", name: "พรหมพิริยะ ทองรุ่งรัตนกุล", groupKey: `${base}$$0` },
          { employeeId: "E2", name: "ผู้รับ Feno", groupKey: `${base}$$1` },
        ],
      },
      results: [],
    };
    render(<LabTestingDetailPage />);

    expect(await screen.findByRole("region", { name: /ชุด %AI สารที่ 1: CARTAP/ })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: /FENOBUCARB/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("complementary", { name: "FENOBUCARB" })).not.toBeInTheDocument();
  });

  it("shows the FG %AI parameter for a production petition without an item code", async () => {
    mockState.activeFixtures = {
      ...fixtures,
      petition: {
        ...fixtures.petition,
        dept: "production",
        items: (fixtures.petition.items ?? []).map((item) => ({ ...item, itemNo: "", sampleId: "P-2610-0003", testItems: "" })),
      },
      parameters: fixtures.parameters.map((parameter) => ({ ...parameter, name: "%AI", applyAll: false, categories: ["FG"] })),
    };

    render(<LabTestingDetailPage />);

    expect(await screen.findByText("Area Inj.1")).toBeInTheDocument();
    expect(screen.queryByText(/ยังไม่มีพารามิเตอร์ Lab ที่ตรงกับตัวอย่างนี้/)).not.toBeInTheDocument();
  });

  it("shows the sent quantity beside the Lab sample, including individual quantities", async () => {
    mockState.activeFixtures = {
      ...fixtures,
      petition: {
        ...fixtures.petition,
        items: [
          { ...fixtures.petition.items[0], labelQuantity: "100 ml" },
          { ...fixtures.petition.items[0], seq: 2, batchNo: "OTHER-BATCH-1", labelQuantity: "5 g, 6 g", labelQuantities: ["5 g", "6 g"] },
        ],
      },
    };

    render(<LabTestingDetailPage />);

    expect(await screen.findByText("ปริมาณที่ส่ง: 100 ml")).toBeInTheDocument();
    expect(screen.getByText("ปริมาณที่ส่ง: ตัวอย่างที่ 1: 5 g · ตัวอย่างที่ 2: 6 g")).toBeInTheDocument();
    expect(await screen.findAllByText("Area Inj.1")).toHaveLength(2);
  });

  it("shows a sample sent to both QC and Lab once even when an old petition listed it twice", async () => {
    mockState.activeFixtures = {
      ...fixtures,
      petition: {
        ...fixtures.petition,
        items: [
          { ...fixtures.petition.items[0] },
          { ...fixtures.petition.items[0], seq: 2 },
        ],
      },
    };

    render(<LabTestingDetailPage />);

    expect(await screen.findAllByText("Area Inj.1")).toHaveLength(1);
  });

  it("expands a legacy %AI parameter into input, average, and RSD fields", async () => {
    render(<LabTestingDetailPage />);

    expect(await screen.findByText("Area Inj.1")).toBeInTheDocument();
    expect(screen.getByText("Area Inj.3")).toBeInTheDocument();
    expect(screen.getByText("% Sample 1")).toBeInTheDocument();
    expect(screen.getByText("% Sample 3")).toBeInTheDocument();
    expect(screen.getByText("Area Average")).toBeInTheDocument();
    expect(screen.getAllByText("% Sample %RSD").length).toBeGreaterThan(0);
    expect(screen.getByText("เลขที่ Standard")).toBeInTheDocument();
    expect(screen.getByText("ค่า Correlation coefficient ( r ) ที่ได้")).toBeInTheDocument();
    expect(screen.getByText("Mid-level Standard Conc. (mg/mL)")).toBeInTheDocument();
    expect(screen.getByText("CCS Conc. (mg/mL)")).toBeInTheDocument();
    expect(screen.getByText("% Difference")).toBeInTheDocument();
    expect(screen.getByText("CCS Result")).toBeInTheDocument();
    expect(
      screen.getByText("การตรวจสอบ CCS").compareDocumentPosition(screen.getByText("ผลตัวอย่าง"))
      & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  it("แก้ไข Standard ของแต่ละตัวอย่างชื่อยาเดียวกันแยกกัน", async () => {
    mockState.activeFixtures = {
      ...fixtures,
      petition: {
        ...fixtures.petition,
        items: [
          { ...fixtures.petition.items[0], sampleName: "BROMADIOLONE 0.005% W/W", commonName: "BROMADIOLONE 0.005% W/W", batchNo: "A1" },
          { ...fixtures.petition.items[0], seq: 2, sampleId: "sample-2", sampleName: "BROMADIOLONE 0.005% W/W", commonName: "BROMADIOLONE 0.005% W/W", batchNo: "A2" },
        ],
      },
      results: [
        { ...fixtures.results[0], values: { ...fixtures.results[0].values, "เลขที่ Standard": "" } },
        { ...fixtures.results[0], itemSeq: 2, sampleId: "sample-2", values: { ...fixtures.results[0].values, "เลขที่ Standard": "03" } },
      ],
    };

    render(<LabTestingDetailPage />);

    const labels = await screen.findAllByText("เลขที่ Standard");
    const inputs = labels.map((label) => {
      let box: HTMLElement | null = label.parentElement;
      while (box && !box.querySelector("input")) box = box.parentElement;
      return box!.querySelector("input")!;
    });
    fireEvent.change(inputs[0], { target: { value: "03458" } });

    await waitFor(() => expect(inputs[0]).toHaveValue("03458"));
    await waitFor(() => expect(mockSaveQCResult).toHaveBeenCalledWith(expect.objectContaining({ itemSeq: 1, fieldLabel: "เลขที่ Standard", value: "03458" })));
    expect(mockSaveQCResult).not.toHaveBeenCalledWith(expect.objectContaining({ itemSeq: 2, fieldLabel: "เลขที่ Standard", value: "03458" }));
  });

  it("calculates CCS difference and shows Pass or No pass with status color", async () => {
    mockState.activeFixtures = {
      ...fixtures,
      results: [{
        ...fixtures.results[0],
        values: {
          ...fixtures.results[0].values,
          "Mid-level Standard Conc. (mg/mL)": "0.500",
          "CCS Conc. (mg/mL)": "0.525",
        },
      }],
    };
    render(<LabTestingDetailPage />);

    expect(await screen.findByDisplayValue("5.00")).toBeDisabled();
    const result = screen.getByDisplayValue("Pass");
    expect(result).toBeDisabled();
    expect(result).toHaveClass("text-emerald-700");
    expect(screen.getByText("เกณฑ์ ≤ 10%")).toBeInTheDocument();
  });

  it("shows a failed CCS result in red", async () => {
    mockState.activeFixtures = {
      ...fixtures,
      results: [{
        ...fixtures.results[0],
        values: {
          ...fixtures.results[0].values,
          "Mid-level Standard Conc. (mg/mL)": "0.500",
          "CCS Conc. (mg/mL)": "0.560",
        },
      }],
    };
    render(<LabTestingDetailPage />);

    const result = await screen.findByDisplayValue("No pass");
    expect(result).toHaveClass("text-destructive");
  });

  it("lets Lab enter Control Sample and its acceptance range on %AI, saved with the result", async () => {
    mockState.activeFixtures = {
      ...fixtures,
      petition: {
        ...fixtures.petition,
        items: fixtures.petition.items.map((item) => ({ ...item, testItems: "Active Ingredient, ค่า ถพ." })),
      },
      parameters: [
        ...fixtures.parameters,
        { _id: "density-param", name: "ค่า ถพ.", scope: "qc", shareWithLab: true, applyAll: true, multiEntry: true, valueFields: [{ label: "ค่าถพ.", type: "number" }] },
      ],
      results: [{ petitionId: "petition-1", itemSeq: 1, parameterId: "density-param", values: {}, entries: [{ "ค่าถพ.::abamectin": 1.005 }] }],
    };
    render(<LabTestingDetailPage />);

    const label = await screen.findByText("Control Sample");
    expect(screen.getByText("Control ช่วงต่ำสุด")).toBeInTheDocument();
    expect(screen.getByText("Control ช่วงสูงสุด")).toBeInTheDocument();

    let box: HTMLElement | null = label.parentElement;
    while (box && !box.querySelector("input")) box = box.parentElement;
    const input = box!.querySelector("input")!;
    await waitFor(() => expect(input).toBeEnabled());
    fireEvent.change(input, { target: { value: "0.24949" } });

    await waitFor(() => {
      expect(mockSaveQCResult).toHaveBeenCalledWith(expect.objectContaining({ fieldLabel: "Control Sample", value: "0.24949" }));
    }, { timeout: 2000 });
  });

  it("enables final save and persists calculated %AI with the substance key", async () => {
    mockState.activeFixtures = {
      ...fixtures,
      petition: {
        ...fixtures.petition,
        items: fixtures.petition.items.map((item) => ({ ...item, testItems: "Active Ingredient, ค่า ถพ." })),
      },
      parameters: [
        ...fixtures.parameters.map((parameter) => ({
          ...parameter,
          valueFields: parameter.valueFields.map((field) => ({ ...field, required: true })),
        })),
        { _id: "density-param", name: "ค่า ถพ.", scope: "qc", shareWithLab: true, applyAll: true, multiEntry: true, valueFields: [{ label: "ค่าถพ.", type: "number" }] },
      ],
      // ค่า ถพ. จากเครื่อง DMA 501 ถูกเก็บเป็นรายการย่อยแบบรายสาร
      results: [{ petitionId: "petition-1", itemSeq: 1, parameterId: "density-param", values: {}, entries: [{ "ค่าถพ.::abamectin": 1.005 }] }],
    };

    render(<LabTestingDetailPage />);

    expect(await screen.findByRole("button", { name: "บันทึกแบบร่าง" })).toBeInTheDocument();
    const inputs = screen.getAllByRole("spinbutton");
    ["3.545", "3.545", "3.545", "69.0548", "67.0587", "70.0587"].forEach((value, index) => {
      fireEvent.change(inputs[index], { target: { value } });
    });

    // 68.7241 × 1.005
    expect(await screen.findByDisplayValue("69.07")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "บันทึก" })).toBeInTheDocument());
    await waitFor(() => {
      expect(mockSaveQCResult).toHaveBeenCalledWith(expect.objectContaining({ fieldLabel: "%AI::abamectin" }));
    }, { timeout: 2000 });
  });

  it("enables final save for legacy results without persisted calculated fields", async () => {
    const requiredCalculatedFields = [
      "Area Average", "Area %RSD", "% Difference", "CCS Result",
      "% Sample Average", "% Sample %RSD", "%AI",
    ];
    mockState.activeFixtures = {
      ...fixtures,
      petition: {
        ...fixtures.petition,
        items: fixtures.petition.items.map((item) => ({
          ...item,
          testItems: "Active Ingredient, ค่า ถพ.",
          sgConfirmedAt: "2026-07-13T02:00:00.000Z",
        })),
      },
      parameters: [
        {
          ...fixtures.parameters[0],
          valueFields: requiredCalculatedFields.map((label) => ({ label, type: "number" as const, required: true })),
        },
        { _id: "density-param", name: "ค่า ถพ.", scope: "qc", shareWithLab: true, applyAll: true, multiEntry: true, valueFields: [{ label: "ค่าถพ.", type: "number" }] },
      ],
      results: [
        {
          petitionId: "petition-1",
          itemSeq: 1,
          parameterId: "param-1",
          values: {
            "Area Inj.1::abamectin": "3.545",
            "Area Inj.2::abamectin": "3.545",
            "Area Inj.3::abamectin": "3.545",
            "% Sample 1::abamectin": "69.0548",
            "% Sample 2::abamectin": "67.0587",
            "% Sample 3::abamectin": "70.0587",
            "Mid-level Standard Conc. (mg/mL)": "1",
            "CCS Conc. (mg/mL)": "1.01",
          },
        } as QCTestResult,
        { petitionId: "petition-1", itemSeq: 1, parameterId: "density-param", values: {}, entries: [{ "ค่าถพ.::abamectin": 1.005 }] } as QCTestResult,
      ],
    };

    render(<LabTestingDetailPage />);

    expect(await screen.findByDisplayValue("69.07")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "บันทึก" }));
    await waitFor(() => expect(mockCompletePetitionTrack).toHaveBeenCalledWith(
      "petition-1",
      "lab",
      expect.any(String),
      undefined,
      expect.any(Array),
    ));
  });

  // P-2612-0033: กรอก Sample ก่อน QC ใส่ ถพ. → %AI ถูกบันทึกว่าง แม้จอคำนวณได้ หน้าผล Lab จึงเป็น "-"
  it("บันทึก %AI ที่คำนวณได้ เมื่อค่า ถพ. มาทีหลังผล Sample", async () => {
    const base = { ...fixtures.petition.items[0], testItems: "Active Ingredient, ค่า ถพ." };
    mockState.activeFixtures = {
      ...fixtures,
      petition: { ...fixtures.petition, items: [{ ...base, seq: 1, sendToQc: true, sendToLab: false }, { ...base, seq: 2, sendToQc: false, sendToLab: true }] },
      parameters: [
        ...fixtures.parameters,
        { _id: "density-param", name: "ค่า ถพ.", scope: "qc", shareWithLab: true, applyAll: true, multiEntry: true, valueFields: [{ label: "ค่าถพ.", type: "number" }] },
      ],
      results: [
        { petitionId: "petition-1", itemSeq: 2, parameterId: "param-1", values: { "% Sample 1": "14.52", "% Sample 2": "14.52", "% Sample 3": "14.52", "%AI": "" } } as QCTestResult,
        { petitionId: "petition-1", itemSeq: 1, parameterId: "density-param", values: {}, entries: [{ "ค่าถพ.::abamectin": 1.066 }] } as QCTestResult,
      ],
    };

    render(<LabTestingDetailPage />);

    // 14.52 × 1.066
    await waitFor(() => expect(mockSaveQCResult).toHaveBeenCalledWith(expect.objectContaining({ itemSeq: 2, fieldLabel: "%AI::abamectin", value: "15.48" })), { timeout: 3000 });
    // render หลายรอบ (autosave + state update) ต้องบันทึกครั้งเดียว
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(mockSaveQCResult.mock.calls.filter(([arg]) => arg.fieldLabel === "%AI::abamectin")).toHaveLength(1);
  });

  const aiAfterDensityFixtures = (aiValue: string, petitionOver: Partial<Petition> = {}): typeof fixtures => {
    const base = { ...fixtures.petition.items[0], testItems: "Active Ingredient, ค่า ถพ." };
    return {
      ...fixtures,
      petition: { ...fixtures.petition, ...petitionOver, items: [{ ...base, seq: 1, sendToQc: true, sendToLab: false }, { ...base, seq: 2, sendToQc: false, sendToLab: true }] } as typeof fixtures.petition,
      parameters: [
        ...fixtures.parameters,
        { _id: "density-param", name: "ค่า ถพ.", scope: "qc", shareWithLab: true, applyAll: true, multiEntry: true, valueFields: [{ label: "ค่าถพ.", type: "number" }] },
      ],
      results: [
        { petitionId: "petition-1", itemSeq: 2, parameterId: "param-1", values: { "% Sample 1": "14.52", "% Sample 2": "14.52", "% Sample 3": "14.52", "%AI::abamectin": aiValue } } as QCTestResult,
        { petitionId: "petition-1", itemSeq: 1, parameterId: "density-param", values: {}, entries: [{ "ค่าถพ.::abamectin": 1.066 }] } as QCTestResult,
      ],
    };
  };

  it("ให้ Lab กรอกและบันทึกค่า ถพ. เพื่อคำนวณ %AI ของ ABAMECTIN EC เฉพาะเมื่อไม่มีคู่ QC", async () => {
    const item = { ...fixtures.petition.items[0], sendToLab: true, sendToQc: false };
    mockState.activeFixtures = {
      ...fixtures,
      petition: { ...fixtures.petition, items: [item] },
      results: [{ ...fixtures.results[0], values: { "% Sample 1": "14.52", "% Sample 2": "14.52", "% Sample 3": "14.52" } }],
    };

    const { unmount } = render(<LabTestingDetailPage />);
    const density = await screen.findByRole("spinbutton", { name: /ค่า ถพ\./ });
    await waitFor(() => expect(density).toBeEnabled());
    expect(density).toHaveValue(null);
    fireEvent.change(density, { target: { value: "1.066" } });
    fireEvent.blur(density);

    // ค่าเฉลี่ย 14.52 × ค่า ถพ. 1.066 ปัดเป็น 15.48
    expect(await screen.findByDisplayValue("15.48")).toBeInTheDocument();
    await waitFor(() => {
      const saved = { itemSeq: 1, parameterId: "param-1" };
      expect(mockSaveQCResult).toHaveBeenCalledWith(expect.objectContaining({ ...saved, fieldLabel: "ค่าถพ.", value: "1.066" }));
      expect(mockSaveQCResult).toHaveBeenCalledWith(expect.objectContaining({ ...saved, fieldLabel: "%AI::abamectin", value: "15.48" }));
    }, { timeout: 3000 });

    unmount();
    mockState.activeFixtures.petition = {
      ...mockState.activeFixtures.petition,
      items: [item, { ...item, seq: 2, sendToLab: false, sendToQc: true }],
    };
    render(<LabTestingDetailPage />);

    await screen.findAllByDisplayValue("14.52");
    expect(screen.queryByRole("spinbutton", { name: /ค่า ถพ\./ })).not.toBeInTheDocument();
  });

  it("ไม่บันทึก %AI ซ้ำเมื่อค่าที่บันทึกตรงกับค่าคำนวณแล้ว", async () => {
    mockState.activeFixtures = aiAfterDensityFixtures("15.48");
    render(<LabTestingDetailPage />);
    expect(await screen.findByDisplayValue("15.48")).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(mockSaveQCResult.mock.calls.filter(([arg]) => arg.fieldLabel === "%AI::abamectin")).toHaveLength(0);
  });

  it("ช่องที่ล็อก (Lab ออกผลแล้ว) ไม่บันทึก %AI อัตโนมัติ", async () => {
    mockState.activeFixtures = aiAfterDensityFixtures("", { labApprovedAt: "2026-07-13T03:00:00.000Z" } as Partial<Petition>);
    render(<LabTestingDetailPage />);
    expect(await screen.findByDisplayValue("15.48")).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(mockSaveQCResult.mock.calls.filter(([arg]) => arg.fieldLabel === "%AI::abamectin")).toHaveLength(0);
  });

  // ตามที่เกิดกับคำร้อง P-2611-0068: รายการ 1 ส่ง QC (มีค่า ถพ.) รายการ 2 ส่ง Lab อย่างเดียว batch เดียวกัน
  it("multiplies %AI by the density QC saved on the QC-only item of the same batch", async () => {
    const base = { ...fixtures.petition.items[0], testItems: "Active Ingredient, ค่า ถพ." };
    mockState.activeFixtures = {
      ...fixtures,
      petition: {
        ...fixtures.petition,
        items: [
          { ...base, seq: 1, sendToQc: true, sendToLab: false },
          { ...base, seq: 2, sendToQc: false, sendToLab: true },
        ],
      },
      parameters: [
        ...fixtures.parameters,
        { _id: "density-param", name: "ค่า ถพ.", scope: "qc", shareWithLab: true, applyAll: true, multiEntry: true, valueFields: [{ label: "ค่าถพ.", type: "number" }, { label: "อุณหภูมิ", type: "number" }] },
      ],
      results: [{ petitionId: "petition-1", itemSeq: 1, parameterId: "density-param", values: {}, entries: [{ "ค่าถพ.::abamectin": "1.060", "อุณหภูมิ": "30.0" }] }],
    };

    render(<LabTestingDetailPage />);

    await screen.findByText("Area Inj.1");
    const inputs = screen.getAllByRole("spinbutton");
    await waitFor(() => expect(inputs[0]).toBeEnabled());
    ["801.5579", "800.9444", "802.3262", "14.766", "14.763", "14.738"].forEach((value, index) => {
      fireEvent.change(inputs[index], { target: { value } });
    });

    // 14.7557 × 1.060
    expect(await screen.findByDisplayValue("15.64")).toBeInTheDocument();
  });

  // ตามที่เกิดกับ P-2612-0034: รับ L205 และ L206 แล้ว แต่ QC บันทึก ถพ. ให้ L205 เพียงใบเดียว
  // แต่ละใบนำส่งกรอก Lab ได้ แม้ QC ยังไม่ได้บันทึกค่า ถพ. ของใบนั้น
  it("allows Lab input per received slip even when one slip has no density", async () => {
    mockState.includeActivePetitionInWorklist = true;
    const base = {
      ...fixtures.petition.items[0],
      sampleName: "GLYPHOSATE ISOPROPYLAMMONIUM 48% W/V SL (IPA)",
      commonName: "GLYPHOSATE ISOPROPYLAMMONIUM 48% W/V SL (IPA)",
      testItems: "Active Ingredient, ค่า ถพ.",
    };
    mockState.activeFixtures = {
      ...fixtures,
      petition: {
        ...fixtures.petition,
        dept: "production",
        labReceivedAt: undefined,
        sampleLabelNumbers: {
          year: 2569,
          groups: [
            { key: "26S-GLY48-059|", qc: "P415", lab: "L205" },
            { key: "26S-GLY48-060|", qc: "P416", lab: "L206" },
          ],
        },
        labelReceipts: [
          { key: "26S-GLY48-059|", side: "qc", receivedAt: "2026-12-04T06:38:45.071Z" },
          { key: "26S-GLY48-059|", side: "lab", receivedAt: "2026-12-04T06:52:21.964Z" },
          { key: "26S-GLY48-060|", side: "qc", receivedAt: "2026-12-04T07:01:00.000Z" },
          { key: "26S-GLY48-060|", side: "lab", receivedAt: "2026-12-04T07:02:00.000Z" },
        ],
        items: [
          { ...base, seq: 1, sampleId: "sample-059", batchNo: "26S-GLY48-059", sendToQc: true, sendToLab: false },
          { ...base, seq: 2, sampleId: "sample-059", batchNo: "26S-GLY48-059", sendToQc: false, sendToLab: true },
          { ...base, seq: 3, sampleId: "sample-060", batchNo: "26S-GLY48-060", sendToQc: true, sendToLab: false },
          { ...base, seq: 4, sampleId: "sample-060", batchNo: "26S-GLY48-060", sendToQc: false, sendToLab: true },
        ],
      } as unknown as typeof fixtures.petition,
      parameters: [
        ...fixtures.parameters,
        { _id: "density-param", name: "ค่า ถพ.", scope: "qc", shareWithLab: true, applyAll: true, multiEntry: true, valueFields: [{ label: "ค่าถพ.", type: "number" }, { label: "อุณหภูมิ", type: "number" }] },
      ],
      results: [{ petitionId: "petition-1", itemSeq: 1, parameterId: "density-param", values: {}, entries: [{ "อุณหภูมิ": 30, "ค่าถพ.::glyphosate": 1.156 }] }],
    };

    render(<LabTestingDetailPage />);

    await screen.findByText("Area Inj.1");
    await waitFor(() => expect(screen.getAllByRole("spinbutton")[0]).toBeEnabled());
    expect(screen.queryByText(/รอ QC เลือกและบันทึกค่าถพ/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /L206\/69/ }));
    await waitFor(() => expect(screen.getAllByRole("spinbutton")[0]).toBeEnabled());
    expect(screen.getByText(/กรอกและบันทึกร่างได้/)).toBeInTheDocument();
  });

  it("allows Lab inputs before QC selects and saves a density value", async () => {
    const densityParameter: ParameterItem = {
      _id: "density-param",
      name: "ค่า ถพ.",
      scope: "qc",
      shareWithLab: true,
      applyAll: true,
      valueFields: [{ label: "ค่าถพ.", type: "number", unit: "g/cm³" }],
    };
    mockState.activeFixtures = {
      ...fixtures,
      petition: {
        ...fixtures.petition,
        items: fixtures.petition.items.map((item) => ({ ...item, testItems: "Active Ingredient, ค่า ถพ." })),
      },
      parameters: [...fixtures.parameters, densityParameter],
      results: fixtures.results,
    };

    render(<LabTestingDetailPage />);
    expect((await screen.findAllByRole("spinbutton"))[0]).toBeEnabled();
    expect(screen.getByText(/กรอกและบันทึกร่างได้/)).toBeInTheDocument();

    mockState.activeFixtures = {
      ...mockState.activeFixtures,
      results: [...fixtures.results, {
        petitionId: "petition-1",
        itemSeq: 1,
        parameterId: "density-param",
        values: { "ค่าถพ.": "1.005" },
      }],
    };
    fireEvent.click(screen.getByRole("button", { name: "ตรวจค่าอีกครั้ง" }));
    expect(mockRefreshPetition).toHaveBeenCalledOnce();
    await waitFor(() => expect((screen.getAllByRole("spinbutton"))[0]).not.toBeDisabled());
    expect(screen.queryByText(/รอ QC เลือกและบันทึกค่าถพ/)).not.toBeInTheDocument();
  });

  it("shows only Lab-scope parameters for R&D petitions", async () => {
    mockState.activeFixtures = researchFixtures;

    render(<LabTestingDetailPage />);

    expect(await screen.findByText("Lab value")).toBeInTheDocument();
    expect(screen.queryByText("QC value")).not.toBeInTheDocument();
  });

  it("opens saved Lab results read-only with edit and clear actions", async () => {
    mockState.activeFixtures = {
      ...fixtures,
      results: [...fixtures.results, savedDensity],
      petition: { ...fixtures.petition, labCompletedAt: "2026-07-13T03:00:00.000Z" },
    };

    render(<LabTestingDetailPage />);

    expect((await screen.findAllByRole("spinbutton"))[0]).toBeDisabled();
    expect(screen.getByRole("button", { name: /แก้ไข/ })).toBeEnabled();
    expect(screen.getByRole("button", { name: /ล้างค่า/ })).toBeEnabled();
    expect(screen.queryByRole("button", { name: /^บันทึก/ })).not.toBeInTheDocument();
  });

  it("unlocks saved Lab results while an edit is open", async () => {
    mockState.activeFixtures = {
      ...fixtures,
      results: [...fixtures.results, savedDensity],
      petition: {
        ...fixtures.petition,
        labCompletedAt: "2026-07-13T03:00:00.000Z",
        labEditSession: { startedAt: "2026-07-13T03:10:00.000Z", reason: "ใส่ค่าผิด" },
      },
    };

    render(<LabTestingDetailPage />);

    expect((await screen.findAllByRole("spinbutton"))[0]).not.toBeDisabled();
    expect(screen.getByRole("button", { name: /บันทึก/ })).toBeEnabled();
    expect(screen.getByRole("button", { name: "ยกเลิก" })).toBeEnabled();
  });

  it.each(["admin", "lab-head"])("role %s เปิดแก้และบันทึกได้เฉพาะ itemSeqs ของใบนำส่งใน session", async (role) => {
    mockAuthRoles.roles = [role];
    const base = { ...fixtures.petition.items[0], sendToLab: true };
    mockState.activeFixtures = {
      ...fixtures,
      parameters: [{
        ...fixtures.parameters[0],
        valueFields: [
          { label: "% Sample 1", type: "number" },
          { label: "% Sample 2", type: "number" },
          { label: "% Sample 3", type: "number" },
        ],
      }],
      petition: {
        ...fixtures.petition,
        items: [
          { ...base, seq: 1, batchNo: "A1" },
          { ...base, seq: 2, batchNo: "A2" },
          { ...base, seq: 3, batchNo: "A3" },
        ],
        sampleLabelNumbers: { year: 2569, groups: [
          { key: "A1|", lab: "L303" },
          { key: "A2|", lab: "L304" },
          { key: "A3|", lab: "L305" },
        ] },
        labCompletedSlips: [
          { slip: "L303/69", itemSeqs: [1], completedAt: "2026-07-13T03:00:00.000Z" },
          { slip: "L304/69", itemSeqs: [2], completedAt: "2026-07-13T03:05:00.000Z" },
        ],
        labEditSession: { startedAt: "2026-07-13T03:10:00.000Z", reason: "ใส่ค่าผิด", slip: "L303/69", itemSeqs: [1] },
      } as Petition,
      results: [{ ...fixtures.results[0], values: { "% Sample 1": "1.80", "% Sample 2": "1.81", "% Sample 3": "1.79" } }],
    };

    mockLocation.search = "?slip=L303%2F69";
    const { unmount } = render(<LabTestingDetailPage />);

    const target = (await screen.findAllByRole("spinbutton"))[0];
    expect(target).toBeEnabled();
    fireEvent.change(target, { target: { value: "1.95" } });
    fireEvent.blur(target);
    await waitFor(() => expect(mockSaveQCResult).toHaveBeenCalledWith(expect.objectContaining({ itemSeq: 1 })));

    unmount();
    mockLocation.search = "?slip=L304%2F69";
    const siblingView = render(<LabTestingDetailPage />);
    const sibling = (await screen.findAllByRole("spinbutton"))[0];
    expect(sibling).toBeDisabled();
    mockSaveQCResult.mockClear();
    fireEvent.change(sibling, { target: { value: "2.05" } });
    expect(mockSaveQCResult).not.toHaveBeenCalledWith(expect.objectContaining({ itemSeq: 2 }));

    siblingView.unmount();
    mockLocation.search = "?slip=L305%2F69";
    render(<LabTestingDetailPage />);
    expect((await screen.findAllByRole("spinbutton"))[0]).toBeDisabled();
  });

  it("locks Lab results after Lab approval for analysts", async () => {
    mockAuthRoles.roles = ["lab-analyze"];
    mockState.activeFixtures = {
      ...fixtures,
      petition: {
        ...fixtures.petition,
        status: "success",
        labCompletedAt: "2026-07-13T03:00:00.000Z",
        labApprovedAt: "2026-07-13T04:00:00.000Z",
      },
    };

    render(<LabTestingDetailPage />);

    expect((await screen.findAllByRole("spinbutton"))[0]).toBeDisabled();
    expect(screen.queryByRole("button", { name: /แก้ไข/ })).not.toBeInTheDocument();
  });

  it("lets the Lab head edit (but not clear) results after Lab approval", async () => {
    mockAuthRoles.roles = ["lab-head"];
    mockState.activeFixtures = {
      ...fixtures,
      results: [...fixtures.results, savedDensity],
      petition: {
        ...fixtures.petition,
        status: "approved",
        labCompletedAt: "2026-07-13T03:00:00.000Z",
        labApprovedAt: "2026-07-13T04:00:00.000Z",
      },
    };

    render(<LabTestingDetailPage />);

    expect(await screen.findByRole("button", { name: /แก้ไข/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /ล้างค่า/ })).not.toBeInTheDocument();
  });

  it("keeps an assigned Lab item visible and prevents completion when no parameter matches", async () => {
    mockState.activeFixtures = { ...fixtures, parameters: [] };

    render(<LabTestingDetailPage />);

    expect(await screen.findByText(/ยังไม่มีพารามิเตอร์ Lab ที่ตรงกับตัวอย่างนี้/)).toBeInTheDocument();
    expect(screen.getByText(/รายการที่ 1: ABAMECTIN/)).toBeInTheDocument();
    expect(screen.queryByText("ไม่มีตัวอย่างที่ส่งเข้า Lab ในคำร้องนี้")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "บันทึก" })).not.toBeInTheDocument();
  });

  it("explains a parameter loading failure without hiding the assigned item", async () => {
    mockState.parametersError = true;

    render(<LabTestingDetailPage />);

    expect(await screen.findByText(/โหลดพารามิเตอร์ Lab ไม่สำเร็จ/)).toBeInTheDocument();
    expect(screen.getByText(/รายการที่ 1: ABAMECTIN/)).toBeInTheDocument();
  });

  it("does not complete Lab while another routed item has no Lab parameter", async () => {
    mockState.activeFixtures = {
      ...fixtures,
      results: [...fixtures.results, savedDensity],
      petition: {
        ...fixtures.petition,
        items: [
          ...(fixtures.petition.items ?? []),
          { seq: 2, sampleName: "FIPRONIL 0.3% GR", batchNo: "26S-FPNO.3-156", testItems: "Unconfigured" },
        ],
      },
    };

    render(<LabTestingDetailPage />);

    expect(await screen.findByText(/ยังไม่มีพารามิเตอร์ Lab ที่ตรงกับตัวอย่างนี้/)).toBeInTheDocument();
    expect(screen.getByText(/รายการที่ 2: FIPRONIL/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "บันทึก" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "บันทึกแบบร่าง" })).toBeInTheDocument();
  });
});
