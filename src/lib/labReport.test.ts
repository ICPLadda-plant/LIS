import { describe, it, expect } from "vitest";
import { buildLabReportPages, buddhistDate, labReportPagesWithResults } from "@/lib/labReport";
import { sampleLabelGroupKey } from "@/lib/petitionSampler";
import type { Petition } from "@/types/petition.types";
import type { LabRequest } from "@/types/labRequest.types";
import type { ApprovalItemGroup } from "@/lib/qcApprovalRows";

const petition = {
  _id: "pt1",
  petitionNo: "P-2606-0018",
  dept: "production",
  submittedBy: { name: "สมชาย" },
  items: [
    {
      seq: 1,
      sampleName: "Gly",
      commonName: "Glyphosate",
      batchNo: "26RD-001",
      sampleId: "S1",
      condition: "normal",
      productionDate: "2026-01-10T00:00:00.000Z",
      submissionNo: "SUB-1",
      labelManufacturer: "ICP",
    },
    {
      seq: 2,
      sampleName: "Para",
      commonName: "Paraquat",
      batchNo: "26RD-002",
      sampleId: "S2",
      condition: "defective",
    },
  ],
  labReceivedAt: "2026-01-11T00:00:00.000Z",
  firstResultAt: "2026-01-12T00:00:00.000Z",
  labCompletedBy: "นุชจรินทร์",
  assignedTo: { name: "น.ส.แก้ววิศา วาระเพียง" },
  labApprovedAt: "2026-01-15T00:00:00.000Z",
  labApprovedBy: "นายนคร อ่อนคง",
} as unknown as Petition;

const labRequests = [
  {
    _id: "lr1",
    labRequestNo: "LR-001",
    petitionId: "pt1",
    petitionNo: "P-2606-0018",
    batchNo: "26RD-001",
    sampleSeq: 1,
    reportCustomerName: "",
    requester: { fullName: "คุณเอ", department: "RD", email: "a@x.com", phone: "012" },
  },
] as unknown as LabRequest[];

const groups: ApprovalItemGroup[] = [
  {
    seq: 1,
    sampleName: "Gly",
    batchNo: "26RD-001",
    sampleId: "S1",
    commonName: "Glyphosate",
    unmatched: false,
    params: [
      {
        parameterId: "p1",
        parameterName: "ปริมาณสาร",
        scope: "lab",
        hasPhases: false,
        rows: [
          { key: "k1", label: "Glyphosate", unit: "%w/v", value: "48.2", standardText: "45.5-50.5", abnormal: false, note: "", phase: 1 },
        ],
      },
      {
        parameterId: "p2",
        parameterName: "pH (QC)",
        scope: "qc",
        hasPhases: false,
        rows: [
          { key: "k2", label: "pH", value: "7", standardText: "6-8", abnormal: false, note: "", phase: 1 },
        ],
      },
    ],
  },
];

describe("buddhistDate", () => {
  it("แปลงเป็น พ.ศ. dd/mm/yyyy", () => {
    expect(buddhistDate("2026-01-15T00:00:00.000Z")).toBe("15/01/2569");
  });
  it("ค่าว่าง → ''", () => {
    expect(buddhistDate(undefined)).toBe("");
    expect(buddhistDate(null)).toBe("");
  });
});

describe("buildLabReportPages", () => {
  const pages = buildLabReportPages(petition, labRequests, groups);

  it("สร้าง 1 หน้าต่อ 1 item", () => {
    expect(pages).toHaveLength(2);
  });

  it("map ข้อมูลลูกค้า/ตัวอย่าง หน้าแรกถูกต้อง", () => {
    const p = pages[0];
    expect(p.reportNo).toBe("LR-001");
    expect(buildLabReportPages({ ...petition, labDailyRunNo: "03" }, labRequests, groups)[0].reportNo)
      .toBe(`03${buddhistDate(petition.labReceivedAt).replace(/\//g, "")}`);
    // รับหลายป้ายข้ามวัน: ใช้วันที่รับป้ายแรก (วันที่ออกเลขรัน)
    const ownKey = sampleLabelGroupKey(petition.items[0]);
    const split = { ...petition, labDailyRunNo: "06", labReceivedAt: "2026-12-15T01:30:55.646Z", labelReceipts: [
      { key: ownKey, side: "lab" as const, receivedAt: "2026-12-15T01:30:55.646Z" },
      { key: "a", side: "lab" as const, receivedAt: "2026-12-14T04:22:02.772Z" },
    ] };
    expect(buildLabReportPages(split, labRequests, groups)[0].reportNo).toBe("0614122569");
    // ป้าย L ที่มีเลขลำดับของตัวเอง: ใช้เลขนั้น + วันที่รับป้ายนั้น
    const own = { ...split, labelReceipts: split.labelReceipts.map((receipt) => receipt.key === ownKey ? { ...receipt, runNo: "07" } : receipt) };
    expect(buildLabReportPages(own, labRequests, groups)[0].reportNo).toBe("0715122569");
    expect(p.reportDate).toBe("15/01/2569");
    expect(p.customer.name).toBe("คุณเอ"); // reportCustomerName ว่าง → requester.fullName
    expect(p.customer.company).toBe("บริษัท ไอ ซี พี ลัดดา จำกัด");
    expect(p.customer.department).toBe("RD");
    expect(p.customer.email).toBe("a@x.com");
    expect(p.sample.name).toBe("Glyphosate");
    expect(p.sample.sampleNo).toBe("S1");
    expect(p.sample.receivedDate).toBe("11/01/2569");
    expect(p.sample.reportedDate).toBe("15/01/2569");
    expect(p.sample.condition).toBe("ปกติ");
    expect(p.analystName).toBe("นางสาวแก้ววิศา วาระเพียง");
    expect(p.labHeadName).toBe("นายนคร อ่อนคง");
  });

  it("ใช้วันที่รับและวันที่อนุมัติของใบ L แม้คำร้องยังไม่มีวันที่รวม", () => {
    const seq = petition.items[0].seq;
    const split = { ...petition, labReceivedAt: null, receivedAt: null, sampleSentAt: null, labApprovedAt: null,
      labelReceipts: [{ key: sampleLabelGroupKey(petition.items[0]), side: "lab" as const, receivedAt: "2026-12-14T04:00:00Z" }],
      labCompletedSlips: [{ slip: "317", itemSeqs: [seq], completedAt: "2026-12-15T04:00:00Z", approvedAt: "2026-12-16T04:00:00Z" }],
    };
    const [first, second] = buildLabReportPages(split, labRequests, groups);
    expect(first.sample).toMatchObject({ receivedDate: "14/12/2569", reportedDate: "16/12/2569" });
    expect(first.reportDate).toBe("16/12/2569");
    expect(second.sample.reportedDate).toBe("");
  });

  it("เติมปี พ.ศ. แบบย่อให้เลขตัวอย่างที่เลือกตอน Assign", () => {
    const numbered = { ...petition, sampleLabelNumbers: { year: 2569 }, items: [{ ...petition.items[0], sampleId: "3450" }] } as Petition;
    expect(buildLabReportPages(numbered, labRequests, groups)[0].sample.sampleNo).toBe("3450/69");
  });

  it("แถวผลกรองเฉพาะ scope=lab และใช้วิธีทดสอบตาม FM-QP-07-01-002", () => {
    const p = pages[0];
    expect(p.rows).toHaveLength(1); // qc row ถูกตัดออก
    expect(p.rows[0]).toEqual({
      testItem: "Glyphosate",
      result: "48.20 %W/W",
      criteria: "45.50-50.50",
      method: "HPLC\nJ. Henriet and H.H. Povlsen. 1988. Analysis of Technical and Formulated Pesticides. CIPAC Handbook. Vol. D. P. 100-105.",
    });
  });

  it.each(["30.03", "29.6", "30"])("เมื่อมี Density ที่อุณหภูมิ %s แสดงอุณหภูมิเป็นจำนวนเต็มและค่า Density 3 ตำแหน่ง", (temperature) => {
    const densityGroups: ApprovalItemGroup[] = [{
      ...groups[0],
      params: [
        groups[0].params[0],
        {
          parameterId: "density", parameterName: "Density", scope: "lab", hasPhases: false,
          rows: [
            { key: "density", label: "ค่าถพ. — GLYPHOSATE", value: "1.06", standardText: "", abnormal: false, note: "", phase: 1 },
            { key: "temp", label: "อุณหภูมิ", unit: "C", value: temperature, standardText: "", abnormal: false, note: "", phase: 1 },
          ],
        },
      ],
    }];
    const [page] = buildLabReportPages(petition, labRequests, densityGroups);

    expect(page.rows.map((r) => [r.testItem, r.result])).toEqual([
      ["Glyphosate", "48.20 %W/V"],
      ["Density (T30°C)", "1.060 g/cm³"],
    ]);
    const printed = labReportPagesWithResults([{ ...page, sample: { ...page.sample, submissionNo: "L141/69" } }]);
    expect(printed[0].rows).toHaveLength(2); // แถวอุณหภูมิไม่พิมพ์
  });

  it("ถ.พ. ยังไม่มีค่า: ไม่แสดงแถวอุณหภูมิเป็นชื่อยา", () => {
    const [page] = buildLabReportPages(petition, labRequests, [{
      ...groups[0],
      params: [
        groups[0].params[0],
        {
          parameterId: "density", parameterName: "ค่า ถพ.", scope: "qc", hasPhases: false,
          rows: [
            { key: "density", label: "ค่าถพ.", value: "", standardText: "", abnormal: false, note: "", phase: 1 },
            { key: "temp", label: "อุณหภูมิ", unit: "C", value: "", standardText: "29.5 - 30.49", abnormal: false, note: "", phase: 1 },
          ],
        },
      ],
    }]);
    expect(page.rows.map((r) => r.criteria)).not.toContain("29.50-30.49");
    expect(page.rows).toHaveLength(1);
  });

  it("แถว Density เว้นช่องวิธีทดสอบว่างตามตัวอย่างใบรายงาน", () => {
    const [page] = buildLabReportPages(petition, labRequests, [
      { ...groups[0], params: [{ ...groups[0].params[0], parameterName: "ความหนาแน่น", rows: [{ ...groups[0].params[0].rows[0], label: "Density" }] }] },
    ]);
    expect(page.rows[0].method).toBe("");
  });

  it("BROMADIOLONE 0.005% แสดงผลและเกณฑ์ทศนิยม 5 ตำแหน่ง", () => {
    const [page] = buildLabReportPages(petition, labRequests, [
      { ...groups[0], commonName: "BROMADIOLONE 0.005%", params: [{ ...groups[0].params[0], rows: [{ ...groups[0].params[0].rows[0], value: "0.0044", standardText: "เกณฑ์กรม 0.004–0.006 %" }] }] },
    ]);
    expect(page.rows[0].result).toBe("0.00440 %W/W");
    expect(page.rows[0].criteria).toBe("0.00400–0.00600 %");
  });

  it.each([
    ["ผ่าน 48.13–51.88 · เกณฑ์กรม 47.50–52.50 %", "47.50–52.50 %"],
    ["ผ่านเกณฑ์ 25% 48.13–51.88\nเกณฑ์กรม 47.50–52.50 %", "47.50–52.50 %"],
    ["เกณฑ์กรม 47.50–52.50 % · เกินช่วงที่อนุมัติได้", "47.50–52.50 %"],
    ["ผ่านเกณฑ์ 25% 48.13–51.88", "-"],
  ])("พิมพ์เกณฑ์กรมได้ แต่ไม่พิมพ์เกณฑ์ 25%%: %s", (standardText, expected) => {
    const labelToleranceGroups: ApprovalItemGroup[] = [
      {
        ...groups[0],
        params: [
          {
            ...groups[0].params[0],
            rows: [{ ...groups[0].params[0].rows[0], standardText }],
          },
        ],
      },
    ];
    const out = buildLabReportPages(petition, labRequests, labelToleranceGroups);
    expect(out[0].rows[0].criteria).toBe(expected);
  });

  it("item ที่ไม่มี group → rows ว่าง + fallback ลูกค้า", () => {
    const p = pages[1];
    expect(p.rows).toHaveLength(0);
    expect(p.customer.name).toBe("สมชาย"); // ไม่มี labRequest → submittedBy.name
    expect(p.customer.department).toBe("แผนกผลิต"); // PETITION_DEPT_LABELS[production]
    expect(p.sample.condition).toBe("บกพร่อง");
  });

  it("ใบรายงานผลการทดสอบพิมพ์เฉพาะตัวอย่างใบนำส่ง L ที่คำนวณ %AI แล้ว", () => {
    expect(labReportPagesWithResults(pages)).toHaveLength(0); // SUB-1 ไม่ขึ้นต้น L
    const lPages = pages.map((p) => ({ ...p, sample: { ...p.sample, submissionNo: "L172/69" } }));
    const printPages = labReportPagesWithResults(lPages);
    expect(printPages).toHaveLength(1);
    expect(printPages[0].sample.name).toBe("Glyphosate");
    expect(printPages[0].rows.map((r) => r.result)).toEqual(["48.20 %W/W"]);
  });

  it("ชื่อในข้อมูลลูกค้าใช้ชื่อผู้ขอบริการ ไม่ใช้ชื่อบริษัทผู้ส่งตัวอย่าง", () => {
    const lr2 = [{ ...labRequests[0], reportCustomerName: "ICP Ladda Co., LTD." }] as unknown as LabRequest[];
    const out = buildLabReportPages(petition, lr2, groups);
    expect(out[0].customer.name).toBe("คุณเอ");
    expect(out[0].customer.company).toBe("ICP Ladda Co., LTD.");
  });

  it("สภาพตัวอย่างใช้ค่าลักษณะจาก parameter กายภาพ", () => {
    const physicalGroups: ApprovalItemGroup[] = [
      {
        ...groups[0],
        params: [
          ...groups[0].params,
          {
            parameterId: "physical",
            parameterName: "กายภาพ",
            scope: "qc",
            hasPhases: false,
            rows: [
              { key: "physical__appearance", label: "ลักษณะ", value: "ของเหลวใส", standardText: "", abnormal: false, note: "", phase: 1 },
              { key: "physical__color", label: "สี", value: "สีส้ม", standardText: "", abnormal: false, note: "", phase: 1 },
            ],
          },
        ],
      },
    ];
    const out = buildLabReportPages(petition, labRequests, physicalGroups);
    expect(out[0].sample.condition).toBe("ของเหลวใส สีส้ม");
    expect(out[0].rows).toHaveLength(1);
  });
});

describe('analystName ตามผู้รับรายเลข L', () => {
  it('L153 → ผู้รับของ L153, L154 → ผู้รับของ L154', async () => {
    const { buildLabReportPages } = await import('@/lib/labReport');
    const item = (seq: number, batchNo: string, day: string) => ({
      seq, batchNo, sampleName: 'S', commonName: 'X', labelSampledDate: `${day}T08:00:00+07:00`, sendToLab: true,
    });
    const petition = {
      _id: 'p', petitionNo: 'P-1',
      sampleLabelNumbers: { year: 2569, lab: 'L153', groups: [{ key: 'B-115|', lab: 'L153' }, { key: 'B-116|', lab: 'L154' }] },
      items: [item(1, 'B-115', '2026-11-30'), item(2, 'B-116', '2026-12-01')],
      assignedTo: { employeeId: 'b', name: 'นางสาวรัตติยา ผ่องทอง' },
      substanceAssignments: [
        { groupKey: 's||x@@2026-12-01', employeeId: 'b', name: 'นางสาวรัตติยา ผ่องทอง' },
        { groupKey: 's||x@@2026-11-30', employeeId: 'a', name: 'นางสาวเกศกนก  สิริเหล่าตระกูล' },
      ],
    } as never;
    const pages = buildLabReportPages(petition, [], []);
    expect(pages.map((p) => p.analystName)).toEqual(['นางสาวเกศกนก  สิริเหล่าตระกูล', 'นางสาวรัตติยา ผ่องทอง']);
  });
});

describe('ใบคำนวณ: ผู้วิเคราะห์รายสาร', () => {
  it('A กับ B คนละคน → ใบของแต่ละสารเป็นชื่อผู้รับสารนั้น', async () => {
    const { buildLabReportPages } = await import('@/lib/labReport');
    const { buildLabCalculationPages } = await import('@/lib/labCalculation');
    const petition = {
      _id: 'p', petitionNo: 'P-1',
      items: [{ seq: 1, sampleName: 'S', commonName: 'ANILOFOS 1.5% + 2,4-D-BUTYL 3.76%', sendToLab: true }],
      assignedTo: { employeeId: 'a', name: 'คนเอ' },
      substanceAssignments: [
        { groupKey: 's||anilofos 1.5% + 2,4-d-butyl 3.76%$$0', employeeId: 'a', name: 'คนเอ' },
        { groupKey: 's||anilofos 1.5% + 2,4-d-butyl 3.76%$$1', employeeId: 'b', name: 'คนบี' },
      ],
    } as never;
    const pages = buildLabReportPages(petition, [], []);
    const calc = buildLabCalculationPages(petition, pages, [{ seq: 1, commonName: 'ANILOFOS 1.5% + 2,4-D-BUTYL 3.76%', params: [] }] as never);
    expect(calc.map((p) => [p.sample.name, p.analystName])).toEqual(expect.arrayContaining([
      ['ANILOFOS 1.5%', 'คนเอ'], ['2,4-D-BUTYL 3.76%', 'คนบี'],
    ]));
  });
});
