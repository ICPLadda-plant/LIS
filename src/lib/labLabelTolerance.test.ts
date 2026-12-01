import { describe, it, expect } from "vitest";
import { isLabelToleranceAbnormal, isLabLabelToleranceAbnormal } from "@/lib/parameterValidation";

// %AI: Lab ใช้เกณฑ์กรมเท่านั้น, QC ใช้ช่วงผ่าน 25% ของเกณฑ์กรม
const std = { headMode: "percent", headPct: 5, autoMode: "percent", autoPct: 25 } as never;
const { isLabLabelToleranceAbnormal: serverLab, isLabelToleranceAbnormal: serverQc } = require("../../server/lib/abnormal.js");

describe("%AI Lab vs QC criteria", () => {
  // 10% ±5% → เกณฑ์กรม 9.5–10.5; QC 25% inset → 9.625–10.375
  it("ค่าที่เกินช่วง 25% แต่อยู่ในเกณฑ์กรม: QC ผิดปกติ, Lab ปกติ", () => {
    expect(isLabelToleranceAbnormal(std, "10% SC", 10.45)).toBe(true);
    expect(isLabLabelToleranceAbnormal(std, "10% SC", 10.45)).toBe(false);
    expect(serverQc(std, "10% SC", 10.45)).toBe(true);
    expect(serverLab(std, "10% SC", 10.45)).toBe(false);
  });
  it("เกินเกณฑ์กรม: ผิดปกติทั้งสองฝั่ง", () => {
    expect(isLabLabelToleranceAbnormal(std, "10% SC", 10.6)).toBe(true);
    expect(serverLab(std, "10% SC", 10.6)).toBe(true);
  });
});
