import { parseSubstances } from '@/lib/substances';
import { readSlotMethods, type MethodDoc } from '@/lib/methodRegistry';
import type { Petition, PetitionItem } from '@/types/petition.types';
import { toDayKey } from '@/lib/petitionQueueVisibility';
import { isResearchAndDevelopmentPetition, shouldSendItemToLab } from '@/lib/petitionRouting';
import { itemSampleLabelNumbers, sampleLabelGroupKey } from '@/lib/petitionSampler';

// One substance within a commonName (split by "+"), with the AND-set of method
// codes the simple-method config assigned to it. `methods.length === 0` means
// "not yet configured" → that slot blocks starting the work.
export type SubstanceSlot = {
  name: string;
  methods: string[];
};

export type SubstanceGroup = {
  groupKey: string;       // `${sampleName.lower}||${commonName.lower}`
  dayKey?: string;        // วันที่ส่ง (เฉพาะคำร้องที่ตัวอย่างส่งคนละวัน)
  substanceName?: string; // สารเดียวในยาสูตรผสม (แยกการ์ดเมื่อสารใช้คนละ method)
  labLabel?: string;      // เลขป้าย L (เฉพาะเมื่อวันเดียวกันมีหลายเลข L — แยกการ์ด/ผู้รับต่อเลข L)
  sampleName: string;
  commonName: string;
  items: PetitionItem[];
  slots: SubstanceSlot[];  // per-substance, positional — aligned to parseSubstances(commonName)
};

// commonName (lowercased) → positional method-code AND-sets, index i = parseSubstances()[i].
export type SlotMethods = string[][];

export type MasterItemRaw = Record<string, unknown>;
export type SimpleMethodEntry = { itemNo: string; methods?: string[][]; instruments?: string[] };

const MASTER_COMMON_NAME_KEYS = ['common_name', 'commonname', 'commonName', 'item_name2', 'itemType'];
const MASTER_ITEM_NO_KEYS = ['item_no', 'itemCode', 'item_code', 'code', 'Code', 'ITEM_CODE'];

function pickField(item: MasterItemRaw, keys: string[]): string {
  for (const key of keys) {
    const value = item[key];
    if (value !== undefined && value !== null && String(value).trim() !== '') {
      return String(value).trim();
    }
  }
  return '';
}

export function groupKeyOf(sampleName: string, commonName: string): string {
  return `${(sampleName || '').trim().toLowerCase()}||${(commonName || '').trim().toLowerCase()}`;
}

const DAY_KEY_SEPARATOR = '@@';
const LABEL_KEY_SEPARATOR = '##';
const SUBSTANCE_KEY_SEPARATOR = '$$';

/** groupKey ที่ตัดส่วนวันที่ส่ง/เลข L ออก (ใช้เทียบกับ groupKeyOf) */
export function baseGroupKey(groupKey: string): string {
  return groupKey.split(DAY_KEY_SEPARATOR)[0].split(LABEL_KEY_SEPARATOR)[0].split(SUBSTANCE_KEY_SEPARATOR)[0];
}

// Sample-number label for a substance group, e.g. items with seq 1 and 2 → "1+2".
export function sampleSeqLabel(group: SubstanceGroup): string {
  return group.items
    .map((item) => item.seq)
    .filter((seq) => seq !== undefined && seq !== null)
    .sort((a, b) => a - b)
    .join('+');
}

// Master items sharing a commonName are merged slot-by-slot (first slot with
// any configured method wins), preserving which methods belong to which substance.
export function buildCommonNameToSlots(
  masterItems: MasterItemRaw[],
  simpleMethods: SimpleMethodEntry[],
): Map<string, SlotMethods> {
  const itemNoToEntry = new Map<string, SimpleMethodEntry>();
  simpleMethods.forEach((entry) => {
    if (entry.itemNo) itemNoToEntry.set(entry.itemNo.trim(), entry);
  });

  const map = new Map<string, SlotMethods>();
  masterItems.forEach((item) => {
    const commonName = pickField(item, MASTER_COMMON_NAME_KEYS);
    if (!commonName) return;
    const entry = itemNoToEntry.get(pickField(item, MASTER_ITEM_NO_KEYS));
    if (!entry) return;
    const key = commonName.trim().toLowerCase();
    const count = parseSubstances(commonName).length;
    const slots = readSlotMethods(entry, count);
    if (slots.every((s) => s.length === 0)) return;
    const current = map.get(key) ?? (Array.from({ length: count }, () => [] as string[]) as SlotMethods);
    const merged = Array.from(
      { length: Math.max(count, current.length, slots.length) },
      (_, i) => (current[i] && current[i].length > 0 ? current[i] : (slots[i] ?? [])),
    ) as SlotMethods;
    map.set(key, merged);
  });
  return map;
}

export function buildSubstanceGroups(
  petition: Petition,
  commonNameToSlots: Map<string, SlotMethods>,
  options: { labOnly?: boolean } = {},
): SubstanceGroup[] {
  const groups = new Map<string, SubstanceGroup>();
  const allItems = petition.items ?? [];
  // labOnly: ตัดตัวอย่างที่ส่ง QC อย่างเดียวออก (บอร์ด assign / เริ่มงานของ Lab)
  // วันที่ใช้แยกกลุ่มยังคิดจากทุกรายการ เพื่อให้ groupKey ตรงกับที่ assign ไว้แล้ว
  const research = options.labOnly && isResearchAndDevelopmentPetition(petition);
  const includeItem = (item: PetitionItem) => !options.labOnly || research || shouldSendItemToLab(item);
  const days = [...new Set(allItems.map((item) => toDayKey(item.labelSampledDate)).filter((d): d is string => Boolean(d)))].sort();
  const splitByDay = days.length > 1;
  const labLabelOf = (item: PetitionItem) => itemSampleLabelNumbers(petition, item, ['lab'])[0] ?? '';
  const dayOf = (item: PetitionItem) => (splitByDay ? (toDayKey(item.labelSampledDate) ?? days[0]) : undefined);
  // แยกตามเลข L เฉพาะวัน/สารที่มีหลายเลข L — คำร้องที่วันละเลข L เดียว groupKey เหมือนเดิม (ไม่กระทบที่ assign ไว้)
  const labelsByBucket = new Map<string, Set<string>>();
  allItems.forEach((item) => {
    if (!includeItem(item)) return;
    const bucket = `${groupKeyOf(item.sampleName ?? '', item.commonName ?? '')}${DAY_KEY_SEPARATOR}${dayOf(item) ?? ''}`;
    const set = labelsByBucket.get(bucket) ?? new Set<string>();
    set.add(sampleLabelGroupKey(item));
    labelsByBucket.set(bucket, set);
  });
  allItems.forEach((item) => {
    if (!includeItem(item)) return;
    const sampleName = (item.sampleName ?? '').trim();
    const commonName = (item.commonName ?? '').trim();
    // ส่งคนละวันแยกกลุ่ม เพื่อ assign คนละวันได้; รายการไม่มีวันที่ส่งรวมกับวันแรก
    const dayKey = dayOf(item);
    const base = groupKeyOf(sampleName, commonName);
    const label = labLabelOf(item);
    const splitByLabel = (labelsByBucket.get(`${base}${DAY_KEY_SEPARATOR}${dayKey ?? ''}`)?.size ?? 0) > 1;
    const labLabel = splitByLabel && label ? label : undefined;
    let key = dayKey ? `${base}${DAY_KEY_SEPARATOR}${dayKey}` : base;
    if (splitByLabel) key += `${LABEL_KEY_SEPARATOR}${label || sampleLabelGroupKey(item)}`;
    let group = groups.get(key);
    if (!group) {
      const slotMethods = commonNameToSlots.get(commonName.toLowerCase()) ?? [];
      group = {
        groupKey: key,
        dayKey,
        labLabel,
        sampleName,
        commonName,
        items: [],
        slots: parseSubstances(commonName).map((name, idx) => ({
          name,
          methods: slotMethods[idx] ?? [],
        })),
      };
      groups.set(key, group);
    }
    group.items.push(item);
  });
  return Array.from(groups.values()).flatMap(splitBySubstanceMethod);
}

const methodSetKey = (methods: string[]) => [...methods].sort().join(',');

/** ยาสูตรผสม (A+B) ที่สารใช้คนละ method เช่น A ใช้ GC, B ใช้ HPLC → แยกเป็นกลุ่มละสาร ให้ assign คนละคนได้ */
export function hasMixedSubstanceMethods(slots: SubstanceSlot[]): boolean {
  if (slots.length < 2 || slots.some((slot) => slot.methods.length === 0)) return false;
  return new Set(slots.map((slot) => methodSetKey(slot.methods))).size > 1;
}

function splitBySubstanceMethod(group: SubstanceGroup): SubstanceGroup[] {
  if (!hasMixedSubstanceMethods(group.slots)) return [group];
  return group.slots.map((slot, idx) => ({
    ...group,
    groupKey: `${group.groupKey}${SUBSTANCE_KEY_SEPARATOR}${idx}`,
    substanceName: slot.name,
    slots: [slot],
  }));
}

/** ลำดับสารในยาสูตรผสมจาก groupKey (ไม่ได้แยกตามสาร = undefined) */
export function substanceIndexOfGroupKey(groupKey: string): number | undefined {
  const [, idx] = groupKey.split(SUBSTANCE_KEY_SEPARATOR);
  return idx === undefined ? undefined : Number(idx);
}

function parseGroupKey(groupKey: string) {
  const [withoutSub, sub] = groupKey.split(SUBSTANCE_KEY_SEPARATOR);
  const [withoutLabel, label] = withoutSub.split(LABEL_KEY_SEPARATOR);
  const [base, day] = withoutLabel.split(DAY_KEY_SEPARATOR);
  return { base, day, label, sub };
}

/**
 * groupKey ที่บันทึกตอน assign ยังเป็นของกลุ่มนี้ไหม — ตรงกันพอดี หรือเป็น key แบบเก่าที่ยังไม่แยกวัน/เลข L
 * (เช่น assign ไปแล้วมีตัวอย่างวันใหม่เพิ่ม ทำให้กลุ่มถูกแยกวันภายหลัง) แต่สารเดียวกัน
 */
export function assignmentKeyCovers(assignedKey: string, groupKey: string): boolean {
  if (assignedKey === groupKey) return true;
  const a = parseGroupKey(assignedKey);
  const g = parseGroupKey(groupKey);
  // กลุ่มที่ยังไม่รู้ method (โหลด method ไม่ได้) ไม่มีส่วนสาร — key ที่ assign แยกสารไว้ยังนับเป็นของกลุ่มนี้
  return a.base === g.base
    && (a.sub === g.sub || g.sub === undefined)
    && (a.day === undefined || a.day === g.day)
    && (a.label === undefined || a.label === g.label);
}

/** รายการ assign ของกลุ่ม: ใช้ key ที่ตรงกันพอดีก่อน ไม่มีจึงใช้ key แบบเก่าที่ครอบกลุ่มนี้ */
export function assignmentsForGroup<E extends { groupKey: string }>(entries: E[], groupKey: string): E[] {
  const exact = entries.filter((e) => e.groupKey === groupKey);
  return exact.length ? exact : entries.filter((e) => assignmentKeyCovers(e.groupKey, groupKey));
}

/** groupKey ที่ตัดส่วนสารออก (ใช้จับคู่กลุ่มที่สร้างโดยไม่รู้ method) */
export function groupKeyWithoutSubstance(groupKey: string): string {
  return groupKey.split(SUBSTANCE_KEY_SEPARATOR)[0];
}

// A group cannot be started when it has no substances, or any slot has no
// configured method / an unknown / inactive method code.
export function groupHasUnassignable(group: SubstanceGroup, methodByCode: Map<string, MethodDoc>): boolean {
  if (group.slots.length === 0) return true;
  return group.slots.some(
    (s) =>
      s.methods.length === 0 ||
      s.methods.some((code) => {
        const method = methodByCode.get(code);
        return !method || method.active === false;
      }),
  );
}

