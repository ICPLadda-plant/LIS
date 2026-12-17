import { describe, expect, it } from 'vitest';
import type { ParameterItem } from '@/lib/api';
import type { Petition, QCTestResult } from '@/types/petition.types';
import { buildLabResultReportPages } from './labResultReport';
import { buildChemAnalysisSheets } from './chemAnalysisReport';

// โครงเดียวกับ P-2611-0213 / ใบนำส่ง L171/69: batch เดียวแยกเป็นรายการส่ง QC (QC กรอกค่า ถพ.)
// กับรายการส่ง Lab อย่างเดียว (Lab กรอก %AI) — ใบรายงานผลการวิเคราะห์ของรายการ Lab ต้องได้ ถ.พ.
const name = 'GLUFOSINATE-AMMONIUM 15% W/V SL (GREEN)';
const petition = {
  _id: 'p1', petitionNo: 'P-2611-0213', dept: 'production', status: 'inProgress',
  labApprovedAt: '2026-12-02T04:28:45.756Z', labReceivedAt: '2026-12-02T02:09:18.108Z',
  submittedBy: { name: 'ผู้ส่ง', department: 'ผลิต 3', submittedAt: '2026-11-30T10:51:39.097Z' },
  items: [
    { seq: 1, sampleName: name, commonName: name, batchNo: '26S-GFSAM-15SL-LO-111', sendToLab: false, sendToQc: true },
    { seq: 2, sampleName: name, commonName: name, batchNo: '26S-GFSAM-15SL-LO-111', sampleId: '3624', sendToLab: true, sendToQc: false },
    { seq: 3, sampleName: name, commonName: name, batchNo: '26S-GFSAM-15SL-LO-112', sendToLab: false, sendToQc: true },
  ],
  createdAt: '2026-11-30T10:51:39.097Z', updatedAt: '2026-12-02T04:28:45.756Z',
} as unknown as Petition;

const parameters = [
  { _id: 'sg', name: 'ค่า ถพ.', scope: 'qc', shareWithLab: true, applyAll: true, multiEntry: true,
    valueFields: [{ label: 'อุณหภูมิ', type: 'float' }, { label: 'ค่าถพ.', type: 'float' }] },
  { _id: 'ai', name: '%AI', scope: 'lab', applyAll: true, valueFields: [{ label: '%AI', type: 'float', unit: '%' }] },
] as unknown as ParameterItem[];

const results = [
  { petitionId: 'p1', itemSeq: 1, parameterId: 'sg', values: {}, entries: [{ 'อุณหภูมิ': 30.03, 'ค่าถพ.': 1.06 }] },
  { petitionId: 'p1', itemSeq: 2, parameterId: 'ai', values: { '%AI': '15.17' } },
  { petitionId: 'p1', itemSeq: 3, parameterId: 'sg', values: {}, entries: [{ 'อุณหภูมิ': 30, 'ค่าถพ.': 1.059 }] },
] as unknown as QCTestResult[];

const sheetFor = (qcResults: QCTestResult[]) => {
  const pages = buildLabResultReportPages({ petition, labRequests: [], parameters, qcResults, groupMembership: new Map() });
  return buildChemAnalysisSheets(petition, pages)[0];
};

describe('lab report ถ.พ. for a batch split into a QC item and a Lab-only item', () => {
  it('fills ถ.พ. from the QC item of the same batch, not from another batch', () => {
    expect(sheetFor(results).lab.samples[0]).toMatchObject({ batchNo: '26S-GFSAM-15SL-LO-111', sg: '1.060', ai: ['15.17'] });
  });

  it('leaves ถ.พ. blank when no QC item shares the batch', () => {
    const noSibling = results.filter((r) => r.itemSeq !== 1);
    const pages = buildLabResultReportPages({
      petition: { ...petition, items: petition.items!.filter((it) => it.seq !== 1) } as Petition,
      labRequests: [], parameters, qcResults: noSibling, groupMembership: new Map(),
    });
    const sheet = buildChemAnalysisSheets({ ...petition, items: petition.items!.filter((it) => it.seq !== 1) } as Petition, pages)[0];
    expect(sheet.lab.samples[0]).toMatchObject({ batchNo: '26S-GFSAM-15SL-LO-111', sg: '' });
  });

  it('reports %W/V and the measured density entered by Lab on an L-only petition', () => {
    const labOnly = { ...petition, items: [petition.items![1]] };
    const pages = buildLabResultReportPages({
      petition: labOnly, labRequests: [], parameters, groupMembership: new Map(),
      qcResults: [{ ...results[1], values: { '%AI': '15.17', 'ค่าถพ.': '1.060' } }],
    });
    expect(pages[0].rows.map((row) => row.result)).toEqual(expect.arrayContaining(['15.17 %W/V', '1.060 g/cm³']));
  });
});

describe('lab report density with labelGroup split (same batch)', () => {
  const sgLabel = (parameters[0] as any).valueFields[1].label;
  const items = [1, 2, 3, 4].map((seq) => ({ seq, sampleName: name, commonName: name, batchNo: 'B-016', labelGroup: seq <= 2 ? '1' : '2', sendToQc: seq % 2 === 1, sendToLab: seq % 2 === 0, sampleId: seq % 2 === 0 ? String(3660 + seq) : undefined }));
  const split = { ...petition, items } as unknown as Petition;
  const qc = [
    { petitionId: 'p1', itemSeq: 1, parameterId: 'sg', values: {}, entries: [{ [sgLabel]: 1.044 }] },
    { petitionId: 'p1', itemSeq: 3, parameterId: 'sg', values: {}, entries: [{ [sgLabel]: 1.045 }] },
  ] as unknown as QCTestResult[];
  it('each Lab item gets the density of its own group', () => {
    const pages = buildLabResultReportPages({ petition: split, labRequests: [], parameters, qcResults: qc, groupMembership: new Map() });
    const sgs = buildChemAnalysisSheets(split, pages).flatMap((s) => s.lab.samples.map((x) => x.sg));
    expect(sgs).toEqual(['1.044', '1.045']);
  });

  // P-2612-0066: ยืนยัน ถพ. ครั้งเดียวทำให้ sgConfirmedValue ทุกแถวเป็นค่าเดียวกัน — ต้องใช้ค่าที่วัดของชุดตัวเอง และเรียงตามเลขที่ตัวอย่าง
  it('prefers the measured density over a shared confirmed value and sorts by sample number', () => {
    const swapped = { ...split, items: items.map((it) => ({ ...it, sgConfirmedValue: '1.044', sampleId: it.sampleId && String(3670 - it.seq) })) } as unknown as Petition;
    const pages = buildLabResultReportPages({ petition: swapped, labRequests: [], parameters, qcResults: qc, groupMembership: new Map() });
    const samples = buildChemAnalysisSheets(swapped, pages)[0].lab.samples;
    expect(samples.map((x) => [x.sampleNo, x.sg])).toEqual([['3666/69', '1.045'], ['3668/69', '1.044']]);
  });
});
