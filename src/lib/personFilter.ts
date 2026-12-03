/** ตัวกรอง "คน" บนหน้า Lab/QC — หน้า Lab กรองฝั่ง server (?assignee=) ส่วน QC กรองจากรายการที่โหลด (ไม่ใช่การคุมสิทธิ์) */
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

type PersonOptions = { names: string[]; hasNone: boolean };

/** รวมรายชื่อจาก server (ทั้งชุด) กับที่โหลดมา และคงคนที่เลือกอยู่ไว้แม้ไม่มีงานแล้ว */
export function mergePersonOptions(server: PersonOptions | undefined, local: PersonOptions, selected = PERSON_ALL): PersonOptions {
  const names = new Set([...(server?.names ?? []), ...local.names]);
  if (selected && selected !== PERSON_NONE) names.add(selected);
  return {
    names: [...names].sort((a, b) => a.localeCompare(b, 'th')),
    hasNone: Boolean(server?.hasNone) || local.hasNone || selected === PERSON_NONE,
  };
}
