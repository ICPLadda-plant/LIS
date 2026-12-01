import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ParameterItem } from "@/lib/api";
import type { Petition, QCTestResult } from "@/types/petition.types";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import LabTestingDetailPage from "./LabTestingDetailPage";
const qc = new QueryClient();
const Page = () => <QueryClientProvider client={qc}><LabTestingDetailPage /></QueryClientProvider>;

const s = vi.hoisted(() => {
  const petition = {
    _id: "petition-1", petitionNo: "LIS-001", dept: "rm", status: "inProgress",
    submittedBy: { name: "x", submittedAt: "2026-07-13T01:00:00.000Z" },
    assignedTo: { employeeId: "11650", name: "พรหมพิริยะ ทองรุ่งรัตนกุล" },
    labReceivedAt: "2026-07-13T01:30:00.000Z", labReceivedBy: "พรหมพิริยะ ทองรุ่งรัตนกุล",
    items: [{ seq: 1, sampleName: "ABAMECTIN 1.8% W/V EC", commonName: "ABAMECTIN 1.8% W/V EC", batchNo: "A1", testItems: "Active Ingredient" }],
    createdAt: "2026-07-13T01:00:00.000Z", updatedAt: "2026-07-13T02:42:00.000Z",
  } as unknown as Petition;
  const parameters = [{ _id: "param-1", name: "Active Ingredient", scope: "lab", applyAll: true,
    valueFields: [{ label: "%AI", type: "number", unit: "%" }] }] as unknown as ParameterItem[];
  const results = [
    { petitionId: "petition-1", itemSeq: 1, parameterId: "param-1", values: { "Area Inj.1::abamectin": "9", "Area Inj.1": "9" } },
    { petitionId: "petition-1", itemSeq: 1, parameterId: "density-param", values: { "ค่าถพ.": "1.005" } },
  ] as unknown as QCTestResult[];
  return { petition, parameters, results, save: vi.fn() };
});

vi.mock("react-router-dom", () => ({ useParams: () => ({ id: "petition-1" }), useNavigate: () => vi.fn(), useLocation: () => ({ state: null }) }));
vi.mock("@/components/lis/AppLayout", () => ({ default: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock("@/components/lis/PageHeader", () => ({ default: () => <header /> }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { name: "พรหมพิริยะ ทองรุ่งรัตนกุล", email: "p@example.com", roles: ["admin"] } }) }));
vi.mock("@/hooks/useArrivalFlash", () => ({ useArrivalFlash: () => "" }));
vi.mock("@/context/ConfirmDialog", () => ({ useConfirm: () => vi.fn().mockResolvedValue(true) }));
vi.mock("@/hooks/useItemGroupMembership", () => ({ useItemGroupMembership: () => ({ get: () => [] }) }));
// usePetition polls every 30 s and returns a NEW object each time (same data)
vi.mock("@/hooks/usePetition", () => ({
  usePetition: () => ({ data: s.petition, loading: false, error: null }),
  usePetitionList: () => ({ data: { items: [] }, loading: false, error: null }),
}));
vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return { ...actual, api: { ...actual.api,
    getParameters: vi.fn(() => Promise.resolve(s.parameters)),
    getInstrumentSources: vi.fn().mockResolvedValue([]),
    getStandardsInUse: vi.fn().mockResolvedValue({ items: [] }),
    getQCResults: vi.fn(() => Promise.resolve(s.results)),
    getReturnedFlags: vi.fn().mockResolvedValue({}),
    saveQCResult: s.save,
    patch: vi.fn().mockResolvedValue({ data: { data: s.petition } }),
  } };
});

async function typeAndRefresh(value: string) {
  const { rerender } = render(<Page />);
  const label = await screen.findByText("Area Inj.1");
  let box: HTMLElement | null = label.parentElement;
  while (box && !box.querySelector("input")) box = box.parentElement;
  const input = box!.querySelector("input")!;
  await act(async () => { await new Promise((r) => setTimeout(r, 100)); });
  fireEvent.change(input, { target: { value } });
  await waitFor(() => expect(input).toHaveValue(Number(value)));
  return { input, refresh: async () => {
    s.petition = { ...s.petition, updatedAt: new Date().toISOString() };
    rerender(<Page />);
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
  } };
}

const savedValues = { "Area Inj.1": "9" };

describe("Lab result typing", () => {
  beforeEach(() => {
    s.save.mockReset();
    s.results = [{ ...s.results[0], values: { ...savedValues } }, s.results[1]];
  });

  it("shows the server value after the save has finished and the page refreshes", async () => {
    s.save.mockResolvedValue({});
    const { input, refresh } = await typeAndRefresh("12.5");
    await waitFor(() => expect(s.save).toHaveBeenCalled(), { timeout: 2000 });
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    s.results = [{ ...s.results[0], values: { "Area Inj.1": "12.5" } }, s.results[1]];
    await refresh();
    expect(input).toHaveValue(12.5);
    s.results = [{ ...s.results[0], values: { "Area Inj.1": "7" } }, s.results[1]];
    await refresh();
    expect(input).toHaveValue(7);
  });

  it("keeps a typed number while its save is in flight and the page auto-refreshes", async () => {
    s.save.mockImplementation(() => new Promise(() => {}));
    const { input, refresh } = await typeAndRefresh("12.5");
    await refresh();
    expect(input).toHaveValue(12.5);
  });
});
