import { describe, expect, it } from 'vitest';
import type { ParameterItem } from '@/lib/api';
import type { Petition, QCTestResult } from '@/types/petition.types';
import { buildLabResultReportPages } from './labResultReport';

// โครง P-2612-0003: รายการ 1, 2 ส่ง QC (มีกายภาพ สี=ฟ้า ลักษณะ=เม็ดทราย), รายการ 3 (3647) ส่ง Lab อย่างเดียว
const name = 'CARTAP HCL 4% GR';
const items = [
  { seq: 1, sampleName: name, commonName: name, batchNo: 'B-1', sampleId: '3634', sendToLab: false, sendToQc: true },
  { seq: 2, sampleName: name, commonName: name, batchNo: 'B-1', sendToLab: false, sendToQc: true },
  { seq: 3, sampleName: name, commonName: name, batchNo: 'B-1', sampleId: '3647', sendToLab: true, sendToQc: false },
];
const petitionOf = (list: typeof items) => ({
  _id: 'p1', petitionNo: 'P-2612-0003', dept: 'production', status: 'inProgress',
  submittedBy: { name: 'ผู้ส่ง', department: 'ผลิต 3' }, items: list,
}) as unknown as Petition;

const parameters = [
  { _id: 'phy', name: 'กายภาพ', scope: 'qc', applyAll: true, valueFields: [{ label: 'สี', type: 'text' }, { label: 'ลักษณะ', type: 'text' }] },
  { _id: 'ai', name: '%AI', scope: 'lab', applyAll: true, valueFields: [{ label: '%AI', type: 'float', unit: '%' }] },
] as unknown as ParameterItem[];

const qcPhysical = [
  { petitionId: 'p1', itemSeq: 1, parameterId: 'phy', values: { 'สี': 'ฟ้า', 'ลักษณะ': 'เม็ดทราย' } },
  { petitionId: 'p1', itemSeq: 2, parameterId: 'phy', values: { 'สี': 'ฟ้า', 'ลักษณะ': 'เม็ดทราย' } },
  { petitionId: 'p1', itemSeq: 3, parameterId: 'ai', values: { '%AI': '4.10' } },
] as unknown as QCTestResult[];

const labPage = (list: typeof items, results: QCTestResult[]) =>
  buildLabResultReportPages({ petition: petitionOf(list), labRequests: [], parameters, qcResults: results, groupMembership: new Map() })
    .find((page) => page.sample.condition !== undefined && list.find((it) => it.seq === 3) && page.rows.some((r) => /4\.10/.test(r.result)))!;

describe('lab report สภาพตัวอย่าง ยืมกายภาพจากรายการ QC batch+ชื่อยาเดียวกัน', () => {
  it('รายการเดียวส่งทั้ง QC และ Lab แสดงสภาพตัวอย่างที่บันทึกไว้', () => {
    const sameItem = [{ ...items[0], sendToLab: true }];
    const page = buildLabResultReportPages({ petition: petitionOf(sameItem), labRequests: [], parameters, qcResults: qcPhysical, groupMembership: new Map() })[0];
    expect(page.sample.condition).toBe('เม็ดทราย ฟ้า');
  });

  it('รายการ Lab อย่างเดียวได้ "เม็ดทราย ฟ้า" จากรายการ QC', () => {
    expect(labPage(items, qcPhysical).sample.condition).toBe('เม็ดทราย ฟ้า');
  });

  it('รายการ Lab อย่างเดียวได้กายภาพจากคำร้องอื่นที่ batch+ชื่อยาตรงกัน', () => {
    const labOnly = [items[2]];
    const siblingItem = { ...items[0], seq: 9 };
    const siblingResults = [{ ...qcPhysical[0], petitionId: 'sibling', itemSeq: 9 }] as QCTestResult[];
    const page = buildLabResultReportPages({
      petition: petitionOf(labOnly), labRequests: [], parameters, qcResults: [qcPhysical[2]], groupMembership: new Map(),
      siblingSources: [{ item: siblingItem, results: siblingResults }],
    })[0];
    expect(page.sample.condition).toBe('เม็ดทราย ฟ้า');
  });

  it('ไม่ยืมกายภาพจากคำร้องอื่นเมื่อ batch ไม่ตรง', () => {
    const labOnly = [items[2]];
    const siblingItem = { ...items[0], seq: 9, batchNo: 'OTHER' };
    const siblingResults = [{ ...qcPhysical[0], petitionId: 'sibling', itemSeq: 9 }] as QCTestResult[];
    const page = buildLabResultReportPages({
      petition: petitionOf(labOnly), labRequests: [], parameters, qcResults: [qcPhysical[2]], groupMembership: new Map(),
      siblingSources: [{ item: siblingItem, results: siblingResults }],
    })[0];
    expect(page.sample.condition).toBe('-');
  });

  it('มีกายภาพของตัวเอง ใช้ของตัวเองก่อน', () => {
    // รายการ Lab อย่างเดียวได้ parameter scope lab เท่านั้น → กายภาพของตัวเองมาจาก param กายภาพฝั่ง Lab
    const withLabPhysical = [...parameters, { _id: 'phyLab', name: 'กายภาพ', scope: 'lab', applyAll: true, valueFields: [{ label: 'สี', type: 'text' }, { label: 'ลักษณะ', type: 'text' }] }] as unknown as ParameterItem[];
    const own = [...qcPhysical, { petitionId: 'p1', itemSeq: 3, parameterId: 'phyLab', values: { 'สี': 'แดง', 'ลักษณะ': 'ผง' } }] as unknown as QCTestResult[];
    const page = buildLabResultReportPages({ petition: petitionOf(items), labRequests: [], parameters: withLabPhysical, qcResults: own, groupMembership: new Map() })
      .find((p) => p.rows.some((r) => /4\.10/.test(r.result)))!;
    expect(page.sample.condition).toBe('ผง แดง');
  });

  it('ไม่มีรายการ QC batch+ชื่อยาเดียวกัน แสดง "-"', () => {
    const lone = items.map((it) => (it.seq === 3 ? { ...it, batchNo: 'B-2' } : it));
    expect(labPage(lone, qcPhysical).sample.condition).toBe('-');
  });

  it('กายภาพที่ยืมมาไม่โผล่ในตารางผลทดสอบ', () => {
    const rows = labPage(items, qcPhysical).rows;
    expect(rows.some((r) => /ฟ้า|เม็ดทราย|สี|ลักษณะ/.test(`${r.testItem} ${r.result}`))).toBe(false);
  });
});
