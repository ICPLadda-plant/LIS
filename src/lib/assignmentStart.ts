import type { Petition } from '@/types/petition.types';
import { assignmentsForGroup } from '@/lib/labSubstanceGroups';

/**
 * สถานะ "เริ่มงานแล้ว" ต่อกลุ่มสาร/ใบนำส่ง (groupKey) — mirror ของ server/lib/assignmentStart.js
 * server ใช้กติกาเดียวกันปฏิเสธ PATCH /petitions/:id/assign และ DELETE /:id/assign (409 code ASSIGNMENT_STARTED)
 * - จับคู่ entry ด้วย assignmentsForGroup (key ตรงก่อน ไม่มีจึงใช้ key เก่าที่ครอบกลุ่ม)
 * - entry มี acceptedAt → เริ่มแล้ว
 * - ผู้รับของกลุ่ม = ผู้รับหลักที่กดเริ่มงานแล้ว และวันส่งของกลุ่ม (@@YYYY-MM-DD) <= วันที่กดเริ่ม (Asia/Bangkok) → เริ่มแล้ว
 *   งานพรุ่งนี้ที่ assign ล่วงหน้าจึงยังลากเปลี่ยนคนได้
 */
const DAY_RX = /@@(\d{4}-\d{2}-\d{2})/;

type AssignFields = Pick<Petition, 'assignedTo' | 'substanceAssignments'>;
type GroupAssignee = { groupKey: string; employeeId: string; name: string; acceptedAt?: string | Date };

export function groupDayKey(groupKey: string): string | null {
  return DAY_RX.exec(groupKey ?? '')?.[1] ?? null;
}

export function bangkokDayKey(value: string | Date): string | null {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return new Date(d.getTime() + 7 * 3600 * 1000).toISOString().slice(0, 10);
}

function groupAssignees(doc: AssignFields, groupKey: string): GroupAssignee[] {
  const entries = (doc.substanceAssignments ?? []) as GroupAssignee[];
  const found = assignmentsForGroup(entries, groupKey);
  if (found.length) return found;
  const primary = doc.assignedTo;
  if (entries.length === 0 && primary?.employeeId) {
    return [{ groupKey, employeeId: primary.employeeId, name: primary.name, acceptedAt: primary.acceptedAt }];
  }
  return [];
}

export function groupAssignee(doc: AssignFields, groupKey: string): GroupAssignee | null {
  return groupAssignees(doc, groupKey)[0] ?? null;
}

function entryStarted(doc: AssignFields, entry: GroupAssignee, groupKey: string): boolean {
  if (entry.acceptedAt) return true;
  const primary = doc.assignedTo;
  if (!primary?.acceptedAt || !primary.employeeId || entry.employeeId !== primary.employeeId) return false;
  const day = groupDayKey(groupKey);
  if (!day) return true;
  const startedDay = bangkokDayKey(primary.acceptedAt);
  return Boolean(startedDay) && day <= (startedDay as string);
}

export function isGroupStarted(doc: AssignFields, groupKey: string): boolean {
  return groupAssignees(doc, groupKey).some((entry) => entryStarted(doc, entry, groupKey));
}

/** มีกลุ่มใดในใบนี้ที่เริ่มงานแล้ว (ผู้รับหลักหรือผู้รับรายกลุ่ม) — ใช้แทนการเช็ก assignedTo.acceptedAt อย่างเดียว */
export function anyGroupStarted(doc: AssignFields): boolean {
  if (doc.assignedTo?.acceptedAt) return true;
  return ((doc.substanceAssignments ?? []) as GroupAssignee[]).some((e) => Boolean(e.acceptedAt));
}
