import { describe, expect, it } from "vitest";
import { displayDrugName } from "./drugDisplayName";
import { aiSubstancesForItem } from "./aiSubstanceFields";

describe("displayDrugName", () => {
  it("reorders 2,4-D-BUTYL + ANILOFOS GR to match the batch number", () => {
    expect(displayDrugName("2,4-D-BUTYL 3.76% + ANILOFOS 1.5% GR")).toBe("ANILOFOS 1.5% + 2,4-D-BUTYL 3.76% GR");
  });

  it("ignores whitespace and letter case", () => {
    expect(displayDrugName("  2,4-d-butyl 3.76%+ANILOFOS  1.5%  gr ")).toBe("ANILOFOS 1.5% + 2,4-D-BUTYL 3.76% GR");
  });

  it("replaces the name inside a longer product name", () => {
    expect(displayDrugName("ชื่อการค้า 2,4-D-BUTYL 3.76% + ANILOFOS 1.5% GR")).toBe("ชื่อการค้า ANILOFOS 1.5% + 2,4-D-BUTYL 3.76% GR");
  });

  it("puts BUTACHLOR first for any percentage", () => {
    expect(displayDrugName("2,4-D-BUTYL 3.76% + BUTACHLOR 4% GR")).toBe("BUTACHLOR 4% + 2,4-D-BUTYL 3.76% GR");
    expect(displayDrugName("2,4-d-butyl 2.5%+butachlor 10% GR")).toBe("BUTACHLOR 10% + 2,4-D-BUTYL 2.5% GR");
  });

  it("leaves other names and empty values unchanged", () => {
    expect(displayDrugName("ANILOFOS 27.84% + 2,4-D BE 66.55%")).toBe("ANILOFOS 27.84% + 2,4-D BE 66.55%");
    expect(displayDrugName(undefined)).toBeUndefined();
    expect(displayDrugName("")).toBe("");
  });

  it("does not change substance matching on the stored name", () => {
    const stored = "2,4-D-BUTYL 3.76% + ANILOFOS 1.5% GR";
    expect(aiSubstancesForItem(stored).map((s) => s.key)).toEqual(aiSubstancesForItem(displayDrugName(stored)).map((s) => s.key));
  });
});
