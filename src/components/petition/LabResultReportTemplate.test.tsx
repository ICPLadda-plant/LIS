import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import LabResultReportTemplate, { LAB_REPORT_CSS, isAcetochlor50Page, isLabTestReportPage } from "./LabResultReportTemplate";
import type { LabReportPage } from "@/lib/labReport";

const page: LabReportPage = {
  reportNo: "LR-001",
  reportDate: "13/07/2569",
  customer: {
    name: "ลูกค้า",
    company: "บริษัท",
    department: "QA",
    email: "qa@example.com",
    phone: "0999999999",
  },
  sample: {
    name: "Sample A",
    batchNo: "B-001",
    productionDate: "01/07/2569",
    submissionNo: "SUB-001",
    manufacturer: "Maker",
    sampleNo: "S-001",
    sampleId: "",
    receivedDate: "02/07/2569",
    testedDate: "03/07/2569",
    reportedDate: "04/07/2569",
    condition: "ปกติ",
  },
  rows: [],
  analystName: "นักวิเคราะห์",
  labHeadName: "หัวหน้าแล็บ",
  remark: "",
};

describe("LabResultReportTemplate", () => {
  it("locks the page to one A4 sheet and fits overflowing content into it", () => {
    expect(LAB_REPORT_CSS).toContain("height: 283mm;");
    expect(LAB_REPORT_CSS).toContain(".lr-fit { flex: 1; min-height: 0; overflow: hidden; }");
  });

  it("keeps signatures, notes and footer inside the printable page width", () => {
    expect(LAB_REPORT_CSS).toContain(".lr-page { width: 210mm; max-width: 100%;");
    expect(LAB_REPORT_CSS).toContain("overflow: hidden;");
    expect(LAB_REPORT_CSS).toContain("width: 62mm; max-width: 45%;");
    expect(LAB_REPORT_CSS).toContain("overflow-wrap: anywhere;");
    expect(LAB_REPORT_CSS).toContain(".lr-foot { display: flex; justify-content: space-between; max-width: 100%;");
  });

  it("prints End of Report at the page footer", () => {
    render(<LabResultReportTemplate pages={[page]} />);

    expect(screen.getByText("End of Report")).toBeInTheDocument();
  });

  it("prints a dotted blank remark line when no remark is provided", () => {
    render(<LabResultReportTemplate pages={[page]} />);

    expect(screen.getByText("หมายเหตุ :").nextElementSibling).toHaveClass("lr-remark-fill");
  });
});

describe("ACETOCHLOR 50% accredited layout", () => {
  const acet: LabReportPage = { ...page, sample: { ...page.sample, name: "ACETOCHLOR 50% EC" } };

  it("detects only ACETOCHLOR 50%", () => {
    expect(isAcetochlor50Page(acet)).toBe(true);
    expect(isAcetochlor50Page({ ...page, sample: { ...page.sample, name: "ACETOCHLOR 80% EC" } })).toBe(false);
    expect(isAcetochlor50Page(page)).toBe(false);
    for (const name of ["CYPERMETHRIN 35% W/V EC (LIVE STOCK)", "FIPRONIL 5% SC"]) expect(isAcetochlor50Page({ ...page, sample: { ...page.sample, name } })).toBe(true);
    expect(isAcetochlor50Page({ ...page, sample: { ...page.sample, name: "CYPERMETHRIN TECH" } })).toBe(false);
  });

  it("prints the FM-QP-07-08-001 form with accreditation logo and three signers", () => {
    render(<LabResultReportTemplate pages={[acet]} />);
    expect(screen.getByAltText("ilac-MRA / BLA-DSS Testing No.0341")).toBeInTheDocument();
    expect(screen.getByText(/ผู้บริหารห้องปฏิบัติการ/)).toBeInTheDocument();
    expect(screen.getByText("FM-QP-07-08-001-R00 (01/06/65) P1/1")).toBeInTheDocument();
    expect(screen.queryByText("F-CHM-01-03 Rev 00 16/01/69")).not.toBeInTheDocument();
  });

  it("prints Cypermethrin (no TECH) on FM-QP-07-08-001 without the accreditation logo", () => {
    const cyper: LabReportPage = { ...page, sample: { ...page.sample, name: "CYPERMETHRIN 35% W/V EC (LIVE STOCK)" } };
    expect(isLabTestReportPage(cyper)).toBe(true);
    expect(isLabTestReportPage(acet)).toBe(false);
    render(<LabResultReportTemplate pages={[cyper]} />);
    expect(screen.queryByAltText("ilac-MRA / BLA-DSS Testing No.0341")).not.toBeInTheDocument();
    expect(screen.getByText("FM-QP-07-08-001-R00 (01/06/65) P1/1")).toBeInTheDocument();
    expect(screen.getByText(/ผู้บริหารห้องปฏิบัติการ/)).toBeInTheDocument();
  });

  it("keeps the old form for other products", () => {
    render(<LabResultReportTemplate pages={[page]} />);
    expect(screen.queryByAltText("ilac-MRA / BLA-DSS Testing No.0341")).not.toBeInTheDocument();
    expect(screen.getByText("F-CHM-01-03 Rev 00 16/01/69")).toBeInTheDocument();
  });
});
