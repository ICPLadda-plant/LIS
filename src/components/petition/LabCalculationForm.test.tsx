import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import LabCalculationForm, { LAB_CALCULATION_CSS, ccsDifference, controlResult, parseSampleName } from "./LabCalculationForm";
import type { LabReportPage } from "@/lib/labReport";

const row = (testItem: string, result: string) => ({ testItem, result, criteria: "-", method: "-" });

function page(rows: ReturnType<typeof row>[]): LabReportPage {
  return {
    reportNo: "L-2610-0001",
    reportDate: "28/10/2569",
    customer: { name: "", company: "", department: "", email: "", phone: "" },
    sample: { name: "OMETHOATE 50% SL", batchNo: "", productionDate: "", submissionNo: "S-2610-0007", manufacturer: "", sampleNo: "L-2610-0001", sampleId: "", receivedDate: "", testedDate: "27/10/2569", reportedDate: "", condition: "" },
    rows,
    analystName: "นักเคมี ก",
    labHeadName: "-",
    remark: "",
  };
}

const field = (container: HTMLElement, name: string) => container.querySelector(`[data-field="${name}"]`)?.textContent;

describe("LabCalculationForm", () => {
  it("prints on A4 landscape", () => {
    expect(LAB_CALCULATION_CSS).toContain("@page { size: A4 landscape; margin: 0; }");
  });

  it("splits the sample name into common name, strength and form", () => {
    expect(parseSampleName("OMETHOATE 50% SL")).toEqual({ commonName: "OMETHOATE", strength: "50", form: "SL" });
  });

  it("fills the sample header and uses form FM-QP-07-08-002-R02", () => {
    const { container } = render(<LabCalculationForm page={page([])} />);
    expect(field(container, "sampleNo")).toBe("L-2610-0001");
    expect(field(container, "sampleName")).toBe("OMETHOATE 50% SL");
    expect(field(container, "testedDate")).toBe("27/10/2569");
    expect(field(container, "analyst")).toBe("นักเคมี ก");
    expect(field(container, "approved")).toBe("");
    expect(container.textContent).toContain("FM-QP-07-08-002-R02 (02/11/69) P1/1");
  });

  it("prefers the manually assigned sample number (with year suffix) over the auto submission number", () => {
    const base = page([]);
    const { container } = render(<LabCalculationForm page={{ ...base, sample: { ...base.sample, sampleId: "3455", sampleNo: "3455/69" } }} />);
    expect(field(container, "sampleNo")).toBe("3455/69");
  });

  it("averages raw %Sample values so Average matches Report (no double rounding 0.275 → 0.28)", () => {
    const base = page([
      row("% Sample 1", "0.269267"), row("% Sample 2", "0.276108"), row("% Sample 3", "0.278799"),
      row("% Sample Average", "0.275"), row("%AI::fipronil", "0.27"),
    ]);
    const { container } = render(<LabCalculationForm page={{ ...base, sample: { ...base.sample, name: "FIPRONIL 0.3% GR" } }} />);
    expect(field(container, "average")).toBe("0.27");
    expect(field(container, "report")).toBe("0.27");
  });

  it("prints Control Sample, its acceptance range and the pass result", () => {
    const { container } = render(<LabCalculationForm page={page([
      row("Control Sample", "0.24949"),
      row("Control ช่วงต่ำสุด", "0.24692"),
      row("Control ช่วงสูงสุด", "0.27363"),
    ])} />);
    expect(field(container, "controlValue")).toBe("0.25");
    expect(field(container, "controlRange")).toBe("0.25 - 0.27");
    expect(field(container, "controlResult")).toBe("Pass");
  });

  it("leaves lines blank for handwriting when values were not entered", () => {
    const { container } = render(<LabCalculationForm page={page([row("Area Inj.1", "255.156")])} />);
    expect(field(container, "area-0")).toBe("255.156");
    expect(field(container, "area-1")).toBe("");
    expect(field(container, "controlValue")).toBe("");
    expect(field(container, "controlResult")).toBe("");
    expect(field(container, "blankFound")).toBe("");
    expect(field(container, "blankNotFound")).toBe("✓");
  });

  it("fills CCS and Solvent Blank when they are recorded", () => {
    const { container } = render(<LabCalculationForm page={page([
      row("Mid-level Standard Conc. (mg/mL)", "0.500"),
      row("CCS Conc. (mg/mL)", "0.510"),
      row("Solvent Blank", "ไม่พบ Peak"),
    ])} />);
    expect(field(container, "ccs-2")).toBe("2.000");
    expect(field(container, "ccs-3")).toBe("Pass");
    expect(field(container, "blankNotFound")).toBe("✓");
    expect(field(container, "blankFound")).toBe("");
  });

  it("prints System Suitability, CCS and Analytical Results with three decimals", () => {
    const { container } = render(<LabCalculationForm page={page([
      row("Area Inj.1", "152.61829"),
      row("Area Average", "153.84"),
      row("Mid-level Standard Conc. (mg/mL)", "97.352224"),
      row("CCS Conc. (mg/mL)", "99.17921"),
      row("% Sample 1", "45.998766"),
      row("% Sample Average", "30.89"),
    ])} />);
    expect(field(container, "area-0")).toBe("152.618");
    expect(field(container, "area-3")).toBe("153.840");
    expect(field(container, "ccs-0")).toBe("97.352");
    expect(field(container, "ccs-1")).toBe("99.179");
    expect(field(container, "sample-0")).toBe("45.999");
    expect(field(container, "sample-3")).toBe("30.89");
  });

  it("prints Bromadiolone 0.005% Analytical Results with five decimals", () => {
    const base = page([
      row("% Sample 1", "0.005"),
      row("% Sample 2", "0.00527"),
      row("% Sample 3", "0.005"),
      row("% Sample Average", "0.00509"),
      row("% Sample %RSD", "3.32"),
    ]);
    const { container } = render(<LabCalculationForm page={{ ...base, sample: { ...base.sample, name: "BROMADIOLONE 0.005% W/W (PUBLIC HEALTH)" } }} />);
    expect([0, 1, 2, 3, 4].map((index) => field(container, `sample-${index}`))).toEqual(["0.00500", "0.00527", "0.00500", "0.00509", "3.32000"]);
  });

  it("calculates CCS % difference and Control result only from complete numbers", () => {
    expect(ccsDifference("0.5", "0.49")).toBe("-2.00");
    expect(ccsDifference("", "0.49")).toBe("");
    expect(controlResult("0.3", "0.24692", "0.27363")).toBe("No pass");
    expect(controlResult("0.25", "", "0.27")).toBe("");
  });

  it("multiplies the fallback Report %W/V by 1.3496 for glyphosate only", () => {
    const base = page([row("% Sample Average", "30.00"), row("Density", "1.2")]);
    const gly = render(<LabCalculationForm page={{ ...base, sample: { ...base.sample, name: "GLYPHOSATE 48% SL" } }} />);
    expect(field(gly.container, "report")).toBe("48.59");
    const other = render(<LabCalculationForm page={{ ...base, sample: { ...base.sample, name: "GLUFOSINATE-AMMONIUM 15% W/V SL" } }} />);
    expect(field(other.container, "report")).toBe("36.00");
  });

  it("uses the recorded Density for W/V products", () => {
    const base = page([row("Density", "1")]);
    const liquid = render(<LabCalculationForm page={base} />);
    expect(field(liquid.container, "density")).toBe("1.000");
    expect(liquid.container.querySelector('[data-field="report"]')?.nextSibling?.textContent).toBe("%W/V");
    expect(liquid.container.querySelector('[data-field="report"]')).not.toHaveClass("brom-form-line--highlight");
  });

  it("reports %W/W for the ANILOFOS+2,4-D BE combo even on the split substance page", () => {
    const base = page([row("Density", "1"), row("% AI", "27.84")]);
    const { container } = render(
      <LabCalculationForm
        page={{
          ...base,
          sample: { ...base.sample, name: "ANILOFOS 27.84%", fullName: "ANILOFOS 27.84% + 2,4-D BE 66.55%" },
        }}
      />,
    );
    expect(field(container, "density")).toBe("-");
    expect(container.querySelector('[data-field="report"]')?.nextSibling?.textContent).toBe("%W/W");
    expect(container.querySelector('[data-field="report"]')).toHaveClass("brom-form-line--highlight");
  });

  it.each(["FIPRONIL 0.3% GR", "FIPRONIL Premix", "FIPRONIL 0.3% W/W"])(
    "omits Density and highlights a W/W report for %s",
    (sampleName) => {
      const base = page([row("Density", "1"), row("% AI", "0.3")]);
      const { container } = render(<LabCalculationForm page={{ ...base, sample: { ...base.sample, name: sampleName } }} />);
      expect(field(container, "density")).toBe("-");
      expect(field(container, "report")).toBe("0.30");
      expect(container.querySelector('[data-field="report"]')).toHaveClass("brom-form-line--highlight");
      expect(container.querySelector('[data-field="report"]')?.nextSibling?.textContent).toBe("%W/W");
    },
  );
});
