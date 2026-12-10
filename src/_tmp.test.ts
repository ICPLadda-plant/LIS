import { it } from "vitest";
import fx from "./_fixture.json";
import { buildLabResultReportPages } from "@/lib/labResultReport";
import { labReportPagesWithResults } from "@/lib/labReport";
it("x", () => {
  const ps = fx.ps.map((p: any) => ({ ...p, _id: String(p._id) }));
  const pages = buildLabResultReportPages({ petition: { ...fx.pt, _id: String(fx.pt._id) } as any, labRequests: [], parameters: ps as any, qcResults: fx.rs.map((r: any) => ({ ...r, parameterId: String(r.parameterId) })) as any, groupMembership: new Map() });
  console.log(JSON.stringify(labReportPagesWithResults(pages).map((p) => [p.sample.batchNo, p.rows])));
});
