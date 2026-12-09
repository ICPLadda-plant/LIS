import type { Petition, PetitionItem, QCTestResult } from '@/types/petition.types';
import type { LabRequest } from '@/types/labRequest.types';
import type { ParameterItem } from '@/lib/api';
import { buildApprovalGroups, type ApprovalItemGroup } from '@/lib/qcApprovalRows';
import { buildLabReportPages, type LabReportPage } from '@/lib/labReport';
import { shouldSendItemToQc } from '@/lib/petitionRouting';
import { preferSameLabelGroup } from '@/lib/densitySibling';

const PHYSICAL_PARAMETER_NAME = 'กายภาพ';
// ค่า ถพ. (QC ที่แชร์ให้ Lab) ต้องเข้ารายงานเพื่อแสดง Density
const isDensityParam = (p: ParameterItem) => p.scope === 'qc' && p.shareWithLab === true && /ถ\.?\s*พ|density/i.test(p.name ?? '');

const sameSampleKey = (item: PetitionItem) => {
  const batch = (item.batchNo ?? '').trim().toLowerCase();
  return batch ? `${batch}|${(item.commonName ?? item.sampleName ?? '').trim().toLowerCase()}` : '';
};

// batch เดียวที่ฝ่ายผลิตแยกเป็นรายการส่ง QC (QC กรอกค่า ถพ.) กับรายการส่ง Lab อย่างเดียว:
// รายการ Lab ไม่มีพารามิเตอร์/ผล ถพ. ของตัวเอง → ยืมกลุ่ม ถพ. จากรายการส่ง QC ที่ batch + ชื่อยาเดียวกัน
// (หน้ากรอกผล Lab ยืมแบบเดียวกันใน LabTestingDetailPage.withSiblingDensityResults)
function withSiblingDensity(petition: Petition, groups: ApprovalItemGroup[]): ApprovalItemGroup[] {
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
    const source = key ? preferSameLabelGroup(item, items.filter((other) => other.seq !== item.seq && shouldSendItemToQc(other) && sameSampleKey(other) === key), (other) => other)[0] : undefined;
    const borrowed = source && groups.find((g) => g.seq === source.seq)?.params.filter((p) => needs.some((is) => is(p.parameterName)));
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
}): LabReportPage[] {
  const { petition, labRequests, parameters, qcResults, groupMembership } = input;
  const labParams = parameters.filter((parameter) => (
    (parameter.scope ?? 'qc') === 'lab'
    || parameter.name?.trim() === PHYSICAL_PARAMETER_NAME
    || isDensityParam(parameter)
  ));
  const groups = withSiblingDensity(petition, buildApprovalGroups(petition, labParams, qcResults, groupMembership));
  return buildLabReportPages(petition, labRequests, groups);
}
