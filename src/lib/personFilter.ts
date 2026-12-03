/** ตัวกรอง "คน" บนหน้า Lab/QC — กรองฝั่ง UI จากรายการที่โหลดมาแล้ว (ไม่ใช่การคุมสิทธิ์) */
export const PERSON_ALL = '';
export const PERSON_NONE = '__none__';

export function personOptions<T>(items: T[], nameOf: (item: T) => string | null | undefined) {
  const names = new Set<string>();
  let hasNone = false;
  for (const item of items) {
    const name = nameOf(item)?.trim();
    if (name) names.add(name);
    else hasNone = true;
  }
  return { names: [...names].sort((a, b) => a.localeCompare(b, 'th')), hasNone };
}

export function matchesPerson<T>(item: T, person: string, nameOf: (item: T) => string | null | undefined) {
  if (person === PERSON_ALL) return true;
  const name = nameOf(item)?.trim();
  return person === PERSON_NONE ? !name : name === person;
}
