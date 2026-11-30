import { describe, expect, it } from "vitest";
import { aiSubstancesForItem } from "./aiSubstanceFields";

describe("aiSubstancesForItem", () => {
  it("puts ANILOFOS first for the ANILOFOS + 2,4-D BE combo, regardless of name order", () => {
    expect(aiSubstancesForItem("ANILOFOS 27.84% + 2,4-D BE 66.55%").map((s) => s.name)).toEqual(["ANILOFOS", "2,4-D"]);
    expect(aiSubstancesForItem("2,4-D BE 66.55% + ANILOFOS 27.84%").map((s) => s.name)).toEqual(["ANILOFOS", "2,4-D"]);
  });

  it("keeps original order for unrelated combos", () => {
    expect(aiSubstancesForItem("ABAMECTIN 1.8% + CYPERMETHRIN 25%").map((s) => s.name)).toEqual(["ABAMECTIN", "CYPERMETHRIN"]);
  });
});
