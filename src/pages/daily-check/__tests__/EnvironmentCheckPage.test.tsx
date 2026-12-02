import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import EnvironmentCheckPage from "../EnvironmentCheckPage";

// ── Mocks ─────────────────────────────────────────────────────────────────────

const state = vi.hoisted(() => ({
  user: { name: "Dev Administrator", id: "dev", email: "dev@example.com" },
}));

const apiMock = vi.hoisted(() => ({
  getEnvChecks: vi.fn().mockResolvedValue([]),
  getLiveTempHum: vi.fn().mockResolvedValue([]),
  getEnvRoomConfigs: vi.fn().mockResolvedValue([]),
  createEnvCheck: vi.fn(),
}));

vi.mock("@/lib/api", () => ({
  api: apiMock,
}));

vi.mock("@/lib/dailyCheckPeriod", () => ({
  getCurrentDailyCheckPeriod: () => "morning",
  getDailyCheckPeriod: () => "morning",
  getDailyCheckPeriodLabel: (period: string | null | undefined) => (period === "morning" ? "เช้า" : "นอกเวลา"),
}));

vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({ user: state.user }),
  AuthProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
}

function renderPage() {
  return render(
    <QueryClientProvider client={makeQueryClient()}>
      <EnvironmentCheckPage />
    </QueryClientProvider>,
  );
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe("EnvironmentCheckPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiMock.getEnvChecks.mockResolvedValue([]);
    apiMock.getLiveTempHum.mockResolvedValue([]);
    apiMock.getEnvRoomConfigs.mockResolvedValue([]);
  });

  it("renders a card for each of the 3 env rooms", () => {
    renderPage();
    for (const name of ["ห้องชั่งสาร", "ห้องเตรียมตัวอย่าง", "ห้องวิเคราะห์"]) {
      expect(screen.getAllByText(name)).toHaveLength(2); // การ์ด + ปุ่มเลือกห้องใน log
    }
  });

  it("does not show an inline records tab", () => {
    renderPage();
    expect(screen.queryByRole("tab", { name: /รายการบันทึก/ })).not.toBeInTheDocument();
  });

  it("shows the monthly log for the selected room with 1 decimal", async () => {
    apiMock.getEnvChecks.mockImplementation(async (p?: { room?: string }) =>
      p?.room === "balance"
        ? [{ _id: "log-1", room: "balance", roomName: "ห้องชั่งสาร", temperature: 23, humidity: 55.25, tempMin: 20, tempMax: 30, humidityMax: 80,
            tempStatus: "pass", humidityStatus: "pass", status: "pass", recorder: "ผู้ทดสอบ log", date: "2026-08-27", period: "morning", checkedAt: "2026-08-27T08:30:00" }]
        : [],
    );
    renderPage();
    expect(await screen.findByText("ผู้ทดสอบ log")).toBeInTheDocument();
    expect(screen.getByText("23.0")).toBeInTheDocument();
    expect(apiMock.getEnvChecks).toHaveBeenCalledWith(expect.objectContaining({ room: "balance" }));
  });

  it("merges the date cell for records on the same day", async () => {
    const base = { room: "balance", roomName: "ห้องชั่งสาร", temperature: 22, humidity: 70.1, tempMin: 20, tempMax: 30, humidityMax: 80,
      tempStatus: "pass", humidityStatus: "pass", status: "pass", date: "2026-08-27", period: "morning" };
    apiMock.getEnvChecks.mockImplementation(async (p?: { room?: string }) =>
      p?.room === "balance"
        ? [{ ...base, _id: "a", recorder: "คนแรก", checkedAt: "2026-08-27T08:30:00" }, { ...base, _id: "b", recorder: "คนที่สอง", checkedAt: "2026-08-27T09:30:00" }]
        : [],
    );
    renderPage();
    await screen.findByText("คนแรก");
    const dateCells = screen.getAllByText("27/08/2026");
    expect(dateCells).toHaveLength(1);
    expect(dateCells[0]).toHaveAttribute("rowspan", "2");
  });

  it("flags out-of-range temperature after leaving the field, even before humidity is filled", () => {
    renderPage();
    const temp = screen.getAllByPlaceholderText("เช่น 22.5")[0];
    fireEvent.focus(temp);
    fireEvent.change(temp, { target: { value: "40" } });
    expect(temp).not.toHaveAttribute("aria-invalid", "true");
    fireEvent.blur(temp);
    expect(temp).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText(/เกินเกณฑ์/)).toBeInTheDocument();
  });

  it("shows the saved recorder when a room already has a record", async () => {
    apiMock.getEnvChecks.mockResolvedValue([
      {
        _id: "env-1",
        room: "sample-prep",
        roomName: "ห้องเตรียมตัวอย่าง",
        temperature: 22.9,
        humidity: 60.3,
        tempMin: 15,
        tempMax: 25,
        humidityMax: 70,
        tempStatus: "pass",
        humidityStatus: "pass",
        status: "pass",
        note: "",
        recorder: "นางสาวเกศนภา สิริเหล่าตระกูล",
        recorderId: "actual",
        recorderEmail: "actual@example.com",
        date: "2026-08-28",
        period: "morning",
        checkedAt: "2026-08-28T08:55:00",
      },
    ]);

    renderPage();

    expect(await screen.findByDisplayValue("นางสาวเกศนภา สิริเหล่าตระกูล")).toBeInTheDocument();
  });
});
