// เลข batch สารผสมจากระบบต้นทาง (เช่น 26S-ANF1.5+24D3.76-472) อาจเรียงสารไม่ตรงกับชื่อ
// (2,4-D-BUTYL 3.76% + ANILOFOS 1.5% GR) → แสดงผลเรียงตามลำดับ % ในชื่อ: 26S-24D3.76+ANF1.5-472
// ใช้เฉพาะตอนแสดง/พิมพ์ — ค่า batchNo ที่เก็บและใช้จับคู่กับ Production ไม่เปลี่ยน
const NUM = /(\d+(?:\.\d+)?)/;

export function displayBatchNo(batchNo: string | null | undefined, name?: string | null): string {
  const raw = String(batchNo ?? '');
  const match = raw.match(/^(.*?-)?([^-]*\+[^-]*)(-.*)?$/);
  if (!match || !name) return raw;
  const [, prefix = '', middle, suffix = ''] = match;
  const parts = middle.split('+');
  const percents = [...String(name).matchAll(/(\d+(?:\.\d+)?)\s*%/g)].map((m) => Number(m[1]));
  if (percents.length !== parts.length) return raw;
  const order = parts.map((part) => {
    const value = part.match(new RegExp(NUM.source + '$'));
    return value ? percents.indexOf(Number(value[1])) : -1;
  });
  // จับคู่ไม่ครบ หรือ % ซ้ำกัน → ไม่เดา คงค่าเดิม
  if (order.some((i) => i < 0) || new Set(order).size !== order.length) return raw;
  const sorted = parts.map((part, i) => ({ part, at: order[i] })).sort((a, b) => a.at - b.at).map((x) => x.part);
  return `${prefix}${sorted.join('+')}${suffix}`;
}
