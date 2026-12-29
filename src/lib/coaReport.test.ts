import { describe, expect, it } from "vitest";
import { buildCoaReportPages, isLabTestReportCommonName } from "./coaReport";
import type { CoaDocument } from "@/types/coa.types";

describe("buildCoaReportPages", () => {
  it("แสดง Batch ผลวิเคราะห์ที่ครอบคลุม Batch ยาทรายและยาน้ำ", () => {
    const doc = {
      _id: "coverage", sourceType: "erpManual", revision: 0, status: "draft", petitionId: "", petitionNoSnapshot: "SO-COVER", selectedItemSeqs: [1, 2, 3, 4],
      sampleSnapshots: [152, 153, 154, 155].map((batchNo, index) => ({ itemSeq: index + 1, sampleName: "Product", commonName: "PRODUCT 10% SL", batchNo: String(batchNo), analysisBatchNo: "151", productionDate: "2026-11-19" })),
      resultSnapshots: [1, 2, 3, 4].map((itemSeq) => ({ itemSeq, testItem: "%AI content (W/V)", result: "10.10%", criteria: "10% ± 0.50" })),
    } as CoaDocument;

    const pages = buildCoaReportPages(doc);

    expect(pages).toHaveLength(1);
    expect(pages[0].samples).toHaveLength(1);
    expect(pages[0].samples[0].batchLabel).toBe("151 ครอบคลุม\nแบช 152, 153, 154 และ 155");
  });

  it("ตัดชื่อยาออกจากเลข Batch ที่ใช้ผลครอบคลุม", () => {
    const doc = {
      _id: "coverage-full-batch", sourceType: "erpManual", revision: 0, status: "draft", petitionId: "", petitionNoSnapshot: "SO-COVER", selectedItemSeqs: [1, 2],
      sampleSnapshots: [228, 229].map((batchNo, index) => ({
        itemSeq: index + 1, sampleName: "Product", commonName: "FIPRONIL 0.3% GR",
        batchNo: `265-FPN0.3-${batchNo}`, analysisBatchNo: "26S-FPN0.3-226", productionDate: "2026-12-19",
      })),
      resultSnapshots: [1, 2].map((itemSeq) => ({ itemSeq, testItem: "%AI content (W/W)", result: "0.31%", criteria: "0.3% ± 0.075" })),
    } as CoaDocument;

    const pages = buildCoaReportPages(doc);

    expect(pages).toHaveLength(1);
    expect(pages[0].samples).toHaveLength(1);
    expect(pages[0].samples[0].batchLabel).toBe("226 ครอบคลุม\nแบช 228 และ 229");
  });

  it("ยังแยกใบเมื่อวันที่ผลิตของ Batch ที่ครอบคลุมต่างกัน", () => {
    const doc = {
      sourceType: "erpManual", selectedItemSeqs: [1, 2],
      sampleSnapshots: [
        { itemSeq: 1, sampleName: "Product", commonName: "FIPRONIL 0.3% GR", batchNo: "228", analysisBatchNo: "226", productionDate: "2026-12-19" },
        { itemSeq: 2, sampleName: "Product", commonName: "FIPRONIL 0.3% GR", batchNo: "229", analysisBatchNo: "226", productionDate: "2026-12-20" },
      ],
      resultSnapshots: [1, 2].map((itemSeq) => ({ itemSeq, testItem: "%AI content (W/W)", result: "0.31%" })),
    } as CoaDocument;

    expect(buildCoaReportPages(doc)).toHaveLength(2);
  });

  it("รวม Batch ต้นทางที่มีผลกับ Batch ที่ผลนั้นครอบคลุมในใบเดียว", () => {
    const commonName = "CARTAP HYDROCHLORIDE 3% + FENOBUCARB 3% GR";
    const doc = {
      sourceType: "erpManual", selectedItemSeqs: [1, 2, 3],
      sampleSnapshots: [
        { itemSeq: 1, sampleName: "โลนแก๊ป 6 จี", commonName, batchNo: "26S-CAH3+FNB3-171", productionDate: "2026-12-21" },
        { itemSeq: 2, sampleName: "โลนแก๊ป 6 จี", commonName, batchNo: "26S-CAH3+FNB3-172", analysisBatchNo: "26S-CAH3+FNB3-171", productionDate: "2026-12-21" },
        { itemSeq: 3, sampleName: "โลนแก๊ป 6 จี", commonName, batchNo: "26S-CAH3+FNB3-173", analysisBatchNo: "26S-CAH3+FNB3-171", productionDate: "2026-12-21" },
      ],
      resultSnapshots: [1, 2, 3].flatMap((itemSeq) => [
        { itemSeq, testItem: "%AI content (W/W)", result: "3.04% + 3.12%", criteria: "3% ± 0.30" },
        { itemSeq, testItem: "Date of analysis", result: "2026-12-21", criteria: "-" },
      ]),
    } as CoaDocument;

    const pages = buildCoaReportPages(doc);

    expect(pages).toHaveLength(1);
    expect(pages[0].samples).toHaveLength(1);
    expect(pages[0].samples[0].itemSeq).toBe(1);
    expect(pages[0].samples[0].batchLabel).toBe("171 ครอบคลุม\nแบช 172 และ 173");
  });

  it("ใช้วันที่วิเคราะห์จาก LIS ของ Batch ต้นทางเมื่อรวมผลครอบคลุม", () => {
    const commonName = "CARTAP HYDROCHLORIDE 3% + FENOBUCARB 3% GR";
    const doc = {
      sourceType: "erpManual", selectedItemSeqs: [168, 171],
      sampleSnapshots: [
        { itemSeq: 168, sampleName: "โลนแก๊ป 6 จี", commonName, batchNo: "26S-CAH3+FNB3-168", analysisBatchNo: "26S-CAH3+FNB3-171", productionDate: "2026-12-21" },
        { itemSeq: 171, sampleName: "โลนแก๊ป 6 จี", commonName, batchNo: "26S-CAH3+FNB3-171", productionDate: "2026-12-21" },
      ],
      resultSnapshots: [
        { itemSeq: 168, testItem: "%AI content (W/W)", result: "3.04% + 3.12%", criteria: "3% ± 0.30" },
        { itemSeq: 168, testItem: "Date of analysis", result: "2026-12-19", criteria: "-" },
        { itemSeq: 171, testItem: "%AI content (W/W)", result: "3.04% + 3.12%", criteria: "3% ± 0.30" },
        { itemSeq: 171, testItem: "Date of analysis", result: "2026-12-21", criteria: "-" },
      ],
    } as CoaDocument;

    const pages = buildCoaReportPages(doc);

    expect(pages).toHaveLength(1);
    expect(pages[0].samples[0].itemSeq).toBe(171);
    expect(pages[0].samples[0].dateOfAnalysis).toBe("21/12/2026");
    expect(pages[0].samples[0].batchLabel).toBe("171 ครอบคลุม\nแบช 168");
  });
  it("prints manually entered ERP results in product-specific templates", () => {
    const doc = {
      sourceType: "erpManual",
      sampleSnapshots: [{ itemSeq: 10000, commonName: "Glyphosate 48% SL" }],
      resultSnapshots: [{ itemSeq: 10000, testItem: "Appearance", criteria: "Amber liquid", result: "Conform" }],
    } as CoaDocument;
    const [page] = buildCoaReportPages(doc);
    expect(page.template).toBe("liquid");
    expect(page.samples[0].selectedResultsOnly).toBe(true);
    expect(page.samples[0].rows).toEqual(doc.resultSnapshots);
  });

  it("prints a two-digit day after the English month on special COAs", () => {
    const [page] = buildCoaReportPages({
      sampleSnapshots: [{ itemSeq: 1, commonName: "BROMADIOLONE 0.005%" }],
      approval: { approvedAt: "2026-11-07T00:00:00.000+07:00" },
    } as CoaDocument);

    expect(page.issueDate).toBe("November 07, 2026");
  });

  it("prints the COA creation date below the number before approval", () => {
    const [page] = buildCoaReportPages({
      coaNo: "13942026",
      createdAt: "2026-12-10T09:00:00.000+07:00",
      sampleSnapshots: [{ itemSeq: 1, commonName: "Product SP" }],
    } as CoaDocument);

    expect(page.issueDate).toBe("December 10, 2026");
  });

  it("removes the production prefix and trailing lot code from the displayed batch", () => {
    const [page] = buildCoaReportPages({
      sampleSnapshots: [{
        itemSeq: 1,
        commonName: "FIPRONIL 0.3% GR",
        lotNo: "26S-FPN0.3-206-071269",
        batchNo: "26S-FPN0.3-206",
      }],
    } as CoaDocument);

    expect(page.samples[0].batchLabel).toBe("206");
  });

  it("shows only the trailing batch number", () => {
    const [page] = buildCoaReportPages({
      sampleSnapshots: [{ itemSeq: 1, commonName: "PRODUCT 5% EC", batchNo: "CY25-LS-005" }],
    } as CoaDocument);
    expect(page.samples[0].batchLabel).toBe("005");
  });
  it.each(["%AI", "% AI", "AI content", "active ingredient"])("reads the configured %s result", (testItem) => {
    const doc = {
      sampleSnapshots: [{ itemSeq: 1, commonName: "Glyphosate 48% SL" }],
      resultSnapshots: [{ itemSeq: 1, testItem, result: "48.3%" }],
    } as CoaDocument;
    expect(buildCoaReportPages(doc)[0].samples[0].aiContentResult).toBe("48.3%");
  });

  it("groups frozen result rows by selected sample", () => {
    const doc = {
      _id: "c1",
      coaNo: "00012026",
      revision: 1,
      status: "reissued",
      petitionId: "p1",
      petitionNoSnapshot: "P-2608-0001",
      selectedItemSeqs: [1],
      customerSnapshot: { name: "Customer A", company: "ICP Ladda" },
      sampleSnapshots: [{ itemSeq: 1, sampleName: "Sample A", batchNo: "B1" }],
      resultSnapshots: [{ itemSeq: 1, testItem: "pH", result: "7.0", criteria: "6.5-7.5", method: "M1" }],
      approval: { approvedBy: { name: "QC Head", signatureUrl: "/LIS/uploads/signatures/qc-head.png" }, approvedAt: "2026-08-04T00:00:00.000Z" },
    } as CoaDocument;

    const pages = buildCoaReportPages(doc);
    expect(pages).toHaveLength(1);
    expect(pages[0].coaNo).toBe("00012026");
    expect(pages[0].revision).toBe(1);
    expect(pages[0].approvedSignatureUrl).toBe("/LIS/uploads/signatures/qc-head.png");
    expect(pages[0].samples[0].rows[0].testItem).toBe("pH");
  });

  it("uses the special COA form data for common names ending with GR", () => {
    const doc = {
      _id: "c-gr",
      coaNo: "00052026",
      revision: 0,
      status: "approved",
      petitionId: "p-gr",
      petitionNoSnapshot: "P-2608-0005",
      selectedItemSeqs: [1],
      customerSnapshot: { name: "Customer A" },
      sampleSnapshots: [{
        itemSeq: 1,
        sampleName: "Trade Herbicide",
        commonName: "Glyphosate 48% SL GR",
        batchNo: "B-777",
        lotNo: "LOT-777",
        productionDate: "2026-08-15",
      }],
      resultSnapshots: [{ itemSeq: 1, testItem: "%AI content (W/W)", result: "48.2%" }],
      approval: { approvedBy: { name: "QC Head" }, approvedAt: "2026-08-20T00:00:00.000Z" },
    } as CoaDocument;

    const pages = buildCoaReportPages(doc);

    expect(pages[0].template).toBe("grWpSp");
    expect(pages[0].issueDate).toBe("August 20, 2026");
    expect(pages[0].samples[0].product).toBe("Trade Herbicide (Glyphosate 48% SL GR)");
    expect(pages[0].samples[0].manufacturingDate).toBe("15/08/2026");
    expect(pages[0].samples[0].expiredDate).toBe("15/08/2028");
    expect(pages[0].samples[0].aiContentResult).toBe("48.2%");
    expect(pages[0].samples[0].aiContentCriteria).toBe("48% ± 2.40");
    expect(pages[0].samples[0].rows[0].criteria).toBe("48% ± 2.40");
  });

  it.each(["GR", "DS", "WP", "WG", "GB", "ST", "SP", "SG"])(
    "uses the special COA form for common names ending with %s",
    (suffix) => {
      const doc = {
        sampleSnapshots: [{ itemSeq: 1, commonName: `Product ${suffix}` }],
      } as CoaDocument;

      expect(buildCoaReportPages(doc)[0].template).toBe("grWpSp");
    },
  );

  it.each(["WP", "SG", "GB", "WG", "ST", "SP"])(
    "lets the %s suffix override the Bromadiolone wax-block form",
    (suffix) => {
      const doc = {
        sampleSnapshots: [{ itemSeq: 1, commonName: `BROMADIOLONE 0.005% ${suffix}` }],
      } as CoaDocument;

      const [page] = buildCoaReportPages(doc);

      expect(page.template).toBe("grWpSp");
    },
  );

  it("uses the number before % in the common name for AI tolerance criteria", () => {
    const doc = {
      _id: "c-ai",
      coaNo: "00072026",
      revision: 0,
      status: "approved",
      petitionId: "p-ai",
      selectedItemSeqs: [1],
      customerSnapshot: {},
      sampleSnapshots: [{ itemSeq: 1, sampleName: "Trade Liquid", commonName: "Glyphosate 48% SL" }],
      resultSnapshots: [{ itemSeq: 1, testItem: "%AI content (W/V)", result: "47.9%", criteria: "-" }],
    } as CoaDocument;

    const pages = buildCoaReportPages(doc);

    expect(pages[0].samples[0].aiContentCriteria).toBe("48% ± 2.40");
    expect(pages[0].samples[0].rows[0].criteria).toBe("48% ± 2.40");
  });

  it("prints legacy AI ranges as center plus-minus criteria", () => {
    const doc = {
      sourceType: "erpManual",
      sampleSnapshots: [{ itemSeq: 1, commonName: "Acetamiprid SP" }],
      resultSnapshots: [{
        itemSeq: 1,
        testItem: "%AI content (W/W)",
        result: "20.53%",
        criteria: "18.80-21.20",
      }],
    } as CoaDocument;

    const sample = buildCoaReportPages(doc)[0].samples[0];

    expect(sample.aiContentCriteria).toBe("20% ± 1.20");
    expect(sample.rows[0].criteria).toBe("20% ± 1.20");
  });

  it("uses formulation-specific AI tolerance criteria when available", () => {
    const doc = {
      _id: "c-gr-specific",
      coaNo: "00072026",
      revision: 0,
      status: "approved",
      petitionId: "p-gr-specific",
      selectedItemSeqs: [1],
      customerSnapshot: {},
      sampleSnapshots: [{ itemSeq: 1, sampleName: "Granule", commonName: "Insecticide 2% GR" }],
      resultSnapshots: [{ itemSeq: 1, testItem: "%AI content (W/W)", result: "2.1%" }],
    } as CoaDocument;

    const pages = buildCoaReportPages(doc);

    expect(pages[0].samples[0].aiContentCriteria).toBe("2% ± 0.50");
  });

  it.each(["SL", "EC", "EW", "SC", "ME", "ZC"].flatMap((formulation) => [
    `Glyphosate 48% ${formulation}`,
    `Glyphosate 48% W/V ${formulation}`,
    `Glyphosate 48%${formulation}`,
    `  Glyphosate 48%  ${formulation.toLowerCase()}  `,
  ]))(
    "uses the attached liquid COA form for formulations ending with %s",
    (commonName) => {
      const doc = {
        _id: "c-liquid",
        coaNo: "00062026",
        revision: 0,
        status: "approved",
        petitionId: "p-liquid",
        petitionNoSnapshot: "P-2608-0006",
        selectedItemSeqs: [1],
        customerSnapshot: { name: "Customer A" },
        sampleSnapshots: [{
          itemSeq: 1,
          sampleName: "Trade Liquid",
          commonName,
          batchNo: "B-888",
          lotNo: "LOT-888",
          productionDate: "2026-08-15",
        }],
        resultSnapshots: [
          { itemSeq: 1, testItem: "%AI content (W/V)", result: "48.2%" },
          { itemSeq: 1, testItem: "Density at 30°C (g/cm³)", result: "1.120" },
          { itemSeq: 1, testItem: "Date of analysis", result: "2026-08-20" },
        ],
        approval: { approvedBy: { name: "QC Head" }, approvedAt: "2026-08-20T00:00:00.000Z" },
      } as CoaDocument;

      const pages = buildCoaReportPages(doc);

      expect(pages[0].template).toBe("liquid");
      expect(pages[0].issueDate).toBe("August 20, 2026");
      expect(pages[0].samples[0].product).toBe(`Trade Liquid (${commonName.trim()})`);
      expect(pages[0].samples[0].aiContentResult).toBe("48.2%");
      expect(pages[0].samples[0].aiContentCriteria).toBe("48% ± 2.40");
      expect(pages[0].samples[0].densityResult).toBe("1.120");
      expect(pages[0].samples[0].dateOfAnalysis).toBe("20/08/2026");
    },
  );

  it.each(["SL", "EC", "EW", "SC", "ME", "ZC"])("recognizes %s without a concentration", (formulation) => {
    const doc = {
      sampleSnapshots: [{ itemSeq: 1, commonName: `Product ${formulation}` }],
      resultSnapshots: [],
    } as CoaDocument;

    const [page] = buildCoaReportPages(doc);

    expect(page.template).toBe("liquid");
    expect(page.issueDate).toBe("-");
    expect(page.samples[0].aiContentCriteria).toBe("-");
  });

  it("uses the attached liquid COA form when the product name has no suffix but density data identifies water formulation", () => {
    const [page] = buildCoaReportPages({
      sampleSnapshots: [{ itemSeq: 1, commonName: "CYPERMETHRIN 25% W/V (LIVE STOCK)" }],
      resultSnapshots: [],
    } as CoaDocument);

    expect(page.template).toBe("liquid");
  });

  it("uses the attached liquid COA form for names ending with W/V", () => {
    const [page] = buildCoaReportPages({
      sampleSnapshots: [{ itemSeq: 1, commonName: "CYPERMETHRIN 25% W/V" }],
      resultSnapshots: [],
    } as CoaDocument);

    expect(page.template).toBe("liquid");
  });

  it.each([undefined, "", "Product SC extra", "Product ESC", "Product SC WP"])(
    "does not classify %s as a liquid formulation",
    (commonName) => {
      const doc = { sampleSnapshots: [{ itemSeq: 1, commonName }] } as CoaDocument;

      expect(buildCoaReportPages(doc)[0].template).not.toBe("liquid");
    },
  );

  it("keeps every selected sample and its results on the matching form", () => {
    const doc = {
      sampleSnapshots: [
        { itemSeq: 1, commonName: "Other product" },
        { itemSeq: 2, commonName: "Product 48% W/V SC", batchNo: "B-SC" },
        { itemSeq: 3, commonName: "Product 10% EW", batchNo: "B-EW" },
        { itemSeq: 4, commonName: "Product 2% GR" },
      ],
      resultSnapshots: [
        { itemSeq: 1, testItem: "pH", result: "7" },
        { itemSeq: 2, testItem: "%AI content (W/V)", result: "48.2%" },
        { itemSeq: 3, testItem: "%AI content (W/V)", result: "10.1%" },
        { itemSeq: 4, testItem: "%AI content (W/W)", result: "2.1%" },
      ],
    } as CoaDocument;

    const pages = buildCoaReportPages(doc);

    expect(pages.map((page) => page.template)).toEqual(["standard", "liquid", "liquid", "grWpSp"]);
    expect(pages.map((page) => page.samples.map((sample) => sample.itemSeq))).toEqual([[1], [2], [3], [4]]);
    expect(pages.map((page) => page.samples[0].rows[0].result)).toEqual(["7", "48.2%", "10.1%", "2.1%"]);
    expect(pages[1].samples[0].batchLabel).toBe("B-SC");
    expect(pages[2].samples[0].batchLabel).toBe("B-EW");
  });

  it("keeps standard samples together and supports an empty draft", () => {
    const doc = {
      sampleSnapshots: [{ itemSeq: 1, commonName: "Other A" }, { itemSeq: 2, commonName: "Other B" }],
    } as CoaDocument;

    expect(buildCoaReportPages(doc)).toHaveLength(1);
    expect(buildCoaReportPages(doc)[0].samples).toHaveLength(2);
    expect(buildCoaReportPages({ ...doc, sampleSnapshots: [] })[0].samples).toEqual([]);
  });

  it("uses the BROMADIOLONE 0.005% wax block COA form data", () => {
    const doc = {
      _id: "c-brom",
      coaNo: "00082026",
      revision: 0,
      status: "approved",
      petitionId: "p-brom",
      petitionNoSnapshot: "P-2608-0008",
      selectedItemSeqs: [1],
      customerSnapshot: { name: "Customer A" },
      sampleSnapshots: [{
        itemSeq: 1,
        sampleName: "Red Wax Block",
        commonName: "BROMADIOLONE 0.005%",
        batchNo: "26S-BRM0.005-GMP(R)-240",
        lotNo: "LOT-008",
        productionDate: "2026-08-15",
      }],
      resultSnapshots: [
        { itemSeq: 1, testItem: "%AI content (W/W)", result: "0.0051%" },
        { itemSeq: 1, testItem: "Wax block size", result: "5.90 gm", criteria: "5.88 gm ± 5%" },
        { itemSeq: 1, testItem: "Date of analysis", result: "2026-08-20" },
      ],
      approval: { approvedBy: { name: "QC Head" }, approvedAt: "2026-08-20T00:00:00.000Z" },
    } as CoaDocument;

    const pages = buildCoaReportPages(doc);

    expect(pages[0].template).toBe("bromadiolone0005");
    expect(pages[0].issueDate).toBe("August 20, 2026");
    expect(pages[0].samples[0].product).toBe("Red Wax Block (BROMADIOLONE 0.005%)");
    expect(pages[0].samples[0].batchLabel).toBe("240");
    expect(pages[0].samples[0].aiContentResult).toBe("0.0051%");
    expect(pages[0].samples[0].aiContentCriteria).toBe("0.005% ± 0.00125");
    expect(pages[0].samples[0].waxBlockSizeResult).toBe("5.90 gm");
    expect(pages[0].samples[0].waxBlockSizeCriteria).toBe("5.88 gm ± 5%");
    expect(pages[0].samples[0].dateOfAnalysis).toBe("20/08/2026");
  });

  it("groups Bromadiolone batches from the same production date on one page", () => {
    const pages = buildCoaReportPages({
      sampleSnapshots: [240, 241].map((batch, index) => ({
        itemSeq: index + 1, sampleName: "ยาหนูก้อนเล็ก", commonName: "BROMADIOLONE 0.005% W/W (PUBLIC HEALTH)",
        batchNo: `26S-BRM0.005-GMP(R)-${batch}`, productionDate: "2026-11-05",
      })),
      resultSnapshots: [],
    } as CoaDocument);

    expect(pages).toHaveLength(1);
    expect(pages[0].samples).toHaveLength(2);
  });

  it("uses the large Bromadiolone wax block specification from the reference form", () => {
    const pages = buildCoaReportPages({
      sampleSnapshots: [{
        itemSeq: 1,
        sampleName: "ยาหนูก้อนใหญ่",
        commonName: "BROMADIOLONE 0.005%",
      }],
      resultSnapshots: [{ itemSeq: 1, testItem: "Wax block size", result: "25.10 g" }],
    } as CoaDocument);

    expect(pages[0].samples[0].waxBlockSizeCriteria).toBe("23.50-26.00 g");
  });

  it.each(["CYPERMETHRIN 35% EC", "Alpha-Cypermethrin 10% EC", "cypermethrin 25% w/v ec", "FIPRONIL 5% SC", "Fipronil 5 % W/V SC"])(
    "uses the attached liquid COA form for %s",
    (commonName) => {
      expect(isLabTestReportCommonName(commonName)).toBe(false);
      const doc = { sampleSnapshots: [{ itemSeq: 1, commonName }] } as CoaDocument;
      expect(buildCoaReportPages(doc)[0].template).toBe("liquid");
    },
  );

  it.each(["CYPERMETHRIN TECH", "Cypermethrin 92% Technical", "FIPRONIL 50%", "FIPRONIL 0.3% GR", "Permethrin TECH"])(
    "keeps %s off the lab test report form",
    (commonName) => {
      expect(isLabTestReportCommonName(commonName)).toBe(false);
    },
  );
});
