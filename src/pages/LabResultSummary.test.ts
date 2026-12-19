import { describe, expect, it } from "vitest";
import { fillGaps, splitByHeight } from "./LabResultSummary";

describe("fillGaps", () => {
  it("เริ่มที่เลขที่กำหนดของปีล่าสุด และเติมแถวว่างแทนเลขที่ขาด", () => {
    const k = (n: number) => ({ sortKey: 69e6 + n, blank: false });
    const rows = [{ sortKey: 68e6 + 5000, blank: false }, k(3794), k(3796), k(3799), k(3799), k(3800)];
    const out = fillGaps(rows, 3796, (sortKey) => ({ sortKey, blank: true }));
    expect(out.map((r) => [r.sortKey - 69e6, r.blank])).toEqual([
      [3796, false], [3797, true], [3798, true], [3799, false], [3799, false], [3800, false],
    ]);
  });
});

describe("splitByHeight", () => {
  it("แบ่งหน้าตามความสูงแถว และแถวที่สูงเกินหน้าได้หน้าของตัวเอง", () => {
    expect(splitByHeight([40, 40, 40, 40], 100)).toEqual([[0, 1], [2, 3]]);
    expect(splitByHeight([150, 30], 100)).toEqual([[0], [1]]);
    expect(splitByHeight([], 100)).toEqual([[]]);
  });
});
