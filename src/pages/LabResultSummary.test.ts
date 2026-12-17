import { describe, expect, it } from "vitest";
import { splitByHeight } from "./LabResultSummary";

describe("splitByHeight", () => {
  it("แบ่งหน้าตามความสูงแถว และแถวที่สูงเกินหน้าได้หน้าของตัวเอง", () => {
    expect(splitByHeight([40, 40, 40, 40], 100)).toEqual([[0, 1], [2, 3]]);
    expect(splitByHeight([150, 30], 100)).toEqual([[0], [1]]);
    expect(splitByHeight([], 100)).toEqual([[]]);
  });
});
