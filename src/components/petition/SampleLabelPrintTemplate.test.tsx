import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Petition } from "@/types/petition.types";
import SampleLabelPrintTemplate, { stripProductionNoteSuffix } from "./SampleLabelPrintTemplate";

function petitionWith(item: Partial<Petition["items"][number]>): Petition {
  return {
    _id: "petition-1",
    petitionNo: "P-2607-0001",
    dept: "production",
    status: "inProgress",
    submittedBy: { name: "ทดสอบระบบ" },
    items: [{ seq: 1, sampleName: "", commonName: "", ...item }],
  } as Petition;
}

describe("SampleLabelPrintTemplate", () => {
  it("ไม่พิมพ์ชื่อผลิตภัณฑ์ซ้ำเมื่อ sampleName กับ commonName เหมือนกัน", () => {
    render(<SampleLabelPrintTemplate petition={petitionWith({
      sampleName: "PROCHLORAZ 45% W/V EC",
      commonName: "PROCHLORAZ 45% W/V EC",
    })} />);

    expect(screen.getByText("PROCHLORAZ 45% W/V EC")).toBeInTheDocument();
  });

  it("ไม่สนตัวพิมพ์เล็กใหญ่และช่องว่างหัวท้ายตอนเทียบชื่อซ้ำ", () => {
    render(<SampleLabelPrintTemplate petition={petitionWith({
      sampleName: " prochloraz 45% w/v ec ",
      commonName: "PROCHLORAZ 45% W/V EC",
    })} />);

    expect(screen.getByText("prochloraz 45% w/v ec")).toBeInTheDocument();
  });

  it("ยังแสดงทั้งสองชื่อเมื่อต่างกันจริง", () => {
    render(<SampleLabelPrintTemplate petition={petitionWith({
      sampleName: "โบรมาดิโอโลน - อ.ย.",
      commonName: "BROMADIOLONE 0.005% W/W",
    })} />);

    expect(screen.getByText("โบรมาดิโอโลน - อ.ย. BROMADIOLONE 0.005% W/W")).toBeInTheDocument();
  });

  it("ไม่แสดงค่า Uncertainty บนฉลากตัวอย่าง", () => {
    const petition = {
      ...petitionWith({ sampleName: "PROCHLORAZ 45% W/V EC", batchNo: "B-001" }),
      labRequests: [{ serviceAgreement: { requireUncertainty: true, uncertaintyValue: "±0.12" } }],
    } as unknown as Petition;

    const { container } = render(<SampleLabelPrintTemplate petition={petition} />);

    expect(container).not.toHaveTextContent("Uncertainty");
    expect(container).not.toHaveTextContent("±0.12");
  });

  it("พิมพ์ปริมาณแยกตามจำนวนตัวอย่าง", () => {
    render(<SampleLabelPrintTemplate petition={petitionWith({
      sampleName: "PROCHLORAZ 45% W/V EC",
      commonName: "PROCHLORAZ 45% W/V EC",
      batchNo: "B-001",
      sampleQuantity: 2,
      labelQuantities: ["5 g", "6 g"],
    })} />);

    expect(screen.getByText("5 g")).toBeInTheDocument();
    expect(screen.getByText("6 g")).toBeInTheDocument();
    expect(screen.getAllByText("Batch No.")).toHaveLength(2);
  });

  it("พิมพ์ 1 ป้ายต่อ 1 ชิ้น พร้อมฝั่ง QC/LAB และส่วนตัวอย่างต่อจาก Batch", () => {
    render(<SampleLabelPrintTemplate petition={petitionWith({
      sampleName: "PACLOBUTRAZOL 25% SC",
      commonName: "PACLOBUTRAZOL 25% SC",
      batchNo: "B-526",
      part: "ล่าง",
      sampleQuantity: 3,
      labelQuantities: ["100 CC", "500 CC", "500 CC"],
      labelQuantitySides: ["qc", "qc", "lab"],
    })} />);

    expect(screen.getByText("100 CC (QC)")).toBeInTheDocument();
    expect(screen.getByText("500 CC (QC)")).toBeInTheDocument();
    expect(screen.getByText("500 CC (LAB)")).toBeInTheDocument();
    expect(screen.getAllByText("B-526 · ส่วน: ล่าง")).toHaveLength(3);
  });

  it("พิมพ์ footer ฟอร์มใหม่ เลขที่จากเลขคำร้อง และสุ่มโดยจาก QC รายวัน", () => {
    const petition = {
      ...petitionWith({ sampleName: "OMETHOATE", batchNo: "B-001", sampleId: "S-9" }),
      petitionNo: "P-2611-0002",
      sampledBy: { name: "นายสรรสกุล เหล็กอิ่ม" },
    } as Petition;

    const { container } = render(<SampleLabelPrintTemplate petition={petition} />);

    expect(container).toHaveTextContent("F-LAB-01-12 Rev : 00 02/11/69");
    expect(container).not.toHaveTextContent("F-LAB-01-10");
    expect(screen.getByTestId("sample-label-document-number")).toHaveTextContent("เลขที่2/69");
    expect(screen.getByText("นายสรรสกุล เหล็กอิ่ม")).toBeInTheDocument();
    expect(screen.queryByText("ทดสอบระบบ")).not.toBeInTheDocument();
  });

  it("คำขอส่งทั้ง QC และ LAB พิมพ์เลข P บนป้าย QC และเลข L บนป้าย LAB", () => {
    const petition = {
      ...petitionWith({
        sampleName: "OMETHOATE",
        batchNo: "B-001",
        sendToQc: true,
        sendToLab: true,
        sampleQuantity: 2,
        labelQuantities: ["250 G", "30 G"],
      }),
      routeTargets: ["qc", "lab"],
      sampleLabelNumbers: { qc: "P04", lab: "L02", year: 2569 },
    } as Petition;

    render(<SampleLabelPrintTemplate petition={petition} />);

    const numbers = screen.getAllByTestId("sample-label-document-number").map((node) => node.textContent);
    expect(numbers).toEqual(["เลขที่L02/69", "เลขที่P04/69"]);
  });

  it("คำขอส่ง QC อย่างเดียวพิมพ์เลข P ทุกป้าย", () => {
    const petition = {
      ...petitionWith({ sampleName: "OMETHOATE", batchNo: "B-002", sampleQuantity: 2, labelQuantities: ["5 g", "6 g"] }),
      routeTargets: ["qc"],
      sampleLabelNumbers: { qc: "P03", year: 2569 },
    } as Petition;

    render(<SampleLabelPrintTemplate petition={petition} />);

    const numbers = screen.getAllByTestId("sample-label-document-number").map((node) => node.textContent);
    expect(numbers).toEqual(["เลขที่P03/69", "เลขที่P03/69"]);
  });

  it("พิมพ์หมายเหตุจากฟอร์มคำร้องลงป้ายนำส่ง", () => {
    render(<SampleLabelPrintTemplate petition={petitionWith({
      sampleName: "OMETHOATE",
      note: "ถังผสม 3,000 ลิตร , ถังเก่า 10 , ใช้ TECH ANF. LOT ใหม่",
    })} />);

    expect(screen.getByTestId("sample-label-remark-value")).toHaveTextContent("ถังผสม 3,000 ลิตร , ถังเก่า 10 , ใช้ TECH ANF. LOT ใหม่");
  });

  it("คำขอเดียวกันแต่คนละ batch ได้เลขป้ายคนละเลข และป้ายฝั่งเดียวกันใน batch เดียวกันใช้เลขเดียวกัน", () => {
    const petition = {
      ...petitionWith({}),
      routeTargets: ["qc", "lab"],
      items: [
        { seq: 1, sampleName: "OMETHOATE", batchNo: "001", sampleQuantity: 3, labelQuantities: ["100 CC", "500 CC", "500 CC"], labelQuantitySides: ["qc", "qc", "lab"] },
        { seq: 2, sampleName: "OMETHOATE", batchNo: "002", sampleQuantity: 1, labelQuantities: ["100 CC"], labelQuantitySides: ["qc"] },
      ],
      sampleLabelNumbers: { qc: "P01", lab: "L01", year: 2569, groups: [{ key: "001|", qc: "P01", lab: "L01" }, { key: "002|", qc: "P02" }] },
    } as Petition;

    render(<SampleLabelPrintTemplate petition={petition} />);

    const numbers = screen.getAllByTestId("sample-label-document-number").map((node) => node.textContent);
    expect(numbers).toEqual(["เลขที่P01/69", "เลขที่P01/69", "เลขที่L01/69", "เลขที่P02/69"]);
  });

});

describe("stripProductionNoteSuffix", () => {
  it("keeps only the user note from production", () => {
    expect(stripProductionNoteSuffix("normal | Item: RSPH-BML0_005-RD | MF: MFPH26120006 | Priority: normal")).toBe("normal");
    expect(stripProductionNoteSuffix("Item: A | MF: B | Priority: normal")).toBe("");
    expect(stripProductionNoteSuffix("ตัวอย่างเร่ง")).toBe("ตัวอย่างเร่ง");
  });
});
