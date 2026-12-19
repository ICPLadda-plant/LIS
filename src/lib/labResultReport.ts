import type { Petition, PetitionItem, QCTestResult } from '@/types/petition.types';
import type { LabRequest } from '@/types/labRequest.types';
import type { ParameterItem } from '@/lib/api';
import { buildApprovalGroups, type ApprovalItemGroup } from '@/lib/qcApprovalRows';
import { approverNotAnalyst, buildLabReportPages, fullThaiTitle, type LabReportPage } from '@/lib/labReport';
import { shouldSendItemToQc } from '@/lib/petitionRouting';
import { preferSameLabelGroup } from '@/lib/densitySibling';

const PHYSICAL_PARAMETER_NAME = 'กายภาพ';
export type LabReportSiblingSource = { item: PetitionItem; results: QCTestResult[] };
// ค่า ถพ. (QC ที่แชร์ให้ Lab) ต้องเข้ารายงานเพื่อแสดง Density
const isDensityParam = (p: ParameterItem) => p.scope === 'qc' && p.shareWithLab === true && /ถ\.?\s*พ|density/i.test(p.name ?? '');

const sameSampleKey = (item: PetitionItem) => {
  const batch = (item.batchNo ?? '').trim().toLowerCase();
  return batch ? `${batch}|${(item.commonName ?? item.sampleName ?? '').trim().toLowerCase()}` : '';
};

// batch เดียวที่ฝ่ายผลิตแยกเป็นรายการส่ง QC (QC กรอกค่า ถพ.) กับรายการส่ง Lab อย่างเดียว:
// รายการ Lab ไม่มีพารามิเตอร์/ผล ถพ. ของตัวเอง → ยืมกลุ่ม ถพ. จากรายการส่ง QC ที่ batch + ชื่อยาเดียวกัน
// (หน้ากรอกผล Lab ยืมแบบเดียวกันใน LabTestingDetailPage.withSiblingDensityResults)
function withSiblingDensity(petition: Petition, parameters: ParameterItem[], groups: ApprovalItemGroup[], siblingSources: LabReportSiblingSource[] = []): ApprovalItemGroup[] {
  const items = petition.items ?? [];
  const isDensityGroup = (name: string) => /ถ\.?\s*พ|density/i.test(name);
  // กายภาพ (สี/ลักษณะ) ก็ QC บันทึกเหมือนกัน → ยืมไปแสดง "สภาพตัวอย่าง"; ไม่เข้าตารางผล (rowsForItem กรองเฉพาะ scope lab / ถพ.)
  const isPhysicalGroup = (name: string) => name.trim() === PHYSICAL_PARAMETER_NAME;
  return groups.map((group) => {
    const item = items.find((it) => it.seq === group.seq);
    if (!item || shouldSendItemToQc(item)) return group;
    const needs = [isDensityGroup, isPhysicalGroup].filter((is) => !group.params.some((p) => is(p.parameterName)));
    if (!needs.length) return group;
    const key = sameSampleKey(item);
    const local = key ? items.filter((other) => other.seq !== item.seq && shouldSendItemToQc(other) && sameSampleKey(other) === key)
      .map((other) => ({ item: other, params: groups.find((g) => g.seq === other.seq)?.params ?? [] })) : [];
    const external = key ? siblingSources.filter((source) => sameSampleKey(source.item) === key)
      .map((source) => ({ item: source.item, params: buildApprovalGroups({ ...petition, items: [source.item] }, parameters, source.results, new Map())[0]?.params ?? [] })) : [];
    const source = preferSameLabelGroup(item, [...local, ...external], (candidate) => candidate.item)[0];
    const borrowed = source?.params.filter((p) => needs.some((is) => is(p.parameterName)));
    return borrowed?.length ? { ...group, params: [...group.params, ...borrowed] } : group;
  });
}

/**
 * รวม 3 ขั้นสร้าง "ผลวิเคราะห์ Lab" ให้เป็น code path เดียว: กรอง parameter เฉพาะฝั่ง Lab
 * (ไม่รวม param QC ที่แชร์ให้ Lab เช่น ค่า ถพ.) → buildApprovalGroups → buildLabReportPages
 */
export function buildLabResultReportPages(input: {
  petition: Petition;
  labRequests: LabRequest[];
  parameters: ParameterItem[];
  qcResults: QCTestResult[];
  groupMembership: Map<string, string[]>;
  siblingSources?: LabReportSiblingSource[];
}): LabReportPage[] {
  const { petition, labRequests, parameters, qcResults, groupMembership, siblingSources } = input;
  const labParams = parameters.filter((parameter) => (
    (parameter.scope ?? 'qc') === 'lab'
    || parameter.name?.trim() === PHYSICAL_PARAMETER_NAME
    || isDensityParam(parameter)
  ));
  const groups = withSiblingDensity(petition, labParams, buildApprovalGroups(petition, labParams, qcResults, groupMembership), siblingSources);
  // ผู้วิเคราะห์ = คนที่บันทึกผล Lab ของรายการนั้นจริง — assign ใหม่ทีหลังในคำร้องเดียวกันต้องไม่ทับชื่อ
  const labIds = new Set(parameters.filter((p) => p.scope === 'lab').map((p) => String(p._id)));
  const recorderBySeq = new Map<number, string>();
  qcResults.forEach((r) => { const name = r.enteredBy?.name || r.updatedBy?.name; if (name && labIds.has(String(r.parameterId))) recorderBySeq.set(Number(r.itemSeq), name); });
  return buildLabReportPages(petition, labRequests, groups).map((page, index) => {
    const recorder = page.substanceAnalystNames?.length ? undefined : recorderBySeq.get(Number(petition.items?.[index]?.seq));
    const analystName = recorder ? fullThaiTitle(recorder) : page.analystName;
    return { ...page, analystName, labHeadName: approverNotAnalyst(page.labHeadName, analystName), ...(recorder ? { substanceAnalystNames: undefined } : {}) };
  });
}
