import { render, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DailyCalibrationPrefill } from "./DailyCalibrationPrefill";

vi.mock("@/lib/api", () => ({ api: { getDailyCalibration: vi.fn().mockResolvedValue({}) } }));

describe("DailyCalibrationPrefill", () => {
  it("เติมค่าที่กรอกในก้อนแรกให้ก้อนอื่นที่เปิดอยู่ทันที", async () => {
    const keys = ["Mid-level Standard Conc. (mg/mL)", "Area Inj.1"];
    const first = vi.fn();
    const second = vi.fn();
    const a = render(<DailyCalibrationPrefill keys={keys} values={{}} onChange={first} commonName="ANILOFOS 30%" />);
    render(<DailyCalibrationPrefill keys={keys} values={{}} onChange={second} commonName="ANILOFOS 30%" />);
    await new Promise((r) => setTimeout(r, 0));
    a.rerender(<DailyCalibrationPrefill keys={keys} values={{ "Mid-level Standard Conc. (mg/mL)": "0.5", "Area Inj.1": "1234" }} onChange={first} commonName="ANILOFOS 30%" />);
    await waitFor(() => {
      expect(second).toHaveBeenCalledWith("Mid-level Standard Conc. (mg/mL)", "0.5", { autoFilled: true });
      expect(second).toHaveBeenCalledWith("Area Inj.1", "1234", { autoFilled: true });
    });
  });

  it("ล้างแล้วกรอกค่าใหม่ ก้อนถัดไปใช้ค่าล่าสุด", async () => {
    const keys = ["CCS Conc. (mg/mL)"];
    const k = "CCS Conc. (mg/mL)";
    const a = render(<DailyCalibrationPrefill keys={keys} values={{ [k]: "1.1" }} onChange={vi.fn()} />);
    await new Promise((r) => setTimeout(r, 0));
    a.rerender(<DailyCalibrationPrefill keys={keys} values={{ [k]: "2.2" }} onChange={vi.fn()} />);
    const next = vi.fn();
    render(<DailyCalibrationPrefill keys={keys} values={{}} onChange={next} />);
    await waitFor(() => expect(next).toHaveBeenCalledWith(k, "2.2", { autoFilled: true }));
  });
});
