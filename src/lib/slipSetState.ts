import type { Petition, PetitionAssignee } from "@/types/petition.types";
import { approvalSlipSets, type ApprovalSlipSet } from "@/lib/approvalSlipSets";

// mirror ของ server/lib/slipSetState.js (แก้คู่กัน) — สถานะรายชุดใบนำส่ง, ไม่มีจึง fallback ฟิลด์ระดับคำร้อง

type SlipPetition = Partial<Pick<Petition, "items" | "sampleLabelNumbers" | "assignedTo" | "slipStates" | "conclusionNote" | "labelReceipts">>;

const time = (v?: string | null) => (v ? new Date(v).getTime() : NaN);

export interface SlipAssignee extends PetitionAssignee { carriedOver?: boolean }

/** ผู้รับงานของชุด: รายชุดก่อน แล้วผู้รับหลักเดิม (ชุดที่ Lab รับหลังผู้รับเดิมเริ่มงาน = งานพ่วง ยังไม่เริ่ม) */
export function slipAssignee(petition: SlipPetition, set: ApprovalSlipSet): SlipAssignee | null {
  const own = petition.slipStates?.find((e) => e.key === set.key)?.assignee;
  if (own?.employeeId || own?.name) return own;
  const legacy = petition.assignedTo;
  if (!legacy?.employeeId && !legacy?.name) return null;
  const received = petition.labelReceipts?.find((r) => r.key === set.key && r.side === "lab")?.receivedAt;
  if (legacy.acceptedAt && received && time(received) > time(legacy.acceptedAt)) {
    return { ...legacy, acceptedAt: null, acceptedBy: undefined, carriedOver: true };
  }
  return legacy;
}

/** ชุดที่ยังต้องเลือกคน/ยังไม่มีผู้รับของชุดเอง (งานพ่วง) */
export function slipSetsAwaitingAssign(petition: SlipPetition): ApprovalSlipSet[] {
  return approvalSlipSets(petition).filter((set) => slipAssignee(petition, set)?.carriedOver);
}

/** ชุดที่ผู้ใช้เป็นผู้รับรายชุดและยังไม่กดเริ่มงาน */
export function slipSetsToStart(petition: SlipPetition, user: { employeeId?: string; name?: string } | null | undefined): string[] {
  if (!user) return [];
  return (petition.slipStates ?? [])
    .filter((e) => e.assignee && !e.assignee.acceptedAt
      && ((user.employeeId && e.assignee.employeeId === user.employeeId) || e.assignee.name === user.name))
    .map((e) => e.key);
}

/** หมายเหตุสรุปผลของชุด (ใช้ในรายงาน) — คำร้องชุดเดียว/ข้อมูลเก่าใช้ของคำร้อง */
export function slipConclusionNote(petition: SlipPetition, key: string): string | undefined {
  const own = petition.slipStates?.find((e) => e.key === key);
  if (own && own.conclusionNote !== undefined) return own.conclusionNote;
  return approvalSlipSets(petition).length <= 1 ? petition.conclusionNote ?? undefined : undefined;
}
