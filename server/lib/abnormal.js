// Backend copy of the frontend src/lib/parameterValidation.ts abnormal logic.
// KEEP IN SYNC with that file if rules change.

function isEnumAbnormal(field, value) {
  if (field.type !== "enum") return false;
  if (value === null || value === undefined) return false;
  const str = String(value);
  if (str === "") return false;
  if (field.optionOutputs) {
    const entry =
      typeof field.optionOutputs.get === "function"
        ? field.optionOutputs.get(str)
        : field.optionOutputs[str];
    return entry != null && entry.kind === "abnormal";
  }
  const expected = field.expectedValues || [];
  if (expected.length === 0) return false;
  return !expected.includes(str);
}

function isNumericAbnormal(field, value) {
  if (field.type !== "number" && field.type !== "float") return false;
  if (!field.standardOperator) return false;
  if (field.standardValue == null) return false;
  if (value === null || value === undefined || value === "") return false;
  const num = typeof value === "number" ? value : Number(value);
  if (Number.isNaN(num)) return false;
  const v1 = field.standardValue;
  const v2 = field.standardValue2;
  switch (field.standardOperator) {
    case "lt": return num >= v1;
    case "lte": return num > v1;
    case "eq": return num !== v1;
    case "gte": return num < v1;
    case "gt": return num <= v1;
    case "between":
      if (v2 == null) return false;
      return num < v1 || num > v2;
    case "tolerance":
      if (v2 == null || v2 <= 0) return false;
      return Math.abs(num - v1) > Math.abs(v1) * (v2 / 100);
    default:
      return false;
  }
}

function isFieldAbnormal(field, value) {
  return isEnumAbnormal(field, value) || isNumericAbnormal(field, value);
}

// mirror of src/lib/substances.ts parseLabelPercent — keep in sync
function parseLabelPercent(raw) {
  const m = String(raw == null ? "" : raw).match(/(\d+(?:\.\d+)?)\s*%/);
  return m ? Number(m[1]) : null;
}

function normalizeLabelToleranceModes(std) {
  if ((std.mode || "percent") === "range") {
    return { mode: "range", autoMode: null, headMode: null, legacy: false };
  }
  if (std.autoMode || std.headMode) {
    return {
      mode: "split",
      autoMode: std.autoMode || (std.passLow != null || std.passHigh != null ? "range" : "abs"),
      headMode: std.headMode || (std.failLow != null || std.failHigh != null ? "range" : std.headAbs != null || std.headPct != null ? "abs" : null),
      legacy: false,
    };
  }
  const legacyMode = std.mode || "percent";
  return {
    mode: legacyMode,
    autoMode: legacyMode === "abs" ? "abs" : "percent",
    headMode: legacyMode === "abs" ? (std.headAbs != null ? "abs" : null) : (std.headPct != null ? "percent" : null),
    legacy: true,
  };
}

// mirror of src/lib/parameterValidation.ts resolveLabelTolerance — keep in sync
function resolveLabelTolerance(std, rawSpec, value) {
  const center = parseLabelPercent(rawSpec);
  if (!std) {
    return { status: "none", center, autoRange: null, headRange: null };
  }
  const num = typeof value === "number" ? value : Number(value);
  const round = (n) => Number(n.toFixed(6));
  const normalized = normalizeLabelToleranceModes(std);
  if (normalized.mode === "range") {
    const autoRange = std.passLow == null || std.passHigh == null ? null : [round(std.passLow), round(std.passHigh)];
    const headRange = std.failLow == null || std.failHigh == null ? null : [round(std.failLow), round(std.failHigh)];
    if (!autoRange || !headRange) return { status: "none", center, autoRange: null, headRange: null };
    if (value === null || value === undefined || value === "" || Number.isNaN(num)) {
      return { status: "none", center, autoRange, headRange };
    }
    let status;
    if (num >= autoRange[0] && num <= autoRange[1]) status = "pass";
    else if (num >= headRange[0] && num <= headRange[1]) status = "review";
    else status = "fail";
    return { status, center, autoRange, headRange };
  }

  const explicitRange = (low, high) => {
    if (low == null || high == null || low > high) return null;
    return [round(low), round(high)];
  };

  const headAbs = normalized.headMode === "percent"
    ? (std.headPct == null || center == null ? null : Math.abs(center) * (std.headPct / 100))
    : normalized.headMode === "abs"
      ? (center == null ? null : (std.headAbs ?? null))
      : null;
  const headRange = normalized.headMode === "range"
    ? explicitRange(std.failLow, std.failHigh)
    : headAbs != null
      ? [round(center - headAbs), round(center + headAbs)]
      : null;
  const insetRangeFromHead = (pct) => {
    if (pct == null || pct <= 0 || center == null || headRange == null) return null;
    if (center < headRange[0] || center > headRange[1]) return null;
    const next = [
      round(headRange[0] + ((center - headRange[0]) * pct / 100)),
      round(headRange[1] - ((headRange[1] - center) * pct / 100)),
    ];
    return next[0] <= next[1] ? next : null;
  };
  const autoAbs = normalized.autoMode === "percent"
    ? normalized.legacy
      ? (std.autoPct == null || center == null ? null : Math.abs(center) * (std.autoPct / 100))
      : null
    : normalized.autoMode === "abs"
      ? (center == null ? null : (std.autoAbs ?? null))
      : null;
  const autoRange = normalized.autoMode === "range"
    ? explicitRange(std.passLow, std.passHigh)
    : normalized.autoMode === "percent" && !normalized.legacy
      ? insetRangeFromHead(std.autoPct)
    : autoAbs != null && autoAbs > 0
      ? [round(center - autoAbs), round(center + autoAbs)]
      : null;
  if (!autoRange && normalized.autoMode !== "none") {
    return { status: "none", center, autoRange: null, headRange: null };
  }
  if (!autoRange && !headRange) {
    return { status: "none", center, autoRange: null, headRange: null };
  }
  if (value === null || value === undefined || value === "" || Number.isNaN(num)) {
    return { status: "none", center, autoRange, headRange };
  }
  // เทียบกับช่วงที่ round แล้ว (ไม่ใช่ dev ดิบ) — ช่วงที่โชว์ = ช่วงที่ตัดสิน, กันขอบพลาดเพราะ float
  let status;
  if (autoRange && num >= autoRange[0] && num <= autoRange[1]) status = "pass";
  else if (headRange && num >= headRange[0] && num <= headRange[1]) status = "review";
  else status = "fail";
  return { status, center, autoRange, headRange };
}

function isLabelToleranceAbnormal(std, rawSpec, value) {
  const s = resolveLabelTolerance(std, rawSpec, value).status;
  return s === "review" || s === "fail";
}

// %AI ฝั่ง Lab ตัดสินด้วยเกณฑ์กรม (headRange) เท่านั้น — ไม่ใช้ช่วงผ่าน 25% ของ QC
function isLabLabelToleranceAbnormal(std, rawSpec, value) {
  const r = resolveLabelTolerance(std, rawSpec, value);
  if (r.status === "none") return false;
  if (!r.headRange) return r.status === "review" || r.status === "fail";
  const num = typeof value === "number" ? value : Number(value);
  return !(num >= r.headRange[0] && num <= r.headRange[1]);
}

module.exports = { isEnumAbnormal, isNumericAbnormal, isFieldAbnormal, parseLabelPercent, resolveLabelTolerance, isLabelToleranceAbnormal, isLabLabelToleranceAbnormal };
