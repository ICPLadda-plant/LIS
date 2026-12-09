import { describe, expect, it } from "vitest";
import type { Petition } from "@/types/petition.types";
import { isForcedWwReportingItem, isLabAwaitingSgConfirmation, isWaterFormulationItem, itemNeedsSgConfirmation, sgPairedLabItems } from "./sgConfirmation";
import { isVisibleInAssignQueue } from "./petitionQueueVisibility";
import { labTrackStatusBadge } from "./receiveStatus";

const waterItem = { seq: 1, sampleName: "ไซเปอร์", commonName: "CYPERMETHRIN 25% W/V EC", batchNo: "26S-CYP-001", sendToLab: true, sendToQc: true };
const petition = (overrides: Partial<Petition> = {}) =>
  ({
    _id: "p1",
    petitionNo: "P-2611-0002",
    dept: "production",
    status: "sampleSent",
    submittedBy: { name: "ผู้ขอ", department: "LDI", submittedAt: "2026-11-01T00:00:00.000Z" },
    items: [waterItem],
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
    ...overrides,
  }) as Petition;

describe("sgConfirmation", () => {
  it("recognises water formulations from the common name", () => {
    expect(isWaterFormulationItem({ commonName: "CYPERMETHRIN 25% W/V EC" })).toBe(true);
    expect(isWaterFormulationItem({ commonName: "GLYPHOSATE 48% SL" })).toBe(true);
    expect(isWaterFormulationItem({ commonName: "THIAMETHOXAM 25% WG" })).toBe(false);
    // W/V ในชื่อสามัญเป็นหน่วยความเข้มข้น ไม่ใช่สูตร
    expect(isWaterFormulationItem({ commonName: "ABAMECTIN 1.8% W/V" })).toBe(false);
    expect(isWaterFormulationItem({ commonName: "ANY", formulation: "W/V" })).toBe(true);
  });

  it("forces %w/w reporting for SAND-named products and the ANILOFOS+2,4-D BE combo, even if marked as water", () => {
    expect(isForcedWwReportingItem({ commonName: "BROMADIOLONE 0.005% W/W SAND GRANULE" })).toBe(true);
    expect(isForcedWwReportingItem({ commonName: "ANILOFOS 27.84% + 2,4-D BE 66.55%" })).toBe(true);
    expect(isForcedWwReportingItem({ commonName: "2,4-D BE 66.55% + ANILOFOS 27.84%" })).toBe(true);
    expect(isForcedWwReportingItem({ commonName: "CYPERMETHRIN 25% W/V EC" })).toBe(false);
    expect(isWaterFormulationItem({ commonName: "ANILOFOS 27.84% + 2,4-D BE 66.55%", formulation: "W/V" })).toBe(false);
  });

  it("forces %w/w reporting for products with a standalone GR token (formulation code), but not words merely containing GR", () => {
    expect(isForcedWwReportingItem({ commonName: "FIPRONIL 0.3% GR" })).toBe(true);
    expect(isForcedWwReportingItem({ commonName: "CARBOFURAN 3% GR" })).toBe(true);
    expect(isForcedWwReportingItem({ commonName: "GRAMOXONE 20% SL" })).toBe(false);
    expect(isWaterFormulationItem({ commonName: "FIPRONIL 0.3% GR", formulation: "W/V" })).toBe(false);
  });

  it("lets QC confirm every water sample routed to QC", () => {
    expect(itemNeedsSgConfirmation(waterItem)).toBe(true);
    expect(itemNeedsSgConfirmation({ ...waterItem, sendToLab: false })).toBe(true);
    expect(itemNeedsSgConfirmation({ ...waterItem, sendToQc: false })).toBe(false);
  });

  it("needs confirmation when the same water sample is split into a QC-only and a Lab-only item", () => {
    const qc = { ...waterItem, seq: 1, sendToLab: false, sendToQc: true };
    const lab = { ...waterItem, seq: 2, sendToLab: true, sendToQc: false };
    expect(itemNeedsSgConfirmation(qc, [qc, lab])).toBe(true);
    expect(itemNeedsSgConfirmation(lab, [qc, lab])).toBe(true);
    expect(sgPairedLabItems(qc, [qc, lab])).toEqual([lab]);
    // QC ยืนยันค่าของใบนำส่งที่รับมาได้ โดยไม่ต้องรอคู่ Lab ใน Petition
    expect(itemNeedsSgConfirmation(qc, [qc])).toBe(true);
    expect(itemNeedsSgConfirmation({ ...qc, commonName: "THIAMETHOXAM 25% WG" }, [{ ...qc, commonName: "THIAMETHOXAM 25% WG" }, { ...lab, commonName: "THIAMETHOXAM 25% WG" }])).toBe(false);
    expect(itemNeedsSgConfirmation(qc, [qc, { ...lab, batchNo: "OTHER" }])).toBe(true);
  });

  it("pairs split items by labelGroup first (บน/ล่าง same batch)", () => {
    const items = [
      { ...waterItem, seq: 1, sendToLab: false, sendToQc: true, labelGroup: "1" },
      { ...waterItem, seq: 2, sendToLab: true, sendToQc: false, labelGroup: "1" },
      { ...waterItem, seq: 3, sendToLab: false, sendToQc: true, labelGroup: "2" },
      { ...waterItem, seq: 4, sendToLab: true, sendToQc: false, labelGroup: "2" },
    ];
    expect(sgPairedLabItems(items[0], items).map((i) => i.seq)).toEqual([2]);
    expect(sgPairedLabItems(items[2], items).map((i) => i.seq)).toEqual([4]);
  });

  it("Lab-only paired item waits for confirmation until QC confirms", () => {
    const qc = { ...waterItem, seq: 1, sendToLab: false, sendToQc: true };
    const lab = { ...waterItem, seq: 2, sendToLab: true, sendToQc: false };
    expect(labSgPendingItems(petition({ items: [qc, lab] }), [2]).map((i) => i.seq)).toEqual([2]);
    expect(labSgPendingItems(petition({ items: [qc, { ...lab, sgConfirmedAt: "x" }] }), [2])).toEqual([]);
    expect(labSgPendingItems(petition({ items: [{ ...qc, sgConfirmedAt: "x" }, lab] }), [2])).toEqual([]);
  });

  it("sends water samples to Lab right away without waiting for the ถพ. value", () => {
    const pending = petition();
    expect(isLabAwaitingSgConfirmation(pending)).toBe(false);
    expect(isVisibleInAssignQueue(pending)).toBe(true);
    expect(labTrackStatusBadge(pending).label).toBe("รอรับ");
  });

  it("does not pull back Lab work that already started", () => {
    expect(isLabAwaitingSgConfirmation(petition({ status: "pendingReview", labReceivedAt: "2026-11-01T01:00:00.000Z" }))).toBe(false);
  });
});

import { labSgPendingItems, labSgPendingMessage } from "./sgConfirmation";

describe("labSgPendingItems", () => {
  it("กั้นเฉพาะยาน้ำส่ง Lab+QC ที่ QC ยังไม่ยืนยัน ถพ.", () => {
    const gr = { seq: 2, sampleName: "x", commonName: "CARBOFURAN 3% GR", batchNo: "G1", sendToLab: true, sendToQc: true };
    expect(labSgPendingItems(petition({ items: [waterItem, gr] as Petition["items"] })).map((i) => i.seq)).toEqual([1]);
    expect(labSgPendingItems(petition({ items: [{ ...waterItem, sgConfirmedAt: "2026-11-02" }] as Petition["items"] }))).toEqual([]);
    expect(labSgPendingItems(petition({ items: [{ ...waterItem, sendToQc: false }] as Petition["items"] }))).toEqual([]);
    expect(labSgPendingItems(petition({ submittedBy: { name: "x", department: "R&D", submittedAt: "" } }))).toEqual([]);
    expect(labSgPendingMessage([waterItem])).toBe("รอยืนยันค่า ถพ.: CYPERMETHRIN 25% W/V EC (26S-CYP-001)");
  });
});

describe("density-name formulation fallback", () => {
  it("uses the single matching full name from product-density-ranges", () => {
    expect(isWaterFormulationItem({ commonName: "CYPERMETHRIN 25% W/V (LIVE STOCK)" })).toBe(true);
    expect(isWaterFormulationItem({ commonName: "cypermethrin  25% w/v (live stock)" })).toBe(true);
    expect(isWaterFormulationItem({ commonName: "ABAMECTIN 1.8% W/V" })).toBe(false);
    expect(isWaterFormulationItem({ commonName: "CYPERMETHRIN 25% W/V (LIVE STOCK) SAND" })).toBe(false);
    expect(isWaterFormulationItem({ commonName: "CYPERMETHRIN 25% W/V (LIVE STOCK)", formulation: "WP" })).toBe(false);
  });
  it("ignores ambiguous matches", () => {
    expect(formulationCodeFromDensityNames("X 1%", ["X 1% EC", "X 1% WP"])).toBe("");
    expect(formulationCodeFromDensityNames("X 1%", ["X 1% EC"])).toBe("EC");
  });
});
import { formulationCodeFromDensityNames } from "./productClassification";
