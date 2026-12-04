import type { PetitionItem } from '@/types/petition.types';

const groupOf = (item: Pick<PetitionItem, 'labelGroup'>) => String(item.labelGroup ?? '').trim();

/**
 * เรียงผู้ให้ยืมค่า ถพ.: ชุดตัวอย่างเดียวกัน (labelGroup เช่น บน/ล่าง ที่ batch เดียวกัน) มาก่อน
 * รายการที่ไม่มี labelGroup หรือหาชุดเดียวกันไม่เจอ ใช้ลำดับเดิม (batch + ชื่อยา)
 */
export function preferSameLabelGroup<T>(target: Pick<PetitionItem, 'labelGroup'>, candidates: T[], itemOf: (candidate: T) => Pick<PetitionItem, 'labelGroup'>): T[] {
  const group = groupOf(target);
  if (!group) return candidates;
  const same = candidates.filter((candidate) => groupOf(itemOf(candidate)) === group);
  return [...same, ...candidates.filter((candidate) => !same.includes(candidate))];
}
