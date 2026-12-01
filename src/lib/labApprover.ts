import type { Petition } from "@/types/petition.types";

// งานที่หัวหน้า Lab ทดสอบเอง ต้องให้ Lab Approver ออกผล; Lab Approver เห็นเฉพาะงานแบบนั้น
// server แนบ labHeadTesters (ชื่อ lowercase ของผู้ทดสอบที่เป็นหัวหน้า Lab) และตรวจสิทธิ์ซ้ำ
export const LAB_APPROVER_ROLE = "lab-approver";

const norm = (v?: string | null) => String(v ?? "").trim().toLowerCase();

type WithHeadTesters = Petition & { labHeadTesters?: string[] };

export function isLabHeadTested(petition: Petition, completedBy?: string | null): boolean {
  const heads = (petition as WithHeadTesters).labHeadTesters ?? [];
  if (!heads.length) return false;
  const name = norm(completedBy ?? petition.labCompletedBy);
  if (name) return heads.includes(name);
  return (petition.labCompletedSlips ?? []).some((s) => !s.approvedAt && heads.includes(norm(s.completedBy)));
}

/** ผู้ใช้มีสิทธิ์ออกผลงานที่ผู้ทดสอบคนนี้บันทึกหรือไม่ (ตามกฎ Lab Approver) */
export function canApproveLabWork(roles: string[], headTested: boolean): boolean {
  if (roles.includes("admin")) return true;
  if (headTested) return roles.includes(LAB_APPROVER_ROLE);
  return !(roles.includes(LAB_APPROVER_ROLE) && !roles.includes("lab-head"));
}

/** ผู้ใช้ที่ถือ lab-approver อย่างเดียว (ไม่ใช่ lab-head/admin) เห็นเฉพาะงานที่หัวหน้า Lab ทดสอบ */
export function isApproverOnly(roles: string[]): boolean {
  return roles.includes(LAB_APPROVER_ROLE) && !roles.includes("lab-head") && !roles.includes("admin");
}
