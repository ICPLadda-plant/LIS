import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import LabResultGroups from "./LabResultGroups";
import { mediaUrlsFromValue } from "@/lib/mediaUrls";
import type { ApprovalItemGroup } from "@/lib/qcApprovalRows";

const photo = "/LIS/uploads/qc-photos/7accf17e-59df-4788-8204-f93e6cfefaa9.jpg";

describe("mediaUrlsFromValue", () => {
  it("returns uploaded media paths and ignores ordinary values", () => {
    expect(mediaUrlsFromValue([photo])).toEqual([photo]);
    expect(mediaUrlsFromValue(photo)).toEqual([photo]);
    expect(mediaUrlsFromValue("12.5")).toEqual([]);
    expect(mediaUrlsFromValue([photo, "note"])).toEqual([]);
  });
});

describe("LabResultGroups photo values", () => {
  it("shows a thumbnail instead of the path and opens it large on click", () => {
    const groups: ApprovalItemGroup[] = [{
      seq: 1,
      sampleName: "Sample",
      unmatched: false,
      params: [{
        parameterId: "p1",
        parameterName: "ลักษณะภายนอก",
        scope: "qc",
        hasPhases: false,
        rows: [{ key: "r1", label: "รูป", value: photo, mediaUrls: [photo], standardText: "", abnormal: false, note: "", phase: 1 }],
      }],
    }];
    render(<LabResultGroups groups={groups} />);

    expect(screen.queryByText(photo)).not.toBeInTheDocument();
    expect(screen.getByAltText("QC photo")).toHaveAttribute("src", `${photo}?lis_media=1`);

    fireEvent.click(screen.getByRole("button", { name: "ดูรูปขนาดใหญ่" }));
    expect(screen.getByAltText("QC photo full")).toHaveAttribute("src", `${photo}?lis_media=1`);
  });
});

import { splitRowsBySubstance } from "./LabResultGroups";
import type { ApprovalFieldRow } from "@/lib/qcApprovalRows";
describe("splitRowsBySubstance", () => {
  const row = (label: string): ApprovalFieldRow => ({ key: label, label, value: "1", standardText: "", abnormal: false, note: "", phase: 1 });
  it("splits mixed products into one group per substance and strips the name", () => {
    const parts = splitRowsBySubstance([row("Area Inj.1 — ABAMECTIN"), row("Area Inj.1 — EMAMECTIN · รายการที่ 1"), row("Control")]);
    expect(parts.map((p) => p.substance)).toEqual(["ABAMECTIN", "EMAMECTIN", null]);
    expect(parts[1].rows[0].label).toBe("Area Inj.1 · รายการที่ 1");
  });
  it("keeps single-substance rows as one group", () => {
    const rows = [row("%AI — OMETHOATE")];
    expect(splitRowsBySubstance(rows)).toEqual([{ substance: null, rows }]);
  });
});

describe("LabResultGroups approval key cards", () => {
  it("shows System suitability %RSD, Control and %RSD of sample with pass/fail", () => {
    const r = (label: string, value: string): ApprovalFieldRow => ({ key: label, label, value, standardText: "", abnormal: false, note: "", phase: 1 });
    const groups: ApprovalItemGroup[] = [{ seq: 1, sampleName: "X", unmatched: false, params: [{ parameterId: "p", parameterName: "%AI", scope: "lab", hasPhases: false,
      rows: [r("%AI", "15"), r("Area %RSD", "0.5"), r("% Sample %RSD", "6")] }] }];
    render(<LabResultGroups groups={groups} collapseExtra />);
    const card = (name: string) => screen.getByText(name).closest("div.rounded-lg") as HTMLElement;
    expect(card("System suitability %RSD")).toHaveTextContent("ผ่าน");
    expect(card("%RSD of sample")).toHaveTextContent("ไม่ผ่าน");
    expect(card("Control Sample")).toHaveTextContent("-");
  });

  it("shows SG to 3 decimals when it shares the %AI parameter", () => {
    const r = (label: string, value: string): ApprovalFieldRow => ({ key: label, label, value, standardText: "", abnormal: false, note: "", phase: 1 });
    const groups: ApprovalItemGroup[] = [{ seq: 1, sampleName: "X", unmatched: false, params: [{ parameterId: "p", parameterName: "%AI", scope: "lab", hasPhases: false,
      rows: [r("%AI", "15"), r("ค่าถพ.", "0.9874"), r("อุณหภูมิ", "30")] }] }];
    render(<LabResultGroups groups={groups} collapseExtra />);
    expect(screen.getByText("ค่าถพ.").closest("div.rounded-lg")).toHaveTextContent("0.987");
    expect(screen.queryByText("อุณหภูมิ")).not.toBeInTheDocument();
  });

  it("keeps a separate SG parameter and renders no duplicate SG tile", () => {
    const r = (key: string, label: string, value: string): ApprovalFieldRow => ({ key, label, value, standardText: "", abnormal: false, note: "", phase: 1 });
    const groups: ApprovalItemGroup[] = [{ seq: 1, sampleName: "X", unmatched: false, params: [
      { parameterId: "ai", parameterName: "%AI", scope: "lab", hasPhases: false, rows: [r("ai", "%AI", "15")] },
      { parameterId: "sg", parameterName: "ค่า ถพ.", scope: "lab", hasPhases: false, rows: [r("sg", "ค่าถพ.", "1.002"), r("temp", "อุณหภูมิ", "25")] },
    ] }];
    render(<LabResultGroups groups={groups} collapseExtra />);
    expect(screen.getAllByText("ค่าถพ.")).toHaveLength(1);
    expect(screen.getByText("ค่าถพ.").closest("div.rounded-lg")).toHaveTextContent("1.002");
    expect(screen.queryByText("อุณหภูมิ")).not.toBeInTheDocument();
  });
});

