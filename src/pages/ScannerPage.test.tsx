import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Petition } from "@/types/petition.types";
import { Html5Qrcode } from "html5-qrcode";
import ScannerPage from "./ScannerPage";

const { patchMock, fetchPetitionMock } = vi.hoisted(() => ({
  patchMock: vi.fn(),
  fetchPetitionMock: vi.fn(),
}));

vi.mock("html5-qrcode", () => ({
  Html5Qrcode: vi.fn(),
  Html5QrcodeScannerState: { SCANNING: 2, PAUSED: 3 },
}));
vi.mock("@/lib/api", () => ({ api: { patch: patchMock } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { name: "เจ้าหน้าที่", email: "staff@example.com" } }) }));
vi.mock("@/components/petition/wizard/SubmitterPicker", () => ({
  default: () => <div data-testid="deliverer-picker" />,
}));
vi.mock("@/lib/additionalSampleQr", () => ({
  extractScannedCode: (raw: string) => raw.trim(),
  fetchPetitionByScannedCode: fetchPetitionMock,
  getScannedAdditionalSample: () => undefined,
  additionalSamplePayload: () => ({}),
}));

function petition(overrides: Partial<Petition> = {}): Petition {
  return {
    _id: "p1",
    petitionNo: "P-2611-0002",
    dept: "production",
    status: "deliveringQC",
    submittedBy: { name: "ผู้ขอ", submittedAt: "" },
    items: [{ seq: 1, sampleName: "OMETHOATE", batchNo: "B-1" }],
    ...overrides,
  } as Petition;
}

async function scan(code: string) {
  fireEvent.change(screen.getByPlaceholderText("พิมพ์เลขที่คำร้อง เช่น P-2506-0001"), { target: { value: code } });
  fireEvent.click(screen.getByRole("button", { name: "ค้นหา" }));
  await screen.findByText("รายการที่จะส่ง");
}

describe("ScannerPage ผู้นำส่ง", () => {
  beforeEach(() => {
    patchMock.mockReset();
    fetchPetitionMock.mockReset();
  });

  it("ใช้ชื่อสุ่มโดยจากฝ่ายผลิตเป็นผู้นำส่งอัตโนมัติ โดยไม่ต้องเลือก", async () => {
    const sampled = petition({ sampledBy: { employeeId: "7", name: "นายอติภัทร  จารุณ" } });
    fetchPetitionMock.mockResolvedValue(sampled);
    patchMock.mockResolvedValue({ data: { data: { ...sampled, status: "sampleSent", deliveredBy: sampled.sampledBy } } });
    render(<ScannerPage />);

    await scan("P-2611-0002");

    expect(screen.getByTestId("scanner-preset-deliverer")).toHaveTextContent("นายอติภัทร จารุณ");
    expect(screen.queryByTestId("deliverer-picker")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "ยืนยัน" }));

    await waitFor(() => expect(patchMock).toHaveBeenCalledWith(
      "/petitions/p1/deliver",
      expect.objectContaining({ deliveredBy: { employeeId: "7", name: "นายอติภัทร  จารุณ" } }),
    ));
  });

  it("คำร้องเก่าที่ไม่มีสุ่มโดยยังต้องเลือกผู้นำส่งแบบเดิม", async () => {
    fetchPetitionMock.mockResolvedValue(petition());
    render(<ScannerPage />);

    await scan("P-2611-0002");

    expect(screen.getByTestId("deliverer-picker")).toBeInTheDocument();
    expect(screen.queryByTestId("scanner-preset-deliverer")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "ยืนยัน" })).toBeDisabled();
  });

  it("เปิดกล้องที่หน้ายืนยันแล้วสแกนหลายใบเข้าคิว ส่งรวมครั้งเดียว", async () => {
    let onScan: ((text: string) => void) | undefined;
    vi.mocked(Html5Qrcode).mockImplementation(function () {
      return {
        start: vi.fn(async (_src: unknown, _cfg: unknown, cb: (text: string) => void) => { onScan = cb; }),
        stop: vi.fn(async () => {}),
        getState: () => 2,
      } as unknown as Html5Qrcode;
    } as never);
    fetchPetitionMock.mockImplementation(async (code: string) =>
      petition({ _id: code, petitionNo: code, sampledBy: { employeeId: "7", name: "ผู้สุ่ม" } }));
    patchMock.mockImplementation(async (url: string) => ({ data: { data: petition({ _id: url }) } }));
    render(<ScannerPage />);
    await scan("P-1");

    fireEvent.click(screen.getByRole("button", { name: "เปิดกล้องสแกนใบถัดไป" }));
    await waitFor(() => expect(onScan).toBeDefined());
    onScan!("P-2");
    await screen.findByText("เพิ่ม P-2 เข้าคิวแล้ว");
    onScan!("P-2");
    onScan!("P-3");
    await screen.findByText("เพิ่ม P-3 เข้าคิวแล้ว");
    expect(screen.getByText("ทั้งหมด 3 ตัวอย่าง")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "ยืนยันส่ง 3 รายการ" }));
    await waitFor(() => expect(patchMock.mock.calls.map((c) => c[0])).toEqual(["/petitions/P-1/deliver", "/petitions/P-2/deliver", "/petitions/P-3/deliver"]));
  });
});


describe("ScannerPage ส่งทีละใบนำส่ง", () => {
  beforeEach(() => {
    patchMock.mockReset();
    fetchPetitionMock.mockReset();
  });

  const multi = () => petition({
    sampledBy: { employeeId: "7", name: "ผู้สุ่ม" },
    routeTargets: ["lab"],
    items: [
      { seq: 1, sampleName: "ยา A", batchNo: "B1", sendToQc: false, sendToLab: true },
      { seq: 2, sampleName: "ยา B", batchNo: "B2", sendToQc: false, sendToLab: true },
    ],
    sampleLabelNumbers: { year: 2569, lab: "L174", groups: [{ key: "B1|", lab: "L174" }, { key: "B2|", lab: "L175" }] },
  } as Partial<Petition>);

  it("พิมพ์เลขใบนำส่ง แสดงเฉพาะตัวอย่างของใบนั้น และส่งเฉพาะใบนั้น", async () => {
    fetchPetitionMock.mockResolvedValue(multi());
    patchMock.mockResolvedValue({ data: { data: multi() } });
    render(<ScannerPage />);

    await scan("L175/69");

    const slip = screen.getByTestId("scanner-delivery-label");
    expect(slip).toHaveTextContent("ใบนำส่ง L175/69");
    expect(slip).toHaveTextContent("ยา B");
    expect(slip).not.toHaveTextContent("ยา A");
    fireEvent.click(screen.getByRole("button", { name: "ยืนยัน" }));
    await waitFor(() => expect(patchMock).toHaveBeenCalledWith(
      "/petitions/p1/deliver",
      expect.objectContaining({ labelKeys: ["B2|"] }),
    ));
  });

  it("ใบนำส่งที่ส่งแล้ว สแกนซ้ำแจ้งว่าส่งแล้ว", async () => {
    fetchPetitionMock.mockResolvedValue({ ...multi(), labelDeliveries: [{ key: "B1|" }] });
    render(<ScannerPage />);
    fireEvent.change(screen.getByPlaceholderText("พิมพ์เลขที่คำร้อง เช่น P-2506-0001"), { target: { value: "L174/69" } });
    fireEvent.click(screen.getByRole("button", { name: "ค้นหา" }));
    expect(await screen.findByText(/ใบนำส่ง L174\/69 ส่งแล้ว/)).toBeInTheDocument();
    expect(patchMock).not.toHaveBeenCalled();
  });
});
