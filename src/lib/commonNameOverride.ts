export interface CommonNameOverrideRow {
  _id?: string;
  raw: string;
  canonical: string;
  note?: string;
}

// Match key for comparing against ERP common_name values — guards against
// whitespace and case noise so "DIURON  +  HEXAZINONE" === "diuron + hexazinone".
export function normalizeKey(value: string): string {
  return String(value || "").trim().toLowerCase().replace(/\s+/g, " ");
}

export function buildOverrideMap(
  rows: CommonNameOverrideRow[] | undefined,
): Map<string, string> {
  const map = new Map<string, string>();
  for (const row of rows || []) {
    if (!row || !row.raw || !row.canonical) continue;
    map.set(normalizeKey(row.raw), String(row.canonical).trim());
  }
  return map;
}

// Returns the canonical common_name if an override exists, else the trimmed raw.
export function normalizeCommonName(raw: string, map: Map<string, string>): string {
  const canonical = map.get(normalizeKey(raw));
  return canonical || String(raw || "").trim();
}

// แยกชื่อสามัญสูตรผสมด้วย + (นอกวงเล็บ) แบบเดียวกับแท็บชื่อสามัญในหน้า Master Items
export function splitMasterCommonName(value: string): string[] {
  const parts: string[] = [];
  let currentPart = "";
  let parenthesisDepth = 0;
  let hasTopLevelPlus = false;

  for (const character of String(value || "")) {
    if (character === "(") {
      parenthesisDepth += 1;
      currentPart += character;
      continue;
    }
    if (character === ")") {
      parenthesisDepth = Math.max(0, parenthesisDepth - 1);
      currentPart += character;
      continue;
    }
    if (character === "+" && parenthesisDepth === 0) {
      hasTopLevelPlus = true;
      parts.push(currentPart);
      currentPart = "";
      continue;
    }
    currentPart += character;
  }

  parts.push(currentPart);

  const rawCommonName = String(value || "").trim().replace(/\s+/g, " ");
  const splitParts = parts
    .map((part) => part.trim().replace(/\s+/g, " "))
    .filter((part) => part && !/^\d+(?:[.,]\d+)?\s*%/.test(part));

  return Array.from(new Set(hasTopLevelPlus && rawCommonName ? [...splitParts, rawCommonName] : splitParts));
}
