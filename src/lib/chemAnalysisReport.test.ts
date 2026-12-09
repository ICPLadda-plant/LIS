import { describe, expect, it } from "vitest";
import type { Petition } from "@/types/petition.types";
import type { LabReportPage } from "@/lib/labReport";
import { buildChemAnalysisSheets, canPrintChemAnalysisReport, joinSentTimes, noteTestRound, sheetSentAt } from "./chemAnalysisReport";
import { sampleLabelGroupKey } from "@/lib/petitionSampler";

describe("noteTestRound", () => {
  it("อ่านครั้งที่จากหมายเหตุ", () => {
    expect(noteTestRound("ใช้พรีมิกซ์แบช 064 ส่งวิเคราะห์ครั้งที่ 2")).toBe(2);
    expect(noteTestRound("ส่งวิเคราะห์ ครั้งที่ 3")).toBe(3);
    expect(noteTestRound("ใช้พรีมิกซ์แบช 098")).toBeUndefined();
  });
});

function page(batchNo: string, ai: string): LabReportPage {
  return {
    reportNo: "LR-1",
    reportDate: "02/11/2569",
    customer: { name: "ผู้ขอ", company: "ICP", department: "ฝ่ายผลิต", email: "-", phone: "-" },
    sample: {
      name: "Cypermethrin 35% EC", batchNo, productionDate: "01/11/2569", submissionNo: "SUB-1", manufacturer: "Maker",
      sampleNo: "S-" + batchNo, receivedDate: "-", testedDate: "-", reportedDate: "-", condition: "ปกติ",
    },
    rows: [{ testItem: "Cypermethrin · %AI (%w/w)", result: ai, criteria: "33.25-36.75", method: "-" }],
    analystName: "นักเคมี ก",
    labHeadName: "หัวหน้า Lab",
    remark: "",
  };
}

function petition(count: number, approvals: Petition["itemApprovals"] = []): Petition {
  return {
    _id: "p1", petitionNo: "PT-1", dept: "production", status: "approved",
    submittedBy: { name: "ผู้ขอ", submittedAt: "2026-11-01T00:00:00Z" },
    items: Array.from({ length: count }, (_, i) => ({ seq: i + 1, sampleName: "Cyper", commonName: "Cypermethrin", batchNo: "B" + (i + 1), sendToLab: true, sendToQc: true, sgConfirmedValue: "1.05" })),
    itemApprovals: approvals,
    createdAt: "", updatedAt: "",
  } as unknown as Petition;
}

describe("buildChemAnalysisSheets", () => {
  it("แยก Batch ผ่าน / นอกเกณฑ์แต่นำไปใช้ได้ / ห้ามนำไปใช้ จากผลอนุมัติทั้ง 2 ฝั่ง", () => {
    const p = petition(3, [
      { seq: 1, side: "qc", status: "approved", conclusion: "pass", by: "หัวหน้า QC", at: "2026-11-02T01:00:00Z" },
      { seq: 1, side: "lab", status: "approved", conclusion: "pass", by: "หัวหน้า Lab", at: "2026-11-02T01:00:00Z" },
      { seq: 2, side: "lab", status: "approved", conclusion: "accepted-oos", by: "ผู้จัดการ QA", at: "2026-11-02T02:00:00Z" },
      { seq: 3, side: "qc", status: "rejected", by: "หัวหน้า QC", at: "2026-11-02T03:00:00Z" },
    ]);
    const [sheet] = buildChemAnalysisSheets(p, [page("B1", "35.1 % W/V\nDensity : 1.050"), page("B2", "32.9"), page("B3", "30.0")]);
    expect(sheet.lab.samples.map((s) => s.ai)).toEqual([["35.1"], ["32.9"], ["30.0"]]);
    expect(sheet.lab.samples[0].sg).toBe("1.050");
    expect(sheet.qc.passBatches).toBe("B1");
    expect(sheet.qc.failBatches).toBe("B2, B3");
    expect(sheet.qc.usableBatches).toBe("B2");
    expect(sheet.qc.unusableBatches).toBe("B3");
    expect(sheet.qc.managerName).toBe("หัวหน้า QC");
  });

  it("แบ่งใบละ 7 ตัวอย่างตามช่องในฟอร์ม", () => {
    const p = petition(9);
    const sheets = buildChemAnalysisSheets(p, p.items.map((item) => page(item.batchNo, "35")));
    expect(sheets).toHaveLength(2);
    expect(sheets[0].lab.samples).toHaveLength(7);
    expect(sheets[1].lab.samples.map((s) => s.batchNo)).toEqual(["B8", "B9"]);
    expect(sheets[0].qc.managerName).toBe("");
  });

  it("ดึงค่า ถพ. จากผล QC เมื่อ QC ยังไม่กดยืนยันค่า", () => {
    const p = petition(2);
    p.items.forEach((item) => { item.sgConfirmedValue = undefined; });
    const qcResults = [{ itemSeq: 1, parameterId: "sg", values: { "__formEntryIndex": 1 }, entries: [{ "ค่าถพ.": "1.1" }, { "ค่าถพ.::0": "1.13" }] }] as never;
    const sheets = buildChemAnalysisSheets(p, p.items.map((item) => page(item.batchNo, "35")), qcResults);
    expect(sheets[0].lab.samples.map((s) => s.sg)).toEqual(["1.130", ""]);
  });

  it("เปิดใบได้เมื่อหัวหน้า Lab อนุมัติผลแล้ว ให้ QC ดูและพิมพ์ก่อนออก Final Result", () => {
    expect(canPrintChemAnalysisReport(petition(1))).toBe(true);
    expect(canPrintChemAnalysisReport({ ...petition(1), status: "pending" } as unknown as Petition)).toBe(false);
    expect(canPrintChemAnalysisReport({ ...petition(1), status: "pending", labApprovedAt: "2026-11-02T01:00:00Z" } as unknown as Petition)).toBe(true);
  });

  it("รายการที่ QC ยังไม่ตัดสินจะไม่ถูกติ๊กผ่าน/ไม่ผ่านในส่วนของ QC", () => {
    const p = { ...petition(1), status: "pending", labApprovedAt: "2026-11-02T01:00:00Z" } as unknown as Petition;
    const [sheet] = buildChemAnalysisSheets(p, [page("B1", "35.1")]);
    expect(sheet.lab.samples[0].ai).toEqual(["35.1"]);
    expect(sheet.qc.passBatches).toBe("");
    expect(sheet.qc.failBatches).toBe("");
  });

  it("ยาผสม 2 สารแสดง %AI 2 ค่าและเกณฑ์ทั้ง 2 สาร", () => {
    const mixed = page("B1", "");
    mixed.rows = [
      { testItem: "ANILOFOS + 2,4-D", result: "27.48 % W/W", criteria: "26.45-29.23", method: "-" },
      { testItem: "ANILOFOS + 2,4-D", result: "ใส สีเหลือง", criteria: "-", method: "-" },
      { testItem: "ANILOFOS + 2,4-D", result: "66.10 % W/W", criteria: "63.22-69.88", method: "-" },
    ];
    const [sheet] = buildChemAnalysisSheets(petition(1), [mixed]);
    expect(sheet.lab.samples[0].ai).toEqual(["27.48", "66.10"]);
    expect(sheet.lab.criteria).toBe("26.45-29.23 · 63.22-69.88");
  });

  it("ผลของสารที่ 2 อยู่ช่องที่ 2 แม้สารที่ 1 ยังไม่มีผล", () => {
    const p = petition(1);
    p.items[0].commonName = "CARTAP HYDROCHLORIDE 3% + FENOBUCARB 3% GR";
    const mixed = page("B1", "");
    mixed.rows = [
      { testItem: "FENOBUCARB", result: "3.26 % W/W", criteria: "2.85-3.15", method: "-" },
    ];
    const [sheet] = buildChemAnalysisSheets(p, [mixed]);
    expect(sheet.lab.samples[0].ai).toEqual(["", "3.26"]);
  });

  it("ใช้เวลาที่ Lab สแกนรับเป็นเวลาส่งตัวอย่างบนใบรายงาน", () => {
    const p = {
      ...petition(1),
      sampleSentAt: "2026-11-02T08:15:00",
      labReceivedAt: "2026-11-02T09:45:00",
    } as unknown as Petition;
    const [sheet] = buildChemAnalysisSheets(p, [page("B1", "35.1")]);
    expect(sheet.customer.sentTime).toBe("09.45 น.");
  });

  it("หลายตัวอย่างรับคนละเวลา: แสดงเวลาส่งครบทุกตัวอย่าง", () => {
    const base = petition(2);
    const p = {
      ...base,
      labReceivedAt: "2026-11-02T08:34:00",
      labelReceipts: base.items.map((item, i) => ({ key: sampleLabelGroupKey(item), side: "lab", receivedAt: i ? "2026-11-02T10:05:00" : "2026-11-02T08:34:00" })),
    } as unknown as Petition;
    const [sheet] = buildChemAnalysisSheets(p, [page("B1", "35.1"), page("B2", "35.2")]);
    expect(sheet.customer.sentTime).toBe("08.34, 10.05 น.");
  });

  it("รวมใบจากหลายคำร้อง: แสดงเวลาส่งทุกใบ", () => {
    expect(joinSentTimes(["10.05 น.", "08.34 น.", "", "08.34, 09.00 น."])).toBe("08.34, 09.00, 10.05 น.");
  });
});


describe("sheetSentAt", () => {
  const items = [{ seq: 1, batchNo: "B1" }, { seq: 2, batchNo: "B2", part: "บน" }] as Petition["items"];
  it("ใช้ sampleSentAt ถ้ามี", () => {
    expect(sheetSentAt({ sampleSentAt: "2026-12-04T08:00:00", items } as Petition, items)).toBe("2026-12-04T08:00:00");
  });
  it("ส่งทีละใบนำส่งยังไม่ครบ: ใช้เวลาส่งใบของรายการในใบนี้", () => {
    const p = { items, labelDeliveries: [{ key: "B2|บน", sentAt: "2026-12-04T09:00:00" }, { key: "B1|", sentAt: "2026-12-04T10:00:00" }] } as Petition;
    expect(sheetSentAt(p, [items[0]])).toBe("2026-12-04T10:00:00");
    expect(sheetSentAt(p, [items[1]])).toBe("2026-12-04T09:00:00");
  });
  it("รายการที่ส่งรอบหลัง (วันส่งตามแผนเลยวันส่งคำร้อง): ใช้เวลา Lab รับ", () => {
    const later = [{ seq: 3, batchNo: "B3", labelSampledDate: "2026-12-03" }] as Petition["items"];
    const p = { items: later, sampleSentAt: "2026-12-02T04:31:55Z", labReceivedAt: "2026-12-03T01:27:46Z" } as Petition;
    expect(sheetSentAt(p, later)).toBe("2026-12-03T01:27:46Z");
  });
});

describe("เกณฑ์มาตรฐาน %AI ก่อนมีผล", () => {
  const pending = (commonName: string, rows: LabReportPage["rows"]): [Petition, LabReportPage[]] => {
    const p = { ...petition(1), status: "inProgress", items: [{ ...petition(1).items[0], commonName }] } as Petition;
    return [p, [{ ...page("B1", "-"), rows }]];
  };

  it("ยาเดี่ยว: แถวสารที่ยังไม่มีผลยังให้เกณฑ์กรม", () => {
    const [p, pages] = pending("GLYPHOSATE ISOPROPYLAMMONIUM 48% W/V SL (IPA)", [
      { testItem: "GLYPHOSATE", result: "-", criteria: "45.60–50.40 %", method: "HPLC" },
      { testItem: "Density (T30°C)", result: "1.156 g/cm³", criteria: "", method: "-" },
    ]);
    expect(buildChemAnalysisSheets(p, pages)[0].lab.criteria).toBe("45.60–50.40 %");
  });

  it("ยาผสม: แสดงเกณฑ์ทุกสารคั่นด้วย ·", () => {
    const [p, pages] = pending("ABAMECTIN 1.8% + CYPERMETHRIN 25% EC", [
      { testItem: "ABAMECTIN", result: "-", criteria: "1.71–1.89 %", method: "HPLC" },
      { testItem: "CYPERMETHRIN", result: "-", criteria: "23.75–26.25 %", method: "GC" },
    ]);
    expect(buildChemAnalysisSheets(p, pages)[0].lab.criteria).toBe("1.71–1.89 % · 23.75–26.25 %");
  });
});

describe("F-CHM-01-01 เลขที่ตัวอย่าง", () => {
  it("ยังไม่มีเลขตัวอย่าง: ไม่ใช้เลขใบ L ที่หน้ารายงาน Lab fallback ไว้", () => {
    const p = petition(1);
    const pg = { ...page("B1", "-"), sample: { ...page("B1", "-").sample, sampleNo: "L-2612-0011", sampleId: "" } };
    expect(buildChemAnalysisSheets(p, [pg])[0].lab.sampleNo).toBe("");
  });

  it("มีเลขตัวอย่าง: ใช้ ####/ปี", () => {
    const p = petition(1);
    const pg = { ...page("B1", "-"), sample: { ...page("B1", "-").sample, sampleNo: "3678/69", sampleId: "3678" } };
    expect(buildChemAnalysisSheets(p, [pg])[0].lab.sampleNo).toBe("3678/69");
  });
});
