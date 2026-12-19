import type { Petition, PetitionAssignee, PetitionItem, PetitionSubstanceAssignment } from '@/types/petition.types';
import { assignmentKeyCovers, assignmentsForGroup, buildSubstanceGroups, groupKeyWithoutSubstance, substanceIndexOfGroupKey } from '@/lib/labSubstanceGroups';
import { isAssignedTo, type AssigneeRef } from '@/lib/assignment';
import { isLabWorkAccepted } from '@/lib/receiveStatus';
import { toDayKey } from '@/lib/petitionQueueVisibility';
import { matchSubstanceKey, parseSubstances } from '@/lib/substances';

// การมอบหมายแยกตามสาร: คำร้องเดียวให้หลายคนรับคนละสารได้
// - ไม่มี substanceAssignments แต่มี assignedTo = ผู้รับงานคนเดียวถือทุกสาร
// - มี substanceAssignments = แต่ละ groupKey มีเจ้าของของตัวเอง สารที่ไม่มีรายการยังรอมอบหมาย

type GroupLike = { groupKey: string; dayKey?: string };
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
  // ยังไม่มีผู้รับเลย ต้องอยู่บนบอร์ด แม้ QC บันทึกผล (firstResultAt) ไปก่อนแล้ว
  if (!petition.assignedTo && !petition.labCompletedAt) return true;
  if (!isLabWorkAccepted(petition)) return true;
  if (entries(petition).length > 0 && unassignedGroups(petition, groups).length > 0) return true;
  // งานพ่วง: ใบนำส่งวันส่งใหม่ที่ผู้รับเดิมถือไว้จาก assign ก่อนวันส่ง (key ไม่แยกวัน) ต้องกลับมาให้เลือกคนใหม่
  return groups.some((g) => isCarriedOverGroup(petition, g));
}

function isCarriedOverGroup(petition: PetitionAssignmentLike, group: GroupLike): boolean {
  if (!group.dayKey) return false;
  const list = entries(petition);
  const owners = list.length ? assignmentsForGroup(list, group.groupKey) : petition.assignedTo ? [petition.assignedTo] : [];
  const dayOf = (e: PetitionAssignee) => toDayKey(e.assignedAt);
  return owners.length > 0 && owners.every((e) => {
    const day = dayOf(e);
    return !!day && day < group.dayKey! && !('groupKey' in e && String(e.groupKey).includes('@@' + group.dayKey));
  });
}

/** ผู้ใช้เป็นผู้รับงานหลักหรือผู้รับสารบางตัวของคำร้อง */
export function isPetitionAssignee(petition: PetitionAssignmentLike, user: AssigneeRef | null | undefined): boolean {
  if (isAssignedTo(petition.assignedTo, user)) return true;
  // ผู้รับรายชุดใบนำส่ง (งานพ่วง)
  if ((petition as { slipStates?: { assignee?: PetitionAssignee | null }[] }).slipStates?.some((e) => e.assignee && isAssignedTo(e.assignee, user))) return true;
  return entries(petition).some((e: PetitionAssignee) => isAssignedTo(e, user));
}

export function assignmentGroupKeysForUser(petition: PetitionAssignmentLike, user: AssigneeRef | null | undefined): string[] {
  return entries(petition).filter((e: PetitionAssignee) => isAssignedTo(e, user)).map((e) => (e as PetitionSubstanceAssignment).groupKey);
}

export function hasUserCompletedAssignments(petition: PetitionAssignmentLike, user: AssigneeRef | null | undefined): boolean {
  const mine = entries(petition).filter((e: PetitionAssignee) => isAssignedTo(e, user));
  return mine.length > 0 && mine.every((e) => !!e.completedAt);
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

/** สารในตัวอย่างที่ผู้ใช้รับผิดชอบ; null = รับผิดชอบทั้งรายการ */
export function itemSubstanceKeysForAssignee(
  petition: Petition,
  item: Pick<PetitionItem, 'seq' | 'commonName'>,
  user: AssigneeRef | null | undefined,
): Set<string> | null {
  const list = entries(petition);
  if (list.length === 0) return isAssignedTo(petition.assignedTo, user) ? null : new Set();
  const group = buildSubstanceGroups(petition, new Map(), { labOnly: true }).find((g) => g.items.some((it) => it.seq === item.seq));
  if (!group) return new Set();
  const exact = list.filter((e) => groupKeyWithoutSubstance(e.groupKey) === group.groupKey);
  const matching = exact.length ? exact : list.filter((e) => assignmentKeyCovers(e.groupKey, group.groupKey));
  const mine = matching.filter((e) => isAssignedTo(e, user));
  if (mine.length === 0) return new Set();
  const indexes = mine.map((e) => substanceIndexOfGroupKey(e.groupKey));
  if (indexes.some((index) => index === undefined)) return null;
  const substances = parseSubstances(item.commonName ?? '');
  const validIndexes = indexes.filter(
    (index): index is number => typeof index === 'number' && Number.isInteger(index) && index >= 0 && index < substances.length,
  );
  if (validIndexes.length !== indexes.length) return new Set();
  return new Set(validIndexes.map((index) => matchSubstanceKey(substances[index])).filter(Boolean));
}

/** ผู้ใช้เป็นผู้รับงานของตัวอย่างรายการนี้ */
export function isItemAssignee(petition: Petition, item: Pick<PetitionItem, 'seq'>, user: AssigneeRef | null | undefined): boolean {
  return itemAssignees(petition, item).some((e) => isAssignedTo(e, user));
}
