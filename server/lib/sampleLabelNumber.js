// เลขที่บนป้ายนำส่งตัวอย่าง: ตัวอย่างที่ส่ง QC ได้เลข P (P01, P02, ...) และที่ส่ง LAB ได้เลข L (L01, L02, ...)
// ตัวนับสองฝั่งแยกกัน และเริ่มใหม่ทุกปี พ.ศ.
// ออกเลขแยกตามกลุ่ม batch + ส่วนตัวอย่าง: คนละ batch หรือ batch เดียวกันคนละส่วน ได้คนละเลข
// ป้ายหลายชิ้นในกลุ่มเดียวกันและฝั่งเดียวกันใช้เลขเดียวกัน เช่น
//   รายการ 1 batch 001: QC 100 + QC 500 → P01 (2 ป้าย), LAB 500 → L01
//   รายการ 2 batch 002: QC 100 → P02
const { requiresQcTrack, shouldSendItemToQc } = require('./petitionSubmissionRules');
const { hasLabTrack, shouldSendItemToLab } = require('./petitionStatusLog');

const SIDE_PREFIX = { qc: 'P', lab: 'L' };
// คำร้องเฉพาะ Admin ใช้เลขคิวชุดแยก ไม่กินเลขของคำร้องปกติ
const ADMIN_SIDE_PREFIX = { qc: 'AP', lab: 'AL' };

function buddhistYear(now) {
  return now.getFullYear() + 543;
}

function formatSampleLabelNo(side, sequence, adminOnly = false) {
  return `${(adminOnly ? ADMIN_SIDE_PREFIX : SIDE_PREFIX)[side]}${String(sequence).padStart(2, '0')}`;
}

function sampleLabelSides(petition) {
  return [requiresQcTrack(petition) && 'qc', hasLabTrack(petition) && 'lab'].filter(Boolean);
}

function labelAmount(value) {
  const match = String(value ?? '').replace(/,/g, '').match(/-?\d+(\.\d+)?/);
  return match ? Number(match[0]) : null;
}

// ฝั่งของป้ายชิ้นที่ copyIndex (mirror src/lib/petitionSampler.ts sampleLabelCopySide)
function sampleLabelCopySide(item, copyIndex, { hasQc, hasLab }) {
  const declared = item?.labelQuantitySides?.[copyIndex];
  if (declared === 'qc' || declared === 'lab') return declared;
  if (!hasLab) return 'qc';
  if (!hasQc) return 'lab';
  if (!shouldSendItemToQc(item)) return 'lab';
  if (!shouldSendItemToLab(item)) return 'qc';
  const quantities = (item.labelQuantities ?? []).filter((quantity) => String(quantity ?? '').trim());
  if (quantities.length === 2) {
    const [first, second] = quantities.map(labelAmount);
    const qcIndex = first !== null && second !== null && second < first ? 1 : 0;
    return copyIndex === qcIndex ? 'qc' : 'lab';
  }
  return copyIndex === 0 ? 'qc' : 'lab';
}

function normalizeSamplePart(part) {
  const value = String(part ?? '').replace(/\s+/g, ' ').trim();
  return ['ทั่วไป/รวม', 'ทั่วไป', 'รวม'].includes(value) ? '' : value;
}

// กุญแจกลุ่มเลขป้าย (mirror src/lib/petitionSampler.ts sampleLabelGroupKey)
// labelGroup = ตัวอย่างคนละชุดใน batch + ส่วนเดียวกัน (เช่น หมายเหตุ "ตัวอย่างบน"/"ตัวอย่างล่าง") → คนละใบนำส่ง
function sampleLabelGroupKey(item) {
  const batch = String(item?.batchNo ?? '').trim().replace(/\s+/g, ' ').toUpperCase();
  const group = String(item?.labelGroup ?? '').trim();
  return `${batch}|${normalizeSamplePart(item?.part)}${group ? `|#${group}` : ''}`;
}

// หมายเหตุจากฝ่ายผลิตของรายการ (ตัดท้าย "| Item: .. | MF: .. | Priority: .." ที่ LIS ต่อให้)
function productionItemNote(note) {
  const parts = String(note ?? '').split(' | ').map((part) => part.trim()).filter(Boolean);
  while (parts.length && /^(Item|MF|Priority): /.test(parts[parts.length - 1])) parts.pop();
  return parts.join(' | ');
}

// ผู้ใช้ไม่เลือก "ส่วน" แต่เขียนแยกในหมายเหตุ: batch + ส่วนเดียวกันที่หมายเหตุต่างกัน = คนละชุดตัวอย่าง
// ตั้ง labelGroup = ลำดับหมายเหตุ (1, 2, ...) ให้ทุกรายการในกลุ่มนั้น; กลุ่มที่หมายเหตุเหมือนกันหมดไม่มี labelGroup (key เดิม)
// แถว QC กับแถว Lab ที่หมายเหตุเดียวกันยังอยู่ชุดเดียวกัน (ใบ P + ใบ L คู่กันเหมือนเดิม)
function assignSampleLabelGroups(items) {
  const buckets = new Map();
  for (const item of items || []) {
    const batch = String(item?.batchNo ?? '').trim();
    if (!batch) continue;
    const key = sampleLabelGroupKey({ batchNo: batch, part: item.part });
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(item);
  }
  const groupOf = new Map();
  for (const list of buckets.values()) {
    const notes = [...new Set(list.map((item) => productionItemNote(item.note)))];
    if (notes.length < 2) continue;
    for (const item of list) groupOf.set(item, String(notes.indexOf(productionItemNote(item.note)) + 1));
  }
  return (items || []).map((item) => {
    const labelGroup = groupOf.get(item);
    if (labelGroup) return { ...item, labelGroup };
    if (item?.labelGroup == null) return item;
    const { labelGroup: _drop, ...rest } = item;
    return rest;
  });
}

// ใช้ตอนสร้าง/แก้รายการ: คำขอเก่าที่ออกเลขกลุ่มไปแล้วโดยยังไม่มี labelGroup ห้ามเปลี่ยน key (จะได้เลขใหม่)
// — คำขอเก่าแยกด้วยสคริปต์ย้ายข้อมูลที่คงเลขเดิม (scripts/split-sample-label-groups-by-note.js)
function withSampleLabelGroups(items, before = null) {
  const numbered = (before?.sampleLabelNumbers?.groups ?? []).length > 0;
  const grouped = (before?.items ?? []).some((item) => item?.labelGroup);
  if (numbered && !grouped) return items;
  return assignSampleLabelGroups(items);
}

function printCopies(item) {
  const quantity = Math.floor(Number(item?.sampleQuantity));
  return Number.isFinite(quantity) && quantity > 0 ? quantity : 1;
}

// กลุ่ม batch + ส่วน ตามลำดับรายการ พร้อมฝั่งที่แต่ละกลุ่มต้องใช้เลข
function sampleLabelGroups(petition) {
  const sides = sampleLabelSides(petition);
  if (!sides.length) return [];
  const tracks = { hasQc: sides.includes('qc'), hasLab: sides.includes('lab') };
  const groups = new Map();
  for (const item of petition?.items ?? []) {
    const key = sampleLabelGroupKey(item);
    if (!groups.has(key)) groups.set(key, new Set());
    for (let copyIndex = 0; copyIndex < printCopies(item); copyIndex += 1) {
      groups.get(key).add(sampleLabelCopySide(item, copyIndex, tracks));
    }
  }
  if (!groups.size) groups.set(sampleLabelGroupKey({}), new Set(sides));
  return [...groups].map(([key, groupSides]) => ({ key, sides: ['qc', 'lab'].filter((side) => groupSides.has(side) && !isSideCancelled(petition, key, side)) }));
}

// ใบนำส่งที่ Production ยกเลิกแล้ว (cancelledLabels) และยังไม่ได้ออกเลขใหม่ฝั่งเดิม = ไม่ออกเลข/ไม่ต้องส่ง/ไม่ต้องรับ
function isSideCancelled(petition, key, side) {
  if (!(petition?.cancelledLabels ?? []).some((entry) => entry.key === key && entry.side === side)) return false;
  return !(petition?.sampleLabelNumbers?.groups ?? []).find((group) => group.key === key)?.[side];
}

async function nextSampleLabelSequence(side, year) {
  const SampleLabelCounter = require('../models/SampleLabelCounter');
  const counter = await SampleLabelCounter.findOneAndUpdate(
    { side, year },
    { $inc: { sequence: 1 } },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  ).lean();
  return counter.sequence;
}

// คืนค่า sampleLabelNumbers ชุดใหม่เมื่อมีกลุ่ม/ฝั่งที่ยังไม่มีเลข (เลขเดิมคงไว้เสมอ) หรือ null ถ้าไม่ต้องออกเลขเพิ่ม
// คำขอเก่าที่มีเลขระดับคำขอ (qc/lab) แต่ยังไม่มี groups: กลุ่มแรกที่ใช้ฝั่งนั้นรับเลขเดิมต่อ
async function assignMissingSampleLabelNumbers(petition, { now = new Date(), nextSequence = nextSampleLabelSequence } = {}) {
  const current = petition?.sampleLabelNumbers || {};
  const year = Number(current.year) || buddhistYear(now);
  const currentGroups = Array.isArray(current.groups) ? current.groups : [];
  const existing = new Map(currentGroups.map((group) => [group.key, group]));
  const legacy = currentGroups.length ? {} : { qc: current.qc, lab: current.lab };
  let changed = !currentGroups.length && Boolean(current.qc || current.lab);
  const groups = [];
  for (const { key, sides } of sampleLabelGroups(petition)) {
    const old = existing.get(key);
    const group = { key };
    if (old?.qc) group.qc = old.qc;
    if (old?.lab) group.lab = old.lab;
    for (const side of sides) {
      if (group[side]) continue;
      if (legacy[side]) {
        group[side] = legacy[side];
        legacy[side] = undefined;
        continue;
      }
      const adminOnly = Boolean(petition?.adminOnly);
      group[side] = formatSampleLabelNo(side, await nextSequence(adminOnly ? `${side}Admin` : side, year), adminOnly);
      changed = true;
    }
    groups.push(group);
  }
  // กลุ่มที่ถูกลบออกจากคำขอแล้วยังเก็บเลขไว้ ถ้าเพิ่มกลับมาจะได้เลขเดิม
  for (const group of currentGroups) {
    if (groups.some((entry) => entry.key === group.key)) continue;
    const kept = { key: group.key };
    if (group.qc) kept.qc = group.qc;
    if (group.lab) kept.lab = group.lab;
    groups.push(kept);
  }
  if (!changed) return null;
  const next = { year };
  const qc = current.qc || groups.find((group) => group.qc)?.qc;
  const lab = current.lab || groups.find((group) => group.lab)?.lab;
  if (qc) next.qc = qc;
  if (lab) next.lab = lab;
  return { ...next, groups };
}

function shortYear(petition) {
  const year = Number(petition?.sampleLabelNumbers?.year);
  return year ? String(year % 100).padStart(2, '0') : '';
}

// เลขป้ายของฝั่งนั้นที่ต้องรับแยกทีละป้าย: เฉพาะคำขอที่ออกเลขแยกกลุ่มแล้ว และกลุ่มยังอยู่ในรายการปัจจุบัน
function sideLabelGroups(petition, side) {
  const stored = petition?.sampleLabelNumbers?.groups ?? [];
  if (!stored.length) return [];
  const active = new Map(sampleLabelGroups(petition).map((group) => [group.key, group.sides]));
  const year = shortYear(petition);
  return stored
    .filter((group) => group[side] && active.get(group.key)?.includes(side))
    .map((group) => ({ key: group.key, label: year ? `${group[side]}/${year}` : group[side] }));
}

function isLabelReceived(petition, side, key) {
  return (petition?.labelReceipts ?? []).some((receipt) => receipt.side === side && receipt.key === key);
}

// ป้ายของฝั่งนั้นที่ยังไม่ได้สแกนรับ (คำขอที่รับทีละป้าย) — [] เมื่อรับครบ/รับแบบเดิมทั้งคำขอ
function pendingSideLabels(petition, side) {
  if (petition?.[`${side}ReceivedAt`]) return [];
  const groups = sideLabelGroups(petition, side);
  if (groups.length < 2) return [];
  return groups.filter((group) => !isLabelReceived(petition, side, group.key));
}

// วางแผนการรับตัวอย่างทีละป้าย
// - คืน null เมื่อคำขอนี้รับแบบเดิมทั้งคำขอ (มีเลขป้ายฝั่งนี้เลขเดียว / คำขอเก่า / รับฝั่งนี้ครบแล้ว)
// - body.labelKeys = กลุ่มที่เลือกรับ, body.itemSeq = รายการจาก QR บนป้าย, ไม่ระบุ = รับทุกป้ายที่ค้าง
// - complete = รับครบทุกป้ายของฝั่งนี้แล้ว (route จะตั้ง qcReceivedAt/labReceivedAt ตามเดิม)
function planLabelReceipt(petition, side, body = {}) {
  if (petition?.[`${side}ReceivedAt`]) return null;
  const groups = sideLabelGroups(petition, side);
  if (groups.length < 2) return null;
  const sideName = side.toUpperCase();
  let keys;
  if (Array.isArray(body.labelKeys) && body.labelKeys.length) {
    keys = [...new Set(body.labelKeys.map(String))];
  } else if (body.itemSeq != null && body.itemSeq !== '') {
    const item = (petition.items ?? []).find((entry) => Number(entry.seq) === Number(body.itemSeq));
    if (!item) return { error: 'ไม่พบรายการตาม QR บนป้าย' };
    keys = [sampleLabelGroupKey(item)];
  } else {
    keys = groups.filter((group) => !isLabelReceived(petition, side, group.key)).map((group) => group.key);
  }
  const picked = [];
  for (const key of keys) {
    const group = groups.find((entry) => entry.key === key);
    if (!group) return { error: `ป้ายนี้ไม่ได้ส่งฝั่ง ${sideName}` };
    if (isLabelReceived(petition, side, key)) return { error: `ป้าย ${group.label} รับฝั่ง ${sideName} แล้ว` };
    picked.push(group);
  }
  if (!picked.length) return { error: `รับตัวอย่างฝั่ง ${sideName} ครบแล้ว` };
  const receivedCount = groups.filter((group) => isLabelReceived(petition, side, group.key)).length + picked.length;
  return {
    keys: picked.map((group) => group.key),
    labels: picked.map((group) => group.label),
    receivedCount,
    total: groups.length,
    complete: receivedCount === groups.length,
  };
}

// ===== ส่งตัวอย่างทีละใบนำส่ง (ต่อกลุ่ม batch + ส่วน: ใบ P และใบ L ของกลุ่มเดียวกันถือว่าส่งพร้อมกัน) =====
// กลุ่มที่ต้องสแกนส่ง: เฉพาะคำขอที่ออกเลขแยกกลุ่มแล้วและมีมากกว่า 1 กลุ่ม — คำขอเก่า/กลุ่มเดียวส่งทั้งคำขอแบบเดิม
function deliveryLabelGroups(petition) {
  const stored = petition?.sampleLabelNumbers?.groups ?? [];
  if (!stored.length) return [];
  const active = new Map(sampleLabelGroups(petition).map((group) => [group.key, group.sides]));
  const year = shortYear(petition);
  const fmt = (seq) => (year ? `${seq}/${year}` : seq);
  const groups = stored
    .filter((group) => active.has(group.key) && (group.qc || group.lab))
    .map((group) => ({ key: group.key, labels: ['qc', 'lab'].filter((side) => group[side] && active.get(group.key).includes(side)).map((side) => fmt(group[side])) }))
    .filter((group) => group.labels.length);
  return groups.length > 1 ? groups : [];
}

function isLabelDelivered(petition, key) {
  return (petition?.labelDeliveries ?? []).some((entry) => entry.key === key);
}

function labelNumber(label) {
  const match = String(label ?? '').trim().match(/^([PL])\s*0*(\d{1,4})(?:\s*\/\s*\d{2})?$/i);
  return match ? `${match[1].toUpperCase()}${Number(match[2])}` : null;
}

// วางแผนการสแกนส่งทีละใบนำส่ง
// - null = ส่งทั้งคำขอแบบเดิม (คำขอเก่า/กลุ่มเดียว/ส่งครบแล้ว)
// - body.labelKeys = กลุ่มที่เลือก, body.label = เลขใบนำส่ง (L174/69), body.itemSeq = รายการจาก QR บนป้าย
// - ไม่ระบุ (สแกน QR/เลขคำร้อง) = ส่งทุกใบที่ยังค้าง
function planLabelDelivery(petition, body = {}) {
  // sampleSentAt ถูกตั้งตอนฝั่งหนึ่งรับครบ ทั้งที่ใบอื่นยังไม่ส่ง (P-2612-0031 P410) → ส่งทีละใบแล้วดู labelDeliveries
  if (petition?.sampleSentAt && !(petition.labelDeliveries ?? []).length) return null;
  const groups = deliveryLabelGroups(petition);
  if (!groups.length) return null;
  let keys;
  if (Array.isArray(body.labelKeys) && body.labelKeys.length) {
    keys = [...new Set(body.labelKeys.map(String))];
  } else if (body.label) {
    const wanted = labelNumber(body.label);
    // คำขอเก่าที่แยกชุดตามหมายเหตุใช้เลขเดิมร่วมกัน → สแกนเลขนั้นส่งทุกชุดที่ยังค้าง
    const matched = wanted ? groups.filter((entry) => entry.labels.some((label) => labelNumber(label) === wanted)) : [];
    if (!matched.length) return { error: `ไม่พบใบนำส่ง ${body.label} ในคำร้องนี้` };
    const pending = matched.filter((entry) => !isLabelDelivered(petition, entry.key));
    keys = (pending.length ? pending : matched.slice(0, 1)).map((entry) => entry.key);
  } else if (body.itemSeq != null && body.itemSeq !== '') {
    const item = (petition.items ?? []).find((entry) => Number(entry.seq) === Number(body.itemSeq));
    if (!item) return { error: 'ไม่พบรายการตาม QR บนป้าย' };
    keys = [sampleLabelGroupKey(item)];
  } else {
    keys = groups.filter((group) => !isLabelDelivered(petition, group.key)).map((group) => group.key);
  }
  const picked = [];
  for (const key of keys) {
    const group = groups.find((entry) => entry.key === key);
    if (!group) return { error: 'ไม่พบใบนำส่งนี้ในคำร้อง' };
    if ((petition?.labelReceipts ?? []).some((receipt) => receipt.key === key)) return { error: 'ใบนำส่งนี้รับตัวอย่างแล้ว ไม่ต้องสแกนส่งซ้ำ', code: 'ALREADY_RECEIVED' };
    if (isLabelDelivered(petition, key)) return { error: `ใบนำส่ง ${group.labels.join(', ')} ส่งแล้ว`, code: 'ALREADY_SENT' };
    picked.push(group);
  }
  if (!picked.length) return { error: 'ส่งตัวอย่างครบทุกใบนำส่งแล้ว', code: 'ALREADY_SENT' };
  const sentCount = groups.filter((group) => isLabelDelivered(petition, group.key)).length + picked.length;
  return {
    keys: picked.map((group) => group.key),
    labels: picked.flatMap((group) => group.labels),
    sentCount,
    total: groups.length,
    complete: sentCount === groups.length,
  };
}

// คำขอที่ส่งทีละใบนำส่ง (มี labelDeliveries): รับได้เฉพาะใบที่สแกนส่งแล้ว เสมอ
// ไม่ดู sampleSentAt เพราะ route รับตัวอย่างตั้งค่านี้ตอนฝั่งใดฝั่งหนึ่งรับครบ ทั้งที่ใบอื่นยังไม่ได้ส่ง
function undeliveredLabelKeys(petition, keys) {
  if (!(petition?.labelDeliveries ?? []).length) return [];
  const groups = deliveryLabelGroups(petition);
  return keys.filter((key) => groups.some((group) => group.key === key) && !isLabelDelivered(petition, key));
}

function isSideReceived(petition, side, key) {
  return Boolean(petition?.[`${side}ReceivedAt`]) || isLabelReceived(petition, side, key);
}

// ใบนำส่งรายใบให้ Production (รวมใบที่ยกเลิก): [{ label_no, side, key, batch_no, status, received_at, cancelled_at, replaced_by }]
function labelStatuses(petition) {
  const year = shortYear(petition);
  const fmt = (no) => (year && !String(no).includes('/') ? `${no}/${year}` : String(no));
  const batchOf = (key) => {
    const batches = [...new Set((petition?.items ?? []).filter((item) => sampleLabelGroupKey(item) === key).map((item) => String(item.batchNo || '').trim()).filter(Boolean))];
    return batches.join(', ') || String(key).split('|')[0] || null;
  };
  const receivedAt = (side, key) => {
    const receipt = (petition?.labelReceipts ?? []).find((entry) => entry.side === side && entry.key === key);
    const at = receipt?.receivedAt || petition?.[`${side}ReceivedAt`];
    return at ? new Date(at).toISOString() : null;
  };
  const active = ['qc', 'lab'].flatMap((side) => sideLabelGroups(petition, side).map((group) => ({
    label_no: group.label, side, key: group.key, batch_no: batchOf(group.key),
    status: isSideReceived(petition, side, group.key) ? 'received' : 'not_received',
    received_at: isSideReceived(petition, side, group.key) ? receivedAt(side, group.key) : null,
    cancelled_at: null, replaced_by: null,
  })));
  const cancelled = (petition?.cancelledLabels ?? []).map((entry) => ({
    label_no: fmt(entry.labelNo), side: entry.side, key: entry.key, batch_no: batchOf(entry.key),
    status: 'cancelled', received_at: null,
    cancelled_at: entry.at ? new Date(entry.at).toISOString() : null,
    replaced_by: entry.replacedBy ? fmt(entry.replacedBy) : null,
  }));
  return [...active, ...cancelled];
}

module.exports = { labelStatuses, isSideReceived, formatSampleLabelNo, nextSampleLabelSequence, sampleLabelSides, sampleLabelGroupKey, productionItemNote, assignSampleLabelGroups, withSampleLabelGroups, sampleLabelGroups, sideLabelGroups, pendingSideLabels, planLabelReceipt, assignMissingSampleLabelNumbers, deliveryLabelGroups, planLabelDelivery, undeliveredLabelKeys };
