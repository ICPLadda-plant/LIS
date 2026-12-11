import { AlertTriangle, CheckCircle2 } from "lucide-react";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { MediaThumbnails } from "@/components/lis/MediaThumbnails";
import { cn } from "@/lib/utils";
import { CCS_DIFFERENCE_LIMIT } from "@/lib/aiCalculation";
import type { ApprovalFieldRow, ApprovalItemGroup } from "@/lib/qcApprovalRows";

import { displayDrugName } from '@/lib/drugDisplayName';
interface Props {
  groups: ApprovalItemGroup[];
  /** ปุ่ม/สถานะเพิ่มเติมที่หัวการ์ดของแต่ละรายการ (เช่น อนุมัติรายรายการ) */
  renderGroupActions?: (group: ApprovalItemGroup) => ReactNode;
  /** แสดงเฉพาะค่าหลัก (+ค่าผิดปกติ) ที่เหลือพับไว้ใน "ดูรายละเอียดค่าทั้งหมด" */
  collapseExtra?: boolean;
}

// ชื่อสารท้ายช่วงแรกของ label เช่น "Area Inj.1 — ABAMECTIN · รายการที่ 1"
const SUBSTANCE_RE = /\s+—\s+([^—]+)$/;

/** ยาผสม (มี ≥2 สาร) → แยกแถวเป็นกลุ่มต่อสาร และตัดชื่อสารออกจาก label; ยาเดี่ยวคืนกลุ่มเดียว */
export function splitRowsBySubstance(rows: ApprovalFieldRow[]): { substance: string | null; rows: ApprovalFieldRow[] }[] {
  const bySubstance = new Map<string | null, ApprovalFieldRow[]>();
  rows.forEach((row) => {
    const [head, ...rest] = row.label.split(" · ");
    const name = head.match(SUBSTANCE_RE)?.[1].trim() ?? null;
    const label = name ? [head.replace(SUBSTANCE_RE, ""), ...rest].join(" · ") : row.label;
    bySubstance.set(name, [...(bySubstance.get(name) ?? []), { ...row, label }]);
  });
  const names = [...bySubstance.keys()].filter(Boolean);
  if (names.length < 2) return [{ substance: null, rows }];
  return [...bySubstance].map(([substance, rows]) => ({ substance, rows }));
}

// ชื่อที่ผู้อนุมัติคุ้น สำหรับการ์ดค่าหลัก
const TILE_NAMES: [RegExp, string][] = [
  [/^Area %RSD/i, "System suitability %RSD"],
  [/^% Sample %RSD/i, "%RSD of sample"],
];
const tileLabel = (label: string) => TILE_NAMES.reduce((l, [re, name]) => l.replace(re, name), label);

function ResultTile({ row, plain }: { row: ApprovalFieldRow; plain?: boolean }) {
  const pass = /^pass$/i.test(row.value.trim());
  // หน้าออกผล: ค่าที่มีเกณฑ์/ผล Pass-Fail บอกสถานะ ผ่าน/ไม่ผ่าน
  const judged = plain && !!row.value && (!!row.standardText || /^(pass|fail)$/i.test(row.value.trim()));
  const aiOk = judged && !row.abnormal && /^%\s*AI/i.test(row.label);
  return (
    <div className={cn("rounded-lg border bg-card p-3 space-y-1.5", row.abnormal && "border-destructive/50 bg-destructive/5", aiOk && "border-green-500/50 bg-green-50 dark:bg-green-950/20")}>
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs text-muted-foreground break-words">
          {tileLabel(row.label).replace(/\s*·\s*รายการที่ 1$/, "")}{row.unit ? ` (${row.unit})` : null}
        </p>
        {judged ? (
          <Badge variant={row.abnormal ? "red-soft" : "green-soft"} className="shrink-0">{row.abnormal ? "ไม่ผ่าน" : "ผ่าน"}</Badge>
        ) : row.abnormal ? (
          <Badge variant="red-soft" className="shrink-0 gap-1">
            <AlertTriangle className="h-3 w-3" /> ผิดปกติ
          </Badge>
        ) : row.statusText || plain ? null : (
          <Badge variant="green-soft" className="shrink-0">ปกติ</Badge>
        )}
      </div>
      <div className={cn("font-mono text-lg font-semibold break-words", row.abnormal ? "text-destructive" : pass || aiOk ? "text-green-700 dark:text-green-300" : "text-foreground")}>
        {row.mediaUrls && row.mediaUrls.length > 0 ? <MediaThumbnails urls={row.mediaUrls} /> : row.value || "-"}
      </div>
      {row.aiCriteria && (row.aiCriteria.dept || row.aiCriteria.qc) ? (
        <div className="space-y-0.5 text-xs">
          {([["เกณฑ์กรม", row.aiCriteria.dept, row.aiCriteria.deptPass, "text-destructive"], ["เกณฑ์ QC", row.aiCriteria.qc, row.aiCriteria.qcPass, "text-orange-600 dark:text-orange-400"]] as const).map(([name, range, ok, failCls]) => range && (
            <p key={name} className="flex flex-wrap justify-between gap-x-2">
              <span className="text-muted-foreground">{name} {range}{row.unit ? ` ${row.unit}` : ""}</span>
              {ok !== undefined && <span className={cn("font-medium", ok ? "text-green-700 dark:text-green-300" : name === "เกณฑ์ QC" && row.aiCriteria?.deptPass !== false ? failCls : "text-destructive")}>{ok ? "ผ่าน" : name === "เกณฑ์ QC" && row.aiCriteria?.deptPass !== false ? "ต่ำกว่าเกณฑ์ QC" : "ไม่ผ่าน"}</span>}
            </p>
          ))}
          {row.statusText && <p className="font-medium text-orange-600 dark:text-orange-400">{row.statusText}</p>}
        </div>
      ) : row.standardText && (
        <p className="text-xs text-muted-foreground whitespace-pre-line break-words">เกณฑ์: {row.standardText}</p>
      )}
      {row.statusText && !row.aiCriteria && <p className="text-xs font-medium text-orange-600 dark:text-orange-400">{row.statusText}</p>}
      {row.note && <p className="text-xs text-muted-foreground break-words">หมายเหตุ: {row.note}</p>}
    </div>
  );
}

const TileGrid = ({ rows, plain }: { rows: ApprovalFieldRow[]; plain?: boolean }) => (
  <div className="grid gap-3 grid-cols-[repeat(auto-fill,minmax(min(100%,13rem),1fr))]">
    {rows.map((row) => <ResultTile key={row.key} row={row} plain={plain} />)}
  </div>
);

// "Area Inj.1" / "% Sample 2" -> "area average"
const avgKey = (label: string) => {
  const m = label.match(/^(.+?)\s*(?:Inj\.?\s*)?\d+$/i);
  return m ? `${m[1].trim()} average`.toLowerCase() : null;
};

// บรรทัดที่รวมหลายค่า เรียงตามลำดับนี้ ที่เหลือบรรทัดละค่าต่อท้าย
const LINES: [string, RegExp][] = [
  ["เลขที่ Standard", /^เลขที่ Standard/i],
  ["System suitability", /^Area (Average|%RSD)/i],
  ["CCS", /^(Mid-level Standard Conc|CCS Conc|% Difference)/i],
  ["% Sample", /^% Sample (Average|%RSD)/i],
];

// ค่ารองใน "ดูรายละเอียดค่าทั้งหมด" — ค่าที่เกี่ยวกันอยู่บรรทัดเดียว, ค่าย่อยรวมใต้ Average
const RowsTable = ({ rows: all }: { rows: ApprovalFieldRow[] }) => {
  const avgLabels = new Set(all.map((r) => r.label.toLowerCase()).filter((l) => l.endsWith(" average")));
  const raws = new Map<string, string[]>();
  const rows = all.filter((r) => {
    const k = avgKey(r.label);
    if (!k || !avgLabels.has(k)) return true;
    raws.set(k, [...(raws.get(k) ?? []), r.value || "-"]);
    return false;
  });
  const grouped = LINES.map(([title, re]) => ({ title, rows: rows.filter((r) => re.test(r.label)) })).filter((l) => l.rows.length);
  const lines = [...grouped, ...rows.filter((r) => !grouped.some((l) => l.rows.includes(r))).map((r) => ({ title: "", rows: [r] }))];
  const Value = ({ row }: { row: ApprovalFieldRow }) => (
    <>
      {row.mediaUrls && row.mediaUrls.length > 0 ? <MediaThumbnails urls={row.mediaUrls} /> : row.value || "-"}
      {raws.get(row.label.toLowerCase()) && (
        <p className="text-xs text-muted-foreground">
          {raws.get(row.label.toLowerCase())!.map((v, i) => (
            <span key={i} className="whitespace-nowrap">{i > 0 && " + "}ค่าที่ {i + 1}: {v} </span>
          ))}
        </p>
      )}
    </>
  );
  const name = (row: ApprovalFieldRow) => `${row.label}${row.unit ? ` (${row.unit})` : ""}`;
  return (
  <div className="overflow-x-auto">
    <table className="w-full text-sm [&_tbody_tr:last-child_td]:pb-0">
      <thead>
        <tr className="border-b border-border text-xs text-muted-foreground">
          <th className="py-2 pr-3 text-left font-medium">รายการ</th>
          <th className="py-2 pr-3 text-left font-medium">ค่า</th>
          <th className="py-2 text-right font-medium">เกณฑ์ / หมายเหตุ</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-border">
        {lines.map(({ title, rows: line }) => (
          <tr key={line[0].key} className={cn(line.some((r) => r.abnormal) && "bg-destructive/5 text-destructive")}>
            <td className="py-2 pr-3 break-words align-top">{title || name(line[0])}</td>
            <td className="py-2 pr-3 font-mono">
              {line.length === 1 ? <Value row={line[0]} /> : (
                <div className="grid grid-cols-[2fr_1fr_1fr] gap-x-12 gap-y-2">
                  {line.map((r) => (
                    <div key={r.key}>
                      <p className="font-sans text-xs text-muted-foreground">{name(r)}</p>
                      <Value row={r} />
                    </div>
                  ))}
                </div>
              )}
            </td>
            <td className="py-2 text-right text-xs text-muted-foreground whitespace-pre-line break-words align-top space-y-1">
              {line.some((r) => r.standardText || r.statusText || r.note) ? line.filter((r) => r.standardText || r.statusText || r.note).map((r) => (
                <div key={r.key} className="flex items-center justify-end gap-2">
                  <span>{line.length > 1 && r.standardText ? `${r.label} ` : ""}{[r.standardText, r.statusText, r.note].filter(Boolean).join(" · ")}</span>
                  {r.standardText && r.value && (
                    <Badge variant={r.abnormal ? "red-soft" : "green-soft"} className="shrink-0">{r.abnormal ? "ไม่ผ่าน" : "ผ่าน"}</Badge>
                  )}
                </div>
              )) : "—"}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  </div>
  );
};

// ค่าหลักที่ใช้พิจารณาออกผล เรียงตามลำดับการ์ด — ไม่เจอเลยใช้ 4 ช่องแรก
const KEY_ORDER = [/^%\s*AI/i, /^% Sample %RSD/i, /Correlation/i, /^Area %RSD/i, /^Control/i, /CCS Result/i, /^ค่าถพ/i];
const KEY_RE = /^%\s*AI|CCS Result|Correlation|^Control|^ค่าถพ/i;
const isKey = (label: string) => KEY_ORDER.some((re) => re.test(label));
const keyRank = (label: string) => {
  const i = KEY_ORDER.findIndex((re) => re.test(label));
  return i < 0 ? KEY_ORDER.length : i;
};
const R_MIN = 0.995;
// ตัวเลขแสดงผลหน้าอนุมัติ — ตัดสินผลจากค่าดิบเสมอ
const fx = (v: string, d: number) => (v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v).toFixed(d) : v);
// เกณฑ์ใบคำนวณ: Area %RSD ≤ 2, % Sample %RSD ≤ 5, |% Difference| ≤ CCS_DIFFERENCE_LIMIT
const MAX_CHECKS: [RegExp, number, boolean?][] = [
  [/^Area %RSD/i, 2],
  [/^% Sample %RSD/i, 5],
  [/^% Difference/i, CCS_DIFFERENCE_LIMIT, true],
];

/** ยุบ Control ต่ำสุด/สูงสุด เป็นเกณฑ์ของ Control Sample + ใส่เกณฑ์ r ≥ 0.995 และสถานะ CCS */
function withChecks(rows: ApprovalFieldRow[], single = false): ApprovalFieldRow[] {
  const lo = rows.find((r) => /^Control ช่วงต่ำสุด/.test(r.label));
  const hi = rows.find((r) => /^Control ช่วงสูงสุด/.test(r.label));
  const diff = rows.find((r) => /^% Difference/i.test(r.label));
  if (lo && hi && !rows.some((r) => /^Control Sample/.test(r.label))) {
    rows = [...rows, { ...lo, key: `${lo.key}__sample`, label: "Control Sample", value: "", mediaUrls: [] }];
  }
  // ชุด %AI: แสดงการ์ด %RSD / Control เสมอ แม้ยังไม่มีค่า (ขึ้น "-"); ยาผสม Control เป็นช่องรวม ไม่เติมซ้ำต่อสาร
  const ai = rows.find((r) => /^%\s*AI/i.test(r.label));
  if (ai) {
    const blank = (label: string) => ({ ...ai, key: `${ai.key}__${label}`, label, unit: undefined, value: "", mediaUrls: [], standardText: "", statusText: undefined, aiCriteria: undefined, abnormal: false, note: "" });
    ([[/^Area %RSD/i, "Area %RSD"], [/^Control/i, "Control Sample"], [/^% Sample %RSD/i, "% Sample %RSD"]] as const).forEach(([re, label]) => {
      if ((single || label !== "Control Sample") && !rows.some((r) => re.test(r.label))) rows = [...rows, blank(label)];
    });
  }
  // อุณหภูมิของค่า ถพ. ไม่แสดง (ยกเว้นผิดเกณฑ์)
  return rows.filter((r) => r !== lo && r !== hi && !(/^อุณหภูมิ/.test(r.label) && !r.abnormal)).map((r) => {
    const n = Number(r.value);
    if (/^ค่าถพ/.test(r.label) && r.value && Number.isFinite(n)) return { ...r, value: n.toFixed(3) };
    if (/^ค่า Correlation/.test(r.label) && r.value) return { ...r, value: fx(r.value, 3), standardText: `≥ ${R_MIN}`, abnormal: !(n >= R_MIN) };
    if (/^Control Sample/.test(r.label) && lo && hi) {
      return { ...r, value: fx(r.value, 2), standardText: `${lo.value} – ${hi.value}`, abnormal: r.value !== "" && !(n >= Number(lo.value) && n <= Number(hi.value)) };
    }
    if (/^CCS Result/.test(r.label)) {
      const abnormal = r.abnormal || (!!r.value && !/^pass$/i.test(r.value.trim()));
      // แสดงตัวเลข % Difference แทนคำ Pass/Fail — ป้ายผ่าน/ไม่ผ่านบอกผลอยู่แล้ว
      return diff?.value ? { ...r, value: `${fx(diff.value, 2)}%`, standardText: `≤ ±${CCS_DIFFERENCE_LIMIT}%`, abnormal } : { ...r, abnormal };
    }
    const max = MAX_CHECKS.find(([re]) => re.test(r.label));
    if (max && r.value && Number.isFinite(n) && !r.standardText) {
      const value = /^Area %RSD/i.test(r.label) ? fx(r.value, 2) : r.value;
      return { ...r, value, standardText: `≤ ${max[1]}`, abnormal: r.abnormal || (max[2] ? Math.abs(n) : n) > max[1] };
    }
    return r;
  });
}
// analysed params only (%AI/CCS/SG/...); temperature remains hidden by withChecks unless abnormal
export const analysedParams = (g: ApprovalItemGroup) => {
  const hit = g.params.filter((p) => p.rows.some((r) => KEY_RE.test(r.label)));
  return hit.length ? hit : g.params;
};

function RowsView({ rows: raw, collapse, single }: { rows: ApprovalFieldRow[]; collapse?: boolean; single?: boolean }) {
  if (!collapse) return <TileGrid rows={raw} />;
  const rows = withChecks(raw, single);
  const matched = rows.filter((r) => r.abnormal || isKey(r.label)).sort((a, b) => keyRank(a.label) - keyRank(b.label));
  const key = matched.length ? matched : rows.slice(0, 4);
  const rest = rows.filter((r) => !key.includes(r));
  return (
    <div className="space-y-3">
      <TileGrid rows={key} plain />
      {rest.length > 0 && (
        <details className="group">
          <summary className="cursor-pointer text-xs font-medium text-primary">ดูรายละเอียดค่าทั้งหมด ({rest.length})</summary>
          <div className="pt-2"><RowsTable rows={rest} /></div>
        </details>
      )}
    </div>
  );
}

const PassBadge = ({ rows }: { rows: ApprovalFieldRow[] }) =>
  rows.some((r) => r.abnormal) ? (
    <Badge variant="red-soft" className="gap-1"><AlertTriangle className="h-3 w-3" /> มีค่าผิดปกติ</Badge>
  ) : (
    <Badge variant="green-soft" className="gap-1"><CheckCircle2 className="h-3 w-3" /> ผ่านเกณฑ์</Badge>
  );

/**
 * สรุปผลการทดสอบแบบ read-only เป็นการ์ดย่อยต่อช่อง (ยาผสมแยกการ์ดต่อสาร) ต่อรายการตัวอย่าง.
 * ใช้ร่วมกันระหว่างหน้าออกผล Lab และ dialog ดูรายละเอียดผล Lab — โครงสร้าง groups มาจาก
 * buildApprovalGroups (parameters ถูก scope ก่อนส่งเข้ามา ที่นี่แค่ render).
 */
export default function LabResultGroups({ groups, renderGroupActions, collapseExtra }: Props) {
  if (collapseExtra) return <CompactGroups groups={groups} />;
  return (
    <>
      {groups.map((g) => (
        <Card key={g.seq} className="overflow-hidden">
          <CardHeader className="pb-3 bg-muted">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="text-base flex items-center gap-2 flex-wrap">
                <span>รายการที่ {g.seq}: {displayDrugName(g.sampleName)}</span>
                {g.batchNo && <Badge variant="gray-soft" className="font-normal">Batch: {g.batchNo}</Badge>}
                {g.submissionNo && <Badge variant="gray-soft" className="font-normal">ใบนำส่ง: {g.submissionNo}</Badge>}
                {g.sampleId && <Badge variant="primary-soft" className="font-normal text-xs">{g.sampleId}</Badge>}
              </CardTitle>
              {renderGroupActions?.(g)}
            </div>
          </CardHeader>
          <CardContent className="pt-4 space-y-5">
            {g.unmatched ? (
              <p className="text-sm text-muted-foreground italic">ไม่พบพารามิเตอร์ที่ตรงกับรายการทดสอบ</p>
            ) : (
              g.params.map((param) => (
                <div key={param.parameterId} className="space-y-2">
                  <div className="flex items-center justify-between gap-2 border-b border-border pb-1">
                    <h3 className="text-sm font-semibold text-foreground">{param.parameterName}</h3>
                    {collapseExtra && <PassBadge rows={param.rows} />}
                  </div>
                  {param.remark && (
                    <p className="rounded-md border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
                      <span className="font-medium text-foreground">หมายเหตุ:</span> {param.remark}
                    </p>
                  )}
                  {splitRowsBySubstance(param.rows).map(({ substance, rows }, _i, parts) =>
                    parts.length === 1 ? (
                      <RowsView key="all" rows={rows} collapse={collapseExtra} />
                    ) : (
                      <div key={substance ?? "common"} className="rounded-lg border bg-muted/30 p-3 space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <Badge variant={substance ? "primary-soft" : "gray-soft"}>{substance ? `สาร: ${substance}` : "ช่องรวม"}</Badge>
                          {collapseExtra && <PassBadge rows={rows} />}
                        </div>
                        <RowsView rows={rows} collapse={collapseExtra} />
                      </div>
                    ),
                  )}
                </div>
              ))
            )}
          </CardContent>
        </Card>
      ))}
    </>
  );
}

/** หน้าออกผล: การ์ดเดียวต่อยา+batch (รวมหลายรายการ) แบ่ง section ต่อสาร (ยาผสม) แสดงเฉพาะค่าหลัก */
function CompactGroups({ groups }: { groups: ApprovalItemGroup[] }) {
  const merged = new Map<string, ApprovalItemGroup[]>();
  groups.forEach((g) => {
    const k = `${displayDrugName(g.sampleName)}|${g.batchNo ?? g.seq}`;
    merged.set(k, [...(merged.get(k) ?? []), g]);
  });
  return (
    <>
      {[...merged.values()].map((gs) => {
        const g = gs[0];
        const ids = [...new Set(gs.map((x) => x.sampleId).filter(Boolean))];
        const subs = [...new Set(gs.map((x) => x.submissionNo).filter(Boolean))];
        return (
        <section key={g.seq} className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-bold text-foreground">{displayDrugName(g.sampleName)}</h2>
            {g.batchNo && <Badge variant="primary-soft">Batch: {g.batchNo}</Badge>}
            {subs.length > 0 && <Badge variant="primary-soft">ใบนำส่ง: {subs.join(", ")}</Badge>}
            {ids.length > 0 && <Badge variant="gray-soft" className="font-normal">{ids.join(", ")}</Badge>}
          </div>
          <Card className="overflow-hidden">
            <CardHeader className="pb-3 border-b border-border">
              <CardTitle className="text-base">ผลการวิเคราะห์</CardTitle>
              <p className="text-xs text-muted-foreground">แสดงเฉพาะค่าหลักที่ใช้พิจารณาออกผล</p>
            </CardHeader>
            <CardContent className="p-0 divide-y divide-border">
              {gs.every((x) => x.unmatched) ? (
                <p className="p-4 text-sm text-muted-foreground italic">ไม่พบพารามิเตอร์ที่ตรงกับรายการทดสอบ</p>
              ) : (
                // เฉพาะช่องที่มีค่าวิเคราะห์หลัก (%AI/CCS/...) — ไม่มีเลยค่อยแสดงทุกช่อง
                gs.flatMap((x) => analysedParams(x).map((param) => ({ x, param }))).flatMap(({ x, param }) =>
                  splitRowsBySubstance(param.rows).map(({ substance, rows }, i, parts) => {
                    const spec = rows.find((r) => /^%\s*AI/i.test(r.label))?.standardText;
                    const sub = [parts.length > 1 && `สารสำคัญที่ ${i + 1}`, spec && `ค่ามาตรฐาน ${spec}`].filter(Boolean).join(" · ");
                    return (
                      <div key={`${x.seq}-${param.parameterId}-${substance ?? i}`} className="px-4 pt-4 pb-2 space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <h3 className="font-bold text-foreground break-words">{substance ?? param.parameterName}</h3>
                            {sub && <p className="text-xs text-muted-foreground">{sub}</p>}
                          </div>
                          <PassBadge rows={withChecks(rows)} />
                        </div>
                        {i === 0 && param.remark && (
                          <p className="text-sm text-muted-foreground"><span className="font-medium text-foreground">หมายเหตุ:</span> {param.remark}</p>
                        )}
                        <RowsView rows={rows} collapse single={parts.length === 1} />
                      </div>
                    );
                  }),
                )
              )}
            </CardContent>
          </Card>
        </section>
        );
      })}
    </>
  );
}
