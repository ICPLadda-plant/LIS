import type { Petition } from '@/types/petition.types';
import { expandItemsBySampleQuantity } from '@/lib/petitionPrintItems';
import { sampleLabelCopySide, sampleLabelGroupKey, type SampleLabelSide } from '@/lib/petitionSampler';
import { toDayKey } from '@/lib/petitionQueueVisibility';
import { productionItemNote } from '@/lib/samplePart';

/** sent = false เฉพาะคำขอที่ส่งทีละใบนำส่ง (มี labelDeliveries) และใบนี้ยังไม่ได้สแกนส่ง — รับไม่ได้ */
export type SideLabel = { key: string; label: string; received: boolean; sent?: boolean };

const canReceive = (label: SideLabel) => !label.received && label.sent !== false;

/**
 * เลขป้ายของฝั่งนั้นที่ต้องรับทีละป้าย (mirror server/lib/sampleLabelNumber.js sideLabelGroups)
 * คืน [] เมื่อคำขอไม่มีกลุ่มเลขป้าย (คำขอเก่า)
 */
export function sideLabels(petition: Petition, side: SampleLabelSide): SideLabel[] {
  const numbers = petition.sampleLabelNumbers;
  const stored = numbers?.groups ?? [];
  if (!stored.length) return [];
  const active = new Set<string>();
  for (const { item, copyIndex } of expandItemsBySampleQuantity(petition.items ?? [])) {
    if (sampleLabelCopySide(petition, item, copyIndex) === side) active.add(sampleLabelGroupKey(item));
  }
  const year = numbers?.year ? String(numbers.year % 100).padStart(2, '0') : '';
  const receipts = petition.labelReceipts ?? [];
  const groups = stored.filter((group) => group[side] && active.has(group.key));
  // คำขอเก่าที่แยกชุดตามหมายเหตุใช้เลขเดิมร่วมกัน → ต่อท้ายหมายเหตุให้แยกได้ เช่น "L193/69 (ตัวอย่างบน)"
  const shared = new Set(groups.map((group) => group[side]).filter((seq, index, all) => all.indexOf(seq) !== index));
  return groups.map((group) => {
    const seq = group[side]!;
    const base = year ? `${seq}/${year}` : seq;
    const note = shared.has(seq) ? labelGroupNote(petition, group.key) : '';
    return {
      key: group.key,
      label: note ? `${base} (${note})` : base,
      received: receipts.some((receipt) => receipt.side === side && receipt.key === group.key),
    };
  });
}

/** หมายเหตุจากฝ่ายผลิตของชุดตัวอย่าง (รายการแรกของกลุ่ม) — ใช้แยกบน/ล่างที่เขียนในหมายเหตุ */
export function labelGroupNote(petition: Petition, key: string): string {
  const item = (petition.items ?? []).find((entry) => sampleLabelGroupKey(entry) === key);
  return item ? productionItemNote(item.note) : '';
}

/** ป้ายของฝั่งนี้ที่ต้องรับทีละป้าย หรือ null เมื่อรับแบบเดิมทั้งคำขอ (มีเลขเดียว / รับครบแล้ว) */
export function labelReceiptChoices(petition: Petition, side: SampleLabelSide): SideLabel[] | null {
  if (petition[`${side}ReceivedAt`]) return null;
  const labels = sideLabels(petition, side);
  if (labels.length < 2) return null;
  // mirror server undeliveredLabelKeys: ส่งทีละใบแล้ว ใบที่ยังไม่ส่งรับไม่ได้ (ไม่ดู sampleSentAt)
  const deliveries = petition.labelDeliveries ?? [];
  if (!deliveries.length) return labels;
  const sent = new Set(deliveries.map((entry) => entry.key));
  return labels.map((label) => ({ ...label, sent: sent.has(label.key) }));
}

/** ความคืบหน้าการรับป้ายของฝั่งนั้น เช่น { received: 1, total: 2 } — null เมื่อไม่ได้รับทีละป้าย */
export function labelReceiptProgress(petition: Petition, side: SampleLabelSide): { received: number; total: number } | null {
  const labels = labelReceiptChoices(petition, side);
  if (!labels) return null;
  return { received: labels.filter((label) => label.received).length, total: labels.length };
}

/** รับป้ายของฝั่งนี้ไปแล้วอย่างน้อยหนึ่งป้าย (ยังไม่ครบ) — เปิดงานกรอกผลของป้ายที่รับแล้วได้ */
export function hasPartialLabelReceipt(petition: Petition, side: SampleLabelSide): boolean {
  return sideLabels(petition, side).some((label) => label.received);
}

/** ตัวอย่างรายการนี้ยังรอสแกนรับป้ายของฝั่งนี้ → ยังกรอกผลไม่ได้ */
export function isItemLabelPending(petition: Petition, item: Petition['items'][number], side: SampleLabelSide): boolean {
  const labels = labelReceiptChoices(petition, side);
  if (!labels) return false;
  const label = labels.find((entry) => entry.key === sampleLabelGroupKey(item));
  return !!label && !label.received;
}

/** ข้อความหลังรับรอบนี้: รับครบแล้ว หรือยังรอป้ายที่เหลือ */
export function labelReceiptStatus(labels: SideLabel[], keys: string[]): { complete: boolean; text: string } {
  const after = labels.filter((label) => label.received || keys.includes(label.key)).length;
  return after === labels.length
    ? { complete: true, text: `รับครบ ${labels.length} ป้าย` }
    : { complete: false, text: `รับแล้ว ${after}/${labels.length} ป้าย · รอป้ายที่เหลือ` };
}

/**
 * แยกเลขนำส่งที่พิมพ์เอง เช่น "P04/69", "l3/69", "P4" → ฝั่ง + ลำดับ (ไม่สนเลข 0 นำหน้า)
 * เลขคำร้อง P-YYMM-NNNN ไม่ตรงรูปแบบนี้
 */
export function parseLabelCode(code: string): { side: SampleLabelSide; num: number } | null {
  const match = String(code ?? '').trim().match(/^([PL])\s*0*(\d{1,4})(?:\s*\/\s*(\d{2}))?$/i);
  if (!match) return null;
  return { side: match[1].toUpperCase() === 'P' ? 'qc' : 'lab', num: Number(match[2]) };
}

function labelNum(label: string): number {
  return Number(label.replace(/^[PL]/i, '').split('/')[0]);
}

/** เลขนำส่งของฝั่งนี้สำหรับหัวข้อ เช่น "P04/69, P05/69" — คำขอเก่าที่ไม่มีเลขคืน "" */
export function sideLabelText(petition: Petition, side: SampleLabelSide): string {
  const labels = sideLabels(petition, side);
  if (labels.length) return [...new Set(labels.map((label) => label.label.split(' (')[0]))].join(', ');
  const numbers = petition.sampleLabelNumbers;
  const seq = numbers?.[side];
  if (!seq) return '';
  return numbers?.year ? seq + '/' + String(numbers.year % 100).padStart(2, '0') : seq;
}

/** ใบนำส่งที่ต้องสแกนส่งทีละใบ (mirror server deliveryLabelGroups): ใบ P + L ของกลุ่มเดียวกันส่งพร้อมกัน — [] = ส่งทั้งคำร้องแบบเดิม */
export type DeliveryLabel = { key: string; labels: string[]; sent: boolean };
export function deliveryLabels(petition: Petition): DeliveryLabel[] {
  const keys = new Map<string, string[]>();
  for (const side of ['qc', 'lab'] as const) {
    for (const label of sideLabels(petition, side)) keys.set(label.key, [...(keys.get(label.key) ?? []), label.label]);
  }
  if (keys.size < 2) return [];
  const sent = new Set((petition.labelDeliveries ?? []).map((entry) => entry.key));
  return (petition.sampleLabelNumbers?.groups ?? []).filter((group) => keys.has(group.key))
    .map((group) => ({ key: group.key, labels: keys.get(group.key)!, sent: sent.has(group.key) }));
}

/** ใบนำส่งนี้สแกนส่งแล้วหรือยัง (คำร้องที่ส่งครบ/ส่งแบบทั้งคำร้องถือว่าส่งแล้ว) */
export function isLabelKeyDelivered(petition: Petition, key: string): boolean {
  const deliveries = petition.labelDeliveries ?? [];
  // mirror server undeliveredLabelKeys: ส่งทีละใบแล้วดู labelDeliveries เสมอ (sampleSentAt ถูกตั้งตอนฝั่งหนึ่งรับครบ)
  if (deliveries.length && deliveryLabels(petition).some((group) => group.key === key)) {
    return deliveries.some((entry) => entry.key === key);
  }
  if (petition.sampleSentAt || petition.status !== 'deliveringQC') return true;
  return deliveries.some((entry) => entry.key === key);
}

/** ป้ายของฝั่งนี้ที่ยังไม่รับ — ใช้ทำรายการเลือกตามเลขนำส่ง */
export function pendingSideLabels(petition: Petition, side: SampleLabelSide): SideLabel[] {
  // งานฝั่งนี้เสร็จแล้ว (บางคำร้องข้ามขั้นรับตัวอย่าง) ไม่ต้องรอรับอีก
  if (side === 'qc' ? petition.qcReceivedAt || petition.qcCompletedAt : petition.labReceivedAt || petition.labCompletedAt) return [];
  const labels = sideLabels(petition, side).filter((label) => !label.received);
  if (labels.length) return labels;
  const text = sideLabelText(petition, side);
  return text ? [{ key: '', label: text, received: false }] : [];
}

/**
 * ป้ายที่ยังไม่รับของวันส่งที่เร็วที่สุด — คำขอที่ส่งตัวอย่างคนละวันรับทีละวัน
 * (ป้ายที่ไม่มีวันส่งนับรวมกับวันแรก)
 */
export function earliestDayPendingKeys(petition: Petition, labels: SideLabel[]): string[] {
  const pending = labels.filter(canReceive);
  const dayOf = new Map<string, string>();
  for (const item of petition.items ?? []) {
    const day = toDayKey(item.labelSampledDate);
    const key = sampleLabelGroupKey(item);
    if (day && (!dayOf.has(key) || day < dayOf.get(key)!)) dayOf.set(key, day);
  }
  const days = pending.map((label) => dayOf.get(label.key)).filter((day): day is string => Boolean(day)).sort();
  if (!days.length) return pending.map((label) => label.key);
  return pending.filter((label) => (dayOf.get(label.key) ?? days[0]) === days[0]).map((label) => label.key);
}

/**
 * เลือกป้ายที่จะรับจากการสแกน: QR บนป้ายมี itemSeq → รับเฉพาะป้ายนั้น
 * พิมพ์/เลือกเลขนำส่ง (เช่น P04/69) → รับเฉพาะป้ายเลขนั้น
 * กรอกเลขคำขอเอง/เลือกจากรายการ → เลือกทุกป้ายที่ยังไม่รับไว้ก่อน (ติ๊กออกได้)
 */
export function pickScannedLabels(
  petition: Petition,
  side: SampleLabelSide,
  itemSeq: number | null,
  code?: string,
): { labels: SideLabel[]; keys: string[] } | { error: string } | null {
  const sideName = side.toUpperCase();
  const typed = code ? parseLabelCode(code) : null;
  if (typed && typed.side !== side) return { error: 'เลข ' + code + ' เป็นป้ายฝั่ง ' + typed.side.toUpperCase() + ' ไม่ใช่ฝั่ง ' + sideName };
  const labels = labelReceiptChoices(petition, side);
  if (!labels) return null;
  if (typed && itemSeq == null) {
    // คำขอเก่าที่แยกชุดใช้เลขเดิมร่วมกัน → เลือกทุกชุดของเลขนั้นที่ยังไม่รับ
    const matched = labels.filter((entry) => labelNum(entry.label) === typed.num);
    if (!matched.length) return { error: 'ไม่พบป้าย ' + code + ' ฝั่ง ' + sideName };
    const pending = matched.filter((entry) => !entry.received);
    if (!pending.length) return { error: 'ป้าย ' + matched[0].label + ' รับฝั่ง ' + sideName + ' แล้ว' };
    const sendable = pending.filter(canReceive);
    if (!sendable.length) return { error: 'ใบนำส่ง ' + pending[0].label + ' ยังไม่ได้สแกนส่ง กรุณาส่งตัวอย่างก่อนรับ' };
    return { labels, keys: sendable.map((entry) => entry.key) };
  }
  if (itemSeq == null) return { labels, keys: labels.filter(canReceive).map((label) => label.key) };
  const item = (petition.items ?? []).find((entry) => Number(entry.seq) === itemSeq);
  const label = item ? labels.find((entry) => entry.key === sampleLabelGroupKey(item)) : undefined;
  if (!label) return { error: `ป้ายนี้ไม่ได้ส่งฝั่ง ${sideName}` };
  if (label.received) return { error: `ป้าย ${label.label} รับฝั่ง ${sideName} แล้ว` };
  if (label.sent === false) return { error: `ใบนำส่ง ${label.label} ยังไม่ได้สแกนส่ง กรุณาส่งตัวอย่างก่อนรับ` };
  return { labels, keys: [label.key] };
}
