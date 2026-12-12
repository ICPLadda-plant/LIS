// ชื่อยาสำหรับแสดงผล/พิมพ์เท่านั้น — ค่าที่เก็บใน DB และที่ใช้จับคู่ Production/สูตรคำนวณ
// (aiSubstanceFields, drugKey, analysisName) ยังใช้ชื่อเดิมเสมอ ห้ามส่งผลของฟังก์ชันนี้กลับไปบันทึก
// เพิ่มรายการใหม่ได้ที่ DISPLAY_NAME_MAP (เทียบแบบไม่สนช่องว่าง/ตัวพิมพ์)
const DISPLAY_NAME_MAP: ReadonlyArray<readonly [string, string]> = [
  // ให้ลำดับสารตรงกับเลข batch เช่น 26S-ANF1.5+24D3.76-472
  ["2,4-D-BUTYL 3.76% + ANILOFOS 1.5% GR", "ANILOFOS 1.5% + 2,4-D-BUTYL 3.76% GR"],
];

// 2,4-D-BUTYL + BUTACHLOR: สลับให้ BUTACHLOR ขึ้นก่อนทุก % (ตัวเลขใน % คงเดิม)
const BUTACHLOR_SWAP = /2,4-D-BUTYL\s*([\d.]+\s*%)\s*\+\s*BUTACHLOR\s*([\d.]+\s*%)/i;

function matchKey(value: string): string {
  return value.toUpperCase().replace(/\s+/g, "");
}

const LOOKUP = new Map(DISPLAY_NAME_MAP.map(([raw, display]) => [matchKey(raw), display]));

/** ชื่อยาที่แสดง: แทนเฉพาะชื่อที่อยู่ในรายการ (ทั้งชื่อ หรือเป็นส่วนหนึ่งของชื่อ เช่นมีชื่อการค้านำหน้า) */
export function displayDrugName<T extends string | null | undefined>(name: T): T {
  if (!name) return name;
  const exact = LOOKUP.get(matchKey(name));
  if (exact) return exact as T;
  let out: string = name;
  for (const [raw, display] of DISPLAY_NAME_MAP) {
    const pattern = new RegExp(raw.trim().split(/\s+/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s*"), "i");
    out = out.replace(pattern, display);
  }
  return out.replace(BUTACHLOR_SWAP, "BUTACHLOR $2 + 2,4-D-BUTYL $1") as T;
}
