import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DailyCalibrationPrefill } from "./DailyCalibrationPrefill";

const apiMock = vi.hoisted(() => ({
  getDailyCalibration: vi.fn().mockResolvedValue({}),
  clearDailyCalibration: vi.fn().mockResolvedValue({ cleared: 1 }),
}));
vi.mock("@/lib/api", () => ({ api: apiMock }));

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
    const a = render(<DailyCalibrationPrefill keys={keys} values={{ [k]: "1.1" }} onChange={vi.fn()} commonName="ANILOFOS 30%" />);
    await new Promise((r) => setTimeout(r, 0));
    a.rerender(<DailyCalibrationPrefill keys={keys} values={{ [k]: "2.2" }} onChange={vi.fn()} commonName="ANILOFOS 30%" />);
    const next = vi.fn();
    render(<DailyCalibrationPrefill keys={keys} values={{}} onChange={next} commonName="ANILOFOS 30%" />);
    await waitFor(() => expect(next).toHaveBeenCalledWith(k, "2.2", { autoFilled: true }));
  });

  it("กดล้างค่า: บันทึกค่าที่ล้างไป server และไม่เติมค่านั้นกลับให้ก้อนนี้/ก้อนที่เปิดใหม่", async () => {
    const k = "ค่า Correlation coefficient ( r ) ที่ได้";
    apiMock.getDailyCalibration.mockResolvedValue({ [k]: { bySubstance: { clomazone: "0.99993" } } });
    const onChange = vi.fn();
    render(<DailyCalibrationPrefill keys={[k]} values={{ [k]: "0.99993" }} onChange={onChange} commonName="CLOMAZONE 48% EC" storageKey="pet9:1:par" />);
    await new Promise((r) => setTimeout(r, 0));
    fireEvent.click(screen.getByRole("button", { name: "ล้างค่า" }));
    expect(apiMock.clearDailyCalibration).toHaveBeenCalledWith({ entries: [{ key: k, value: "0.99993" }], commonName: "CLOMAZONE 48% EC", petitionId: "pet9", itemSeq: 1 });
    expect(onChange).toHaveBeenCalledWith(k, "");
    // หลังล้าง server ไม่ส่งค่านั้นกลับมาแล้ว → ก้อนใหม่ไม่ได้ค่า
    apiMock.getDailyCalibration.mockResolvedValue({ [k]: { bySubstance: {} } });
    const fresh = vi.fn();
    render(<DailyCalibrationPrefill keys={[k]} values={{}} onChange={fresh} storageKey="pet10:1:par" />);
    await new Promise((r) => setTimeout(r, 20));
    expect(fresh).not.toHaveBeenCalledWith(k, "0.99993", { autoFilled: true });
  });
  it("สารขึ้นต้นตัวเลข (2,4-D-BUTYL) เติม Area Inj ของสารนั้นจาก server", async () => {
    const k = "Area Inj.1::2,4-D-BUTYL";
    apiMock.getDailyCalibration.mockResolvedValue({ "Area Inj.1": { bySubstance: { "24dbutyl": "555" } } });
    const onChange = vi.fn();
    render(<DailyCalibrationPrefill keys={[k]} values={{}} onChange={onChange} commonName="2,4-D-BUTYL 60% EC" />);
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(k, "555", { autoFilled: true }));
  });
  it("กรอก Control Sample ผิดช่องแล้วลบเอง: ก้อนอื่นไม่ได้ค่านั้น", async () => {
    const k = "Control Sample::2,4-d-butyl";
    const name = "2,4-D-BUTYL 3.76% + ANILOFOS 1.5% GR (RED)";
    apiMock.getDailyCalibration.mockResolvedValue({});
    const a = render(<DailyCalibrationPrefill keys={[k]} values={{}} onChange={vi.fn()} commonName={name} />);
    await new Promise((r) => setTimeout(r, 0));
    a.rerender(<DailyCalibrationPrefill keys={[k]} values={{ [k]: "3.916323" }} onChange={vi.fn()} commonName={name} />);
    a.rerender(<DailyCalibrationPrefill keys={[k]} values={{ [k]: "" }} onChange={vi.fn()} commonName={name} />);
    const next = vi.fn();
    render(<DailyCalibrationPrefill keys={[k]} values={{}} onChange={next} commonName={name} />);
    await new Promise((r) => setTimeout(r, 20));
    expect(next).not.toHaveBeenCalledWith(k, "3.916323", { autoFilled: true });
    // ลบเอง = กรอกผิด → แจ้ง server ให้เครื่องอื่นไม่ดึงค่านี้
    expect(apiMock.clearDailyCalibration).toHaveBeenCalledWith(expect.objectContaining({ entries: [{ key: k, value: "3.916323" }] }));
  });
  it("ลบค่าที่บันทึกไว้ทีละตัว: ล้างค่าที่บันทึกที่ server ด้วย", async () => {
    const k = "Control Sample::2,4-d";
    apiMock.clearDailyCalibration.mockClear();
    const a = render(<DailyCalibrationPrefill keys={[k]} values={{ [k]: "3.91" }} savedValues={{ [k]: "3.91" }} onChange={vi.fn()} commonName="ANILOFOS 27.84% + 2,4-D BE 66.55%" />);
    a.rerender(<DailyCalibrationPrefill keys={[k]} values={{ [k]: "3" }} savedValues={{ [k]: "3.91" }} onChange={vi.fn()} commonName="ANILOFOS 27.84% + 2,4-D BE 66.55%" />);
    a.rerender(<DailyCalibrationPrefill keys={[k]} values={{ [k]: "" }} savedValues={{ [k]: "3.91" }} onChange={vi.fn()} commonName="ANILOFOS 27.84% + 2,4-D BE 66.55%" />);
    expect(apiMock.clearDailyCalibration).toHaveBeenCalledWith(expect.objectContaining({ entries: [{ key: k, value: "3" }, { key: k, value: "3.91" }] }));
  });
});
