import { describe, expect, it } from "vitest";
import type { Petition } from "@/types/petition.types";
import { canApproveLabWork, isApproverOnly, isLabHeadTested } from "./labApprover";

const p = (x: Record<string, unknown>) => x as unknown as Petition;

describe("labApprover", () => {
  it("detects head-tested work from labHeadTesters", () => {
    expect(isLabHeadTested(p({ labCompletedBy: "Head A", labHeadTesters: ["head a"] }))).toBe(true);
    expect(isLabHeadTested(p({ labCompletedBy: "Analyst", labHeadTesters: [] }))).toBe(false);
    expect(isLabHeadTested(p({ labCompletedSlips: [{ slip: "L1", itemSeqs: [1], completedAt: "x", completedBy: "Head A" }], labHeadTesters: ["head a"] }))).toBe(true);
  });
  it("head-tested work needs lab-approver", () => {
    expect(canApproveLabWork(["lab-head"], true)).toBe(false);
    expect(canApproveLabWork(["lab-approver"], true)).toBe(true);
    expect(canApproveLabWork(["admin"], true)).toBe(true);
  });
  it("lab-approver alone cannot approve analyst work", () => {
    expect(canApproveLabWork(["lab-approver"], false)).toBe(false);
    expect(canApproveLabWork(["lab-head"], false)).toBe(true);
    expect(canApproveLabWork(["lab-head", "lab-approver"], false)).toBe(true);
  });
  it("approver-only filter", () => {
    expect(isApproverOnly(["lab-analyze", "lab-approver"])).toBe(true);
    expect(isApproverOnly(["lab-head", "lab-approver"])).toBe(false);
  });
});
