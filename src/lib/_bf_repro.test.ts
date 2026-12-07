import { it } from "vitest";
import fs from "node:fs";
import { buildLabResultReportPages } from "./labResultReport";
import { buildChemAnalysisSheets } from "./chemAnalysisReport";
it("repro", () => {
  const { p, pet, r } = JSON.parse(fs.readFileSync("C:/Users/it6ic/AppData/Local/Temp/opencode/bf_fix.json", "utf8"));
  const param = p; const petition = pet; const qcResults = r.map((x: any) => ({ ...x, parameterId: String(x.parameterId) }));
  const pages = buildLabResultReportPages({ petition, labRequests: [], parameters: [param], qcResults, groupMembership: new Map() } as any);
  pages.forEach((pg: any, i: number) => console.log(i, JSON.stringify(pg?.rows)));
  petition.items.forEach((item: any, i: number) => console.log("sheet", i, JSON.stringify(buildChemAnalysisSheets({ ...petition, items: [item] }, [pages[i]], qcResults).map((s: any) => s.lab.criteria))));
});
