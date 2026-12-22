import { bangkokDayKey, labSlipLabel } from '@/lib/petitionQueueVisibility';
import ChemReportTodayDialog from '@/components/petition/ChemReportTodayDialog';
import { formatLabSampleNo, itemSampleLabelNumbers, itemSubmissionNoText, sampleLabelGroupKey } from '@/lib/petitionSampler';
import { nameWithSamplePart, productionItemNote } from '@/lib/samplePart';
import { useEffect, useRef, useState, useCallback, useMemo, type ReactNode } from 'react';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import {
  FlaskConical,
  CheckCircle2,
  Loader2,
  AlertCircle,
  AlertTriangle,
  Pencil,
  RotateCcw,
  Save,
  Send,
  ShieldAlert,
  Printer,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { toast } from 'sonner';
import AppLayout from '@/components/lis/AppLayout';
import SplitPetitionList from '@/components/lis/SplitPetitionList';
import LabReasonDialog from '@/components/petition/LabReasonDialog';
import PageHeader from '@/components/lis/PageHeader';
import { usePetition, usePetitionList } from '@/hooks/usePetition';
import { api, type ParameterItem, type ParameterValueField, type InstrumentSource, type InstrumentReading, type ValueProvenance } from '@/lib/api';
import InstrumentFetchButton from '@/components/lis/InstrumentFetchButton';
import ParameterRemarkField from '@/components/lis/ParameterRemarkField';
import { useAuth } from '@/hooks/useAuth';
import { useArrivalFlash } from '@/hooks/useArrivalFlash';
import { normalizeRoles } from '@/lib/roles';
import { isAssignedTo } from '@/lib/assignment';
import { assignmentGroupKeysForUser, isItemAssignee, isPetitionAssignee, itemAssignees, itemSubstanceKeysForAssignee } from '@/lib/substanceAssignment';
import { assignmentKeyCovers, buildSubstanceGroups } from '@/lib/labSubstanceGroups';
import { labReceivedAt, labReceivedBy, labWorkReceived } from '@/lib/receiveStatus';
import { isItemLabelPending } from '@/lib/labelReceipt';
import { useConfirm } from '@/context/ConfirmDialog';
import { isFieldAbnormal, expandFieldForItem, resolveFieldStandard, resolveStandard, getEntryValues, optionOutputText, enumNormalValues, resolveConditionalOutput, isConditionalOutputAbnormal, resolveLabelTolerance, resolveLabLabelTolerance, isLabLabelToleranceAbnormal } from '@/lib/parameterValidation';
import { preferSameLabelGroup } from '@/lib/densitySibling';
import { SG_FIELD_LABEL, formatSpecificGravity, FORM_ENTRY_INDEX_KEY, readSpecificGravityEntryValue, findSgParameter, resolveSpecificGravity } from '@/lib/formSpecificGravity';
import type { ConditionContext, ResolvedOutput, RenderFieldUnit } from '@/lib/parameterValidation';
import { describeResolvedStandard, formatLabelToleranceRange, labelToleranceBadge } from '@/lib/standardOperators';
import { cn } from '@/lib/utils';
import { TimerField } from '@/components/lis/TimerField';
import { PhaseBanner } from '@/components/lis/PhaseBanner';
import { ReferenceFieldDisplay } from '@/components/lis/ReferenceFieldDisplay';
import { getPetitionCategory, itemGroupKey, matchParametersForItem, visibleEnumOptions } from '@/lib/petitionTestItems';
import { aiGridClass, aiSubstanceFromKey, calculateAi, calculateCcsFromValues, calculatedAiFieldKind, calculatedCcsFieldKind, controlRangeFor, findAiDensity, formatCalculatedAi, formatCorrelationInput, isDensityLabel, aiReportsTwoDecimals, isSharedDailyAiField, CCS_DIFFERENCE_LABEL, CCS_RESULT_LABEL, CORRELATION_LABEL, MID_LEVEL_STANDARD_LABEL, CCS_CONC_LABEL, STANDARD_NO_LABEL, CONTROL_SAMPLE_LABEL, CONTROL_LOW_LABEL, CONTROL_HIGH_LABEL, CONTROL_LABELS, CONTROL_RANGE_PARAMETER_NAME, setControlRangesFromParameters } from '@/lib/aiCalculation';
import { aiSubstancesForItem, expandAiAwareFieldForItem, isAiParameterFields, isAiSetFieldLabel, stripAiSubstanceSuffix } from '@/lib/aiSubstanceFields';
import { PBZ_ROWS, isPaclobutrazolItem } from '@/lib/paclobutrazolFields';
import { PaclobutrazolGrid } from '@/components/petition/PaclobutrazolGrid';
import { MCZ_SAMPLES, isMancozebItem } from '@/lib/mancozebFields';
import { MancozebGrid } from '@/components/petition/MancozebGrid';
import { DailyCalibrationPrefill, DAILY_CALIBRATION_LABELS } from '@/components/petition/DailyCalibrationPrefill';
import { matchSubstanceKey } from '@/lib/substances';
import { standardNumbersForSubstance } from '@/lib/standardInUse';
import type { StandardInUseItem } from '@/types/stock';
import { missingValuesBeforePhaseTrigger, phaseTriggerBlockedReason, visibleFieldsForPhase } from '@/lib/phaseRetest';
import AdditionalSampleRequestDialog from '@/components/petition/AdditionalSampleRequestDialog';
import { createResultAutosaveQueue, currentSampleResults, pendingAdditionalSample, sampleRoundFor, sampleRoundIdFor } from '@/lib/additionalSamples';
import { useItemGroupMembership } from '@/hooks/useItemGroupMembership';
import { isResearchAndDevelopmentPetition, mergeQcLabDuplicateItems, shouldSendItemToLab, shouldSendItemToQc } from '@/lib/petitionRouting';
import { petitionDepartmentLabel } from '@/lib/petitionDepartment';
import { isForcedWwReportingItem, isWaterFormulationItem, labSgPendingItems, labSgPendingMessage, SG_PENDING_LABEL } from '@/lib/sgConfirmation';
import {
  type Petition,
  type AdditionalSampleRequest,
  type PetitionItem,
  type PetitionPhase,
  type QCTestResult,
} from '@/types/petition.types';
import { Button } from '@/components/ui/button';
import PrintPreviewDialog from '@/components/lis/PrintPreviewDialog';
import LabCalculationForm, { LAB_CALCULATION_CSS, hasCalculationData, hasCalculationFields, isPaclobutrazolPage, type LabCalculationVariant } from '@/components/petition/LabCalculationForm';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { buildApprovalGroups } from '@/lib/qcApprovalRows';
import { approverNotAnalyst, buildLabReportPages, fullThaiTitle } from '@/lib/labReport';
import { buildLabCalculationPages } from '@/lib/labCalculation';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { aiToleranceCriteriaForCommonName } from '@/lib/aiToleranceCriteria';
import { displayDrugName } from '@/lib/drugDisplayName';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

const FULL_ACCESS_ROLES = new Set(['admin', 'lab-head']);

type SaveState = 'idle' | 'saving' | 'saved' | 'error';

interface FieldSaveInfo {
  state: SaveState;
  savedAt?: Date;
  savedBy?: string;
}

function formatTime(d: Date | string | undefined) {
  if (!d) return '';
  const date = typeof d === 'string' ? new Date(d) : d;
  return date.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });
}

function resultKey(itemSeq: number, parameterId: string) {
  return `${itemSeq}__${parameterId}`;
}

// ค่า ถพ. มักเก็บเป็นรายการย่อย (entries) จึงต้องส่งรายการย่อยของพารามิเตอร์อื่นมาด้วย
// ตัวอย่างที่ไม่มีพารามิเตอร์ ถพ. ให้ใช้ ถพ. = 1.00
export const DEFAULT_AI_DENSITY = 1;
function aiDensity(values: Record<string, unknown>, context: ConditionContext, substance = '', entries: Record<string, unknown>[] = [], hasSgParam = true) {
  return findAiDensity([values, ...Object.values(context.otherParams), ...entries], substance) ?? (hasSgParam ? null : DEFAULT_AI_DENSITY);
}

function hasSpecificGravityParam(params: ParameterItem[]) {
  return params.some((param) => param.scope === 'qc' && param.valueFields?.some((field) => field.label === SG_FIELD_LABEL));
}

function manualSgParameter(petition: Petition, item: PetitionItem, matched: ParameterItem[], sources: DensitySource[]) {
  if (isResearchAndDevelopmentPetition(petition) || shouldSendItemToQc(item) ||
      !isWaterFormulationItem(item) || isForcedWwReportingItem(item) ||
      hasSpecificGravityParam(matched) || densitySourceItem(petition, item, sources)) return undefined;
  return matched.find((param) => param.scope === 'lab' && param._id &&
    param.valueFields?.some((field) => calculatedAiFieldKind(field.label) === 'ai'));
}

const AI_FIELD_ORDER = [
  STANDARD_NO_LABEL, CORRELATION_LABEL,
  'Area Inj.1', 'Area Inj.2', 'Area Inj.3',
  '% Sample 1', '% Sample 2', '% Sample 3',
  'Area Average', 'Area %RSD', '% Sample Average', '% Sample %RSD',
  MID_LEVEL_STANDARD_LABEL, CCS_CONC_LABEL, CCS_DIFFERENCE_LABEL, CCS_RESULT_LABEL,
  // Control Sample + ช่วงยอมรับ — กรอกเองแล้วไปแสดงในใบคำนวณ (LabCalculationForm)
  CONTROL_SAMPLE_LABEL, CONTROL_LOW_LABEL, CONTROL_HIGH_LABEL,
  '%AI',
] as const;

const AI_FIELD_SECTIONS = [
  { step: 1, title: 'ข้อมูล Standard', hint: 'เลือก Standard และตรวจค่า r', labels: [STANDARD_NO_LABEL, CORRELATION_LABEL], className: 'border-border border-l-4 border-l-primary bg-card shadow-sm' },
  { step: 2, title: 'Area Injection', hint: 'กรอกค่าจากการฉีด 3 ครั้ง', labels: ['Area Inj.1', 'Area Inj.2', 'Area Inj.3', 'Area Average', 'Area %RSD'], className: 'border-border border-l-4 border-l-primary bg-card shadow-sm' },
  { step: 3, title: 'การตรวจสอบ CCS', hint: 'ระบบคำนวณ % Difference อัตโนมัติ', labels: [MID_LEVEL_STANDARD_LABEL, CCS_CONC_LABEL, CCS_DIFFERENCE_LABEL, CCS_RESULT_LABEL], className: 'border-border border-l-4 border-l-primary bg-card shadow-sm' },
  { step: 4, title: 'Control Sample', hint: 'ระบุค่าที่วัดได้และช่วงยอมรับ', labels: [CONTROL_SAMPLE_LABEL, CONTROL_LOW_LABEL, CONTROL_HIGH_LABEL], className: 'border-border border-l-4 border-l-primary bg-card shadow-sm' },
  { step: 5, title: 'ผลตัวอย่าง', hint: 'กรอกผลซ้ำ 3 ครั้ง', labels: ['% Sample 1', '% Sample 2', '% Sample 3', '% Sample Average', '% Sample %RSD'], className: 'border-border border-l-4 border-l-primary bg-card shadow-sm' },
  { step: 6, title: 'ผลวิเคราะห์', hint: 'ผลลัพธ์ที่ระบบคำนวณ', labels: ['%AI'], className: 'border-border border-l-4 border-l-primary bg-card shadow-sm' },
] as const;

const AI_FIELD_GRID_CLASS = 'grid grid-cols-1 gap-4 sm:grid-cols-6 xl:max-w-4xl [&_label]:text-base [&_input]:text-base [&_[role=combobox]]:text-base';

type AiSectionMeta = { title: string; step?: number; hint?: string };

function AiSectionHeading({ section, compact = false }: { section: AiSectionMeta; compact?: boolean }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
      <div className="flex items-center gap-2">
        {section.step != null && (
          <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-muted text-xs font-semibold text-muted-foreground">
            {section.step}
          </span>
        )}
        <h4 className={cn(compact ? 'text-sm' : 'text-2xl', 'font-semibold text-foreground')}>{section.title}</h4>
      </div>
      {section.hint && <p className="text-sm text-muted-foreground">{section.hint}</p>}
    </div>
  );
}

const hasValue = (value: unknown) => value != null && String(value).trim() !== '';

// เกณฑ์ %AI ของยา: "50% ± 2.50" -> center/low/high (ยาผสมใช้ค่าของสารนั้น)
function aiCriteriaRange(commonName?: string) {
  const match = aiToleranceCriteriaForCommonName(commonName)?.match(/([\d.]+)%\s*±\s*([\d.]+)/);
  if (!match) return null;
  const center = Number(match[1]);
  const tol = Number(match[2]);
  return { center, low: center - tol, high: center + tol };
}

const toNum = (value: unknown) => (hasValue(value) && Number.isFinite(Number(value)) ? Number(value) : null);

type AiTolerance = ReturnType<typeof expandFieldForItem>[number]['labelTolerance'];

function AiCalculationSummary({ values, substance = '', title = 'สรุปผลการคำนวณ', commonName, ai, areaRsd, sampleRsd = null, focusedKey = null, tolerance, internalStd = false }: { values: Record<string, unknown>; substance?: string; title?: string; commonName?: string; ai: number | null; areaRsd: number | null; sampleRsd?: number | null; focusedKey?: string | null; tolerance?: AiTolerance; internalStd?: boolean }) {
  const keyOf = (label: string) => (substance ? `${label}::${substance}` : label);
  const value = (label: string) => values[keyOf(label)];
  const complete = (labels: string[]) => labels.every((label) => hasValue(value(label)));
  // กรอกซ้ำ 3 ครั้ง: ครบ 2 ค่าก็แปรผลได้ แต่ถ้ากำลังกรอกค่าที่ 3 (อีก 2 ช่องครบแล้ว) ให้รอจนออกจากช่อง
  const twoOf = (labels: string[]) => {
    const focused = labels.find((label) => keyOf(label) === focusedKey);
    if (focused && labels.filter((label) => label !== focused).every((label) => hasValue(value(label)))) return false;
    return labels.filter((label) => hasValue(value(label))).length >= 2;
  };
  const ccs = calculateCcsFromValues(values, substance);
  const range = aiCriteriaRange(commonName);
  const aiPass = ai == null || !range ? undefined : ai >= range.low && ai <= range.high;
  // เกณฑ์ QC = ค่าต่ำของช่วงผ่าน 25% (autoRange) เท่านั้น; ค่าสูงตัดสินด้วยเกณฑ์กรม; ต่ำกว่า = ส้ม
  const qcLow = tolerance ? resolveLabelTolerance(tolerance.std, tolerance.rawSpec, ai).autoRange?.[0] ?? null : null;
  const qcPass = ai == null || qcLow == null ? undefined : ai >= qcLow && ai <= (range?.high ?? Infinity);
  const tone = aiPass === false ? 'fail' : aiPass === true && qcPass === false ? 'warn' : aiPass === true ? 'pass' : 'none';
  const passText = (pass: boolean | undefined, failClass: string) => pass == null ? null : (
    <span className={cn('ml-1 font-semibold', pass ? 'text-emerald-700 dark:text-emerald-300' : failClass)}>{pass ? 'ผ่าน' : 'ไม่ผ่าน'}</span>
  );
  const r = toNum(value(CORRELATION_LABEL));
  const control = [CONTROL_SAMPLE_LABEL, CONTROL_LOW_LABEL, CONTROL_HIGH_LABEL].map((label) => toNum(value(label)));
  const check = (done: boolean, pass: boolean | undefined) => ({ done, pass: done ? pass : undefined });
  const steps = [
    { step: 1, label: 'Standard', detail: 'r ≥ 0.995', ...check(complete([STANDARD_NO_LABEL, CORRELATION_LABEL]), r == null ? undefined : r >= 0.995) },
    { step: 2, label: 'Area Injection', detail: '%RSD ≤ 2', ...check(twoOf(['Area Inj.1', 'Area Inj.2', 'Area Inj.3']), areaRsd == null ? undefined : areaRsd <= 2) },
    { step: 3, label: 'CCS', detail: ccs.difference != null ? `Diff ${ccs.difference.toFixed(2)}%` : '|Diff| ≤ 10%', ...check(ccs.result !== '', ccs.result === 'Pass') },
    // Control Sample ไม่บังคับกรอก: ว่าง = ข้ามขั้นนี้ (ไม่ค้าง "รอกรอก")
    control[0] == null
      ? { step: 4, label: 'Control', detail: 'ไม่บังคับกรอก', done: true, pass: undefined, skipped: true }
      : { step: 4, label: 'Control', detail: 'อยู่ในช่วงยอมรับ', ...check(control.every((n) => n != null), control.every((n) => n != null) ? control[0]! >= control[1]! && control[0]! <= control[2]! : undefined) },
    // PACLOBUTRAZOL (Internal standard): ไม่มี % Sample 1-3 → ตัดขั้น %RSD of sample, ตัวอย่างครบเมื่อคำนวณ %AI ได้
    ...(internalStd ? [] : [{ step: 5, label: '%RSD of sample', detail: sampleRsd != null ? `%RSD ${sampleRsd.toFixed(2)} (≤ 5)` : '%RSD ≤ 5', ...check(twoOf(['% Sample 1', '% Sample 2', '% Sample 3']), sampleRsd == null ? undefined : sampleRsd <= 5) }]),
    { step: internalStd ? 5 : 6, label: 'ตัวอย่าง', detail: 'อยู่ในเกณฑ์ %AI', ...check(internalStd ? ai != null : twoOf(['% Sample 1', '% Sample 2', '% Sample 3']), aiPass) },
  ];
  const completed = steps.filter((step) => step.done && step.pass !== false).length;

  return (
    <aside className="rounded-lg border bg-card text-card-foreground shadow-sm min-[1200px]:sticky min-[1200px]:top-16" aria-label={title}>
      <div className="flex items-center justify-between border-b p-5">
        <h4 className="text-xl font-bold text-foreground">{title}</h4>
        <Badge className="text-sm" variant={completed === steps.length ? 'green-soft' : 'gray-soft'}>{completed}/{steps.length}</Badge>
      </div>
      <div className="space-y-4 p-5">
        <div className={cn('rounded-lg border p-4', { pass: 'border-emerald-200 bg-emerald-50 dark:bg-emerald-950/30', warn: 'border-orange-200 bg-orange-50 dark:bg-orange-950/30', fail: 'border-destructive/30 bg-destructive/5', none: 'border-border bg-muted/40' }[tone])}>
          <p className="text-sm text-muted-foreground">ผลตรวจสอบ %AI</p>
          <p className={cn('text-3xl font-bold', { pass: 'text-emerald-700 dark:text-emerald-300', warn: 'text-orange-600 dark:text-orange-400', fail: 'text-destructive', none: 'text-muted-foreground' }[tone])}>
            {ai == null ? 'รอข้อมูล' : `${formatCalculatedAi(ai)}%`}
            {tone !== 'none' && <span className="ml-2 text-base font-semibold">{{ pass: 'ผ่าน', warn: 'ต่ำกว่าเกณฑ์ QC', fail: 'ไม่ผ่าน' }[tone]}</span>}
          </p>
          <p className="text-sm text-muted-foreground">
            {range ? `เกณฑ์กรม ${formatCalculatedAi(range.low)}–${formatCalculatedAi(range.high)}%` : 'ไม่พบเกณฑ์ %AI ของยา'}
            {passText(aiPass, 'text-destructive')}
          </p>
          {qcLow != null && (
            <p className="text-sm text-muted-foreground">
              เกณฑ์ QC &gt; {formatCalculatedAi(qcLow)}%
              {qcPass === false && ai! < qcLow ? <span className="ml-1 font-semibold text-orange-600 dark:text-orange-400">ต่ำกว่าเกณฑ์ QC</span> : passText(qcPass, 'text-destructive')}
            </p>
          )}
        </div>
        <ol className="divide-y">
          {steps.map((item) => (
            <li key={item.step} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
              <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-semibold text-muted-foreground">{item.step}</span>
              <span className="min-w-0 flex-1">
                <span className="block text-base font-medium text-foreground">{item.label}</span>
                <span className="block text-xs text-muted-foreground">{item.detail}</span>
              </span>
              <span className={cn('text-sm font-medium', item.pass === false ? 'text-destructive' : item.done && !('skipped' in item) ? 'text-emerald-700 dark:text-emerald-300' : 'text-muted-foreground')}>
                {'skipped' in item ? 'ไม่ได้กรอก' : !item.done ? 'รอกรอก' : item.pass === true ? 'ครบ · ผ่าน' : item.pass === false ? 'ครบ · ไม่ผ่าน' : 'ครบแล้ว'}
              </span>
            </li>
          ))}
        </ol>
      </div>
    </aside>
  );
}

// PACLOBUTRAZOL ยังต้องกรอก Area Inj. 1-3 แม้ผลตัวอย่างจะมาจากตาราง Internal standard
function isPbzAreaFieldLabel(label: string) {
  const kind = calculatedAiFieldKind(label);
  return /^area\s*inj\.?\s*[1-3]$/i.test(label.trim()) || kind === 'areaAverage' || kind === 'areaRsd';
}

function aiFieldsForParameter(fields: ParameterValueField[]) {
  if (!fields.some((field) => calculatedAiFieldKind(field.label) === 'ai')) return fields;
  const byLabel = new Map(fields.map((field) => [field.label.trim().toLowerCase(), field]));
  const aiField = fields.find((field) => calculatedAiFieldKind(field.label) === 'ai');
  const generated = AI_FIELD_ORDER.map((label): ParameterValueField => (label === '%AI' ? aiField! : byLabel.get(label.toLowerCase())) ?? ({
    label,
    type: [STANDARD_NO_LABEL, CORRELATION_LABEL, CCS_RESULT_LABEL].includes(label) ? 'text' : 'float',
    unit: CONTROL_LABELS.has(label) ? undefined : label.includes('Sample') || label === '%AI' ? '%' : undefined,
  }));
  const known = new Set(AI_FIELD_ORDER.map((label) => label.toLowerCase()));
  return [...generated, ...fields.filter((field) => calculatedAiFieldKind(field.label) !== 'ai' && !known.has(field.label.trim().toLowerCase()))];
}

function labParametersForPetition(petition: Petition, params: ParameterItem[]): ParameterItem[] {
  return isResearchAndDevelopmentPetition(petition)
    ? params.filter((p) => p.scope === 'lab')
    : params;
}

function matchLabParametersForItem(
  petition: Petition,
  item: PetitionItem,
  params: ParameterItem[],
  itemGroupIds: string[] = [],
  densitySources: DensitySource[] = [],
): ParameterItem[] {
  const matched = matchParametersForItem(
    item,
    labParametersForPetition(petition, params),
    itemGroupIds,
    {
      forceLabTrack: isResearchAndDevelopmentPetition(petition),
      petitionCategory: getPetitionCategory(petition),
    },
  );
  // รายการที่ส่ง Lab อย่างเดียว → ยืมพารามิเตอร์ ถพ. จากรายการส่ง QC ที่เป็นตัวอย่าง/batch เดียวกัน
  const sibling = densitySourceItem(petition, item, densitySources)?.item;
  if (!sibling || isResearchAndDevelopmentPetition(petition)) return matched;
  const extra = matchParametersForItem(sibling, params, itemGroupIds, { petitionCategory: getPetitionCategory(petition) })
    .filter((p) => hasSpecificGravityParam([p]) && !matched.some((m) => m._id === p._id));
  return [...matched, ...extra];
}

function sameSampleKey(item: PetitionItem) {
  const batch = (item.batchNo ?? '').trim().toLowerCase();
  return batch ? batch + '|' + (item.commonName ?? item.sampleName ?? '').trim().toLowerCase() : '';
}

function sameDrugKey(item: PetitionItem) {
  return (item.commonName || item.sampleName || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

// รายการส่ง QC ที่ batch เดียวกันแต่ถูกแยกไปอยู่อีกคำร้อง พร้อมผล ถพ. ของคำร้องนั้น
type DensitySource = { item: PetitionItem; results: QCTestResult[]; external?: boolean };

// QC กรอกค่า ถพ. ไว้ที่รายการส่ง QC ส่วนรายการที่ส่ง Lab อย่างเดียวไม่มีผล QC ของตัวเอง
// หาในคำร้องเดียวกันก่อน ถ้าไม่มีจึงใช้คำร้องอื่นที่ batch เดียวกัน (เลือกอันที่มีผล ถพ. แล้ว)
function densitySourceItem(petition: Petition, item: PetitionItem, external: DensitySource[] = []): DensitySource | undefined {
  if (shouldSendItemToQc(item)) return undefined;
  const key = sameSampleKey(item);
  if (!key) return undefined;
  // ชุดตัวอย่างบน/ล่างที่ batch เดียวกัน (labelGroup) ใช้ค่า ถพ. ของชุดตัวเองก่อน
  const [local] = preferSameLabelGroup(item, (petition.items ?? []).filter((other) => other.seq !== item.seq && shouldSendItemToQc(other) && sameSampleKey(other) === key), (other) => other);
  if (local) return { item: local, results: [] };
  const candidates = preferSameLabelGroup(item, external.filter((source) => sameSampleKey(source.item) === key), (source) => source.item);
  return candidates.find((source) => source.results.length > 0) ?? candidates[0];
}

const name = (v?: string) => (v && !/^[-–—]?$/.test(v.trim()) ? v.trim() : '');
// shortcut: scans any ค่าถพ.* field when the shared SG parameter is not configured, replace with config once set.
function anySg(results: QCTestResult[], seq: number): string {
  for (const r of results) {
    if (r.itemSeq !== seq) continue;
    for (const row of [r.values ?? {}, ...(Array.isArray(r.entries) ? r.entries : [])] as Record<string, unknown>[]) {
      const k = Object.keys(row).find((key) => key.startsWith(SG_FIELD_LABEL) && row[key] != null && row[key] !== '');
      if (k) return String(row[k]);
    }
  }
  return '';
}

function withSiblingDensityResults(petition: Petition | null | undefined, results: QCTestResult[], params: ParameterItem[], densitySources: DensitySource[] = []): QCTestResult[] {
  if (!petition) return results;
  const sgIds = new Set(params.filter((p) => hasSpecificGravityParam([p])).map((p) => String(p._id)));
  const extra: QCTestResult[] = [];
  (petition.items ?? []).forEach((item) => {
    const source = densitySourceItem(petition, item, densitySources);
    if (!source) return;
    (source.external ? source.results : results).forEach((row) => {
      if (row.itemSeq !== source.item.seq || !sgIds.has(String(row.parameterId))) return;
      if (results.some((r) => r.itemSeq === item.seq && String(r.parameterId) === String(row.parameterId))) return;
      if (extra.some((r) => r.itemSeq === item.seq && String(r.parameterId) === String(row.parameterId))) return;
      extra.push({ ...row, petitionId: petition._id, itemSeq: item.seq });
    });
  });
  return [...results, ...extra];
}

const noteLabelFor = (mainLabel: string) => `${mainLabel}__note`;
// Provenance for an instrument-pulled value is stored as a sibling field (same
// QCResult map) so it persists with no schema change — mirrors noteLabelFor.
const sourceLabelFor = (mainLabel: string) => `${mainLabel}__source`;

// Parse the JSON provenance blob stored in a __source sibling field.
function parseProvenance(raw: unknown): ValueProvenance | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  try {
    const p = JSON.parse(raw);
    return p && typeof p === 'object' && p.source ? (p as ValueProvenance) : undefined;
  } catch {
    return undefined;
  }
}

function describeStandard(field: ParameterValueField): string {
  const op = field.standardOperator;
  const v1 = field.standardValue;
  const v2 = field.standardValue2;
  const unit = field.unit ? ` ${field.unit}` : '';
  switch (op) {
    case 'lt': return `< ${v1}${unit}`;
    case 'lte': return `≤ ${v1}${unit}`;
    case 'eq': return `= ${v1}${unit}`;
    case 'gte': return `≥ ${v1}${unit}`;
    case 'gt': return `> ${v1}${unit}`;
    case 'between': return `${v1} - ${v2}${unit}`;
    case 'tolerance': return `${v1} ± ${v2}%${unit}`;
    default: return '';
  }
}

function formatLabLabelToleranceRange(rv: ReturnType<typeof resolveLabelTolerance>, unit: string): string {
  return formatLabelToleranceRange(rv, unit);
}

/**
 * ช่องกรอกที่เก็บค่าที่กำลังพิมพ์ไว้ในตัวเอง แล้วค่อยส่งขึ้นหน้าเมื่อหยุดพิมพ์ (BUFFER_MS) หรือออกจากช่อง —
 * หน้ากรอกผลคำนวณใหม่ทั้งหน้าทุกครั้งที่ค่าเปลี่ยน (หลายร้อย ms บนเครื่องช้า) ถ้าส่งทุกตัวอักษร
 * การพิมพ์จะกระตุกและตัวเลขที่พิมพ์เร็วจะไม่ขึ้น
 */
const BUFFER_MS = 250;
function BufferedInput({ value, onCommit, readOnly, format, ...rest }: Omit<React.ComponentProps<typeof Input>, 'value' | 'onChange'> & { value: string; onCommit: (val: string) => void; format?: (val: string, done?: boolean) => string }) {
  const [draft, setDraft] = useState(value);
  const dirty = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const latest = useRef({ draft: value, onCommit });
  latest.current.onCommit = onCommit;
  // ค่าจาก server/ช่องอื่นเปลี่ยน → ใช้ค่านั้น เฉพาะตอนที่ไม่มีค่าที่พิมพ์ค้างอยู่
  useEffect(() => { if (!dirty.current) { setDraft(value); latest.current.draft = value; } }, [value]);
  const commit = () => {
    clearTimeout(timer.current);
    if (!dirty.current) return;
    dirty.current = false;
    latest.current.onCommit(latest.current.draft);
  };
  useEffect(() => () => commit(), []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Input
      {...rest}
      readOnly={readOnly}
      value={draft}
      onChange={(e) => {
        if (readOnly) return;
        dirty.current = true;
        const next = format ? format(e.target.value) : e.target.value;
        latest.current.draft = next;
        setDraft(next);
        clearTimeout(timer.current);
        timer.current = setTimeout(commit, BUFFER_MS);
      }}
      onBlur={(e) => {
        if (format && !readOnly) {
          const done = format(latest.current.draft, true);
          if (done !== latest.current.draft) { dirty.current = true; latest.current.draft = done; setDraft(done); }
        }
        commit(); rest.onBlur?.(e);
      }}
      onKeyDown={(e) => { if (e.key === 'Enter') commit(); rest.onKeyDown?.(e); }}
    />
  );
}

interface TestFieldProps {
  field: ParameterValueField;
  item: PetitionItem;
  itemGroupIds?: string[];
  value: unknown;
  noteValue: unknown;
  saveInfo?: FieldSaveInfo;
  noteSaveInfo?: FieldSaveInfo;
  onChange: (val: unknown) => void;
  onNoteChange: (val: unknown) => void;
  disabled?: boolean;
  readOnly?: boolean;
  conditionalPending?: boolean;
  resolvedStandardText?: string;
  // Instrument pull: present only when this field's label matches a configured
  // & enabled InstrumentSource. onPull receives the live reading.
  instrumentSource?: InstrumentSource;
  provenance?: ValueProvenance;
  onPull?: (reading: InstrumentReading) => void;
  outputResult?: ResolvedOutput | null;
  headerMeta?: ReactNode;
  timerStartBlockedReason?: string;
  valueClassName?: string;
}

function TestField({
  field,
  item,
  itemGroupIds = [],
  value,
  noteValue,
  saveInfo,
  noteSaveInfo,
  onChange,
  onNoteChange,
  disabled = false,
  readOnly = false,
  conditionalPending,
  resolvedStandardText,
  instrumentSource,
  provenance,
  onPull,
  outputResult,
  headerMeta,
  timerStartBlockedReason,
  valueClassName,
}: TestFieldProps) {
  const strVal = value == null ? '' : String(value);
  const strNote = noteValue == null ? '' : String(noteValue);
  const requireNoteOn = field.requireNoteOn ?? [];
  const showNote = field.type === 'enum' && requireNoteOn.includes(strVal);
  const isAbnormal = outputResult ? outputResult.kind === 'abnormal' : isFieldAbnormal(field, value);
  const customText = optionOutputText(field, value);
  const effectivelyDisabled = disabled || readOnly;

  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-h-10">
        <label className="text-sm font-medium text-foreground">
          {field.label === '% Sample %RSD' ? '%RSD of sample' : field.label}
          {field.unit && <span className="text-muted-foreground font-normal ml-1">({field.unit})</span>}
          {field.required && !readOnly && <span className="text-red-500 ml-1">*</span>}
        </label>
        {headerMeta}
        {isAbnormal && (
          <span
            className="inline-flex items-center"
            title={
              field.type === 'enum'
                ? `ค่าผิดปกติ — คาดหวัง: ${enumNormalValues(field).join(', ')}`
                : outputResult
                  ? 'ค่าผิดปกติ — ไม่เข้าเกณฑ์ที่กำหนด'
                  : `ค่าผิดปกติ — คาดหวัง: ${describeStandard(field)}`
            }
          >
            <AlertTriangle className="h-3.5 w-3.5 text-red-500" />
          </span>
        )}
        {!readOnly && saveInfo?.state === 'saving' && (
          <Loader2 className="h-3 w-3 animate-spin text-muted-foreground" />
        )}
        {!readOnly && saveInfo?.state === 'saved' && (
          <CheckCircle2 className="h-3 w-3 text-green-500" />
        )}
        {!readOnly && saveInfo?.state === 'error' && (
          <AlertCircle className="h-3 w-3 text-red-400" />
        )}
      </div>
      <p className="text-xs text-muted-foreground h-4 leading-4 truncate" title={saveInfo?.state === 'saved' && saveInfo.savedBy ? `กรอกโดย ${saveInfo.savedBy} เมื่อ ${formatTime(saveInfo.savedAt)}` : undefined}>
        {saveInfo?.state === 'saved' && saveInfo.savedBy
          ? `กรอกโดย ${saveInfo.savedBy} เมื่อ ${formatTime(saveInfo.savedAt)}`
          : '\u00A0'}
      </p>

      {field.type === 'timer' ? (
        <TimerField field={field} value={value} onChange={onChange} disabled={effectivelyDisabled} startBlockedReason={timerStartBlockedReason} />
      ) : field.type === 'enum' ? (
        <Select
          value={strVal || '__none__'}
          onValueChange={(v) => !readOnly && onChange(v === '__none__' ? '' : v)}
          disabled={effectivelyDisabled}
        >
          <SelectTrigger
            className={cn(
              'h-8 text-sm bg-background border-input/80 shadow-sm',
              isAbnormal && 'border-red-400 ring-1 ring-red-200',
              readOnly && 'bg-muted cursor-default',
              valueClassName,
            )}
          >
            <SelectValue placeholder="เลือกค่า..." />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__none__">— เลือก —</SelectItem>
            {(() => {
              const visible = visibleEnumOptions(field, item, itemGroupIds);
              const savedOutOfScope = strVal && !visible.includes(strVal);
              return (
                <>
                  {visible.map((opt) => (
                    <SelectItem key={opt} value={opt}>{opt}</SelectItem>
                  ))}
                  {savedOutOfScope && (
                    <SelectItem key="__saved__" value={strVal} disabled>
                      {strVal} (นอกเงื่อนไข — ค่าเดิม)
                    </SelectItem>
                  )}
                </>
              );
            })()}
          </SelectContent>
        </Select>
      ) : field.type === 'photo' ? (
        <div className="text-xs text-muted-foreground italic py-1">แนบรูปภาพ (ยังไม่รองรับในเวอร์ชันนี้)</div>
      ) : (
        <div className="flex items-center gap-2">
          <BufferedInput
            type={field.type === 'number' || field.type === 'float' ? 'number' : 'text'}
            step={field.type === 'float' ? 'any' : undefined}
            format={field.label.split('::')[0] === CORRELATION_LABEL ? formatCorrelationInput : undefined}
            inputMode={field.label.split('::')[0] === CORRELATION_LABEL ? 'decimal' : undefined}
            value={strVal}
            onCommit={(val) => !readOnly && onChange(val)}
            readOnly={readOnly}
            // เลื่อนเมาส์ (wheel) ห้ามเปลี่ยนค่าตัวเลข — พิมพ์อย่างเดียว: blur ทิ้งโฟกัสตอน scroll
            onWheel={(e) => {
              if (field.type === 'number' || field.type === 'float') {
                (e.currentTarget as HTMLInputElement).blur();
              }
            }}
            disabled={effectivelyDisabled}
            className={cn(
              'h-8 text-sm',
              isAbnormal && 'border-red-400 ring-1 ring-red-200',
              readOnly && 'bg-muted cursor-default',
              valueClassName,
            )}
            placeholder={
              field.standardOperator
                ? `มาตรฐาน: ${describeStandard(field)}`
                : field.standardValue != null
                  ? `มาตรฐาน: ${field.standardValue}`
                  : undefined
            }
          />
          {instrumentSource && onPull && !readOnly && (
            <InstrumentFetchButton
              paramKey={instrumentSource.key}
              instrumentName={instrumentSource.instrumentName}
              onPulled={onPull}
              disabled={effectivelyDisabled}
            />
          )}
        </div>
      )}

      {customText && (
        <p className="text-[11px] text-muted-foreground">ℹ️ {customText}</p>
      )}

      {/^%?\s*sample\s*[1-3]\b/i.test(field.label) && strVal.trim() !== '' && Number(strVal) === 0 && (
        <p role="alert" className="text-[11px] text-amber-700 dark:text-amber-300">ค่า 0 ไม่นำมาคำนวณ — ถือว่ายังกรอกไม่ครบ</p>
      )}

      {outputResult && outputResult.text && (
        <p className={cn('text-[11px]', outputResult.kind === 'abnormal' ? 'text-destructive' : 'text-emerald-700 dark:text-emerald-300')}>
          ผลลัพธ์: {outputResult.text}
        </p>
      )}

      {/* Provenance badge: shows where an instrument-pulled value came from. */}
      {provenance && (
        <p className="text-[11px] text-indigo-600">
          {provenance.source === 'instrument-edited' ? '✎ แก้ด้วยมือ' : '📡 จากเครื่อง'}
          {provenance.instrument ? ` • ${provenance.instrument}` : ''}
          {provenance.fetchedAt
            ? ` • ${new Date(provenance.fetchedAt).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })}`
            : ''}
          {provenance.source === 'instrument-edited' && provenance.rawValue != null
            ? ` (เครื่อง: ${provenance.rawValue})`
            : ''}
        </p>
      )}

      {/* Live resolved-criterion line for conditionalMode fields */}
      {conditionalPending ? (
        <p className="text-[11px] text-amber-600">ยังกำหนดเกณฑ์ไม่ได้ — รอกรอกช่องเงื่อนไข</p>
      ) : resolvedStandardText ? (
        <p className="text-[11px] text-emerald-600">เกณฑ์: {resolvedStandardText}</p>
      ) : null}

      {showNote && !readOnly && (
        <div className="mt-2 rounded-md border border-amber-500/30 bg-amber-500/10 p-2 space-y-1">
          <div className="flex items-center gap-2">
            <label className="text-xs font-medium text-amber-800">
              คำอธิบาย / หมายเหตุ <span className="text-red-500">*</span>
            </label>
            {noteSaveInfo?.state === 'saving' && (
              <Loader2 className="h-3 w-3 animate-spin text-muted-foreground" />
            )}
            {noteSaveInfo?.state === 'saved' && (
              <CheckCircle2 className="h-3 w-3 text-green-500" />
            )}
            {noteSaveInfo?.state === 'error' && (
              <AlertCircle className="h-3 w-3 text-red-400" />
            )}
          </div>
          <textarea
            value={strNote}
            onChange={(e) => onNoteChange(e.target.value)}
            disabled={effectivelyDisabled}
            placeholder={`อธิบายเพิ่มเติมเมื่อเลือก "${strVal}"`}
            className="w-full text-sm rounded border border-amber-500/40 bg-background px-2 py-1 min-h-[60px] text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-amber-400 disabled:bg-muted disabled:cursor-not-allowed"
          />
          {noteSaveInfo?.state === 'saved' && noteSaveInfo.savedBy && (
            <p className="text-xs text-amber-700 dark:text-amber-300">
              กรอกโดย {noteSaveInfo.savedBy} เมื่อ {formatTime(noteSaveInfo.savedAt)}
            </p>
          )}
        </div>
      )}

      {!readOnly && saveInfo?.state === 'error' && (
        <p className="text-xs text-red-400">บันทึกไม่สำเร็จ</p>
      )}
    </div>
  );
}

export default function LabTestingDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const confirm = useConfirm();
  const flashClass = useArrivalFlash();

  const { data: fetchedPetition, loading: petitionLoading, error: petitionError, refresh: refreshPetition } = usePetition(id);
  const [requestedPetition, setRequestedPetition] = useState<Petition | null>(null);
  const routedPetition = (location.state as { petition?: Petition } | null)?.petition;
  // เปิดจากการ์ด/แถบสลับไปของใบนำส่งไหน (เช่น L154/69) ให้แสดงใบนั้น
  const routedLabLabel = new URLSearchParams(location.search).get('slip')
    || (location.state as { labLabel?: string } | null)?.labLabel;
  // การ์ดที่แยกตามกลุ่มหมายเหตุ (เลข L ร่วมกัน) ส่ง group key มาด้วย
  const routedLabGroup = (location.state as { labGroup?: string } | null)?.labGroup;
  const currentPetition = fetchedPetition ?? (routedPetition?._id === id ? routedPetition : null);
  const petition = requestedPetition && requestedPetition._id === currentPetition?._id
    && Date.parse(requestedPetition.updatedAt) >= Date.parse(currentPetition.updatedAt)
    ? requestedPetition : currentPetition;
  const [additionalSampleOpen, setAdditionalSampleOpen] = useState(false);
  const [calculationVariant, setCalculationVariant] = useState<LabCalculationVariant | null>(null);
  const [chemReportOpen, setChemReportOpen] = useState(false);
  const [activeItemSeq, setActiveItemSeq] = useState<number | null>(null);
  // ช่องที่กำลังกรอก — ให้สรุปผลรู้ว่ากำลังกรอกค่าที่ 3 อยู่
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  // มือถือ: ลำดับ Sample ที่แสดงในใบคำนวณของแต่ละรายการ (ค่าที่กรอกยังอยู่ใน values เดิม)
  const [calcSampleIndex, setCalcSampleIndex] = useState<Record<number, number>>({});
  const pendingSample = pendingAdditionalSample(petition, 'lab');
  const roundsKey = JSON.stringify(petition?.additionalSampleRequests ?? []);
  const roundRequests = useMemo(() => JSON.parse(roundsKey) as AdditionalSampleRequest[], [roundsKey]);
  const resultsKey = id + ':' + roundsKey;
  const [loadedResultsKey, setLoadedResultsKey] = useState('');
  const resultLoad = useRef(0);
  const currentPetitionPhase = petition?.currentPhase ?? 1;
  const [selectedRoundPhases, setSelectedRoundPhases] = useState<Record<string, PetitionPhase>>({});
  const petitionCategory = getPetitionCategory(petition);
  const { data: worklistData } = usePetitionList({
    status: 'pendingReview,inProgress',
    limit: 20,
  });

  const [allParameters, setAllParameters] = useState<ParameterItem[]>([]);
  const [densitySources, setDensitySources] = useState<DensitySource[]>([]);
  // parameter trigger รอบตรวจซ้ำทุกฝั่ง — ตัวอบอาจเป็น QC ที่ไม่ได้แชร์ให้ Lab แต่ Lab ต้องตรวจ %AI ซ้ำ
  const [phaseTriggerParameters, setPhaseTriggerParameters] = useState<ParameterItem[]>([]);
  // Instrument sources (config) → lookup by key for the "ดึงค่า" pull button.
  // Loaded once via useEffect, mirroring the getParameters pattern below.
  const [instrumentSources, setInstrumentSources] = useState<InstrumentSource[]>([]);
  const sourceFor = useCallback(
    (fieldLabel: string): InstrumentSource | undefined =>
      instrumentSources.find((s) => s.enabled !== false && s.key === fieldLabel),
    [instrumentSources],
  );
  const groupMembership = useItemGroupMembership();
  const resultGroupKey = (petition: Petition, item: PetitionItem) => {
    const groups = buildSubstanceGroups(petition, new Map(), { labOnly: true }).filter((group) => group.items.some((candidate) => candidate.seq === item.seq));
    const mine = assignmentGroupKeysForUser(petition, user);
    const own = mine.find((key) => groups.some((group) => assignmentKeyCovers(key, group.groupKey)));
    if (own || !isFullAccess) return own;
    // หัวหน้า: มอบหมายรายสารแล้ว server รับเฉพาะ groupKey ที่มี $$index — ส่งกลุ่มรวมจะโดน 403 บันทึกไม่ได้
    return (petition.substanceAssignments ?? []).find((e) => groups.some((group) => assignmentKeyCovers(e.groupKey, group.groupKey)))?.groupKey ?? groups[0]?.groupKey;
  };
  const idsFor = (it: Parameters<typeof itemGroupKey>[0]) =>
    groupMembership.get(itemGroupKey(it)) ?? [];
  const [paramsLoaded, setParamsLoaded] = useState(false);
  const [paramsLoadError, setParamsLoadError] = useState(false);
  const [savedResults, setSavedResults] = useState<QCTestResult[]>([]);
  const [values, setValues] = useState<Record<string, Record<string, unknown>>>({});
  const [valuesPhase2, setValuesPhase2] = useState<Record<string, Record<string, unknown>>>({});
  // Local mirror of QCTestResult.entries for multiEntry params, keyed by resultKey.
  const [entriesByKey, setEntriesByKey] = useState<Record<string, Record<string, unknown>[]>>({});
  // How many entry cards to show per multiEntry resultKey (user-driven via "เพิ่มรายการ").
  // Effective count = max(this, savedEntries.length, 1) — never hides saved data, always ≥1 empty form.
  const [entryRowCounts, setEntryRowCounts] = useState<Record<string, number>>({});
  const [saveStates, setSaveStates] = useState<Record<string, Record<string, FieldSaveInfo>>>({});
  const [saveStatesPhase2, setSaveStatesPhase2] = useState<Record<string, Record<string, FieldSaveInfo>>>({});
  const [submitting, setSubmitting] = useState(false);
  const [wasReturned, setWasReturned] = useState(false);
  const [redoExplanation, setRedoExplanation] = useState('');
  const [reasonDialog, setReasonDialog] = useState<'edit' | 'clear' | null>(null);
  const [selectedPhase, setSelectedPhase] = useState<PetitionPhase>(1);
  const autosaves = useMemo(createResultAutosaveQueue, [id]);
  // ช่องที่ผู้ใช้กำลังพิมพ์/ยังบันทึกไม่เสร็จ — ตอนโหลดผลจาก server ใหม่ (poll 30 วิ / กลับมาที่หน้าจอ)
  // ต้องไม่เอาค่าเก่าจาก server มาทับ ไม่งั้นตัวเลขที่พิมพ์จะหาย/เด้งกลับ
  const unsavedEdits = useRef(new Map<string, number>());
  // %AI ที่บันทึกอัตโนมัติแล้ว (key ช่อง → ค่า) กันบันทึกซ้ำทุก render
  const autoSavedAi = useRef(new Map<string, string>());
  useEffect(() => () => { void autosaves.flush().catch(() => {}); }, [autosaves]);

  // Load all parameters, filter for Lab scope + shared QC params
  useEffect(() => {
    api.getParameters()
      .then((all) => {
        setControlRangesFromParameters(all);
        const labParams = all.filter(
          (p) => p.name?.trim() !== CONTROL_RANGE_PARAMETER_NAME && (p.scope === 'lab' || (p.scope === 'qc' && p.shareWithLab === true)),
        );
        setAllParameters(labParams);
        setPhaseTriggerParameters(all.filter((p) => p.hasPhases));
      })
      .catch(() => setParamsLoadError(true))
      .finally(() => setParamsLoaded(true));
  }, []);

  // Load instrument sources once (for the live-pull button).
  // ขวด standard ที่กำลังใช้งานอยู่ — ช่อง "เลขที่ Standard" ต้องเลือกจากรายการนี้ของสารนั้น
  const [standardsInUse, setStandardsInUse] = useState<StandardInUseItem[]>([]);
  useEffect(() => {
    api.getStandardsInUse()
      .then((res) => setStandardsInUse(res?.items ?? []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    api.getInstrumentSources()
      .then((rows) => setInstrumentSources(rows ?? []))
      .catch(() => {});
  }, []);

  // Auto-advance status pendingReview → inProgress when Lab enters the first value
  const advancedRef = useRef(false);
  const advanceToInProgress = useCallback(() => {
    if (!petition || advancedRef.current) return;
    if (petition.status !== 'pendingReview') return;
    advancedRef.current = true;
    api.patch(`/petitions/${petition._id}`, {
      status: 'inProgress',
      actor: user?.name ?? 'system',
    }).catch(() => {
      advancedRef.current = false;
    });
  }, [petition, user]);

  // Default the visible phase tab to the petition's current phase
  useEffect(() => {
    setSelectedPhase(currentPetitionPhase);
  }, [id, currentPetitionPhase]);

  // Detect if this petition was previously sent back from QC Approval
  useEffect(() => {
    if (!petition?._id) {
      setWasReturned(false);
      return;
    }
    let alive = true;
    api.getReturnedFlags([petition._id])
      .then((map) => { if (alive) setWasReturned(!!map[petition._id]); })
      .catch(() => { if (alive) setWasReturned(false); });
    return () => { alive = false; };
  }, [petition?._id]);

  const loadResults = useCallback((petitionId: string) => {
    const load = ++resultLoad.current;
    return api.getQCResults(petitionId).then((allResults) => {
      if (load !== resultLoad.current) return;
      const results = withSiblingDensityResults(petition, currentSampleResults({ additionalSampleRequests: roundRequests }, allResults, allParameters), allParameters, densitySources);
      setSavedResults(results);
      const v: Record<string, Record<string, unknown>> = {};
      const v2: Record<string, Record<string, unknown>> = {};
      const en: Record<string, Record<string, unknown>[]> = {};
      const s: Record<string, Record<string, FieldSaveInfo>> = {};
      const s2: Record<string, Record<string, FieldSaveInfo>> = {};
      results.forEach((r) => {
        const k = resultKey(r.itemSeq, r.parameterId);
        v[k] = { ...(r.values as Record<string, unknown>) };
        v2[k] = { ...((r.valuesPhase2 ?? {}) as Record<string, unknown>) };
        if (Array.isArray(r.entries)) {
          en[k] = (r.entries as Record<string, unknown>[]).map((e) => ({ ...(e ?? {}) }));
        }
        s[k] = {};
        s2[k] = {};
        const stamp: FieldSaveInfo = {
          state: 'saved',
          savedAt: r.updatedAt ? new Date(r.updatedAt) : undefined,
          savedBy: r.updatedBy?.name || r.enteredBy?.name,
        };
        // ติดป้าย "กรอกโดย" เฉพาะช่องที่มีค่าจริง ช่องว่างไม่ต้องขึ้นชื่อ
        const hasValue = (val: unknown) => val !== null && val !== undefined && String(val).trim() !== '';
        Object.entries(r.values as Record<string, unknown>).forEach(([label, val]) => { if (hasValue(val)) s[k][label] = stamp; });
        Object.entries((r.valuesPhase2 ?? {}) as Record<string, unknown>).forEach(([label, val]) => { if (hasValue(val)) s2[k][label] = stamp; });
      });
      const keepUnsaved = (phase: PetitionPhase, fresh: Record<string, Record<string, unknown>>) =>
        (prev: Record<string, Record<string, unknown>>) => {
          const next = { ...fresh };
          unsavedEdits.current.forEach((_, editKey) => {
            const [k, label, p] = editKey.split('\u0000');
            if (p !== String(phase) || !prev[k] || !(label in prev[k])) return;
            next[k] = { ...(next[k] ?? {}), [label]: prev[k][label] };
          });
          return next;
        };
      setValues(keepUnsaved(1, v));
      setValuesPhase2(keepUnsaved(2, v2));
      setEntriesByKey(en);
      setSaveStates(s);
      setSaveStatesPhase2(s2);
      setLoadedResultsKey(resultsKey);
    }).catch(() => {});
  }, [roundRequests, allParameters, resultsKey, petition, densitySources]);

  // รายการส่ง Lab อย่างเดียวที่ไม่มีรายการส่ง QC ในคำร้องนี้ → หาคำร้องอื่นที่ batch เดียวกัน
  // เพื่อใช้ค่า ถพ. ที่ QC กรอกไว้ (ไม่งั้น %AI จะคำนวณด้วย ถพ. = 1.00)
  const densityLookupKey = useMemo(() => {
    if (!petition || isResearchAndDevelopmentPetition(petition)) return '';
    const batches = (petition.items ?? [])
      .filter((item) => !shouldSendItemToQc(item) && sameSampleKey(item) && !densitySourceItem(petition, item))
      .map((item) => (item.batchNo ?? '').trim());
    return [...new Set(batches)].sort().join('\n');
  }, [petition]);
  const petitionId = petition?._id;
  useEffect(() => {
    if (!petitionId || !densityLookupKey || !allParameters.length) {
      setDensitySources((prev) => (prev.length ? [] : prev));
      return;
    }
    let alive = true;
    const sgIds = allParameters.filter((p) => hasSpecificGravityParam([p])).map((p) => String(p._id));
    void (async () => {
      const petitions = (await Promise.all(densityLookupKey.split('\n').map((batch) => api.getPetitionsByBatch(batch, petitionId))))
        .flat()
        .filter((other, index, list) => other._id !== petitionId && list.findIndex((p) => p._id === other._id) === index);
      const ids = petitions.map((other) => other._id);
      const results = ids.length && sgIds.length ? await api.getQCResultsByPetitions(ids, sgIds).catch(() => []) : [];
      const sources: DensitySource[] = petitions.flatMap((other) => (other.items ?? [])
        .filter((item) => shouldSendItemToQc(item))
        .map((item) => ({
          item,
          external: true,
          results: results.filter((row) => row.petitionId === other._id && row.itemSeq === item.seq),
        })));
      if (alive) setDensitySources(sources);
    })().catch(() => { if (alive) setDensitySources([]); });
    return () => { alive = false; };
  }, [petitionId, densityLookupKey, allParameters]);

  useEffect(() => {
    if (!id || !allParameters.length) return;
    void loadResults(id);
    return () => { resultLoad.current += 1; };
  }, [id, loadResults, allParameters.length]);

  // ค่า ถพ. ใช้ร่วมกันทุกสาร รายการย่อย และ phase ของตัวอย่างในรอบเดียวกัน
  const manualSgValue = (item: PetitionItem, param: ParameterItem) =>
    values[resultKey(item.seq, param._id!)]?.[SG_FIELD_LABEL] ??
    savedResults.find((row) => row.itemSeq === item.seq && row.parameterId === param._id)?.values?.[SG_FIELD_LABEL];
  const manualSgDensity = (item: PetitionItem, param: ParameterItem) =>
    findAiDensity([{ [SG_FIELD_LABEL]: manualSgValue(item, param) }]);
  const isManualSgPending = (targetPetition: Petition, item: PetitionItem, matched: ParameterItem[]) => {
    const param = manualSgParameter(targetPetition, item, matched, densitySources);
    return !!param && manualSgDensity(item, param) == null;
  };
  const isItemDensityPending = (targetPetition: Petition, item: PetitionItem) => {
      if (isResearchAndDevelopmentPetition(targetPetition)) return false;
      const matched = matchLabParametersForItem(targetPetition, item, allParameters, idsFor(item), densitySources);
      const manualParam = manualSgParameter(targetPetition, item, matched, densitySources);
      if (manualParam) return manualSgDensity(item, manualParam) == null;
      // ตัวอย่างที่ไม่มีพารามิเตอร์ ถพ. → Lab กรอกได้ทันที โดยใช้ ถพ. = 1.00
      // ยกเว้นยาน้ำ: ต้องใช้ค่า ถพ. จริงเสมอ ห้ามใช้ค่า default
      // ยาที่ไม่มีค่า ถพ. (เช่นชื่อมีคำว่า SAND หรือสูตร ANILOFOS+2,4-D BE) ใช้ ถพ. default ได้เสมอ
      if (isForcedWwReportingItem(item)) return false;
      if (!hasSpecificGravityParam(matched) && !isWaterFormulationItem(item)) return false;
      // %AI คำนวณจากค่า ถพ. → ถ้ายังไม่มีค่า ถพ. ที่บันทึกไว้ของรายการนี้ ห้ามกรอกผล
      const needsAiDensity = matched.some((param) => param.scope === 'lab' &&
        param.valueFields?.some((field) => calculatedAiFieldKind(field.label) === 'ai'));
      const densitySource = densitySourceItem(targetPetition, item, densitySources);
      const densityResults = densitySource?.external ? densitySource.results : savedResults;
      const densityItemSeq = densitySource?.item.seq ?? item.seq;
      if (needsAiDensity) {
        const records = densityResults
          .filter((row) => row.itemSeq === densityItemSeq)
          .flatMap((row) => [row.values ?? {}, ...((row.entries ?? []) as Record<string, unknown>[])]);
        if (findAiDensity(records) == null) return true;
      }
      const sgParam = matched.find(
        (param) => param.scope === 'qc' && param.shareWithLab &&
          param.valueFields?.some((field) => field.label === SG_FIELD_LABEL),
      );
      if (!sgParam) return false;
      const result = densityResults.find((row) => row.itemSeq === densityItemSeq && row.parameterId === sgParam._id);
      return !getEntryValues(result ?? {}, sgParam).some((entry) => {
        const value = Number(readSpecificGravityEntryValue(entry));
        return Number.isFinite(value) && value > 0;
      });
    };
  const pendingDensity = !!petition && (petition.items ?? [])
    .filter((item) => shouldSendItemToLab(item) && !isItemLabelPending(petition, item, 'lab'))
    .some((item) => isItemDensityPending(petition, item));

  const handleFieldChange = useCallback(
    (
      petition: Petition,
      item: PetitionItem,
      param: ParameterItem,
      fieldLabel: string,
      newVal: unknown,
      phase: PetitionPhase = 1,
      options: { autoFilled?: boolean } = {},
    ) => {
      if (pendingAdditionalSample(petition, 'lab') || additionalSampleOpen || submitting) return;
      if (phase === 2 && ((sampleRoundFor(petition, 'lab', item.seq) ?? petition).currentPhase ?? 1) === 1) return;

      advanceToInProgress();

      const setValuesFn = phase === 2 ? setValuesPhase2 : setValues;
      const setStatesFn = phase === 2 ? setSaveStatesPhase2 : setSaveStates;
      const drugKey = sameDrugKey(item);
      // ตัวอย่างที่บันทึกผลแล้วและไม่อยู่ในรอบ "แก้ไข" server จะปฏิเสธ (409) → ห้ามกระจายค่าไป ไม่งั้นปุ่มบันทึกล้มตลอด
      const seqIn = (seqs: (number | string)[] | undefined, seq: number | string) => !!seqs?.map(Number).includes(Number(seq));
      const labLocked = (candidate: PetitionItem) => {
        const session = petition.labEditSession;
        if (session && (!session.itemSeqs?.length || seqIn(session.itemSeqs, candidate.seq))) return false;
        return !!(petition.labApprovedAt || petition.labCompletedAt
          || (petition.labCompletedSlips ?? []).some((slip) => seqIn(slip.itemSeqs, candidate.seq)));
      };
      const sameDrugItems = (petition.items ?? []).filter((candidate) =>
        drugKey !== ''
        && sameDrugKey(candidate) === drugKey
        && !labLocked(candidate)
        && (isResearchAndDevelopmentPetition(petition) || shouldSendItemToLab(candidate))
        && !isItemLabelPending(petition, candidate, 'lab')
        && matchLabParametersForItem(petition, candidate, allParameters, groupMembership.get(itemGroupKey(candidate)) ?? [], densitySources)
          .some((candidateParam) => candidateParam._id === param._id),
      );
      // กรอกจากตัวอย่างไหนก็ได้ แล้วเติมเฉพาะตัวอย่างยาชื่อเดียวกันที่ยังว่าง
      // เมื่อมีค่าแล้ว การแก้ไขต้องเป็นอิสระรายตัวอย่าง
      const currentValues = phase === 2 ? valuesPhase2 : values;
      const isBlank = (v: unknown) => v == null || String(v).trim() === '';
      // ค่าก่อนแก้ของก้อนต้นทาง: ก้อนอื่นที่ยังเท่าค่านี้ = ได้ค่าไปจากก้อนนี้ (BufferedInput commit ระหว่างพิมพ์) → ตามค่าล่าสุดให้ทศนิยมครบ
      const previous = currentValues[resultKey(item.seq, param._id!)]?.[fieldLabel];
      // ค่าที่หน้าเว็บเติมให้เอง (autoFilled) ไม่กระจายไปตัวอย่างอื่น — แต่ละก้อนเติมเอง และไม่ให้ทับช่องที่ผู้ใช้กดล้างค่าไว้
      const targets = fieldLabel !== SG_FIELD_LABEL && isSharedDailyAiField(fieldLabel) && !options.autoFilled
        ? sameDrugItems.filter((candidate) => {
            if (candidate.seq === item.seq) return false;
            const existing = currentValues[resultKey(candidate.seq, param._id!)]?.[fieldLabel];
            return isBlank(existing) || (!isBlank(newVal) && !isBlank(previous) && String(existing).trim() === String(previous).trim());
          })
        : [];
      const writes = [item, ...targets].map((target) => ({ item: target, key: resultKey(target.seq, param._id!) }));

      const editVersions = writes.map((write) => {
        const editKey = [write.key, fieldLabel, phase].join('\u0000');
        const version = (unsavedEdits.current.get(editKey) ?? 0) + 1;
        unsavedEdits.current.set(editKey, version);
        return { editKey, version };
      });

      setValuesFn((prev) => Object.fromEntries([
        ...Object.entries(prev),
        ...writes.map((write) => [write.key, { ...(prev[write.key] ?? {}), [fieldLabel]: newVal }]),
      ]));

      setStatesFn((prev) => Object.fromEntries([
        ...Object.entries(prev),
        ...writes.map((write) => [write.key, { ...(prev[write.key] ?? {}), [fieldLabel]: { state: 'saving' } }]),
      ]));

      writes.forEach((write, writeIndex) => autosaves.schedule(`${write.key}__${fieldLabel}__p${phase}`, async () => {
        try {
          await api.saveQCResult({
            petitionId: petition._id!,
            petitionNo: petition.petitionNo,
            itemSeq: write.item.seq,
            sampleRoundId: sampleRoundIdFor(petition, 'lab', write.item.seq),
            groupKey: resultGroupKey(petition, write.item),
            sampleId: write.item.sampleId,
            sampleName: write.item.sampleName,
            parameterId: param._id!,
            parameterName: param.name,
            fieldLabel,
            value: newVal,
            enteredBy: {
              name: user?.name ?? 'Unknown',
              email: user?.email ?? '',
            },
            phase,
            ...(options.autoFilled ? { autoFilled: true } : {}),
          });
          const { editKey, version } = editVersions[writeIndex];
          if (unsavedEdits.current.get(editKey) === version) unsavedEdits.current.delete(editKey);
          const now = new Date();
          setStatesFn((prev) => ({
            ...prev,
            [write.key]: {
              ...(prev[write.key] ?? {}),
              [fieldLabel]: {
                state: 'saved',
                savedAt: now,
                savedBy: user?.name ?? 'Unknown',
              },
            },
          }));
        } catch (error) {
          setStatesFn((prev) => ({
            ...prev,
            [write.key]: { ...(prev[write.key] ?? {}), [fieldLabel]: { state: 'error' } },
          }));
          throw error;
        }
      }, write.key));
    },
    [user, advanceToInProgress, autosaves, additionalSampleOpen, submitting, allParameters, densitySources, groupMembership, values, valuesPhase2],
  );

  // multiEntry write: field write into entry `entryIndex` of a multiEntry param.
  // Optimistically mirrors entriesByKey and persists via saveQCResult({ entryIndex }).
  const handleEntryFieldChange = useCallback(
    (
      petition: Petition,
      item: PetitionItem,
      param: ParameterItem,
      entryIndex: number,
      fieldLabel: string,
      newVal: unknown,
    ) => {
      if (pendingAdditionalSample(petition, 'lab') || additionalSampleOpen || submitting) return;
      const k = resultKey(item.seq, param._id!);
      advanceToInProgress();

      setEntriesByKey((prev) => {
        const list = (prev[k] ?? []).map((e) => ({ ...(e ?? {}) }));
        while (list.length <= entryIndex) list.push({});
        list[entryIndex] = { ...list[entryIndex], [fieldLabel]: newVal };
        return { ...prev, [k]: list };
      });

      const debounceKey = `${k}__entry${entryIndex}__${fieldLabel}`;
      autosaves.schedule(debounceKey, async () => {
        try {
          await api.saveQCResult({
            petitionId: petition._id!,
            petitionNo: petition.petitionNo,
            itemSeq: item.seq,
            sampleRoundId: sampleRoundIdFor(petition, 'lab', item.seq),
            groupKey: resultGroupKey(petition, item),
            sampleId: item.sampleId,
            sampleName: item.sampleName,
            parameterId: param._id!,
            parameterName: param.name,
            fieldLabel,
            value: newVal,
            entryIndex,
            enteredBy: { name: user?.name ?? 'Unknown', email: user?.email ?? '' },
          });
          if (id) await loadResults(id);
        } catch (error) {
          toast.error('บันทึกค่าไม่สำเร็จ');
          throw error;
        }
      }, k);
    },
    [user, advanceToInProgress, id, loadResults, autosaves, additionalSampleOpen, submitting],
  );

  // multiEntry remove: trim entry `entryIndex` then persist the whole array.
  const handleRemoveEntry = useCallback(
    async (
      petition: Petition,
      item: PetitionItem,
      param: ParameterItem,
      entryIndex: number,
    ) => {
      if (pendingAdditionalSample(petition, 'lab') || additionalSampleOpen || submitting) return;
      const k = resultKey(item.seq, param._id!);
      const current = getEntryValues({ entries: entriesByKey[k] }, param);
      const trimmed = current.filter((_, i) => i !== entryIndex);
      setEntriesByKey((prev) => ({ ...prev, [k]: trimmed.map((e) => ({ ...(e ?? {}) })) }));
      try {
        await autosaves.run(k, async () => {
          await api.saveQCEntries({
            petitionId: petition._id!,
            petitionNo: petition.petitionNo,
            itemSeq: item.seq,
            sampleRoundId: sampleRoundIdFor(petition, 'lab', item.seq),
            groupKey: resultGroupKey(petition, item),
            sampleId: item.sampleId,
            sampleName: item.sampleName,
            parameterId: param._id!,
            parameterName: param.name,
            entries: trimmed,
            enteredBy: { name: user?.name ?? 'Unknown', email: user?.email ?? '' },
          });
        });
        if (id) await loadResults(id);
      } catch {
        toast.error('ลบรายการไม่สำเร็จ');
      }
    },
    [user, entriesByKey, id, loadResults, autosaves, additionalSampleOpen, submitting],
  );

  if (petitionLoading && !petition) {
    return (
      <AppLayout>
        <div className="flex items-center justify-center h-64">
          <Loader2 className="h-6 w-6 animate-spin text-primary" />
        </div>
      </AppLayout>
    );
  }

  if (petitionError || !petition) {
    return (
      <AppLayout>
        <div className="text-center text-muted-foreground">
          {petitionError || 'ไม่พบข้อมูลคำร้อง'}
        </div>
      </AppLayout>
    );
  }

  // Keep routed Lab items visible even when their parameters are missing.
  // Hide samples whose Lab label has not been scanned in yet (partial receipt).
  const routedLabBatchItems = isResearchAndDevelopmentPetition(petition)
    ? (petition.items ?? [])
    : (petition.items ?? []).filter((it) => shouldSendItemToLab(it));
  const allLabBatchItems = routedLabBatchItems.filter((it) => !isItemLabelPending(petition, it, 'lab'));
  // มีป้าย Lab ที่ยังไม่สแกนรับ → ยังปิดผลทั้งคำร้องไม่ได้ (server /complete กันไว้) ให้บันทึกทีละใบนำส่งแทน
  const hasPendingLabLabel = routedLabBatchItems.length > allLabBatchItems.length;
  const labItems = mergeQcLabDuplicateItems(petition, allLabBatchItems);
  const liveResultKeys = new Set([
    ...savedResults.map((result) => resultKey(result.itemSeq, result.parameterId)),
    ...Object.keys(values),
    ...Object.keys(valuesPhase2),
    ...Object.keys(entriesByKey),
  ]);
  const liveResults = [...liveResultKeys].map((key): QCTestResult => {
    const separator = key.indexOf('__');
    const itemSeq = Number(key.slice(0, separator));
    const parameterId = key.slice(separator + 2);
    const saved = savedResults.find((result) => result.itemSeq === itemSeq && result.parameterId === parameterId);
    return {
      ...saved,
      petitionId: petition._id,
      itemSeq,
      parameterId,
      values: values[key] ?? saved?.values ?? {},
      valuesPhase2: valuesPhase2[key] ?? saved?.valuesPhase2,
      entries: entriesByKey[key] ?? saved?.entries,
    };
  });
  const userRoles = normalizeRoles(user);
  const isFullAccess = userRoles.some((r) => FULL_ACCESS_ROLES.has(r));
  const canEditAllItems = isFullAccess;
  const hasLabOwnedParams = paramsLoaded && labItems.some((item) =>
    matchLabParametersForItem(petition, item, allParameters, idsFor(item), densitySources).some((param) => param.scope === 'lab'),
  );
  const hasAllLabOwnedParams = hasLabOwnedParams && labItems.every((item) =>
    matchLabParametersForItem(petition, item, allParameters, idsFor(item), densitySources).some((param) => param.scope === 'lab'),
  );

  // 2-phase support: does any matched parameter use hasPhases?
  const itemHasPhasedParam = (item: PetitionItem) =>
    // รอบตรวจซ้ำ (Phase 2) เป็นของรายการที่มี parameter trigger เช่น อบ 14 วัน เท่านั้น — รายการอื่นในใบเดียวกันจบที่ Phase 1
    matchParametersForItem(item, phaseTriggerParameters, idsFor(item), {
      forceLabTrack: isResearchAndDevelopmentPetition(petition),
      petitionCategory: getPetitionCategory(petition),
    }).length > 0;
  const hasAnyPhasedParam = labItems.some(itemHasPhasedParam);
  const currentPhase: PetitionPhase = (petition.currentPhase ?? 1) as PetitionPhase;
  // If user hasn't picked a tab, default to current phase
  const effectivePhaseForItem = (item: PetitionItem): PetitionPhase => {
    if (!itemHasPhasedParam(item)) return 1;
    const round = sampleRoundFor(petition, 'lab', item.seq);
    return round ? selectedRoundPhases[round._id + ':' + item.seq] ?? round.currentPhase ?? 1 : selectedPhase;
  };

  const visibleFields = (param: ParameterItem, phase: PetitionPhase, item: PetitionItem): ParameterValueField[] => {
    const phaseState = sampleRoundFor(petition, param.scope ?? 'qc', item.seq) ?? petition;
    return visibleFieldsForPhase(param, phase, phaseState.phase2TriggeredBy?.parameterId);
  };

  const valuesForPhase = (phase: PetitionPhase) => (phase === 2 ? valuesPhase2 : values);

  // ต้องกรอกค่าก่อนอบ (Phase 1) ของรายการให้ครบก่อนเริ่มจับเวลาตัว trigger เช่น อบ 14 วัน
  const phaseTriggerReasonFor = (item: PetitionItem): string | undefined =>
    phaseTriggerBlockedReason(missingValuesBeforePhaseTrigger(
      matchLabParametersForItem(petition, item, allParameters, idsFor(item), densitySources).filter((param) => param.scope === 'lab'),
      (param) => {
        const k = resultKey(item.seq, param._id!);
        return param.multiEntry ? getEntryValues({ entries: entriesByKey[k] }, param) : [values[k] ?? {}];
      },
      (field, param) => expandAiAwareFieldForItem(field, item.commonName, { category: petitionCategory }, isAiParameterFields(param.valueFields ?? [])),
    ));
  const savesForPhase = (phase: PetitionPhase) => (phase === 2 ? saveStatesPhase2 : saveStates);

  // current array value for a `multiple` field (always returns an array for editing)
  const readMultiple = (vals: Record<string, unknown> | undefined, label: string): unknown[] => {
    const v = vals?.[label];
    return Array.isArray(v) ? v : (v == null || v === '' ? [] : [v]);
  };

  // จำนวนค่าผิดปกติของ render unit เดียว (ช่องเดียว / สารเดียว) — รวมเกณฑ์ label tolerance
  const countUnitAbnormal = (
    unit: ReturnType<typeof expandFieldForItem>[number],
    src: Record<string, unknown>,
    context: ConditionContext,
  ): number => {
    if (unit.hiddenStandard) return 0;
    if (unit.field.conditionalMode && unit.field.conditionalResult === 'output') {
      return isConditionalOutputAbnormal(unit.field, context) ? 1 : 0;
    }
    const field = unit.field.conditionalMode ? resolveFieldStandard(unit.field, context) : unit.field;
    const unitValues = unit.field.multiple ? readMultiple(src, unit.key) : [src[unit.key]];
    return unitValues.filter((v) => {
      if (v == null || v === '') return false;
      if (unit.labelTolerance) return isLabLabelToleranceAbnormal(unit.labelTolerance.std, unit.labelTolerance.rawSpec, v);
      return isFieldAbnormal(field, v);
    }).length;
  };

  // Resolve a reference field's value from another parameter's saved result on the same item
  const resolveReference = (itemSeq: number, field: ParameterValueField) => {
    if (!field.refParameterId || !field.refFieldLabel) {
      return { value: '' as unknown, sourceName: undefined as string | undefined };
    }
    const refKey = resultKey(itemSeq, field.refParameterId);
    const sourceDict = field.refPhase === 2 ? valuesPhase2 : values;
    const value = sourceDict[refKey]?.[field.refFieldLabel] ?? '';
    const sourceName = savedResults.find(
      (r) => r.parameterId === field.refParameterId && r.itemSeq === itemSeq,
    )?.parameterName;
    return { value, sourceName };
  };

  // Count abnormal values across one value-object's render units.
  // Handles field-level `multiple` (each array element counts individually).
  const countAbnormalInValues = (
    fieldsToScan: ParameterValueField[],
    item: PetitionItem,
    src: Record<string, unknown>,
    parameterId: string,
    phase: PetitionPhase = 1,
  ): number => {
    const prefix = item.seq + '__';
    const context: ConditionContext = {
      sameParam: src,
      otherParams: Object.fromEntries(Object.entries(valuesForPhase(phase))
        .filter(([key]) => key.startsWith(prefix) && key !== resultKey(item.seq, parameterId))
        .map(([key, value]) => [key.slice(prefix.length), value])),
    };
    let count = 0;
    const isAiParameter = isAiParameterFields(fieldsToScan);
    fieldsToScan.forEach((field) => {
      expandAiAwareFieldForItem(field, item.commonName, { category: petitionCategory }, isAiParameter).forEach((unit) => {
        count += countUnitAbnormal(unit, src, context);
      });
    });
    return count;
  };

  // จำนวนค่าผิดปกติของพารามิเตอร์หนึ่งตัวในตัวอย่างหนึ่งรายการ — ใช้แจ้งเตือนสีแดงที่หัวพารามิเตอร์
  const countAbnormalForParam = (item: PetitionItem, param: (typeof allParameters)[number]): number => {
    const k = resultKey(item.seq, param._id!);
    const p1Fields = visibleFields(param, 1, item);
    let count = 0;
    if (param.multiEntry) {
      getEntryValues({ entries: entriesByKey[k] }, param).forEach((entryValues) => {
        count += countAbnormalInValues(p1Fields, item, entryValues, param._id!);
      });
    } else {
      count += countAbnormalInValues(p1Fields, item, values[k] ?? {}, param._id!);
    }
    if (hasAnyPhasedParam) {
      count += countAbnormalInValues(visibleFields(param, 2, item), item, valuesPhase2[k] ?? {}, param._id!, 2);
    }
    return count;
  };

  const countAbnormal = (): number => {
    let count = 0;
    labItems.forEach((item) => {
      const matched = matchLabParametersForItem(petition, item, allParameters, idsFor(item), densitySources);
      matched.forEach((param) => {
        if (param.scope !== 'lab') return; // skip read-only shared QC params
        count += countAbnormalForParam(item, param);
      });
    });
    return count;
  };
  const abnormalCount = countAbnormal();

  const assignedLabItems = isFullAccess ? labItems : labItems.filter((item) => isItemAssignee(petition, item, user));
  // Validate the currently-active phase only — Phase 2 submit doesn't require Phase 1 re-edit.
  const validate = (items: PetitionItem[] = assignedLabItems): string[] => {
    const missing: string[] = [];
    items.forEach((item) => {
      const phaseToCheck = effectivePhaseForItem(item);
      const phaseValues = valuesForPhase(phaseToCheck);
      const matched = matchLabParametersForItem(petition, item, allParameters, idsFor(item), densitySources);
      const manualParam = manualSgParameter(petition, item, matched, densitySources);
      const manualDensity = manualParam ? manualSgDensity(item, manualParam) : null;
      if (manualParam && manualDensity == null) missing.push('รายการ ' + item.seq + ' › ค่า ถพ. ต้องมากกว่า 0');
      matched.forEach((param) => {
        if (param.scope !== 'lab') return; // only validate Lab-owned params
        const k = resultKey(item.seq, param._id!);
        const isAiParameter = isAiParameterFields(param.valueFields ?? []);
        const fields = visibleFields(param, phaseToCheck, item).filter((field) => !manualParam || !isAiParameter || !isDensityLabel(field.label));
        const conditionContext = (itemValues: Record<string, unknown>): ConditionContext => ({
          sameParam: itemValues,
          otherParams: Object.fromEntries(matched
            .filter((candidate) => candidate._id && candidate._id !== param._id)
            .map((candidate) => [String(candidate._id), phaseValues[resultKey(item.seq, candidate._id!)] ?? {}])),
        });
        const densityEntries = matched.flatMap((candidate) => (
          candidate._id && candidate._id !== param._id
            ? entriesByKey[resultKey(item.seq, candidate._id)] ?? []
            : []
        ));
        const hasSgParam = !isForcedWwReportingItem(item)
          && (hasSpecificGravityParam(matched) || isWaterFormulationItem(item));
        // multiEntry params validate each existing entry; otherwise the flat dict.
        // (For multiEntry we only consider phase 1 — multiEntry + phases don't combine.)
        const valueObjs: { values: Record<string, unknown>; suffix: string }[] =
          param.multiEntry
            ? getEntryValues({ entries: entriesByKey[k] }, param).map((e, i) => ({
                values: e,
                suffix: ` (รายการที่ ${i + 1})`,
              }))
            : [{ values: phaseValues[k] ?? {}, suffix: '' }];
        fields.forEach((field) => {
          if (field.type === 'reference') return; // reference fields are auto-resolved
          const assignedSubstanceKeys = isFullAccess ? null : itemSubstanceKeysForAssignee(petition, item, user);
          expandAiAwareFieldForItem(field, item.commonName, { category: petitionCategory }, isAiParameterFields(param.valueFields ?? []))
            .filter((unit) => assignedSubstanceKeys === null || !aiSubstanceFromKey(unit.key) || assignedSubstanceKeys.has(aiSubstanceFromKey(unit.key)))
            .forEach((unit) => {
            valueObjs.forEach(({ values: itemValues, suffix }) => {
              const val = itemValues[unit.key];
              // field-level `multiple` — required means at least one non-empty element
              if (unit.field.multiple) {
                if (unit.field.required) {
                  const arr = readMultiple(itemValues, unit.key);
                  const hasOne = arr.some((v) => v != null && String(v).trim() !== '');
                  if (!hasOne) {
                    missing.push(`รายการ ${item.seq} › ${param.name} › ${unit.field.label}${suffix}`);
                  }
                }
                return;
              }
              const substance = aiSubstanceFromKey(unit.key);
              const aiKind = isAiParameter ? calculatedAiFieldKind(unit.field.label) : null;
              const ccsKind = isAiParameter ? calculatedCcsFieldKind(unit.field.label) : null;
              const calculatedValue = aiKind
                ? calculateAi(
                    itemValues,
                    manualParam ? manualDensity : aiDensity(itemValues, conditionContext(itemValues), substance, densityEntries, hasSgParam),
                    substance,
                    item.commonName,
                  )[aiKind]
                : ccsKind
                  ? calculateCcsFromValues(itemValues, substance)[ccsKind]
                  : [CONTROL_LOW_LABEL, CONTROL_HIGH_LABEL].includes(unit.field.label)
                    ? controlRangeFor(substance || item.commonName || '')
                    : null;
              const hasCalculatedValue = calculatedValue != null && String(calculatedValue).trim() !== '';
              if (unit.field.required && (val == null || String(val).trim() === '') && !hasCalculatedValue) {
                missing.push(`รายการ ${item.seq} › ${param.name} › ${unit.field.label}${suffix}`);
                return;
              }
              if (
                unit.field.type === 'enum' &&
                (unit.field.requireNoteOn ?? []).includes(String(val ?? ''))
              ) {
                const noteVal = itemValues[noteLabelFor(unit.key)];
                if (!noteVal || String(noteVal).trim() === '') {
                  missing.push(`รายการ ${item.seq} › ${param.name} › ${unit.field.label} (คำอธิบาย)${suffix}`);
                }
              }
            });
          });
        });
      });
    });
    return missing;
  };

  // required ครบทุกช่องของ phase ปัจจุบัน → ปุ่มเปลี่ยนจาก "บันทึกแบบร่าง" เป็น "บันทึก" (ปิด track)
  const isComplete = hasAllLabOwnedParams && validate().length === 0 && !hasPendingLabLabel;

  const isAssigned = isFullAccess || isPetitionAssignee(petition, user);
  // มอบหมายแยกวันที่ส่ง/เลข L/สาร: กรอกและบันทึกได้เฉพาะรายการที่ตัวเองเป็นผู้รับ
  // แสดงเฉพาะรายการของตัวเอง; หัวหน้า/admin ที่ไม่ได้รับรายการไหนเลยเห็นทั้งหมด
  const myLabItems = assignedLabItems;
  const visibleLabItems = myLabItems.length > 0 ? myLabItems : labItems;
  const canEditItem = (item: PetitionItem) => canEditAllItems || isItemAssignee(petition, item, user);
  const itemAssigneeNames = (item: PetitionItem) => itemAssignees(petition, item).map((e) => e.name).join(', ');

  // บันทึกทีละใบนำส่ง: คำร้องที่มีหลายใบ (เช่น L03/69, L04/69) ปิดผลใบที่กรอกครบก่อนได้
  // เลข L ร่วมกันแต่คนละชุดหมายเหตุ (บน/ล่าง) = คนละใบนำส่ง → บันทึก/ออกผลแยกกัน
  const slipOf = (item: PetitionItem) => labSlipLabel(petition, item, itemSubmissionNoText(petition, item, 'lab')) || `รายการที่ ${item.seq}`;
  const savedSlips = new Set((petition.labCompletedSlips ?? []).map((s) => s.slip));
  const isSlipSaved = (item: PetitionItem) => !petition.labCompletedAt && savedSlips.has(slipOf(item));
  // นับใบนำส่งจากทุกรายการที่ส่ง Lab (รวมใบที่ยังไม่รับ) — รับแล้วใบเดียวก็ยังต้องบันทึกรายใบ
  const multiSlip = new Set(routedLabBatchItems.map(slipOf)).size > 1;
  // เปิดหน้าครั้งแรกไปที่รายการที่ผู้ใช้เป็นผู้รับ (เช่น รัตเปิดแล้วเห็น L154 ของตัวเองก่อน)
  const defaultLabItem = visibleLabItems.find(canEditItem) ?? visibleLabItems[0];
  const routedLabItem = (routedLabGroup ? visibleLabItems.find((it) => sampleLabelGroupKey(it) === routedLabGroup) : undefined) ?? (routedLabLabel
    ? visibleLabItems.find((it) => slipOf(it) === routedLabLabel || itemSampleLabelNumbers(petition, it, ['lab']).includes(routedLabLabel))
    : undefined);
  const activeLabItem = visibleLabItems.find((it) => it.seq === activeItemSeq) ?? routedLabItem ?? defaultLabItem;
  const activeSlip = activeLabItem ? slipOf(activeLabItem) : '';
  const activeSlipItems = labItems.filter((it) => slipOf(it) === activeSlip);
  // หลายใบนำส่ง: ใบคำนวณพิมพ์เฉพาะใบนำส่งที่เปิดอยู่ (L282 ไม่พ่วง L281)
  const calcPetition = multiSlip && activeSlip ? { ...petition, items: (petition.items ?? []).filter((it) => slipOf(it) === activeSlip) } : petition;
  const calculationGroups = buildApprovalGroups(calcPetition, allParameters, liveResults, groupMembership, { includeResultOnlyFields: true });
  // ผู้วิเคราะห์ = คนที่บันทึกผล Lab ของรายการนั้นจริง ไม่ใช่คนที่ถูก assign ล่าสุดของคำร้อง
  const labParamIds = new Set(allParameters.filter((p) => p.scope === 'lab').map((p) => String(p._id)));
  const recorderOf = (seq?: number | string) => name(savedResults.find((r) => Number(r.itemSeq) === Number(seq) && labParamIds.has(String(r.parameterId)) && (r.enteredBy?.name || r.updatedBy?.name))?.enteredBy?.name);
  const calculationFieldPages = buildLabCalculationPages(
    calcPetition,
    buildLabReportPages(calcPetition, [], calculationGroups).map((page, index) => {
      const recorder = recorderOf(calcPetition.items?.[index]?.seq);
      // สารผสมที่มอบหมายแยกรายสาร: ใช้ชื่อรายสาร (Cartap คนหนึ่ง Feno อีกคน) ห้ามให้คนบันทึกผลคนแรกทับ
      return recorder && !page.substanceAnalystNames?.length ? { ...page, analystName: fullThaiTitle(recorder) } : page;
    }),
    calculationGroups,
    (seq) => {
      const item = petition.items?.find((candidate) => candidate.seq === seq);
      const manualParam = item && manualSgParameter(petition, item, matchLabParametersForItem(petition, item, allParameters, idsFor(item), densitySources), densitySources);
      if (item && manualParam) return String(manualSgDensity(item, manualParam) ?? '');
      return resolveSpecificGravity(liveResults, seq, findSgParameter(allParameters)) || resolveSpecificGravity(savedResults, seq, findSgParameter(allParameters)) || anySg(liveResults, seq) || anySg(savedResults, seq);
    },
    isFullAccess
      ? undefined
      : (seq) => {
          const item = petition.items?.find((candidate) => candidate.seq === seq);
          return item ? itemSubstanceKeysForAssignee(petition, item, user) : new Set();
        },
  ).map((page) => {
    const analystName = name(page.analystName) || user?.name || '';
    return { ...page, analystName, labHeadName: approverNotAnalyst(name(page.labHeadName) || 'นางสาวนุชจรินทร์ ดวงเนตร', analystName) };
  }).filter(hasCalculationFields);
  // ซ่อนตัวอย่างที่ยังไม่ได้กรอกผล; ถ้ายังไม่มีตัวไหนกรอกเลย ให้พิมพ์ฟอร์มเปล่าได้
  const calculatedPages = calculationFieldPages.filter(hasCalculationData);
  const calculationPages = calculatedPages.length > 0 ? calculatedPages : calculationFieldPages;
  const manualPending = (item: PetitionItem) => isManualSgPending(petition, item, matchLabParametersForItem(petition, item, allParameters, idsFor(item), densitySources));
  const manualPrintPending = (multiSlip ? activeSlipItems : labItems).some(manualPending);
  const manualReportPending = (activeLabItem ? [activeLabItem] : labItems).some(manualPending);
  const openChemReport = async () => {
    if (manualReportPending) return;
    try {
      await autosaves.flush();
      setChemReportOpen(true);
    } catch {
      toast.error('บันทึกผลไม่สำเร็จ กรุณาลองใหม่ก่อนพิมพ์');
    }
  };
  const activeSlipPendingDensity = activeSlipItems.some((item) => isItemDensityPending(petition, item) && !manualPending(item));
  // QC ยังไม่ยืนยันค่า ถพ.: กรอก/บันทึกร่างได้ แต่ส่งบันทึกผลและพิมพ์ใบคำนวณไม่ได้
  const sgPendingAll = labSgPendingItems(petition, labItems.map((it) => Number(it.seq)));
  const sgPendingSlip = multiSlip ? labSgPendingItems(petition, activeSlipItems.map((it) => Number(it.seq))) : sgPendingAll;
  const sgPendingText = labSgPendingMessage(sgPendingAll);
  const calculationDisabled = calculationPages.length === 0 || sgPendingAll.length > 0 || manualPrintPending;
  const canSubmitAll = isComplete && !multiSlip;
  const canSaveSlip = multiSlip && !petition.labCompletedAt && !!activeLabItem && !savedSlips.has(activeSlip)
    && activeSlipItems.every((item) => canEditItem(item) && matchLabParametersForItem(petition, item, allParameters, idsFor(item), densitySources).some((p) => p.scope === 'lab'))
    && validate(activeSlipItems).length === 0;

  const handleSaveSlip = async () => {
    if (pendingSample || submitting || !canSaveSlip || sgPendingSlip.length) return;
    const ok = await confirm({
      title: `ยืนยันบันทึกผลใบนำส่ง ${activeSlip}`,
      description: 'หลังบันทึกแล้วจะแก้ไขผลของใบนี้ไม่ได้ ใบนำส่งอื่นยังกรอกต่อได้ตามปกติ',
    });
    if (!ok) return;
    setSubmitting(true);
    try {
      await autosaves.flush();
      const updated = await api.completeLabSlip(petition._id, activeSlip, activeSlipItems.map((it) => it.seq), user?.name ?? 'system');
      setRequestedPetition(updated);
      toast.success((updated.labCompletedSlips ?? []).some((s) => s.slip === activeSlip)
        ? `บันทึกผลใบนำส่ง ${activeSlip} เรียบร้อย — รอหัวหน้า Lab ออกผล`
        : `บันทึกสารที่รับผิดชอบในใบนำส่ง ${activeSlip} แล้ว — รอผู้ทดสอบสารอื่น`);
      navigate('/lab-testing');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'บันทึกผลไม่สำเร็จ');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveDraft = async () => {
    if (pendingSample || submitting) return;
    setSubmitting(true);
    try {
      await autosaves.flush();
      toast.success(petition.labCompletedAt ? 'บันทึกการแก้ไขผล Lab เรียบร้อย' : 'บันทึกแบบร่างเรียบร้อย');
      navigate('/lab-testing');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'บันทึกผลไม่สำเร็จ');
    } finally {
      setSubmitting(false);
    }
  };

  // ผลที่บันทึกแล้ว: กด "แก้ไข"/"ล้างค่า" ต้องระบุเหตุผลก่อน (เก็บ log ฝั่ง server)
  const handleReasonConfirm = async (reason: string) => {
    const action = reasonDialog === 'clear' ? 'clear' : 'edit-start';
    try {
      const completedSlip = (petition.labCompletedSlips ?? []).find((entry) => entry.slip === activeSlip);
      const updated = await api.labResultAction(petition._id, action, reason, completedSlip ? { slip: completedSlip.slip, itemSeqs: completedSlip.itemSeqs } : undefined);
      setRequestedPetition(updated);
      if (action === 'clear') {
        await loadResults(petition._id);
        toast.success('ล้างค่าผล Lab แล้ว');
      } else {
        toast.success('เปิดแก้ไขผล Lab แล้ว');
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'ดำเนินการไม่สำเร็จ');
      throw error;
    }
  };

  const finishEdit = async (action: 'edit-save' | 'edit-cancel') => {
    if (action === 'edit-save' && activeSlipItems.some(manualPending)) return;
    if (submitting) return;
    setSubmitting(true);
    try {
      if (action === 'edit-save') await autosaves.flush();
      else await autosaves.flush().catch(() => {});
      const updated = await api.labResultAction(petition._id, action);
      setRequestedPetition(updated);
      await loadResults(petition._id);
      toast.success(action === 'edit-save' ? 'บันทึกการแก้ไขผล Lab เรียบร้อย' : 'ยกเลิกการแก้ไขและคืนค่าเดิมแล้ว');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'ดำเนินการไม่สำเร็จ');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitResult = async () => {
    if (!hasAllLabOwnedParams || pendingDensity || pendingSample || submitting || additionalSampleOpen || loadedResultsKey !== resultsKey) return;
    if (sgPendingAll.length) { toast.error(sgPendingText); return; }
    const missing = validate();
    if (missing.length > 0) {
      toast.error('กรอกข้อมูลไม่ครบ', {
        description: `ขาด ${missing.length} ช่อง:\n${missing.slice(0, 5).join('\n')}${missing.length > 5 ? `\n…และอีก ${missing.length - 5}` : ''}`,
      });
      return;
    }
    if (petition.labReturnNote && !redoExplanation.trim()) {
      toast.error('กรุณาอธิบายว่าทำใหม่อย่างไร', { description: 'คำร้องนี้เคยถูกส่งกลับให้แก้ไข' });
      return;
    }
    // ปิด track แล้วหน้าจะ lock แก้ไม่ได้ → confirm ทุกครั้ง (รวมเตือนค่าผิดปกติใน dialog เดียว)
    const ok = await confirm({
      title: 'ยืนยันบันทึกผล',
      description:
        abnormalCount > 0
          ? `พบค่าผิดปกติ ${abnormalCount} รายการ — หลังบันทึกแล้วจะแก้ไขไม่ได้ ยืนยันบันทึกผล?`
          : 'หลังบันทึกแล้วจะแก้ไขไม่ได้ ยืนยันบันทึกผล?',
    });
    if (!ok) return;
    setSubmitting(true);
    try {
      await autosaves.flush();
      const updated = await api.completePetitionTrack(
        petition._id,
        'lab',
        user?.name ?? 'system',
        redoExplanation.trim() || undefined,
        assignmentGroupKeysForUser(petition, user),
      );
      toast.success(
        !updated.labCompletedAt
          ? 'บันทึกสารที่รับผิดชอบแล้ว — รอผู้ทดสอบสารอื่น'
          : updated.status === 'success'
          ? 'บันทึกผล Lab เรียบร้อย — ส่งให้หัวหน้า QC ยืนยัน'
          : 'บันทึกผล Lab เรียบร้อย — รอหัวหน้า Lab ออกผล',
      );
      navigate('/lab-testing');
    } catch (e) {
      const msg = (e as { message?: string })?.message;
      toast.error(msg && !/^Failed/.test(msg) ? msg : 'บันทึกผลไม่สำเร็จ');
    } finally {
      setSubmitting(false);
    }
  };

  // ผล Lab ที่ออกแล้วแก้ไขได้จนกว่าคำร้องจะปิด Final Result; การกด
  // "แก้ไขผล Lab" จากหน้ารายการจึงต้องเปิดช่องกรอกจริงตามชื่อปุ่ม.
  // หัวหน้า Lab แก้ไขผลที่บันทึกแล้วได้ทุกช่วง (หลังออกผล/หลัง Final Result) ผ่าน "แก้ไข" + เหตุผล
  const completedActiveSlip = (petition.labCompletedSlips ?? []).find((entry) => entry.slip === activeSlip);
  const labHeadOverride = isFullAccess && (!!petition.labCompletedAt || !!completedActiveSlip) && petition.status !== 'rejected';
  const isLocked = (!labHeadOverride && (['approved', 'rejected'].includes(petition.status) || !!petition.labApprovedAt)) || !isAssigned || !!pendingSample;
  const clearLocked = ['approved', 'rejected', 'success'].includes(petition.status) || !!petition.labApprovedAt;
  const hasActionBar = hasLabOwnedParams && !isLocked;
  const calcSampleCount = activeLabItem
    ? isMancozebItem(activeLabItem.commonName) ? MCZ_SAMPLES.length : isPaclobutrazolItem(activeLabItem.commonName) ? PBZ_ROWS.length : 0
    : 0;
  const activeCalcIndex = activeLabItem ? Math.min(calcSampleIndex[activeLabItem.seq] ?? 0, Math.max(calcSampleCount - 1, 0)) : 0;
  const setCalcIndexFor = (seq: number) => (index: number) => setCalcSampleIndex((prev) => (prev[seq] === index ? prev : { ...prev, [seq]: index }));
  const showCalcNav = hasActionBar && calcSampleCount > 1;
  const hasSubmittedLab = !!petition.labCompletedAt || !!completedActiveSlip;
  const editSessionCoversActiveSlip = !!petition.labEditSession && (
    !petition.labEditSession.itemSeqs?.length
    || activeSlipItems.some((item) => petition.labEditSession?.itemSeqs?.map(Number).includes(Number(item.seq)))
  );
  const editSessionAllowsItem = (item: PetitionItem) => !petition.labEditSession?.itemSeqs?.length
    || petition.labEditSession.itemSeqs.map(Number).includes(Number(item.seq));
  const editSessionLocksItem = (item: PetitionItem) => !!petition.labEditSession?.itemSeqs?.length && !editSessionAllowsItem(item);
  const isEditingSubmitted = hasSubmittedLab && editSessionCoversActiveSlip;
  // บันทึกผลแล้ว = ดูอย่างเดียว จนกว่าจะกด "แก้ไข"
  const viewOnly = hasSubmittedLab && !isEditingSubmitted;
  // หมายเหตุต่อ parameter ต่อตัวอย่าง → QCTestResult.remark (ไม่พิมพ์ใน COA)
  const saveRemark = async (item: PetitionItem, param: ParameterItem, remark: string) => {
    const saved = await api.saveQCResultRemark({
      petitionId: petition._id!,
      petitionNo: petition.petitionNo,
      itemSeq: item.seq,
      sampleId: item.sampleId,
      sampleName: item.sampleName,
      commonName: item.commonName,
      parameterId: param._id!,
      parameterName: param.name,
      groupKey: resultGroupKey(petition, item),
      remark,
      enteredBy: { name: user?.name ?? 'Unknown', email: user?.email ?? '' },
    });
    if (!saved) return;
    setSavedResults((prev) => {
      const current = prev.find((r) => r.itemSeq === saved.itemSeq && r.parameterId === saved.parameterId);
      const rest = prev.filter((r) => r !== current);
      return [...rest, { ...(current ?? saved), remark: saved.remark, remarkBy: saved.remarkBy, remarkAt: saved.remarkAt }];
    });
  };
  const remarkOf = (item: PetitionItem, param: ParameterItem) =>
    savedResults.find((r) => r.itemSeq === item.seq && r.parameterId === param._id)?.remark ?? '';
  const switchablePetitions = (worklistData?.items ?? []).filter((p) =>
    // แถบสลับงานแสดงเฉพาะงานที่มอบหมายให้ผู้ใช้คนนี้ (ยกเว้นสิทธิ์เต็ม)
    (isFullAccess || isAssignedTo(p.assignedTo, user)) &&
    labWorkReceived(p) && (p.items ?? []).some(
      (it) =>
        (isResearchAndDevelopmentPetition(p) || shouldSendItemToLab(it)) &&
        matchLabParametersForItem(p, it, allParameters, idsFor(it)).length > 0,
    ),
  );

  return (
    <AppLayout title={petition.petitionNo} mainClassName="p-4 sm:p-6 overflow-x-clip" splitList={<SplitPetitionList title="การทดสอบ Lab" basePath="/lab-testing" status="sampleSent,pendingReview,inProgress,success" labPending />}>
      <div className={`space-y-6 pb-20 ${flashClass}`}>
        {/* Header */}
        <PageHeader
          onBack={() => navigate('/lab-testing')}
          title={
            <span className="inline-flex items-center gap-2">
              <FlaskConical className="h-5 w-5 text-primary" />
              {petition.petitionNo}
            </span>
          }
          actions={
            <div className="flex flex-wrap items-center justify-end gap-2">
              <span className="text-sm text-muted-foreground">
                ผู้นำส่ง: {petition.submittedBy?.name ?? '-'}
                {labReceivedBy(petition) && ` · ผู้รับงาน: ${labReceivedBy(petition)}`}
              </span>
              {sgPendingText && (
                <span data-testid="lab-sg-pending" className="text-sm font-medium text-amber-700">{sgPendingText}</span>
              )}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button type="button" variant="primary-outline" className="gap-2">
                    <Printer className="h-4 w-4" />
                    พิมพ์เอกสาร
                    <ChevronDown className="h-4 w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-64">
                  <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">เลือกเอกสารที่ต้องการพิมพ์</DropdownMenuLabel>
                  {calculationPages.some(isPaclobutrazolPage) ? (
                    <>
                      <DropdownMenuItem className="cursor-pointer" disabled={calculationDisabled} title={sgPendingText || undefined} onSelect={() => setCalculationVariant('default')}>ใบคำนวณ (แบบเดิม)</DropdownMenuItem>
                      <DropdownMenuItem className="cursor-pointer" disabled={calculationDisabled} title={sgPendingText || undefined} onSelect={() => setCalculationVariant('standard')}>ใบคำนวณ (แบบมาตรฐาน)</DropdownMenuItem>
                    </>
                  ) : (
                    <DropdownMenuItem className="cursor-pointer" disabled={calculationDisabled} title={sgPendingText || undefined} onSelect={() => setCalculationVariant('default')}>ใบคำนวณ</DropdownMenuItem>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem className="cursor-pointer" disabled={manualReportPending} onSelect={() => void openChemReport()}>ใบรายงานผลการวิเคราะห์</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              {chemReportOpen && !manualReportPending && petition && (
                <ChemReportTodayDialog
                  open
                  onOpenChange={setChemReportOpen}
                  petitions={[petition]}
                  parameters={allParameters}
                  groupMembership={groupMembership}
                  todayKey={bangkokDayKey(new Date())}
                  singlePetitionOnly
                  itemSeqs={activeLabItem ? [activeLabItem.seq] : undefined}
                  skipSelection
                />
              )}
            </div>
          }
        />
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="blue-soft">{petitionDepartmentLabel(petition)}</Badge>
          {wasReturned && (
            <span
              className="inline-flex items-center text-orange-500"
              title="ส่งกลับมาบันทึกผลใหม่"
              aria-label="ส่งกลับมาบันทึกผลใหม่"
            >
              <RotateCcw className="h-4 w-4" />
            </span>
          )}
          {abnormalCount > 0 && (
            <span
              className="inline-flex items-center text-red-500"
              title={`พบค่าผิดปกติ ${abnormalCount} รายการ`}
            >
              <AlertTriangle className="h-4 w-4" />
            </span>
          )}
        </div>

        {!isAssigned && (
          <Alert variant="destructive">
            <ShieldAlert className="h-4 w-4" />
            <AlertDescription>
              คุณไม่ได้ถูก assign งานนี้
              {petition.assignedTo?.name && ` — มอบหมายให้: ${petition.assignedTo.name}`}
            </AlertDescription>
          </Alert>
        )}

        {activeSlipPendingDensity && (
          <Alert>
            <AlertCircle className="h-4 w-4" />
            <AlertDescription className="flex flex-wrap items-center gap-2">
              ยังไม่มีค่า ถพ. จาก QC — กรอกและบันทึกร่างได้ แต่ยังส่งผลหรือพิมพ์ใบคำนวณไม่ได้
              <Button type="button" variant="outline" size="sm" onClick={() => { refreshPetition(); void loadResults(petition._id); }}>
                ตรวจค่าอีกครั้ง
              </Button>
            </AlertDescription>
          </Alert>
        )}

        {/* Worklist tab strip */}
        {(switchablePetitions.length > 1 || multiSlip) && (
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            <span className="text-xs text-muted-foreground shrink-0 mr-1">สลับไป:</span>
            {switchablePetitions.flatMap((p) => {
              // แยกปุ่มตามใบนำส่ง (เลข L) — ใบเดียวกันในคำร้องเดียวกันไม่ต้องมีแถบเลือกใบนำส่งซ้ำอีก
              const slips = [...new Set((p.items ?? []).filter(shouldSendItemToLab).map((item) => itemSubmissionNoText(p, item, 'lab')).filter(Boolean))];
              return (slips.length > 0 ? slips : ['']).map((slip) => {
                const isActive = p._id === petition._id && (!slip || slip === activeSlip);
                const slipItem = p._id === petition._id && slip ? visibleLabItems.find((it) => slipOf(it) === slip) : undefined;
                if (p._id === petition._id && slip && !slipItem) return null;
                // เลขที่ตัวอย่างของใบนำส่งนี้ แสดงต่อกับเลข L บนปุ่ม
                const sampleItem = slipItem ?? (p.items ?? []).find((it) => shouldSendItemToLab(it) && (!slip || itemSubmissionNoText(p, it, 'lab') === slip));
                const sampleNo = sampleItem?.sampleId?.trim() ? formatLabSampleNo(p, sampleItem.sampleId) : '';
                return (
                  <button
                    key={`${p._id}:${slip}`}
                    type="button"
                    onClick={() => (slipItem
                      ? setActiveItemSeq(slipItem.seq)
                      : navigate(`/lab-testing/${p._id}`, { state: { petition: p, labLabel: slip || undefined } }))}
                    className={cn(
                      'shrink-0 inline-flex min-h-11 items-center gap-1.5 rounded-full px-4 py-1 text-sm border transition-colors md:min-h-0 md:px-3 md:text-xs',
                      isActive
                        ? 'bg-primary text-primary-foreground border-primary cursor-default'
                        : 'bg-card text-card-foreground border-border hover:border-primary/40 hover:bg-accent',
                    )}
                    disabled={isActive}
                  >
                    <span className={cn('h-2 w-2 rounded-full', p.status === 'inProgress' ? 'bg-amber-400' : 'bg-blue-400')} />
                    <span className="font-semibold">
                      {sampleNo ? (
                        <>
                          {sampleNo}{' '}
                          <span className={cn('font-medium', isActive ? 'text-primary-foreground/70' : 'text-muted-foreground')}>({slip || p.petitionNo})</span>
                        </>
                      ) : (slip || p.petitionNo)}
                      {p._id === petition._id && slip && savedSlips.has(slip) && !petition.labCompletedAt ? ' ✓' : ''}
                    </span>
                  </button>
                );
              });
            })}
          </div>
        )}

        {labItems.length === 0 && (
          <div className="text-center py-12 text-muted-foreground">ไม่มีตัวอย่างที่ส่งเข้า Lab ในคำร้องนี้</div>
        )}

        {hasAnyPhasedParam && labItems.some((item) => !sampleRoundFor(petition, 'lab', item.seq)) && (
          <PhaseBanner
            currentPhase={currentPhase}
            selectedPhase={selectedPhase}
            onSelectPhase={setSelectedPhase}
            phase2DueAt={petition.phase2DueAt}
            phase2UnlockedAt={petition.phase2UnlockedAt}
            triggeredByName={petition.phase2TriggeredBy?.parameterName}
          />
        )}

        {/* Each Lab item */}
        {visibleLabItems.map((item) => {
          // แสดงเฉพาะใบนำส่งที่เลือก (เลือกจากแถบ "สลับไป") — คำร้องใบเดียวแสดงทุกรายการ
          if (multiSlip && slipOf(item) !== activeSlip) return null;
          const matchedParams = matchLabParametersForItem(petition, item, allParameters, idsFor(item), densitySources);
          const round = sampleRoundFor(petition, 'lab', item.seq);
          const itemCurrentPhase = (round ?? petition).currentPhase ?? 1;
          const effectivePhase = effectivePhaseForItem(item);
          const labOwnedParams = matchedParams.filter((p) => p.scope === 'lab');
          const manualParam = manualSgParameter(petition, item, matchedParams, densitySources);
          const manualDensity = manualParam ? manualSgDensity(item, manualParam) : null;
          const densityForAi: typeof aiDensity = (...args) => manualParam ? manualDensity : aiDensity(...args);
          // ค่า ถพ. ใช้คำนวณ %AI จึงต้องให้ Lab เห็นเสมอ แม้ไม่ได้ตั้งค่าแชร์ให้ Lab
          const sharedQcParams = matchedParams.filter((p) => p.scope === 'qc' && (p.shareWithLab || hasSpecificGravityParam([p])));
          const phaseValues = valuesForPhase(effectivePhase);
          const phaseSaves = savesForPhase(effectivePhase);
          const phaseLocked = effectivePhase === 2 && itemCurrentPhase === 1;
          // รับทีละป้าย: ตัวอย่างที่ยังไม่สแกนรับป้าย Lab ยังกรอกผลไม่ได้
          const labelPending = isItemLabelPending(petition, item, 'lab');
          return (
            <Card key={item.seq} className="overflow-clip">
              <CardHeader className="bg-muted pb-3">
                <CardTitle className="text-[28px] font-bold text-primary flex items-center gap-2 flex-wrap">
                  <span>รายการที่ {item.seq}: {displayDrugName(nameWithSamplePart(item.commonName || item.sampleName || '-', item.part))}</span>
                  {productionItemNote(item.note) && (
                    <Badge variant="yellow-soft" className="font-normal text-xs" title="หมายเหตุจากฝ่ายผลิต">
                      หมายเหตุ: {productionItemNote(item.note)}
                    </Badge>
                  )}
                  {multiSlip && (
                    <Badge variant={isSlipSaved(item) ? 'green-soft' : 'gray-soft'} className="font-normal">
                      ใบนำส่ง {slipOf(item)}{isSlipSaved(item) ? ' · บันทึกผลแล้ว' : ''}
                    </Badge>
                  )}
                  {itemAssigneeNames(item) && (
                    <Badge variant={canEditItem(item) ? 'primary-soft' : 'gray-soft'} className="font-normal">
                      ผู้รับงาน: {itemAssigneeNames(item)}
                    </Badge>
                  )}
                  {item.batchNo && (
                    <Badge variant="blue-soft" className="font-normal text-[17px]">
                      Batch: {item.batchNo}
                    </Badge>
                  )}
                  {item.part && (
                    <Badge variant="blue-soft" className="font-normal">
                      ส่วน: {item.part}
                    </Badge>
                  )}
                  {itemSubmissionNoText(petition, item, 'lab') && (
                    <Badge variant="blue-soft" className="font-normal text-[17px]">
                      ใบนำส่ง: {itemSubmissionNoText(petition, item, 'lab')}
                    </Badge>
                  )}
                  {item.sampleId && (
                    <Badge variant="yellow-soft" className="font-normal text-[17px]">
                      {item.sampleId}
                    </Badge>
                  )}
                </CardTitle>
                {item.testItems && (
                  <p className="text-xs text-muted-foreground mt-1">รายการทดสอบ: {item.testItems}</p>
                )}
                {labelPending && (
                  <p className="text-xs text-muted-foreground mt-1">รอสแกนรับป้ายของตัวอย่างนี้ก่อน จึงจะกรอกผลได้</p>
                )}
                <p className="text-xs text-muted-foreground mt-1">
                  ปริมาณที่ส่ง: {item.labelQuantities?.some((quantity) => quantity.trim())
                    ? item.labelQuantities.length === 1
                      ? item.labelQuantities[0]
                      : item.labelQuantities.map((quantity, index) => `ตัวอย่างที่ ${index + 1}: ${quantity.trim() || '-'}`).join(' · ')
                    : item.labelQuantity?.trim() || '-'}
                </p>
              </CardHeader>

              <CardContent className="pt-4 space-y-5">
                {round && matchedParams.some((parameter) => parameter.hasPhases) && (
                  <PhaseBanner
                    currentPhase={itemCurrentPhase}
                    selectedPhase={effectivePhase}
                    onSelectPhase={(phase) => setSelectedRoundPhases((previous) => ({ ...previous, [round._id + ':' + item.seq]: phase }))}
                    phase2DueAt={round.phase2DueAt}
                    phase2UnlockedAt={round.phase2UnlockedAt}
                    triggeredByName={round.phase2TriggeredBy?.parameterName}
                  />
                )}
                {!paramsLoaded ? (
                  <p role="status" className="text-sm text-muted-foreground">กำลังโหลดพารามิเตอร์ Lab...</p>
                ) : paramsLoadError ? (
                  <p role="alert" className="text-sm text-destructive">โหลดพารามิเตอร์ Lab ไม่สำเร็จ กรุณารีเฟรชหน้า</p>
                ) : matchedParams.length === 0 ? (
                  <p className="text-sm text-muted-foreground italic">
                    ยังไม่มีพารามิเตอร์ Lab ที่ตรงกับตัวอย่างนี้ กรุณาตรวจการตั้งค่าพารามิเตอร์และรายการทดสอบ
                  </p>
                ) : (
                  <>
                    {/* Lab-owned parameters (editable) */}
                    {labOwnedParams.map((param) => {
                      const k = resultKey(item.seq, param._id!);
                      const fields = aiFieldsForParameter(visibleFields(param, effectivePhase, item))
                        .filter((field) => !manualParam || !isAiParameterFields(param.valueFields ?? []) || !isDensityLabel(field.label));
                      if (fields.length === 0 && manualParam !== param) return null;
                      // Build the condition context for resolving conditionalMode standards:
                      // sameParam = this parameter's live values; otherParams = each OTHER
                      // matched parameter's live values for the same item, keyed by parameterId.
                      const densityEntries = matchedParams.flatMap((p) => (p._id && p._id !== param._id ? entriesByKey[resultKey(item.seq, p._id)] ?? [] : []));
                      // ยาน้ำต้องมีค่า ถพ. จริงก่อนคำนวณ %AI (ไม่ใช้ค่า default 1.00)
                                      // ยาที่ไม่มี Density (ชื่อมีคำว่า SAND หรือสูตร ANILOFOS+2,4-D BE) บังคับใช้ ถพ. default = 1.00 (รายงานเป็น %w/w)
                                      const hasSgParam = !isForcedWwReportingItem(item) && (hasSpecificGravityParam(matchedParams) || isWaterFormulationItem(item));
                      const condCtx: ConditionContext = {
                        sameParam: phaseValues[k] ?? {},
                        otherParams: (() => {
                          const out: Record<string, Record<string, unknown>> = {};
                          matchedParams.forEach((p) => {
                            if (!p._id || p._id === param._id) return;
                            out[String(p._id)] = phaseValues[resultKey(item.seq, p._id)] ?? {};
                          });
                          return out;
                        })(),
                      };
                      const paramAbnormalCount = countAbnormalForParam(item, param);
                      return (
                        <div
                          key={param._id}
                          className={cn('space-y-3', paramAbnormalCount > 0 && 'rounded-lg border border-red-300 bg-red-50/40 p-3')}
                          data-abnormal={paramAbnormalCount > 0 ? 'true' : undefined}
                        >
                          <div className="flex items-center gap-2">
                            <h3 className={cn('text-sm font-semibold border-b pb-1 flex-1', paramAbnormalCount > 0 ? 'text-red-700 border-red-200' : 'text-foreground border-border')}>
                              {param.name}
                            </h3>
                            {paramAbnormalCount > 0 && (
                              <Badge role="alert" className="gap-1 bg-red-100 text-red-700 text-[11px] font-semibold hover:bg-red-100">
                                <AlertTriangle className="h-3.5 w-3.5" />
                                ค่าผิดปกติ {paramAbnormalCount} รายการ
                              </Badge>
                            )}
                            <Badge className="bg-primary/10 text-primary text-[10px] font-semibold uppercase hover:bg-primary/10">
                              Lab
                            </Badge>
                            {param.hasPhases && (
                              <Badge className="bg-amber-50 text-amber-800 text-[10px] font-semibold uppercase hover:bg-amber-50">
                                Phase {effectivePhase}
                              </Badge>
                            )}
                            {param.note && (
                              <span className="text-xs text-muted-foreground">{param.note}</span>
                            )}
                          </div>
                          {(() => {
                            const fieldDisabled = isLocked || !canEditItem(item) || viewOnly || editSessionLocksItem(item) || (isSlipSaved(item) && !editSessionAllowsItem(item)) || phaseLocked || labelPending || additionalSampleOpen || submitting || loadedResultsKey !== resultsKey;
                            const manualSgInput = manualParam === param && (
                              <label className="block max-w-xs space-y-1 text-sm font-medium">
                                <span>ค่า ถพ.</span>
                                <Input
                                  type="number"
                                  step="any"
                                  inputMode="decimal"
                                  disabled={fieldDisabled}
                                  value={String(manualSgValue(item, param) ?? '')}
                                  aria-invalid={manualDensity == null}
                                  onChange={(event) => handleFieldChange(petition, item, param, SG_FIELD_LABEL, event.target.value)}
                                />
                                <span className="block text-xs text-muted-foreground">กรอกค่ามากกว่า 0 เพื่อส่งผลและพิมพ์เอกสาร</span>
                              </label>
                            );

                            // Render a single editable render-unit. `srcValues` is the
                            // value-object to read/display from; `onUnitChange` persists a
                            // write. For multiEntry params these target an entry value-
                            // object (instrument-pull/provenance/beforeRef omitted there);
                            // otherwise the flat phase dict (full scalar behavior).
                            const renderEditUnit = (
                              unit: RenderFieldUnit,
                              srcValues: Record<string, unknown>,
                              onUnitChange: (label: string, val: unknown, options?: { autoFilled?: boolean }) => void,
                              saveInfoSrc: Record<string, FieldSaveInfo> | undefined,
                              scalarExtras: boolean,
                            ) => {
                              const noteLabel = noteLabelFor(unit.key);
                              const effectiveField = unit.field.conditionalMode
                                ? resolveFieldStandard(unit.field, condCtx)
                                : unit.field;
                              const resolved = unit.field.conditionalMode
                                ? resolveStandard(unit.field, condCtx)
                                : null;
                              const resolvedStandardText = resolved
                                ? `${describeResolvedStandard(resolved, unit.field.unit ?? '')}${resolved.matchedRuleLabel ? ` (${resolved.matchedRuleLabel})` : ''}`
                                : undefined;
                              const isOutputMode = unit.field.conditionalMode && unit.field.conditionalResult === 'output';
                              const outputResult = isOutputMode ? resolveConditionalOutput(unit.field, condCtx) : null;
                              const isAiParameter = (param.valueFields ?? []).some((candidate) => calculatedAiFieldKind(candidate.label) === 'ai');
                              const aiFieldKind = isAiParameter ? calculatedAiFieldKind(unit.field.label) : null;
                              const calculatedAi = aiFieldKind ? calculateAi(srcValues, densityForAi(srcValues, condCtx, aiSubstanceFromKey(unit.key), densityEntries, hasSgParam), aiSubstanceFromKey(unit.key), item.commonName) : null;
                              const ccsFieldKind = isAiParameter ? calculatedCcsFieldKind(unit.field.label) : null;
                              // ค่า ถพ. มาทีหลังผล Sample: จอคำนวณ %AI ได้แต่ไม่เคยบันทึก → บันทึกค่าที่คำนวณให้ตรงกับจอ
                              const calculatedAiText = aiFieldKind && calculatedAi?.[aiFieldKind] != null
                                ? formatCalculatedAi(calculatedAi[aiFieldKind], { twoDecimals: aiFieldKind === 'ai' && aiReportsTwoDecimals(item.commonName) })
                                : '';
                              const autoSaveKey = `${resultKey(item.seq, param._id!)}::${unit.key}`;
                              if (calculatedAiText && calculatedAiText !== String(srcValues[unit.key] ?? '') && !fieldDisabled
                                && autoSavedAi.current.get(autoSaveKey) !== calculatedAiText) {
                                autoSavedAi.current.set(autoSaveKey, calculatedAiText);
                                queueMicrotask(() => onUnitChange(unit.key, calculatedAiText, { autoFilled: true }));
                              }
                              // ช่วง Control จากตารางเกณฑ์ตามชื่อยา: ล็อกไม่ให้แก้ และไม่ขึ้น "กรอกโดย"
                              const fixedControl = [CONTROL_LOW_LABEL, CONTROL_HIGH_LABEL].includes(unit.field.label) && !!controlRangeFor(aiSubstanceFromKey(unit.key) || item.commonName || '');
                              const calculatedCcs = ccsFieldKind ? calculateCcsFromValues(srcValues, aiSubstanceFromKey(unit.key)) : null;

                              // Field-level `multiple` — repeatable list of bare value rows.
                              // Each row shares the field's standard/abnormal rule; per-row
                              // save stamps / instrument-pull / beforeRef are intentionally
                              // omitted (mirrors QC). The field value is the WHOLE array.
                              if (unit.field.multiple) {
                                const arr = readMultiple(srcValues, unit.key);
                                const rows = [...arr, '']; // trailing empty row to add next
                                const writeRow = (i: number, rowVal: unknown) => {
                                  const next = [...readMultiple(srcValues, unit.key)];
                                  while (next.length <= i) next.push('');
                                  next[i] = rowVal;
                                  onUnitChange(unit.key, next);
                                };
                                const removeRow = (i: number) => {
                                  const next = readMultiple(srcValues, unit.key).filter((_, idx) => idx !== i);
                                  onUnitChange(unit.key, next);
                                };
                                return (
                                  <div key={unit.key} className="space-y-2 rounded-md border border-border p-2">
                                    <p className="text-sm font-medium text-foreground">
                                      {unit.field.label}
                                      {unit.field.unit && <span className="text-muted-foreground font-normal ml-1">({unit.field.unit})</span>}
                                    </p>
                                    {rows.map((rowVal, i) => {
                                      const isExisting = i < arr.length;
                                      return (
                                        <div key={i} className="flex items-end gap-2">
                                          <div className="flex-1">
                                            <TestField
                                              field={{ ...effectiveField, label: `ค่าที่ ${i + 1}`, multiple: false, required: false }}
                                              item={item}
                                              itemGroupIds={idsFor(item)}
                                              value={rowVal ?? ''}
                                              noteValue={''}
                                              disabled={fieldDisabled}
                                              onChange={(val) => writeRow(i, val)}
                                              onNoteChange={() => {}}
                                            />
                                          </div>
                                          {isExisting && !fieldDisabled && (
                                            <Button
                                              type="button"
                                              variant="ghost"
                                              size="sm"
                                              className="text-red-500 hover:text-red-600"
                                              onClick={() => removeRow(i)}
                                            >
                                              ลบ
                                            </Button>
                                          )}
                                        </div>
                                      );
                                    })}
                                  </div>
                                );
                              }

                              // scalar path — full feature set only for the flat phase dict
                              // (scalarExtras); multiEntry entries route writes via onUnitChange.
                              const beforeRef =
                                scalarExtras &&
                                param.hasPhases &&
                                effectivePhase === 2 &&
                                (unit.field.phase ?? 'both') === 'both'
                                  ? (values[k]?.[unit.key] ?? '')
                                  : null;
                              const srcField = scalarExtras ? sourceFor(unit.field.label) : undefined;
                              const sourceLabel = sourceLabelFor(unit.key);
                              const provenance = scalarExtras
                                ? parseProvenance(srcValues[sourceLabel])
                                : undefined;
                              const labelToleranceInfo = unit.labelTolerance
                                ? (() => {
                                    const rv = resolveLabLabelTolerance(unit.labelTolerance.std, unit.labelTolerance.rawSpec, srcValues[unit.key]);
                                    return {
                                      criteriaText: formatLabLabelToleranceRange(rv, unit.field.unit ?? ''),
                                      badge: labelToleranceBadge(rv.status, rv.center),
                                    };
                                  })()
                                : null;
                              if (unit.key.split('::')[0] === STANDARD_NO_LABEL) {
                                const substance = aiSubstanceFromKey(unit.key) || item.commonName || '';
                                const options = standardNumbersForSubstance(standardsInUse, substance);
                                const saved = String(srcValues[unit.key] ?? '');
                                // ค่าเก่าที่บันทึกเป็นรหัส QR (u_xxx) — แปลงเป็นเลขฉลากขวด ถ้าแปลงไม่ได้ถือว่ายังไม่ได้เลือก
                                const fromQr = standardsInUse.find((s) => s.qrId === saved)?.labelCode ?? '';
                                const isQrValue = /^u_/i.test(saved);
                                const current = isQrValue ? fromQr : saved;
                                const fill = current || (options.length === 1 ? options[0] : '');
                                const ownKeys = isFullAccess ? null : itemSubstanceKeysForAssignee(petition, item, user);
                                const ownsSubstance = ownKeys === null || !aiSubstanceFromKey(unit.key) || ownKeys.has(aiSubstanceFromKey(unit.key));
                                if (fill !== saved && (fill || isQrValue) && !fieldDisabled && ownsSubstance) {
                                  queueMicrotask(() => onUnitChange(unit.key, fill, { autoFilled: true }));
                                }
                                return (
                                  <div key={unit.key} className={cn(aiGridClass(unit.field.label), 'space-y-1')}>
                                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-h-10">
                                      <label className="text-sm font-medium text-foreground" htmlFor={`std-no-${unit.key}`}>{unit.field.label}</label>
                                    </div>
                                    <p className="text-xs text-muted-foreground h-4 leading-4 truncate">{'\u00A0'}</p>
                                    <input
                                      id={`std-no-${unit.key}`}
                                      list={`std-no-list-${unit.key}`}
                                      className="flex h-8 w-full rounded-md border border-input bg-background px-3 text-sm disabled:opacity-60"
                                      value={current}
                                      disabled={fieldDisabled}
                                      placeholder={options.length ? 'เลือกหรือพิมพ์เลขที่ Standard' : 'พิมพ์เลขที่ Standard'}
                                      onChange={(e) => onUnitChange(unit.key, e.target.value)}
                                    />
                                    <datalist id={`std-no-list-${unit.key}`}>
                                      {options.map((qr) => <option key={qr} value={qr} />)}
                                    </datalist>
                                  </div>
                                );
                              }
                              return (
                                <div key={unit.key} className={aiGridClass(unit.field.label)} onFocus={() => setFocusedKey(unit.key)} onBlur={() => setFocusedKey(null)}>
                                  <TestField
                                    field={effectiveField}
                                    item={item}
                                    itemGroupIds={idsFor(item)}
                                    value={ccsFieldKind ? (ccsFieldKind === 'difference' && calculatedCcs?.difference != null ? calculatedCcs.difference.toFixed(2) : calculatedCcs?.result ?? '') : aiFieldKind ? (calculatedAi?.[aiFieldKind] != null ? formatCalculatedAi(calculatedAi[aiFieldKind], { twoDecimals: aiFieldKind === 'ai' && aiReportsTwoDecimals(item.commonName) }) : aiFieldKind === 'ai' && calculatedAi?.sampleAverage != null ? '' : srcValues[unit.key] ?? '') : srcValues[unit.key] ?? ''}
                                    noteValue={srcValues[noteLabel] ?? ''}
                                    saveInfo={fixedControl ? undefined : saveInfoSrc?.[unit.key]}
                                    noteSaveInfo={saveInfoSrc?.[noteLabel]}
                                    disabled={fieldDisabled}
                                    readOnly={!!aiFieldKind || !!ccsFieldKind || fixedControl}
                                    valueClassName={ccsFieldKind === 'result' ? (calculatedCcs?.result === 'Pass' ? 'font-semibold text-emerald-700 disabled:opacity-100 dark:text-emerald-300' : calculatedCcs?.result === 'No pass' ? 'font-semibold text-destructive disabled:opacity-100' : undefined) : undefined}
                                    timerStartBlockedReason={unit.field.triggersPhase2 && effectivePhase === 1 ? phaseTriggerReasonFor(item) : undefined}
                                    instrumentSource={srcField}
                                    provenance={provenance}
                                    onPull={
                                      scalarExtras
                                        ? (reading) => {
                                            onUnitChange(unit.key, String(reading.value ?? ''));
                                            const prov: ValueProvenance = {
                                              source: 'instrument',
                                              instrument: reading.instrument,
                                              rawValue: reading.value,
                                              fetchedAt: reading.readingAt ?? new Date().toISOString(),
                                              fetchedBy: user?.name ?? 'Unknown',
                                            };
                                            onUnitChange(sourceLabel, JSON.stringify(prov));
                                          }
                                        : undefined
                                    }
                                    onChange={(val) => {
                                      if (aiFieldKind) return;
                                      onUnitChange(unit.key, val);
                                      if (isAiParameter) {
                                        const nextValues = { ...srcValues, [unit.key]: val };
                                        fields.forEach((candidate) => {
                                          const kind = calculatedAiFieldKind(candidate.label);
                                          if (!kind) return;
                                          expandAiAwareFieldForItem(candidate, item.commonName, { category: petitionCategory }, true)
                                            .forEach((derivedUnit) => {
                                    const substance = aiSubstanceFromKey(derivedUnit.key);
                                    onUnitChange(derivedUnit.key, formatCalculatedAi(calculateAi(nextValues, densityForAi(nextValues, condCtx, substance, densityEntries, hasSgParam), substance, item.commonName)[kind], { twoDecimals: kind === 'ai' && aiReportsTwoDecimals(item.commonName) }));
                                  });
                                        });
                                        if ([MID_LEVEL_STANDARD_LABEL, CCS_CONC_LABEL].includes(unit.key.split('::')[0])) {
                                          const sfx = unit.key.includes('::') ? '::' + unit.key.split('::')[1] : '';
                                          const nextCcs = calculateCcsFromValues(nextValues, aiSubstanceFromKey(unit.key));
                                          onUnitChange(CCS_DIFFERENCE_LABEL + sfx, nextCcs.difference == null ? '' : nextCcs.difference.toFixed(2));
                                          onUnitChange(CCS_RESULT_LABEL + sfx, nextCcs.result);
                                        }
                                      }
                                      // Manual edit after a pull → mark provenance as edited (once).
                                      if (scalarExtras && provenance && provenance.source === 'instrument' && String(val) !== String(provenance.rawValue ?? '')) {
                                        onUnitChange(sourceLabel, JSON.stringify({ ...provenance, source: 'instrument-edited' }));
                                      }
                                    }}
                                    onNoteChange={(val) => onUnitChange(noteLabel, val)}
                                    conditionalPending={isOutputMode ? false : (!!unit.field.conditionalMode && !resolved)}
                                    resolvedStandardText={isOutputMode ? undefined : resolvedStandardText}
                                    outputResult={outputResult}
headerMeta={ccsFieldKind === 'result' ? <span className="whitespace-nowrap text-xs text-muted-foreground">เกณฑ์ ≤ 10%</span> :
                                      labelToleranceInfo?.criteriaText ? (
                                        <span className="text-xs text-muted-foreground whitespace-pre-line">
                                          {labelToleranceInfo.criteriaText}
                                        </span>
                                      ) : undefined}
                                  />
                                  {labelToleranceInfo?.badge && (
                                    <div className="mt-1">
                                      <span className={`inline-block rounded border px-1.5 py-0.5 text-[11px] ${labelToleranceInfo.badge.cls}`}>
                                        {labelToleranceInfo.badge.text}
                                      </span>
                                    </div>
                                  )}
                                  {aiFieldKind === 'ai' && calculatedAi?.sampleAverage != null && calculatedAi.ai == null && (
                          <p className="mt-1 text-xs text-muted-foreground">รอค่า ถพ.</p>
                        )}
                        {beforeRef != null && beforeRef !== '' ? (
                                    <p className="text-[10px] text-muted-foreground mt-0.5">
                                      ก่อน: <span className="font-mono">{String(beforeRef)}</span>
                                    </p>
                                  ) : null}
                                </div>
                              );
                            };

                            // Field-grid for one value-object (flat dict or one entry).
                            const renderEditGrid = (
                              srcValues: Record<string, unknown>,
                              onUnitChange: (label: string, val: unknown, options?: { autoFilled?: boolean }) => void,
                              saveInfoSrc: Record<string, FieldSaveInfo> | undefined,
                              scalarExtras: boolean,
                            ) => {
                              const isAiParameter = isAiParameterFields(param.valueFields ?? []);
                              const renderField = (field: ParameterValueField) => {
                                if (field.type === 'reference') {
                                  const { value: refValue, sourceName } = resolveReference(item.seq, field);
                                  return (
                                    <ReferenceFieldDisplay
                                      key={field.label}
                                      field={field}
                                      resolvedValue={refValue}
                                      sourceName={sourceName}
                                    />
                                  );
                                }
                                const units = expandAiAwareFieldForItem(field, item.commonName, { category: petitionCategory }, isAiParameter);
                                return units.map((unit) => renderEditUnit(unit, srcValues, onUnitChange, saveInfoSrc, scalarExtras));
                              };
                              const assignedSubstanceKeys = isFullAccess ? null : itemSubstanceKeysForAssignee(petition, item, user);
                              const aiSubstances = isAiParameter
                                ? aiSubstancesForItem(item.commonName).filter((substance) => assignedSubstanceKeys === null || assignedSubstanceKeys.has(substance.key))
                                : [];
                              if (isAiParameter && isMancozebItem(item.commonName)) {
                                // MANCOZEB: ใบคำนวณไทเทรต 0.1 N I2 แทนชุด Area Inj / % Sample
                                const mczNext: Record<string, unknown> = { ...srcValues };
                                const onMczChange = (key: string, val: unknown) => {
                                  onUnitChange(key, val);
                                  mczNext[key] = val;
                                  fields.forEach((candidate) => {
                                    if (calculatedAiFieldKind(candidate.label) !== 'ai') return;
                                    expandAiAwareFieldForItem(candidate, item.commonName, { category: petitionCategory }, true).forEach((derivedUnit) => {
                                      const substance = aiSubstanceFromKey(derivedUnit.key);
                                      onUnitChange(derivedUnit.key, formatCalculatedAi(calculateAi(mczNext, densityForAi(mczNext, condCtx, substance, densityEntries, hasSgParam), substance).ai, { twoDecimals: aiReportsTwoDecimals(item.commonName) }));
                                    });
                                  });
                                };
                                const mczAiOnly = (field: ParameterValueField) => field.type !== 'reference' && calculatedAiFieldKind(field.label) === 'ai';
                                const mczAiFields = fields.filter(mczAiOnly);
                                const mczOther = fields.filter((field) => (field.type === 'reference' || !isAiSetFieldLabel(field.label)) && !mczAiOnly(field));
                                return (
                                  <div className="space-y-4 pl-2">
                                    {mczOther.length > 0 && (
                                      <section className="space-y-3 rounded-lg border border-border bg-card p-3">
                                        <h4 className="text-base font-semibold text-foreground">ข้อมูลเพิ่มเติม</h4>
                                        <div className={AI_FIELD_GRID_CLASS}>{mczOther.map(renderField)}</div>
                                      </section>
                                    )}
                                    <MancozebGrid
                                      values={srcValues}
                                      onChange={onMczChange}
                                      disabled={fieldDisabled}
                                      density={densityForAi(srcValues, condCtx, 'mancozeb', densityEntries, hasSgParam)}
                                      mobileIndex={calcSampleIndex[item.seq] ?? 0}
                                      onMobileIndexChange={setCalcIndexFor(item.seq)}
                                      mobileInlineNav={!hasActionBar}
                                    />
                                    {mczAiFields.length > 0 && (
                                      <section className="space-y-3 rounded-lg border border-border border-l-4 border-l-primary bg-card p-3 shadow-sm">
                                        <AiSectionHeading section={AI_FIELD_SECTIONS[5]} />
                                        <div className={AI_FIELD_GRID_CLASS}>{mczAiFields.map(renderField)}</div>
                                      </section>
                                    )}
                                  </div>
                                );
                              }
                              if (isAiParameter && isPaclobutrazolItem(item.commonName)) {
                                // PACLOBUTRAZOL: ตาราง Internal standard แทนชุด Area Inj / % Sample
                                // %AI = Report %W/V ของใบคำนวณ — คำนวณใหม่ทุกครั้งที่แก้ค่าในตาราง
                                const pbzNext: Record<string, unknown> = { ...srcValues };
                                const onPbzChange = (key: string, val: unknown) => {
                                  onUnitChange(key, val);
                                  pbzNext[key] = val;
                                  fields.forEach((candidate) => {
                                    if (calculatedAiFieldKind(candidate.label) !== 'ai') return;
                                    expandAiAwareFieldForItem(candidate, item.commonName, { category: petitionCategory }, true).forEach((derivedUnit) => {
                                      const substance = aiSubstanceFromKey(derivedUnit.key);
                                      onUnitChange(derivedUnit.key, formatCalculatedAi(calculateAi(pbzNext, densityForAi(pbzNext, condCtx, substance, densityEntries, hasSgParam), substance).ai, { twoDecimals: aiReportsTwoDecimals(item.commonName) }));
                                    });
                                  });
                                };
                                const aiOnly = (field: ParameterValueField) => field.type !== 'reference' && calculatedAiFieldKind(field.label) === 'ai';
                                const pbzAiFields = fields.filter(aiOnly);
                                const pbzCalc = calculateAi(srcValues, densityForAi(srcValues, condCtx, '', densityEntries, hasSgParam), '', item.commonName);
                                const pbzTolerance = pbzAiFields[0] ? expandFieldForItem(pbzAiFields[0], item.commonName, { category: petitionCategory })[0]?.labelTolerance : undefined;
                                return (
                                  <div className="grid gap-4 pl-2 min-[1200px]:grid-cols-[minmax(0,1fr)_22rem] min-[1200px]:items-start">
                                  <div className="min-w-0 space-y-4">
                                    {/* แยกกล่องสีเหมือนสารอื่น โดยผลวิเคราะห์อยู่ใต้ตาราง Internal standard */}
                                    {(() => {
                                      const shown = fields.filter((field) => (field.type === 'reference' || !isAiSetFieldLabel(field.label) || isPbzAreaFieldLabel(field.label)) && !aiOnly(field));
                                      const knownLabels = new Set<string>(AI_FIELD_SECTIONS.flatMap((section) => [...section.labels]));
                                      return [
                                        ...AI_FIELD_SECTIONS.filter((section) => section.title !== 'ผลวิเคราะห์').map((section) => ({ ...section, fields: shown.filter((field) => (section.labels as readonly string[]).includes(field.label)) })),
                                        { title: 'ข้อมูลเพิ่มเติม', labels: [], className: 'border-border bg-card', fields: shown.filter((field) => !knownLabels.has(field.label)) },
                                      ].filter((section) => section.fields.length > 0).map((section) => (
                                        <section key={section.title} className={cn('space-y-3 rounded-lg border p-3', section.className)}>
                                          <AiSectionHeading section={section} />
                                          <div className={AI_FIELD_GRID_CLASS}>{section.fields.map(renderField)}</div>
                                        </section>
                                      ));
                                    })()}
                                    <PaclobutrazolGrid
                                      values={srcValues}
                                      onChange={onPbzChange}
                                      disabled={fieldDisabled}
                                      petitionId={String(petition._id ?? '')}
                                      itemSeq={item.seq}
                                      density={densityForAi(srcValues, condCtx, 'paclobutrazol', densityEntries, hasSgParam)}
                                      analyst={user?.name}
                                      mobileIndex={calcSampleIndex[item.seq] ?? 0}
                                      onMobileIndexChange={setCalcIndexFor(item.seq)}
                                      mobileInlineNav={!hasActionBar}
                                      header={{
                                        sampleNo: itemSubmissionNoText(petition, item, 'lab') || petition.petitionNo,
                                        tradeName: item.sampleName,
                                        commonName: item.commonName,
                                        formula: /\d+(?:\.\d+)?\s*%\s*[A-Z]{2,3}\b/i.exec(String(item.sampleName ?? ''))?.[0],
                                      }}
                                    />
                                    {pbzAiFields.length > 0 && (
                                      <section className="space-y-3 rounded-lg border border-border border-l-4 border-l-primary bg-card p-3 shadow-sm">
                                        <AiSectionHeading section={AI_FIELD_SECTIONS[5]} />
                                        <div className={AI_FIELD_GRID_CLASS}>{pbzAiFields.map(renderField)}</div>
                                      </section>
                                    )}
                                  </div>
                                  <AiCalculationSummary values={srcValues} commonName={item.commonName} ai={pbzCalc.ai} areaRsd={pbzCalc.areaRsd} focusedKey={focusedKey} tolerance={pbzTolerance} internalStd />
                                  </div>
                                );
                              }
                              if (aiSubstances.length === 0) {
                                if (isAiParameter) {
                                  const knownLabels = new Set<string>(AI_FIELD_SECTIONS.flatMap((section) => [...section.labels]));
                                  const sections = [
                                    ...AI_FIELD_SECTIONS.map((section) => ({ ...section, fields: fields.filter((field) => (section.labels as readonly string[]).includes(field.label)) })),
                                    { title: 'ข้อมูลเพิ่มเติม', labels: [], className: 'border-border bg-card', fields: fields.filter((field) => !knownLabels.has(field.label)) },
                                  ].filter((section) => section.fields.length > 0);
                                  return (
                                    <div className="grid gap-4 pl-2 min-[1200px]:grid-cols-[minmax(0,1fr)_22rem] min-[1200px]:items-start">
                                      <div className="space-y-4">
                                        <Alert>
                                          <AlertCircle className="h-4 w-4" />
                                          <AlertDescription>ข้อมูล Standard, Area Injection, CCS และ Control Sample จะเติมให้อัตโนมัติในตัวอย่างชื่อยาเดียวกัน โดยยังแก้ไขแต่ละตัวอย่างได้</AlertDescription>
                                        </Alert>
                                        {sections.map((section) => (
                                          <section key={section.title} className={cn('space-y-3 rounded-lg border p-3', section.className)}>
                                            <AiSectionHeading section={section} />
                                            <div className={AI_FIELD_GRID_CLASS}>
                                              {section.fields.map(renderField)}
                                            </div>
                                          </section>
                                        ))}
                                      </div>
                                    {(() => {
                                      const calc = calculateAi(srcValues, densityForAi(srcValues, condCtx, '', densityEntries, hasSgParam), '', item.commonName);
                                      const aiField = fields.find((field) => calculatedAiFieldKind(field.label) === 'ai');
                                      const tolerance = aiField ? expandFieldForItem(aiField, item.commonName, { category: petitionCategory })[0]?.labelTolerance : undefined;
                                      return <AiCalculationSummary values={srcValues} commonName={item.commonName} ai={calc.ai} areaRsd={calc.areaRsd} sampleRsd={calc.sampleRsd} focusedKey={focusedKey} tolerance={tolerance} />;
                                    })()}
                                    </div>
                                  );
                                }
                                return (
                                  <div className={cn('grid grid-cols-1 gap-4 pl-2', isAiParameter ? 'sm:grid-cols-6' : 'sm:grid-cols-2')}>
                                    {fields.map(renderField)}
                                  </div>
                                );
                              }
                              // ยาผสม: แสดงชุด %AI แยกกล่องต่อสาร แล้วจึงแสดงช่องอื่นที่ใช้ร่วมกัน
                              const unitsByField = fields.map((field) => ({
                                field,
                                units: field.type === 'reference'
                                  ? []
                                  : expandAiAwareFieldForItem(field, item.commonName, { category: petitionCategory }, true),
                              }));
                              const isSubstanceSetField = ({ field, units }: (typeof unitsByField)[number]) =>
                                field.type !== 'reference' && units.length > 0 && units.every((unit) => unit.substanceName !== undefined);
                              const sharedFields = unitsByField.filter((entry) => !isSubstanceSetField(entry)).map((entry) => entry.field);
                              return (
                                <div className="grid gap-4 pl-2 min-[1200px]:grid-cols-[minmax(0,1fr)_22rem] min-[1200px]:items-start">
                                  <div className="space-y-4">
                                  {aiSubstances.map((substance, si) => (
                                    <section key={substance.key} className="space-y-3 rounded-lg border border-border p-3" aria-label={`ชุด %AI สารที่ ${si + 1}: ${substance.name}`}>
                                      <h4 className="-m-3 mb-0 rounded-t-lg bg-accent px-3 py-2 text-base font-bold text-foreground">
                                        สารที่ {si + 1}: {substance.name}
                                      </h4>
                                      {(() => {
                                        const subUnits = unitsByField.filter(isSubstanceSetField).flatMap(({ units }) => units
                                          .filter((unit) => matchSubstanceKey(unit.substanceName ?? '') === substance.key)
                                          .map((unit) => (calculatedAiFieldKind(unit.field.label) === 'ai'
                                            ? unit
                                            : { ...unit, field: { ...unit.field, label: stripAiSubstanceSuffix(unit.field.label) } })));
                                        return AI_FIELD_SECTIONS.map((section) => {
                                          const inSection = subUnits.filter((unit) => (section.labels as readonly string[]).includes(unit.field.label) || (section.title === 'ผลวิเคราะห์' && calculatedAiFieldKind(unit.field.label) === 'ai'));
                                          if (inSection.length === 0) return null;
                                          return (
                                            <div key={section.title} className={cn('space-y-3 rounded-lg border p-3', section.className)}>
                                              <AiSectionHeading section={section} compact />
                                              <div className={AI_FIELD_GRID_CLASS}>
                                                {inSection.map((unit) => renderEditUnit(unit, srcValues, onUnitChange, saveInfoSrc, scalarExtras))}
                                              </div>
                                            </div>
                                          );
                                        });
                                      })()}
                                    </section>
                                  ))}
                                  {sharedFields.length > 0 && (
                                    (() => {
                                      const knownLabels = new Set<string>(AI_FIELD_SECTIONS.flatMap((section) => [...section.labels]));
                                      const sharedSections = [
                                        ...AI_FIELD_SECTIONS.map((section) => ({ ...section, fields: sharedFields.filter((field) => (section.labels as readonly string[]).includes(field.label)) })),
                                        { title: 'ข้อมูลเพิ่มเติม', labels: [], className: 'border-border bg-card', fields: sharedFields.filter((field) => !knownLabels.has(field.label)) },
                                      ].filter((section) => section.fields.length > 0);
                                      return sharedSections.map((section) => (
                                        <section key={section.title} className={cn('space-y-3 rounded-lg border p-3', section.className)}>
                                          <AiSectionHeading section={section} />
                                          <div className={AI_FIELD_GRID_CLASS}>
                                            {section.fields.map(renderField)}
                                          </div>
                                        </section>
                                      ));
                                    })()
                                  )}
                                  </div>
                                  <div className="space-y-4 min-[1200px]:sticky min-[1200px]:top-16">
                                    {aiSubstances.map((substance) => {
                                      const calc = calculateAi(srcValues, densityForAi(srcValues, condCtx, substance.key, densityEntries, hasSgParam), substance.key, item.commonName);
                                      const tolerance = unitsByField.flatMap(({ units }) => units).find((unit) => calculatedAiFieldKind(unit.field.label) === 'ai' && matchSubstanceKey(unit.substanceName ?? '') === substance.key)?.labelTolerance;
                                      return <AiCalculationSummary key={substance.key} values={srcValues} substance={substance.key} title={substance.name} commonName={substance.raw} ai={calc.ai} areaRsd={calc.areaRsd} sampleRsd={calc.sampleRsd} focusedKey={focusedKey} tolerance={tolerance} />;
                                    })}
                                  </div>
                                </div>
                              );
                            };

                            if (param.multiEntry) {
                              // Per-entry rendering. Saved entries come from entries[]; the
                              // number of cards shown is user-driven (เพิ่มรายการ), never auto.
                              // Entry writes route through handleEntryFieldChange (no instrument-pull).
                              const savedRows = entriesByKey[k] ?? [];
                              const savedCount = savedRows.length;
                              const shown = Math.max(entryRowCounts[k] ?? 0, savedCount, 1);
                              const removeRow = (ei: number) => {
                                if (ei < savedCount) handleRemoveEntry(petition, item, param, ei);
                                setEntryRowCounts((c) =>
                                  c[k] == null ? c : { ...c, [k]: Math.max(c[k] - 1, 1) },
                                );
                              };
                              return (
                                <div className="space-y-4">
                                  {manualSgInput}
                                  {Array.from({ length: shown }, (_, ei) => {
                                    const entryValues = savedRows[ei] ?? {};
                                    const canRemove = !fieldDisabled && (shown > 1 || ei < savedCount);
                                    return (
                                      <div key={ei} className="rounded-lg border border-border p-3 space-y-2">
                                        <div className="flex items-center gap-2">
                                          <span className="text-xs font-semibold text-muted-foreground flex-1">
                                            รายการที่ {ei + 1}
                                          </span>
                                          {canRemove && (
                                            <Button
                                              type="button"
                                              variant="ghost"
                                              size="sm"
                                              className="text-red-500 hover:text-red-600"
                                              onClick={() => removeRow(ei)}
                                            >
                                              ลบรายการ
                                            </Button>
                                          )}
                                        </div>
                                        {renderEditGrid(
                                          entryValues,
                                          (label, val) => handleEntryFieldChange(petition, item, param, ei, label, val),
                                          undefined,
                                          false,
                                        )}
                                      </div>
                                    );
                                  })}
                                  {!fieldDisabled && (
                                    <Button
                                      type="button"
                                      variant="outline"
                                      size="sm"
                                      onClick={() => setEntryRowCounts((c) => ({ ...c, [k]: shown + 1 }))}
                                    >
                                      + เพิ่มรายการ
                                    </Button>
                                  )}
                                </div>
                              );
                            }

                            const onScalarChange = (label: string, val: unknown, options?: { autoFilled?: boolean }) => handleFieldChange(petition, item, param, label, val, effectivePhase, options);
                            // PACLOBUTRAZOL แสดงช่อง Area Inj / Average / %RSD แบบไม่แยกสาร → ใช้ key เดียวกับที่แสดง
                            const pbzItem = isPaclobutrazolItem(item.commonName);
                            const aiUnitKeys = isAiParameterFields(param.valueFields ?? []) && !fieldDisabled
                              ? [...new Set(fields.flatMap((field) => expandAiAwareFieldForItem(field, item.commonName, { category: petitionCategory }, true)
                                .map((unit) => (pbzItem && isPbzAreaFieldLabel(field.label) ? field.label : unit.key))))]
                              : [];
                            // เติมค่า calibration อัตโนมัติเฉพาะสารที่ตัวเองรับผิดชอบ — กันสารของอีกคนถูกบันทึกก่อนเขารับงาน
                            const ownDailyKeys = isFullAccess ? null : itemSubstanceKeysForAssignee(petition, item, user);
                            const dailyKeys = aiUnitKeys.filter((key) => DAILY_CALIBRATION_LABELS.includes(key.split('::', 1)[0])
                              && (ownDailyKeys === null || !key.includes('::') || ownDailyKeys.has(key.split('::')[1])));
                            const savedResult = dailyKeys.length ? savedResults.find((result) => result.itemSeq === item.seq && result.parameterId === param._id) : undefined;
                            const areaDerivedKeys = aiUnitKeys.flatMap((key) => {
                              const kind = calculatedAiFieldKind(key.split('::', 1)[0]);
                              return kind === 'areaAverage' || kind === 'areaRsd' ? [{ key, kind }] : [];
                            });
                            return (
                              <>
                                {manualSgInput}
                                {dailyKeys.length > 0 && <DailyCalibrationPrefill keys={dailyKeys} values={phaseValues[k] ?? {}} savedValues={effectivePhase === 2 ? savedResult?.valuesPhase2 : savedResult?.values} onChange={onScalarChange} commonName={item.commonName ?? ''} areaDerivedKeys={areaDerivedKeys} storageKey={`${petition._id}:${k}`} />}
                                {renderEditGrid(phaseValues[k] ?? {}, onScalarChange, phaseSaves[k], true)}
                              </>
                            );
                          })()}
                          <ParameterRemarkField
                            value={remarkOf(item, param)}
                            disabled={isLocked || !canEditItem(item) || viewOnly || editSessionLocksItem(item) || (isSlipSaved(item) && !editSessionAllowsItem(item)) || additionalSampleOpen || submitting || loadedResultsKey !== resultsKey}
                            onSave={(remark) => saveRemark(item, param, remark)}
                          />
                        </div>
                      );
                    })}

                    {/* Shared QC parameters (read-only) */}
                    {sharedQcParams.map((param) => {
                      const k = resultKey(item.seq, param._id!);
                      const fields = aiFieldsForParameter(visibleFields(param, effectivePhase, item));
                      if (fields.length === 0) return null;
                      // Build the condition context for resolving conditionalMode standards:
                      // sameParam = this parameter's live values; otherParams = each OTHER
                      // matched parameter's live values for the same item, keyed by parameterId.
                      const condCtx: ConditionContext = {
                        sameParam: phaseValues[k] ?? {},
                        otherParams: (() => {
                          const out: Record<string, Record<string, unknown>> = {};
                          matchedParams.forEach((p) => {
                            if (!p._id || p._id === param._id) return;
                            out[String(p._id)] = phaseValues[resultKey(item.seq, p._id)] ?? {};
                          });
                          return out;
                        })(),
                      };
                      const sharedAbnormalCount = countAbnormalForParam(item, param);
                      return (
                        <div
                          key={param._id}
                          className={cn('space-y-3 rounded-lg border p-3', sharedAbnormalCount > 0 ? 'border-red-300 bg-red-50/40' : 'bg-indigo-50/40 border-indigo-100')}
                          data-abnormal={sharedAbnormalCount > 0 ? 'true' : undefined}
                        >
                          <div className="flex items-center gap-2">
                            <h3 className={cn('text-sm font-semibold flex-1', sharedAbnormalCount > 0 ? 'text-red-700' : 'text-foreground')}>
                              {param.name}
                            </h3>
                            {sharedAbnormalCount > 0 && (
                              <Badge role="alert" className="gap-1 bg-red-100 text-red-700 text-[11px] font-semibold hover:bg-red-100">
                                <AlertTriangle className="h-3.5 w-3.5" />
                                ค่าผิดปกติ {sharedAbnormalCount} รายการ
                              </Badge>
                            )}
                            <Badge className="bg-indigo-100 text-indigo-800 text-[10px] font-semibold uppercase hover:bg-indigo-100">
                              QC กรอกแล้ว
                            </Badge>
                            {param.hasPhases && (
                              <Badge className="bg-amber-50 text-amber-800 text-[10px] font-semibold uppercase hover:bg-amber-50">
                                Phase {effectivePhase}
                              </Badge>
                            )}
                            {param.note && (
                              <span className="text-xs text-muted-foreground">{param.note}</span>
                            )}
                          </div>
                          {(() => {
                            // Read-only render of one render-unit from a value-object.
                            // Field-level `multiple` lists each array value read-only
                            // (no add/remove inputs); scalar uses the read-only TestField.
                            const renderReadUnit = (
                              unit: RenderFieldUnit,
                              srcValues: Record<string, unknown>,
                              saveInfoSrc: Record<string, FieldSaveInfo> | undefined,
                            ) => {
                              const noteLabel = noteLabelFor(unit.key);
                              const effectiveField = unit.field.conditionalMode
                                ? resolveFieldStandard(unit.field, condCtx)
                                : unit.field;
                              const resolved = unit.field.conditionalMode
                                ? resolveStandard(unit.field, condCtx)
                                : null;
                              const resolvedStandardText = resolved
                                ? `${describeResolvedStandard(resolved, unit.field.unit ?? '')}${resolved.matchedRuleLabel ? ` (${resolved.matchedRuleLabel})` : ''}`
                                : undefined;
                              const isOutputMode = unit.field.conditionalMode && unit.field.conditionalResult === 'output';
                              const outputResult = isOutputMode ? resolveConditionalOutput(unit.field, condCtx) : null;
                              const labelToleranceInfo = unit.labelTolerance
                                ? (() => {
                                    const rv = resolveLabLabelTolerance(unit.labelTolerance.std, unit.labelTolerance.rawSpec, srcValues[unit.key]);
                                    return {
                                      criteriaText: formatLabLabelToleranceRange(rv, unit.field.unit ?? ''),
                                      badge: labelToleranceBadge(rv.status, rv.center),
                                    };
                                  })()
                                : null;

                              if (unit.field.multiple) {
                                const arr = readMultiple(srcValues, unit.key);
                                return (
                                  <div key={unit.key} className="space-y-2 rounded-md border border-border p-2">
                                    <p className="text-sm font-medium text-foreground">
                                      {unit.field.label}
                                      {unit.field.unit && <span className="text-muted-foreground font-normal ml-1">({unit.field.unit})</span>}
                                    </p>
                                    {arr.length === 0 ? (
                                      <p className="text-xs text-muted-foreground italic">— ไม่มีค่า —</p>
                                    ) : (
                                      arr.map((rowVal, i) => (
                                        <TestField
                                          key={i}
                                          field={{ ...effectiveField, label: `ค่าที่ ${i + 1}`, multiple: false, required: false }}
                                          item={item}
                                          itemGroupIds={idsFor(item)}
                                          value={rowVal ?? ''}
                                          noteValue={''}
                                          readOnly
                                          onChange={() => {}}
                                          onNoteChange={() => {}}
                                        />
                                      ))
                                    )}
                                  </div>
                                );
                              }

                              return (
                                <div key={unit.key}>
                                  <TestField
                                    field={effectiveField}
                                    item={item}
                                    itemGroupIds={idsFor(item)}
                                    value={unit.field.label === SG_FIELD_LABEL ? formatSpecificGravity(srcValues[unit.key]) : srcValues[unit.key] ?? ''}
                                    noteValue={srcValues[noteLabel] ?? ''}
                                    saveInfo={saveInfoSrc?.[unit.key]}
                                    noteSaveInfo={saveInfoSrc?.[noteLabel]}
                                    readOnly
                                    onChange={() => {}}
                                    onNoteChange={() => {}}
                                    conditionalPending={isOutputMode ? false : (!!unit.field.conditionalMode && !resolved)}
                                    resolvedStandardText={isOutputMode ? undefined : resolvedStandardText}
                                    outputResult={outputResult}
                                    headerMeta={
                                      labelToleranceInfo?.criteriaText ? (
                                        <span className="text-xs text-muted-foreground">
                                          {labelToleranceInfo.criteriaText}
                                        </span>
                                      ) : undefined
                                    }
                                  />
                                  {labelToleranceInfo?.badge && (
                                    <div className="mt-1">
                                      <span className={`inline-block rounded border px-1.5 py-0.5 text-[11px] ${labelToleranceInfo.badge.cls}`}>
                                        {labelToleranceInfo.badge.text}
                                      </span>
                                    </div>
                                  )}
                                </div>
                              );
                            };

                            const renderReadGrid = (
                              srcValues: Record<string, unknown>,
                              saveInfoSrc: Record<string, FieldSaveInfo> | undefined,
                            ) => (
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pl-2">
                                {fields.map((field) => {
                                  if (field.type === 'reference') {
                                    const { value: refValue, sourceName } = resolveReference(item.seq, field);
                                    return (
                                      <ReferenceFieldDisplay
                                        key={field.label}
                                        field={field}
                                        resolvedValue={refValue}
                                        sourceName={sourceName}
                                      />
                                    );
                                  }
                                  const units = expandFieldForItem(field, item.commonName, { category: petitionCategory });
                                  return units.map((unit) => renderReadUnit(unit, srcValues, saveInfoSrc));
                                })}
                              </div>
                            );

                            if (param.multiEntry) {
                              // Read-only: one card per saved entry (no trailing add card).
                              const entryRows = getEntryValues({ entries: entriesByKey[k] }, param);
                              if (entryRows.length === 0) {
                                return <p className="text-xs text-muted-foreground italic pl-2">— QC ยังไม่กรอกรายการ —</p>;
                              }
                              // ถ้าเป็นพารามิเตอร์ ค่า ถพ. และมีหลายค่า → ให้ Lab เลือกค่าที่จะลงในใบคำขอรับบริการ
                              const isSgParam = (param.valueFields ?? []).some((f) => f.label === SG_FIELD_LABEL);
                              const showFormPicker = isSgParam && entryRows.length > 1;
                              const rawChosen = Number(values[k]?.[FORM_ENTRY_INDEX_KEY] ?? 0);
                              const chosenIdx =
                                Number.isFinite(rawChosen) && rawChosen >= 0 && rawChosen < entryRows.length
                                  ? rawChosen
                                  : 0;
                              return (
                                <div className="space-y-4">
                                  {showFormPicker && (
                                    <div className="flex items-center gap-2 rounded-md border border-primary/30 bg-card px-3 py-2 text-card-foreground">
                                      <span className="text-xs font-semibold text-muted-foreground">ค่าที่ใช้ในใบคำขอรับบริการ:</span>
                                      <Select
                                        value={String(chosenIdx)}
                                        onValueChange={(v) =>
                                          handleFieldChange(petition, item, param, FORM_ENTRY_INDEX_KEY, Number(v), 1)
                                        }
                                        disabled={isLocked}
                                      >
                                        <SelectTrigger className="h-8 w-40 text-sm">
                                          <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                          {entryRows.map((ev, ei) => {
                                            const sgValue = readSpecificGravityEntryValue(ev, SG_FIELD_LABEL);
                                            return (
                                              <SelectItem key={ei} value={String(ei)}>
                                                รายการที่ {ei + 1}
                                                {sgValue != null && sgValue !== '' ? ` (${sgValue})` : ''}
                                              </SelectItem>
                                            );
                                          })}
                                        </SelectContent>
                                      </Select>
                                    </div>
                                  )}
                                  {entryRows.map((entryValues, ei) => (
                                    <div
                                      key={ei}
                                      className={`rounded-lg border p-3 space-y-2 ${
                                        showFormPicker && ei === chosenIdx
                                          ? 'border-primary/50 bg-primary/10'
                                          : 'border-border'
                                      }`}
                                    >
                                      <span className="text-xs font-semibold text-muted-foreground">
                                        รายการที่ {ei + 1}
                                        {showFormPicker && ei === chosenIdx && (
                                          <span className="ml-1 text-primary">← ใช้บนฟอร์ม</span>
                                        )}
                                      </span>
                                      {renderReadGrid(entryValues, undefined)}
                                    </div>
                                  ))}
                                </div>
                              );
                            }

                            return renderReadGrid(phaseValues[k] ?? {}, phaseSaves[k]);
                          })()}
                        </div>
                      );
                    })}
                  </>
                )}
              </CardContent>
            </Card>
          );
        })}

        {/* banner เหตุผลส่งกลับ + ช่องอธิบายทำใหม่ (เฉพาะตอนยังกรอก/แก้อยู่) */}
        {!isLocked && petition.labReturnNote && (
          <div className="rounded-lg border border-orange-200 bg-orange-50 p-4 space-y-2">
            <p className="text-sm font-semibold text-orange-700 flex items-center gap-1">
              <RotateCcw className="h-4 w-4" /> ถูกส่งกลับให้แก้ไข
            </p>
            <p className="text-sm text-orange-800">{petition.labReturnNote}</p>
            <label className="block text-xs font-medium text-muted-foreground mt-2">อธิบายว่าทำใหม่อย่างไร (จำเป็น)</label>
            <textarea
              value={redoExplanation}
              onChange={(e) => setRedoExplanation(e.target.value)}
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm min-h-[80px] text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-orange-400"
              placeholder="เช่น คาลิเบรตเครื่องใหม่แล้วทดสอบซ้ำ"
            />
          </div>
        )}

        <AdditionalSampleRequestDialog
          key={petition._id}
          petition={petition}
          side="lab"
          items={labItems.filter((item) => matchLabParametersForItem(petition, item, allParameters, idsFor(item), densitySources).some((parameter) => parameter.scope === 'lab'))}
          open={additionalSampleOpen}
          onOpenChange={setAdditionalSampleOpen}
          beforeSubmit={autosaves.flush}
          onRequested={setRequestedPetition}
        />

        {pendingSample && (
          <div role="status" className="rounded-lg border bg-card p-4 space-y-2">
            <Badge variant="yellow-soft">รอรับตัวอย่างเพิ่ม (LAB)</Badge>
            <p className="text-sm text-muted-foreground">{pendingSample.reason} — ยังแก้ไขหรือปิดผลตรวจฝั่ง LAB ไม่ได้จนกว่าจะรับรอบนี้</p>
          </div>
        )}

        {/* Action buttons stay available until Lab approval. */}
        {hasActionBar && (
          <div className="fixed bottom-[var(--mobile-bottom-nav-h,0px)] left-0 right-0 z-50 md:bottom-0 md:left-[var(--app-sidebar-w)] px-4 sm:px-6 py-3 border-t border-border bg-background/95 shadow-[0_-4px_20px_rgba(0,0,0,0.08)] backdrop-blur flex flex-wrap items-center justify-end gap-2 sm:gap-3">
            {showCalcNav && activeLabItem && (
              <Button
                type="button"
                variant="outline"
                className="order-first flex-1 gap-1 px-2 md:hidden"
                aria-label="Sample ก่อนหน้า"
                disabled={activeCalcIndex === 0}
                onClick={() => setCalcIndexFor(activeLabItem.seq)(activeCalcIndex - 1)}
              >
                <ChevronLeft className="h-4 w-4" />
                <span className="truncate"><span className="hidden min-[430px]:inline">Sample </span>ก่อนหน้า</span>
              </Button>
            )}
            {showCalcNav && activeLabItem && (
              <Button
                type="button"
                variant="outline"
                className="order-last flex-1 gap-1 px-2 md:hidden"
                aria-label="Sample ถัดไป"
                disabled={activeCalcIndex >= calcSampleCount - 1}
                onClick={() => setCalcIndexFor(activeLabItem.seq)(activeCalcIndex + 1)}
              >
                <span className="truncate"><span className="hidden min-[430px]:inline">Sample </span>ถัดไป</span>
                <ChevronRight className="h-4 w-4" />
              </Button>
            )}
            {abnormalCount > 0 && labReceivedAt(petition) && (
              <Button variant="outline" onClick={() => setAdditionalSampleOpen(true)} disabled={submitting || additionalSampleOpen || loadedResultsKey !== resultsKey}>ขอตัวอย่างเพิ่ม</Button>
            )}
            {viewOnly ? (
              <>
                {!clearLocked && <Button variant="outline" onClick={() => setReasonDialog('clear')} disabled={submitting || loadedResultsKey !== resultsKey} className="gap-2">
                  <RotateCcw className="h-4 w-4" />
                  ล้างค่า
                </Button>}
                <Button variant="primary" onClick={() => setReasonDialog('edit')} disabled={submitting || loadedResultsKey !== resultsKey} className="gap-2">
                  <Pencil className="h-4 w-4" />
                  แก้ไข
                </Button>
              </>
            ) : isEditingSubmitted ? (
              <>
                <Button variant="outline" onClick={() => void finishEdit('edit-cancel')} disabled={submitting}>
                  ยกเลิก
                </Button>
                <Button variant="primary" onClick={() => void finishEdit('edit-save')} disabled={submitting || loadedResultsKey !== resultsKey || activeSlipItems.some(manualPending)} className="gap-2">
                  {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                  บันทึก
                </Button>
              </>
            ) : (
              <>
              {/* ใบนำส่งของตัวเองกรอกครบ = ปุ่ม "บันทึก" ปิดผลใบนั้น (ไม่ใช่บันทึกแบบร่าง) แล้วการ์ดย้ายไปแท็บเสร็จแล้ว */}
              {multiSlip && !petition.labCompletedAt && savedSlips.has(activeSlip) ? (
              <Button variant="outline" disabled className="gap-2">
                <CheckCircle2 className="h-4 w-4" />
                บันทึกใบนำส่ง {activeSlip} แล้ว
              </Button>
              ) : (
              <Button
                variant={canSubmitAll || canSaveSlip ? 'primary' : 'outline'}
                onClick={canSubmitAll ? handleSubmitResult : canSaveSlip ? handleSaveSlip : handleSaveDraft}
                disabled={submitting || additionalSampleOpen || loadedResultsKey !== resultsKey
                  || (canSubmitAll && sgPendingAll.length > 0) || (canSaveSlip && sgPendingSlip.length > 0)}
                title={(canSubmitAll && sgPendingAll.length) || (canSaveSlip && sgPendingSlip.length) ? labSgPendingMessage(canSubmitAll ? sgPendingAll : sgPendingSlip) : undefined}
                className="gap-2"
              >
                {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : canSubmitAll || canSaveSlip ? <Send className="h-4 w-4" /> : <Save className="h-4 w-4" />}
                {(canSubmitAll && sgPendingAll.length) || (canSaveSlip && sgPendingSlip.length) ? SG_PENDING_LABEL : canSubmitAll || canSaveSlip ? 'บันทึก' : 'บันทึกแบบร่าง'}
              </Button>
              )}
              </>
            )}
          </div>
        )}

        {calculationPages.length > 0 && (
          <PrintPreviewDialog
            open={calculationVariant !== null && !calculationDisabled}
            onOpenChange={(open) => { if (!open) setCalculationVariant(null); }}
            docType="coa"
            title="ใบคำนวณผลวิเคราะห์"
            css={LAB_CALCULATION_CSS}
            orientation="landscape"
          >
            {calculationPages.map((page, index) => (
              <LabCalculationForm key={`${page.reportNo}-${index}`} page={page} variant={calculationVariant ?? 'default'} standardOptions={standardNumbersForSubstance(standardsInUse, page.sample.name)} />
            ))}
          </PrintPreviewDialog>
        )}

        <LabReasonDialog
          open={reasonDialog !== null}
          onOpenChange={(open) => { if (!open) setReasonDialog(null); }}
          title={reasonDialog === 'clear' ? 'ล้างค่าผล Lab' : 'แก้ไขผล Lab'}
          description={reasonDialog === 'clear'
            ? 'ค่าที่กรอกไว้ทั้งหมดจะถูกล้างเหมือนยังไม่เคยกรอก ระบบจะเก็บค่าเดิมและเหตุผลไว้ในประวัติ'
            : 'ระบุเหตุผลที่ต้องแก้ไขผลที่บันทึกแล้ว'}
          confirmLabel={reasonDialog === 'clear' ? 'ล้างค่า' : 'เริ่มแก้ไข'}
          defaultReason={reasonDialog === 'edit' ? 'ใส่ค่าผิด' : ''}
          destructive={reasonDialog === 'clear'}
          onConfirm={handleReasonConfirm}
        />

        {/* รอหัวหน้า Lab ออกผล */}
        {labItems.length > 0 && petition.labCompletedAt && !petition.labApprovedAt && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 flex flex-col items-center gap-3">
            <div className="flex flex-col items-center gap-1">
              <CheckCircle2 className="h-6 w-6 text-amber-500" />
              <p className="text-sm font-semibold text-amber-700 dark:text-amber-300">บันทึกผลแล้ว — รอหัวหน้า Lab ออกผล</p>
              {abnormalCount > 0 && (
                <p className="text-xs text-destructive flex items-center gap-1 mt-1">
                  <AlertTriangle className="h-3.5 w-3.5" />คำร้องนี้มีค่าผิดปกติ {abnormalCount} รายการ
                </p>
              )}
            </div>
          </div>
        )}

        {/* ผล Lab ออกแล้ว */}
        {petition.labApprovedAt && (
          <div className="rounded-lg border border-green-500/30 bg-green-500/10 p-4 flex flex-col items-center gap-2">
            <CheckCircle2 className="h-6 w-6 text-green-500" />
            <p className="text-sm font-semibold text-green-700 dark:text-green-300">ผล Lab ออกแล้ว</p>
            {petition.labApprovedBy && <p className="text-xs text-muted-foreground">โดย {petition.labApprovedBy}</p>}
          </div>
        )}

      </div>
    </AppLayout>
  );
}
