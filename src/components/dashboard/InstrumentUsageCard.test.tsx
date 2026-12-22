import { describe, expect, it } from "vitest";
import type { VirtualLabInstrument } from "@/lib/api";
import { summarizeInstruments } from "./InstrumentUsageCard";

const inst = (x: number, y: number, status: VirtualLabInstrument["status"]) =>
  ({ _id: `${x}-${y}`, machine: { code: "LD", name: "" }, x, y, status }) as VirtualLabInstrument;

describe("summarizeInstruments", () => {
  it("นับสถานะและวางตำแหน่งในพื้นห้อง", () => {
    const { counts, positions } = summarizeInstruments([inst(1, 1, "running"), inst(3, 2, "running"), inst(2, 2, "error")]);
    expect(counts).toMatchObject({ running: 2, error: 1, idle: 0 });
    expect(positions[0]).toEqual({ left: 12, top: 12 });
    expect(positions[1]).toEqual({ left: 88, top: 88 });
    expect(summarizeInstruments([inst(5, 5, "idle")]).positions[0]).toEqual({ left: 50, top: 50 });
  });
});
