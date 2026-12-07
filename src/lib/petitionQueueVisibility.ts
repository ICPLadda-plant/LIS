import type { Petition } from '@/types/petition.types';
import { isLabRecheckPending, labReceivedAt, qcReceivedAt } from './receiveStatus';
import { hasLabTrack, requiresQcTrack } from './petitionRouting';
import { isLabAwaitingSgConfirmation } from './sgConfirmation';
import { itemSampleLabelNumbers, sampleLabelGroupKey } from './petitionSampler';
import { hasPartialLabelReceipt, labelGroupNote } from './labelReceipt';

const OPEN_TESTING_STATUSES: readonly Petition['status'][] = ['sampleSent', 'pendingReview', 'inProgress'];

export function isReceivedBeforeStatusAdvance(petition: Petition): boolean {
  return petition.status === 'deliveringQC' && Boolean(qcReceivedAt(petition) || labReceivedAt(petition));
}

export function isVisibleInQcTestingQueue(petition: Petition): boolean {
  if (!requiresQcTrack(petition)) return false;
  // QC can revise submitted results until final approval.
  if (petition.status === 'success') return Boolean(petition.qcCompletedAt && !petition.approvedAt);
  // ส่ง/รับทีละใบนำส่ง: QC รับไปแล้วบางป้ายก็ทำงานของป้ายนั้นได้ ไม่ต้องรอครบทั้งคำร้อง
  if (petition.status === 'deliveringQC') return Boolean(qcReceivedAt(petition)) || hasPartialLabelReceipt(petition, 'qc');
  return OPEN_TESTING_STATUSES.includes(petition.status);
}

export function isVisibleInAssignQueue(petition: Petition): boolean {
  if (!hasLabTrack(petition)) return false;
  // ตัวอย่างกลุ่มน้ำ: Lab ยังไม่เห็นงานจนกว่า QC ยืนยันค่า ถพ.
  if (isLabAwaitingSgConfirmation(petition)) return false;
  // Re-check may be redone by someone else on another day — show it again
  // (even after success) so it can be reassigned.
  if (isLabRecheckPending(petition)) return true;
  // Lab assign ได้ตั้งแต่ยังไม่ส่งตัวอย่าง (กำลังส่งตัวอย่าง) จนถึงระหว่างทดสอบ
  return petition.status === 'deliveringQC' || OPEN_TESTING_STATUSES.includes(petition.status);
}

export function isWaitingForAssignment(petition: Petition): boolean {
  return !!labReceivedAt(petition) && !petition.assignedTo && isVisibleInAssignQueue(petition);
}

const BANGKOK_DAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Bangkok',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** วันที่ตามเวลาไทยในรูป YYYY-MM-DD (เทียบเป็น string ได้) */
export function bangkokDayKey(date: Date): string {
  return BANGKOK_DAY.format(date);
}

/** วันสุดท้ายที่บอร์ด Assign แสดงล่วงหน้า: ปกติวันถัดไป แต่วันเสาร์รวมงานวันจันทร์ */
export function assignBoardPreviewDate(todayKey: string): Date {
  const today = new Date(`${todayKey}T12:00:00+07:00`);
  const dayOffset = new Date(`${todayKey}T00:00:00Z`).getUTCDay() === 6 ? 2 : 1;
  return new Date(today.getTime() + dayOffset * 86_400_000);
}

export function toDayKey(value?: string | null): string | null {
  const raw = value?.trim();
  if (!raw) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const dmy = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(raw);
  if (dmy) {
    const year = Number(dmy[3]) > 2400 ? Number(dmy[3]) - 543 : Number(dmy[3]);
    return `${year}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  const time = Date.parse(raw);
  return Number.isNaN(time) ? null : bangkokDayKey(new Date(time));
}

/**
 * วันที่ส่งของคำร้อง: วันที่ส่งรายตัวอย่างที่เร็วที่สุด (Production ตั้งล่วงหน้าได้)
 * ถ้าไม่มี ใช้วันที่ส่งคำร้อง
 */
export function petitionSendDayKey(petition: Petition): string | null {
  const itemDays = (petition.items ?? [])
    .map((item) => toDayKey(item.labelSampledDate))
    .filter((day): day is string => Boolean(day))
    .sort();
  return itemDays[0] ?? toDayKey(petition.submittedBy?.submittedAt) ?? toDayKey(petition.createdAt);
}

/** งานรอมอบหมายแสดงเมื่อวันที่ส่งเลยมาแล้วหรือเป็นวันนี้ — ส่ง/รับตัวอย่างจริงแล้วแสดงเสมอ */
/**
 * ตัดรายการที่วันที่ส่งยังไม่ถึง (เช่น batch ช่วง OT ที่ส่งวันถัดไป) ออกจากบอร์ด assign
 * คืน null ถ้าทุกรายการยังไม่ถึงวันส่ง; รายการที่ไม่มีวันที่ส่งแสดงตามปกติ
 */
export function withItemsDueBy(petition: Petition, now: Date = new Date()): Petition | null {
  const items = petition.items ?? [];
  const today = bangkokDayKey(now);
  const due = items.filter((item) => {
    const day = toDayKey(item.labelSampledDate);
    return !day || day <= today;
  });
  if (due.length === items.length) return petition;
  return due.length ? { ...petition, items: due } : null;
}

export function isSendDateReached(petition: Petition, now: Date = new Date()): boolean {
  if (petition.sampleSentAt || labReceivedAt(petition) || qcReceivedAt(petition)) return true;
  const day = petitionSendDayKey(petition);
  return !day || day <= bangkokDayKey(now);
}

export type SendDayPetition = Petition & { sendDayKey?: string; labLabelKey?: string; labGroupKey?: string; qcSlipKey?: string; qcSlipLabel?: string };

/**
 * แยกคำร้องเป็นหลาย card ตามวันที่ส่งตัวอย่าง: ตัวอย่างที่ส่งวันเดียวกันรวมใน card เดียว
 * ส่งคนละวันแยก card (เรียงวันจากเก่าไปใหม่) — รายการที่ไม่มีวันที่ส่งรวมกับวันแรก
 */
export function splitPetitionBySendDay(petition: Petition): SendDayPetition[] {
  const items = petition.items ?? [];
  const byDay = new Map<string, typeof items>();
  items.forEach((item) => {
    const day = toDayKey(item.labelSampledDate) ?? '';
    byDay.set(day, [...(byDay.get(day) ?? []), item]);
  });
  const days = [...byDay.keys()].filter(Boolean).sort();
  if (days.length <= 1) return [petition];
  const undated = byDay.get('') ?? [];
  return days.map((day, index) => ({
    ...petition,
    items: index === 0 ? [...undated, ...byDay.get(day)!].sort((a, b) => a.seq - b.seq) : byDay.get(day)!,
    sendDayKey: day,
  }));
}

/** "2026-11-26" → "26/11/2026" สำหรับป้ายวันที่ส่งบน card */
export function formatSendDayKey(day: string): string {
  const [y, m, d] = day.split('-');
  return d && m && y ? `${d}/${m}/${y}` : day;
}

/**
 * หน้า Lab: แยก card ตามวันที่ส่ง แล้วแยกต่อตามเลขป้าย L (เช่น L167/L168 ส่งวันเดียวกันคนละ card)
 * รายการที่ไม่มีเลข L อยู่กับ L แรกของวันนั้น
 */
/**
 * เลขใบนำส่ง L ของรายการ — คำขอเก่าที่แยกชุดตามหมายเหตุ (labelGroup) แต่ใช้เลข L เดิมร่วมกัน
 * ต่อท้ายหมายเหตุให้เป็นคนละใบ เช่น "L179/69 (ตัวอย่างบน)" (แบบเดียวกับ sideLabels)
 */
export function labSlipLabel(petition: Petition, item: Petition['items'][number], base?: string): string {
  const label = itemSampleLabelNumbers(petition, item, ['lab'])[0] ?? '';
  const text = base ?? label;
  if (!label || text !== label) return text;
  const key = sampleLabelGroupKey(item);
  const shared = (petition.items ?? []).some((other) => sampleLabelGroupKey(other) !== key
    && itemSampleLabelNumbers(petition, other, ['lab'])[0] === label);
  if (!shared) return text;
  return `${label} (${labelGroupNote(petition, key) || key})`;
}

export function splitPetitionBySendDayAndLabLabel(petition: Petition): SendDayPetition[] {
  return splitPetitionBySendDay(petition).flatMap((card) => {
    const items = card.items ?? [];
    const byLabel = new Map<string, { items: typeof items; groupKey?: string }>();
    items.forEach((item) => {
      const key = labSlipLabel(petition, item);
      const plain = itemSampleLabelNumbers(petition, item, ['lab'])[0] ?? '';
      const entry = byLabel.get(key) ?? { items: [], groupKey: key !== plain ? sampleLabelGroupKey(item) : undefined };
      entry.items.push(item);
      byLabel.set(key, entry);
    });
    const labels = [...byLabel.keys()].filter(Boolean).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    // การ์ดที่แยกตามวันแล้วเหลือเลข L เดียว ต้องจำเลข L ไว้ด้วย ไม่งั้นกดเข้าไปจะเปิดรายการแรกของคำร้อง (คนละใบ)
    if (labels.length <= 1) return [labels[0] && (card.sendDayKey || byLabel.get(labels[0])!.groupKey) ? { ...card, labLabelKey: labels[0], ...groupField(byLabel.get(labels[0])!.groupKey) } : card];
    const unlabeled = byLabel.get('')?.items ?? [];
    return labels.map((label, index) => ({
      ...card,
      items: index === 0 ? [...unlabeled, ...byLabel.get(label)!.items].sort((a, b) => a.seq - b.seq) : byLabel.get(label)!.items,
      labLabelKey: label,
      ...groupField(byLabel.get(label)!.groupKey),
    }));
  });
}

function groupField(groupKey: string | undefined) {
  return groupKey ? { labGroupKey: groupKey } : {};
}

/** กุญแจใบนำส่ง P ของรายการ (batch|ส่วน) — '' เมื่อคำร้องไม่มีเลขกลุ่ม หรือกลุ่มนั้นไม่มีเลข P */
export function qcSlipKeyOf(petition: Pick<Petition, 'sampleLabelNumbers'>, item: Petition['items'][number]): string {
  const key = sampleLabelGroupKey(item);
  return petition.sampleLabelNumbers?.groups?.some((group) => group.key === key && group.qc) ? key : '';
}

/**
 * หน้า QC: 1 card = 1 ใบนำส่ง P (batch + ส่วน) เรียงตามเลข P
 * คำร้องเก่าที่ไม่มีเลขกลุ่ม แยกตามวันที่ส่งแบบเดิม; รายการฝั่ง QC ที่ไม่มีเลข P อยู่กับใบแรก
 */
export function splitPetitionByQcSlip(petition: Petition): SendDayPetition[] {
  const items = (petition.items ?? []).filter((item) => item.sendToQc !== false);
  const bySlip = new Map<string, typeof items>();
  items.forEach((item) => {
    const key = qcSlipKeyOf(petition, item);
    bySlip.set(key, [...(bySlip.get(key) ?? []), item]);
  });
  const keys = [...bySlip.keys()].filter(Boolean);
  if (!keys.length) return splitPetitionBySendDay(petition);
  const labelOf = (key: string) => itemSampleLabelNumbers(petition, bySlip.get(key)![0], ['qc'])[0] ?? key;
  keys.sort((a, b) => labelOf(a).localeCompare(labelOf(b), undefined, { numeric: true }));
  const unlabeled = bySlip.get('') ?? [];
  return keys.map((key, index) => {
    const slipItems = index === 0 ? [...unlabeled, ...bySlip.get(key)!].sort((a, b) => a.seq - b.seq) : bySlip.get(key)!;
    const days = slipItems.map((item) => toDayKey(item.labelSampledDate)).filter((day): day is string => !!day).sort();
    return { ...petition, items: slipItems, qcSlipKey: key, qcSlipLabel: labelOf(key), ...(days[0] ? { sendDayKey: days[0] } : {}) };
  });
}
