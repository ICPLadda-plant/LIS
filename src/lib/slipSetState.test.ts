import { describe, expect, it } from "vitest";
import { slipAssignee, slipConclusionNote } from "./slipSetState";

const set = { key: "B|2", labels: ["L318/69"], itemSeqs: [2] };

describe("slipSetState", () => {
  it("งานพ่วงยังไม่นับเริ่ม; ชุดมีผู้รับเองใช้ของชุด; ข้อมูลเก่า fallback", () => {
    const p = { assignedTo: { employeeId: "1", name: "A", acceptedAt: "2026-12-18" }, labelReceipts: [{ key: "B|2", side: "lab", receivedAt: "2026-12-19" }] };
    expect(slipAssignee(p, set)?.carriedOver).toBe(true);
    expect(slipAssignee({ assignedTo: p.assignedTo }, set)?.acceptedAt).toBe("2026-12-18");
    expect(slipAssignee({ ...p, slipStates: [{ key: "B|2", assignee: { employeeId: "2", name: "B" } }] }, set)?.name).toBe("B");
    expect(slipConclusionNote({ items: [], conclusionNote: "x" }, "")).toBe("x");
  });
});
