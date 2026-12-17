import type { ParameterItem } from "@/lib/api";
import type { Petition, PetitionItem, QCTestResult } from "@/types/petition.types";
import { getPetitionCategory, itemGroupKey, matchParametersForItem } from "@/lib/petitionTestItems";
import {
  averageIfMultiple,
  fieldValueList,
  getEntryValues,
  isFieldAbnormal,
  resolveConditionalOutput,
  resolveFieldStandard,
  resolveLabelTolerance,
  resolveLabLabelTolerance,
  resolveStandard,
  type ConditionContext,
} from "@/lib/parameterValidation";
import { describeResolvedStandard, describeStandard, formatLabelToleranceNumber, formatLabelToleranceRange } from "@/lib/standardOperators";
import { aiReportsTwoDecimals, aiSubstanceFromKey, calculateAi, calculatedAiFieldKind, findAiDensity, formatCalculatedAi } from "@/lib/aiCalculation";
import { aiSubstancesForItem, expandAiAwareFieldForItem, isAiParameterFields, stripAiSubstanceSuffix } from "@/lib/aiSubstanceFields";
import { sampleRoundFor } from "@/lib/additionalSamples";
import { isPhaseTriggerParameter, visibleFieldsForPhase } from "@/lib/phaseRetest";
import { mediaUrlsFromValue } from "@/lib/mediaUrls";
import { SG_FIELD_LABEL } from "@/lib/formSpecificGravity";

// ต่อท้ายชื่อแถวผลรอบตรวจซ้ำ เพื่อให้หน้าออกผลและรายงานแยกค่าก่อน/หลัง trigger (เช่น อบ 14 วัน) ได้
export const PHASE2_ROW_SUFFIX = "ตรวจซ้ำ Phase 2";

export interface ApprovalFieldRow {
  key: string;
  label: string;
  unit?: string;
  value: string;
  /** รูป/วิดีโอที่อัปโหลด (ช่องชนิด photo) ให้หน้าแสดงเป็นรูปย่อแทนข้อความ path */
  mediaUrls?: string[];
  standardText: string;
  /** ข้อความสถานะแทน "ปกติ" เช่น ส่วนต่างจากเกณฑ์ 25% เมื่อผ่านเฉพาะเกณฑ์กรม */
  statusText?: string;
  /** %AI ไม่ผ่านเกณฑ์ 25%: ค่าสูง (over) หรือต่ำ (under) กว่าช่วง */
  toleranceDirection?: "over" | "under";
  /** %AI: ช่วงเกณฑ์กรม/เกณฑ์ QC พร้อมผลผ่าน (undefined = ยังไม่มีค่า) ให้หน้าอนุมัติแสดงแยกสองบรรทัด */
  aiCriteria?: { dept?: string; deptPass?: boolean; qc?: string; qcPass?: boolean };
  abnormal: boolean;
  note: string;
  phase: 1 | 2;
}

export interface ApprovalParamGroup {
  parameterId: string;
  parameterName: string;
  scope: "lab" | "qc";
  hasPhases: boolean;
  rows: ApprovalFieldRow[];
  /** หมายเหตุต่อ parameter ต่อตัวอย่าง ที่ผู้บันทึกผลกรอก (QCTestResult.remark) */
  remark?: string;
}

export interface ApprovalItemGroup {
  seq: number;
  sampleName: string;
  batchNo?: string;
  sampleId?: string;
  /** เลขที่ใบนำส่ง (เช่น L03/69) — หน้าที่ต้องการแสดงเป็นผู้เติมเอง */
  submissionNo?: string;
  commonName?: string;
  params: ApprovalParamGroup[];
  unmatched: boolean;
}

const resultKey = (itemSeq: number, parameterId: string) => `${itemSeq}__${parameterId}`;
const noteLabelFor = (unitKey: string) => `${unitKey}__note`;

const asStr = (v: unknown) => (v == null ? "" : String(v));

const AI_APPROVAL_ROW_ORDER = [
  "area inj.1",
  "area inj.2",
  "area inj.3",
  "area average",
  "area %rsd",
  "% sample 1",
  "% sample 2",
  "% sample 3",
  "% sample average",
  "% sample %rsd",
] as const;

const aiApprovalRowRank = (label: string) => {
  const normalized = stripAiSubstanceSuffix(label.split(" · ")[0].trim()).toLowerCase();
  const rank = AI_APPROVAL_ROW_ORDER.indexOf(normalized as (typeof AI_APPROVAL_ROW_ORDER)[number]);
  if (rank >= 0) return rank;
  return calculatedAiFieldKind(normalized) === "ai"
    ? AI_APPROVAL_ROW_ORDER.length
    : AI_APPROVAL_ROW_ORDER.length + 1;
};

// ช่องที่ไม่ได้ตั้งค่าใน parameter แต่มีค่าบันทึกไว้ เช่น "Area Inj.1::abamectin" → "Area Inj.1 — ABAMECTIN"
const extraRowLabel = (key: string, commonName: string | undefined) => {
  const index = key.indexOf("::");
  if (index < 0) return key;
  const substanceKey = key.slice(index + 2);
  const substance = aiSubstancesForItem(commonName).find((candidate) => candidate.key === substanceKey);
  return `${key.slice(0, index)} — ${substance?.name ?? substanceKey}`;
};

// ลำดับสารของแถว (ยาผสม) จากชื่อหลัง " — " เช่น "Area Inj.1 — ABAMECTIN"; แถวที่ไม่ระบุสารไว้ท้ายสุด
const aiApprovalSubstanceRank = (label: string, substanceKeys: string[]) => {
  const match = label.split(" · ")[0].match(/\s+—\s+([^—]+)$/);
  const index = match ? substanceKeys.indexOf(match[1].trim().toLowerCase()) : -1;
  return index >= 0 ? index : substanceKeys.length;
};

/**
 * แปลง petition + parameters (scope qc) + ผลที่บันทึก → โครงสร้างแถวสรุปแบบ read-only
 * สำหรับหน้าออกผล. คงตรรกะ match/expand/abnormal/conditional ให้ตรงกับหน้ากรอกผล.
 */
export function buildApprovalGroups(
  petition: Petition,
  parameters: ParameterItem[],
  results: QCTestResult[],
  groupMembership: Map<string, string[]>,
  options?: {
    includeRestrictedStandards?: boolean;
    showAutoPassRange?: boolean;
    includeResultOnlyFields?: boolean;
  },
): ApprovalItemGroup[] {
  const includeRestrictedStandards = options?.includeRestrictedStandards ?? false;
  const showAutoPassRange = options?.showAutoPassRange ?? true;
  const petitionCategory = getPetitionCategory(petition);
  // Cross-parameter conditional context uses each result's primary (entry-0) values.
  const v1: Record<string, Record<string, unknown>> = {};
  const v2: Record<string, Record<string, unknown>> = {};
  // Full result by key — lets us iterate multiEntry `entries` for the current param.
  const resultByKey: Record<string, QCTestResult> = {};
  results.forEach((r) => {
    const k = resultKey(r.itemSeq, r.parameterId);
    resultByKey[k] = r;
    v1[k] = { ...((r.values ?? {}) as Record<string, unknown>) };
    v2[k] = { ...((r.valuesPhase2 ?? {}) as Record<string, unknown>) };
  });

  const idsFor = (item: PetitionItem) => groupMembership.get(itemGroupKey(item)) ?? [];
  // ค่า ถพ. ของรายการ หรือรายการส่ง QC ที่ batch + ชื่อยาเดียวกัน (QC กรอกไว้ที่รายการของตัวเอง)
  const sameSample = (a: PetitionItem, b: PetitionItem) => !!a.batchNo && a.batchNo === b.batchNo && a.commonName === b.commonName;
  const densityRecords = (item: PetitionItem) => {
    const seqs = new Set((petition.items ?? []).filter((other) => other.seq === item.seq || sameSample(other, item)).map((other) => other.seq));
    return results
      .filter((r) => seqs.has(r.itemSeq))
      .flatMap((r) => [(r.values ?? {}) as Record<string, unknown>, ...((r.entries ?? []) as Record<string, unknown>[])]);
  };

  return (petition.items ?? []).map((item) => {
    const matched = matchParametersForItem(item, parameters, idsFor(item), { petitionCategory });
    // รายการที่ไม่มี parameter trigger (เช่น ไม่ใช่ยานำเข้าที่ต้องอบ) ไม่มีรอบตรวจซ้ำ แม้ใบเดียวกันจะเข้า Phase 2 แล้ว
    const itemHasPhasedParam = matched.some((p) => p.hasPhases);

    const params: ApprovalParamGroup[] = matched.map((param) => {
      const k = resultKey(item.seq, param._id!);
      const side = (param.scope ?? "qc") === "lab" ? "lab" : "qc";
      const phaseState = sampleRoundFor(petition, side, item.seq) ?? petition;
      const triggerParameterId = phaseState.phase2TriggeredBy?.parameterId ?? null;
      const phase2Opened = itemHasPhasedParam && ((phaseState.currentPhase ?? 1) === 2 || !!phaseState.phase2DueAt);
      const hasPhase2Values = Object.keys(v2[k] ?? {}).length > 0;
      // รอบตรวจซ้ำใช้ parameter เดิมทุกตัวของรายการ ยกเว้นตัว trigger เอง
      const includePhase2 = phase2Opened || hasPhase2Values ||
        (!!param.hasPhases && !isPhaseTriggerParameter(param, triggerParameterId));
      const buildCtx = (phaseVals: Record<string, Record<string, unknown>>): ConditionContext => ({
        sameParam: phaseVals[k] ?? {},
        otherParams: (() => {
          const out: Record<string, Record<string, unknown>> = {};
          matched.forEach((p) => {
            if (!p._id || p._id === param._id) return;
            out[String(p._id)] = phaseVals[resultKey(item.seq, p._id)] ?? {};
          });
          return out;
        })(),
      });

      const rows: ApprovalFieldRow[] = [];
      const isAiParameter = isAiParameterFields(param.valueFields ?? []);
      const pushFields = (phase: 1 | 2) => {
        const phaseVals = phase === 2 ? v2 : v1;
        const ctx = buildCtx(phaseVals);
        // multiEntry parameters repeat their whole field set per entry; normal
        // parameters collapse to a single entry equal to the phase value-object.
        // Phase-2 has no separate entries store; multiEntry repeats live in phase-1 `entries`.
        const phaseResult = phase === 2
          ? { values: v2[k] ?? {}, entries: undefined }
          : { values: v1[k] ?? {}, entries: resultByKey[k]?.entries };
        const entryList = getEntryValues(phaseResult, param);
        const phaseFields = new Set(visibleFieldsForPhase(param, phase, triggerParameterId));
        entryList.forEach((entryValues, ei) => {
          const handledKeys = new Set<string>();
          const entryLabel = [param.multiEntry ? `รายการที่ ${ei + 1}` : "", phase === 2 ? PHASE2_ROW_SUFFIX : ""]
            .filter(Boolean)
            .join(" · ");
          (param.valueFields ?? []).forEach((field) => {
            if (!phaseFields.has(field)) return;
            // reference fields are auto-resolved from substance standards elsewhere and intentionally omitted from approval rows
            if (field.type === "reference") return;
            handledKeys.add(field.label);
            expandAiAwareFieldForItem(field, item.commonName, { includeRestrictedStandards, category: petitionCategory }, isAiParameter).forEach((unit) => {
              handledKeys.add(unit.key);
              handledKeys.add(noteLabelFor(unit.key));
              const effectiveField = unit.field.conditionalMode
                ? resolveFieldStandard(unit.field, ctx)
                : unit.field;
              const resolved = unit.field.conditionalMode
                ? resolveStandard(unit.field, ctx)
                : null;
              const isOutputMode = unit.field.conditionalMode && unit.field.conditionalResult === "output";
              const outputRes = isOutputMode
                ? resolveConditionalOutput(unit.field, { sameParam: entryValues, otherParams: ctx.otherParams })
                : null;
              const standardText = resolved
                ? describeResolvedStandard(resolved, unit.field.unit ?? "")
                : describeStandard(effectiveField);
              const note = asStr(entryValues[noteLabelFor(unit.key)]);
              // Substance units store a per-substance scalar under unit.key; plain
              // units (incl. `multiple`) read their value list via fieldValueList.
              // field multiple ที่เป็นตัวเลข: รายงาน/อนุมัติใช้ค่าเฉลี่ยแถวเดียว
              const useAverage = unit.substanceName === undefined && unit.field.multiple && (unit.field.type === "float" || unit.field.type === "number");
              const valueList = unit.substanceName !== undefined
                ? [entryValues[unit.key]]
                : useAverage
                  ? [averageIfMultiple(fieldValueList(entryValues, unit.field))]
                  : fieldValueList(entryValues, unit.field);
              valueList.forEach((storedRaw, vi) => {
                // %AI บันทึกว่าง (ถพ. มาทีหลัง/ช่องล็อก) → คำนวณแบบเดียวกับหน้ากรอกผล ให้ทุกหน้าที่อ่านค่านี้ตรงกัน
                const raw = isAiParameter && asStr(storedRaw).trim() === "" && calculatedAiFieldKind(unit.field.label) === "ai"
                  ? formatCalculatedAi(
                    calculateAi(entryValues, findAiDensity(densityRecords(item), aiSubstanceFromKey(unit.key)), aiSubstanceFromKey(unit.key), item.commonName).ai,
                    { twoDecimals: aiReportsTwoDecimals(item.commonName) },
                  )
                  : storedRaw;
                const valueLabel = useAverage ? "ค่าเฉลี่ย" : unit.field.multiple ? `ค่าที่ ${vi + 1}` : "";
                const labelParts = [unit.field.label, valueLabel, entryLabel].filter(Boolean);
                const hiddenStandard = (unit as { hiddenStandard?: boolean }).hiddenStandard === true;
                // label-% tolerance unit: 3-zone verdict. Only "fail" (outside เกณฑ์กรม) marks
                // the row abnormal; "review" is still within เกณฑ์กรม so it shows as ปกติ
                // with no extra status note.
                let rowStandardText: string;
                let rowAbnormal: boolean;
                let rowStatusText: string | undefined;
                let rowToleranceDirection: "over" | "under" | undefined;
                let rowAiCriteria: ApprovalFieldRow["aiCriteria"];
                if (unit.labelTolerance) {
                  // %AI ฝั่ง Lab ตัดสินด้วยเกณฑ์กรมเท่านั้น; ฝั่ง QC ใช้ช่วงผ่าน 25% + เกณฑ์กรม
                  const isLabSide = side === "lab";
                  const rv = isLabSide
                    ? resolveLabLabelTolerance(unit.labelTolerance.std, unit.labelTolerance.rawSpec, raw)
                    : resolveLabelTolerance(unit.labelTolerance.std, unit.labelTolerance.rawSpec, raw);
                  const range = formatLabelToleranceRange(rv, unit.field.unit ?? "", {
                    showAutoPass: showAutoPassRange && !isLabSide,
                    multiline: true,
                    autoPassLabel: "ผ่านเกณฑ์ 25%",
                  });
                  const statusNote = rv.status === "fail" ? "เกินช่วงที่อนุมัติได้" : "";
                  rowStandardText = [range, statusNote].filter(Boolean).join(" · ");
                  rowAbnormal = rv.status === "fail";
                  const num = Number(asStr(raw));
                  // หน้าอนุมัติแสดงทั้งสองเกณฑ์เสมอ (ทั้งฝั่ง Lab และ QC) แยกจากการตัดสิน abnormal ด้านบน
                  const full = isLabSide ? resolveLabelTolerance(unit.labelTolerance.std, unit.labelTolerance.rawSpec, raw) : rv;
                  const fmtRange = (r?: [number, number] | null) => r ? `${formatLabelToleranceNumber(r[0], full.center)}–${formatLabelToleranceNumber(r[1], full.center)}` : undefined;
                  const judged = full.status !== "none";
                  // เกณฑ์ QC แสดงเฉพาะค่าต่ำของช่วงผ่าน 25%; ผ่านเมื่อ >= ค่าต่ำ และไม่เกินค่าสูงของเกณฑ์กรม
                  const qcLow = full.autoRange?.[0];
                  const deptHigh = full.headRange?.[1] ?? Infinity;
                  rowAiCriteria = {
                    dept: fmtRange(full.headRange),
                    deptPass: judged ? full.status !== "fail" : undefined,
                    qc: qcLow == null ? undefined : `> ${formatLabelToleranceNumber(qcLow, full.center)}`,
                    qcPass: judged && qcLow != null ? num >= qcLow && num <= deptHigh : undefined,
                  };
                  if (!isLabSide && rv.status === "review" && rv.autoRange && Number.isFinite(num) && num < rv.autoRange[0]) {
                    const lo = rv.autoRange[0];
                    const diff = num - lo;
                    const pct = lo !== 0 ? ` (${((diff / lo) * 100).toFixed(2)}%)` : "";
                    rowToleranceDirection = "under";
                    rowStatusText = `ต่ำกว่าเกณฑ์ QC ต่าง ${formatLabelToleranceNumber(diff, rv.center)}${pct}`;
                  }
                } else {
                  rowStandardText = hiddenStandard ? "" : (isOutputMode ? (outputRes?.text || (outputRes?.kind === "abnormal" ? "ตกเกณฑ์" : "")) : standardText);
                  rowAbnormal = hiddenStandard ? false : (isOutputMode ? outputRes?.kind === "abnormal" : isFieldAbnormal(effectiveField, raw));
                }
                rows.push({
                  key: `${k}__${unit.key}__p${phase}__e${ei}__v${vi}`,
                  label: labelParts.join(" · "),
                  unit: unit.field.unit,
                  value: asStr(raw),
                  mediaUrls: mediaUrlsFromValue(raw),
                  standardText: rowStandardText,
                  statusText: rowStatusText,
                  toleranceDirection: rowToleranceDirection,
                  aiCriteria: rowAiCriteria,
                  abnormal: rowAbnormal,
                  note,
                  phase,
                });
              });
            });
          });
          if (options?.includeResultOnlyFields) {
            Object.entries(entryValues).forEach(([key, raw]) => {
              // __note / __source are internal sibling fields (note text, provenance JSON), never result rows
              if (handledKeys.has(key) || key.endsWith("__note") || key.endsWith("__source")) return;
              rows.push({
                key: `${k}__extra__${key}__p${phase}__e${ei}`,
                label: [extraRowLabel(key, item.commonName), entryLabel].filter(Boolean).join(" · "),
                value: asStr(raw),
                mediaUrls: mediaUrlsFromValue(raw),
                standardText: "",
                abnormal: false,
                note: "",
                phase,
              });
            });
          }
        });
      };

      pushFields(1);
      if (includePhase2) pushFields(2);
      // ค่า ถพ. ที่ Lab กรอกในผล %AI เมื่อไม่มีรายการ QC คู่กัน
      if (side === "lab" && isAiParameter && !rows.some((row) => row.label === SG_FIELD_LABEL)) {
        const value = v1[k]?.[SG_FIELD_LABEL];
        if (findAiDensity([{ [SG_FIELD_LABEL]: value }]) !== null) {
          rows.push({ key: SG_FIELD_LABEL, label: SG_FIELD_LABEL, value: asStr(value), standardText: "", abnormal: false, note: "", phase: 1 });
        }
      }
      if (isAiParameter) {
        const substanceKeys = aiSubstancesForItem(item.commonName).map((substance) => substance.key);
        rows.sort((a, b) =>
          a.phase - b.phase ||
          aiApprovalSubstanceRank(a.label, substanceKeys) - aiApprovalSubstanceRank(b.label, substanceKeys) ||
          aiApprovalRowRank(a.label) - aiApprovalRowRank(b.label));
      }

      return {
        parameterId: String(param._id),
        parameterName: param.name,
        scope: side,
        hasPhases: !!param.hasPhases,
        rows,
        remark: asStr(resultByKey[k]?.remark).trim() || undefined,
      };
    });

    return {
      seq: item.seq,
      sampleName: item.sampleName || "-",
      batchNo: item.batchNo,
      sampleId: item.sampleId,
      commonName: item.commonName,
      params,
      unmatched: matched.length === 0,
    };
  });
}

export function filterApprovalGroupsByScope(
  groups: ApprovalItemGroup[],
  scope: ApprovalParamGroup["scope"],
  options?: { aiSummaryOnly?: boolean },
): ApprovalItemGroup[] {
  return groups.flatMap((group) => {
    const params = group.params
      .filter((param) => param.scope === scope)
      .map((param) => {
        if (!options?.aiSummaryOnly || !/%\s*ai/i.test(param.parameterName)) return param;
        const aiRows = param.rows.filter((row) => /^%\s*ai\b/i.test(row.label.trim()));
        const filledRows = aiRows.filter((row) => row.value !== "");
        const filledSubstanceRows = filledRows.filter((row) => /^%\s*ai\s+[—-]/i.test(row.label.trim()));
        return {
          ...param,
          rows: filledSubstanceRows.length > 0 ? filledSubstanceRows : (filledRows.length > 0 ? filledRows : aiRows),
        };
      })
      .filter((param) => param.rows.length > 0);
    return params.length > 0 ? [{ ...group, params, unmatched: false }] : [];
  });
}
