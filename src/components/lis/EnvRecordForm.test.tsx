import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import EnvRecordForm, { groupEnvByDay } from "./EnvRecordForm";
import type { EnvCheckRecord } from "@/lib/api";

const rec = (p: Partial<EnvCheckRecord>): EnvCheckRecord => ({
  room: "balance", roomName: "ห้องชั่งสาร", temperature: 22, humidity: 55, tempMin: 20, tempMax: 30, humidityMin: 40, humidityMax: 80,
  tempStatus: "pass", humidityStatus: "pass", status: "pass", recorder: "นาย สมชาย ใจดี",
  date: "2026-12-01", checkedAt: "2026-12-01T02:00:00Z", period: "morning", ...p,
});

describe("EnvRecordForm", () => {
  it("groups by day, keeps latest per period", () => {
    const days = groupEnvByDay([
      rec({ temperature: 20 }),
      rec({ temperature: 21, checkedAt: "2026-12-01T03:00:00Z" }),
      rec({ temperature: 26, tempStatus: "fail", period: "afternoon", checkedAt: "2026-12-01T07:00:00Z" }),
      rec({ date: "2026-11-30", checkedAt: "2026-11-30T02:00:00Z" }),
    ]);
    expect(days.map((d) => d.date)).toEqual(["2026-11-30", "2026-12-01"]);
    expect(days[1].morning?.temperature).toBe(21);
    expect(days[1].afternoon?.temperature).toBe(26);
  });

  it("holiday day becomes a grey row with reason", () => {
    const { container } = render(<EnvRecordForm room={{ label: "ห้องชั่งสาร", tempMin: 20, tempMax: 30, humidityMin: 40, humidityMax: 80 }} records={[rec({})]} holidays={[{ date: "2026-12-01", reason: "วันหยุดชดเชย" }]} />);
    expect(container.querySelectorAll("tr.erf-off")).toHaveLength(2);
    expect(screen.getByText("วันหยุดชดเชย")).toBeInTheDocument();
  });

  it("renders room name and splits 16 days into 2 pages", () => {
    const records = Array.from({ length: 16 }, (_, i) => {
      const date = `2026-12-${String(i + 1).padStart(2, "0")}`;
      return rec({ date, checkedAt: `${date}T02:00:00Z` });
    });
    const { container } = render(<EnvRecordForm room={{ label: "ห้องชั่งสาร", tempMin: 20, tempMax: 30, humidityMin: 40, humidityMax: 80 }} records={records} />);
    expect(container.querySelectorAll(".erf")).toHaveLength(2);
    expect(screen.getAllByText("ห้องชั่งสาร")).toHaveLength(2);
    expect(screen.getByText("01/12/2569")).toBeInTheDocument();
  });
});
