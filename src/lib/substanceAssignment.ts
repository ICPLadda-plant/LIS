import type { Petition, PetitionAssignee, PetitionItem } from '@/types/petition.types';
import { assignmentKeyCovers, assignmentsForGroup, buildSubstanceGroups, groupKeyWithoutSubstance } from '@/lib/labSubstanceGroups';
import { isAssignedTo, type AssigneeRef } from '@/lib/assignment';
import { isLabWorkAccepted } from '@/lib/receiveStatus';

// การมอบหมายแยกตามสาร: คำร้องเดียวให้หลายคนรับคนละสารได้
// - ไม่มี substanceAssignments แต่มี assignedTo = ผู้รับงานคนเดียวถือทุกสาร
// - มี substanceAssignments = แต่ละ groupKey มีเจ้าของของตัวเอง สารที่ไม่มีรายการยังรอมอบหมาย

type GroupLike = { groupKey: string };
type PetitionAssignmentLike = Pick<Petition, 'assignedTo' | 'substanceAssignments'>;

function entries(petition: PetitionAssignmentLike) {
  return petition.substanceAssignments ?? [];
}

/** รหัสผู้รับงานทั้งหมดของคำร้อง (ผู้รับหลักก่อน แล้วผู้รับรายสาร) */
export function petitionAssigneeIds(petition: PetitionAssignmentLike): string[] {
  const ids: string[] = [];
  if (petition.assignedTo?.employeeId) ids.push(petition.assignedTo.employeeId);
  entries(petition).forEach((e) => { if (!ids.includes(e.employeeId)) ids.push(e.employeeId); });
  return ids;
}

/** สารที่ employeeId รับผิดชอบ */
export function groupsForEmployee<G extends GroupLike>(petition: PetitionAssignmentLike, groups: G[], employeeId: string): G[] {
  const list = entries(petition);
  if (list.length === 0) return petition.assignedTo?.employeeId === employeeId ? groups : [];
  return groups.filter((g) => assignmentsForGroup(list, g.groupKey).some((e) => e.employeeId === employeeId));
}

/** สารที่ยังไม่มีผู้รับ (คำร้องที่ยังไม่ assign เลย = ทุกสาร) */
export function unassignedGroups<G extends GroupLike>(petition: PetitionAssignmentLike, groups: G[]): G[] {
  const list = entries(petition);
  if (list.length === 0) return petition.assignedTo?.employeeId ? [] : groups;
  return groups.filter((g) => assignmentsForGroup(list, g.groupKey).length === 0);
}

/** คำร้องยังต้องอยู่ในช่อง "งานรอมอบหมาย" (ยังไม่มีผู้รับ หรือมีสารเหลือที่ยังไม่ได้ให้ใคร) */
export function isInAssignPool(petition: PetitionAssignmentLike, groups: GroupLike[]): boolean {
  if (!petition.assignedTo) return true;
  return entries(petition).length > 0 && unassignedGroups(petition, groups).length > 0;
}

/**
 * บอร์ด assign: คำร้องยังต้องอยู่บนบอร์ดไหม — ยังไม่เริ่มงาน หรือยังมีกลุ่ม (เช่น ใบนำส่งของวันส่งใหม่)
 * ที่ยังไม่มีผู้รับ แม้ผู้รับของวันก่อนจะเริ่มงานไปแล้ว
 */
export function isLabWorkPendingOnAssignBoard(
  petition: PetitionAssignmentLike & Parameters<typeof isLabWorkAccepted>[0],
  groups: GroupLike[],
): boolean {
  if (!isLabWorkAccepted(petition)) return true;
  return entries(petition).length > 0 && unassignedGroups(petition, groups).length > 0;
}

/** ผู้ใช้เป็นผู้รับงานหลักหรือผู้รับสารบางตัวของคำร้อง */
export function isPetitionAssignee(petition: PetitionAssignmentLike, user: AssigneeRef | null | undefined): boolean {
  if (isAssignedTo(petition.assignedTo, user)) return true;
  return entries(petition).some((e: PetitionAssignee) => isAssignedTo(e, user));
}
/** ผู้ใช้เป็นผู้รับรายสาร (ไม่ใช่ผู้รับหลัก) และยังไม่กดเริ่มงานของตัวเอง */
export function hasPendingOwnAccept(petition: PetitionAssignmentLike, user: AssigneeRef | null | undefined): boolean {
  if (isAssignedTo(petition.assignedTo, user)) return false;
  const mine = entries(petition).filter((e: PetitionAssignee) => isAssignedTo(e, user));
  return mine.length > 0 && mine.some((e) => !e.acceptedAt);
}

/** ผู้ใช้เป็นผู้รับรายสาร แต่ไม่ใช่ผู้รับหลักของคำร้อง */
export function isSecondaryAssignee(petition: PetitionAssignmentLike, user: AssigneeRef | null | undefined): boolean {
  if (isAssignedTo(petition.assignedTo, user)) return false;
  return entries(petition).some((e: PetitionAssignee) => isAssignedTo(e, user));
}

/** ผู้รับงานของตัวอย่างแต่ละรายการ (มอบหมายแยกวันที่ส่ง/เลข L/สาร) — ไม่ได้แยก = ผู้รับหลัก */
export function itemAssignees(petition: Petition, item: Pick<PetitionItem, 'seq'>): PetitionAssignee[] {
  const list = entries(petition);
  if (list.length === 0) return petition.assignedTo ? [petition.assignedTo] : [];
  const group = buildSubstanceGroups(petition, new Map(), { labOnly: true }).find((g) => g.items.some((it) => it.seq === item.seq));
  if (!group) return petition.assignedTo ? [petition.assignedTo] : [];
  const exact = list.filter((e) => groupKeyWithoutSubstance(e.groupKey) === group.groupKey);
  const owners = exact.length ? exact : list.filter((e) => assignmentKeyCovers(groupKeyWithoutSubstance(e.groupKey), group.groupKey));
  return owners.filter((e, i) => owners.findIndex((o) => o.employeeId === e.employeeId) === i);
}

/** ผู้ใช้เป็นผู้รับงานของตัวอย่างรายการนี้ */
export function isItemAssignee(petition: Petition, item: Pick<PetitionItem, 'seq'>, user: AssigneeRef | null | undefined): boolean {
  return itemAssignees(petition, item).some((e) => isAssignedTo(e, user));
}
