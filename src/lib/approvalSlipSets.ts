import type { Petition, PetitionItem } from "@/types/petition.types";
import { sampleLabelGroupKey } from "@/lib/petitionSampler";
import { itemRequiresSide, itemSideStatus, type ApprovalSide } from "@/lib/itemApprovals";
import { toDayKey, petitionSendDayKey } from "@/lib/petitionQueueVisibility";
import type { ApprovalItemGroup } from "@/lib/qcApprovalRows";

// ชุดใบนำส่งสำหรับหน้า /qc-approval — mirror ของ server/lib/approvalSlipSets.js (แก้คู่กัน)
// 1 ชุด = กลุ่ม batch + ส่วน (ใบ P + L ที่มาด้วยกัน); คำร้องเก่าที่ไม่มีเลขกลุ่ม = ชุดเดียว key ''

export interface ApprovalSlipSet {
  key: string;
  labels: string[];
  itemSeqs: number[];
}

export function approvalSlipSets(petition: Pick<Petition, "items" | "sampleLabelNumbers">): ApprovalSlipSet[] {
  const items = petition.items ?? [];
  const stored = petition.sampleLabelNumbers?.groups ?? [];
  if (!stored.length) return [{ key: "", labels: [], itemSeqs: items.map((item) => Number(item.seq)) }];
  const year = Number(petition.sampleLabelNumbers?.year);
  const yy = year ? String(year % 100).padStart(2, "0") : "";
  const fmt = (seq: string) => (yy ? `${seq}/${yy}` : seq);
  const order: string[] = [];
  const bySet = new Map<string, number[]>();
  items.forEach((item) => {
    const key = sampleLabelGroupKey(item);
    if (!bySet.has(key)) { bySet.set(key, []); order.push(key); }
    bySet.get(key)!.push(Number(item.seq));
  });
  return order.map((key) => {
    const group = stored.find((entry) => entry.key === key);
    const labels = group ? (["qc", "lab"] as const).filter((side) => group[side]).map((side) => fmt(String(group[side]))) : [];
    return { key, labels, itemSeqs: bySet.get(key)! };
  });
}

export function slipSetLabel(set: ApprovalSlipSet): string {
  return set.labels.length ? set.labels.join(", ") : "ทั้งคำร้อง";
}

export function setItems(petition: Pick<Petition, "items">, set: ApprovalSlipSet): PetitionItem[] {
  const seqs = new Set(set.itemSeqs);
  return (petition.items ?? []).filter((item) => seqs.has(Number(item.seq)));
}

function qcSlipSeqs(petition: Petition): Set<number> {
  return new Set((petition.qcCompletedSlips ?? []).flatMap((slip) => slip.itemSeqs ?? []).map(Number));
}

function labApprovedSlipSeqs(petition: Petition): Set<number> {
  return new Set((petition.labCompletedSlips ?? []).filter((slip) => slip.approvedAt).flatMap((slip) => slip.itemSeqs ?? []).map(Number));
}

/** ให้ผ่าน/ไม่ผ่านฝั่งนั้นได้แล้ว: QC บันทึกผล (ทั้งคำร้อง/ใบ P), Lab หัวหน้า Lab ออกผล (ทั้งคำร้อง/ใบ L) */
export function isItemSideReady(petition: Petition, seq: number, side: ApprovalSide): boolean {
  if (side === "lab") return Boolean(petition.labCompletedAt && petition.labApprovedAt) || labApprovedSlipSeqs(petition).has(Number(seq));
  return Boolean(petition.qcCompletedAt) || qcSlipSeqs(petition).has(Number(seq));
}

export function isSetFinal(petition: Petition, set: ApprovalSlipSet): boolean {
  return petition.status === "approved" || (petition.finalResultSets ?? []).some((entry) => entry.key === set.key);
}

export function isSetFullyApproved(petition: Petition, set: ApprovalSlipSet): boolean {
  const items = setItems(petition, set);
  return items.length > 0 && items.every((item) =>
    (["qc", "lab"] as ApprovalSide[]).every((side) => ["approved", "none"].includes(itemSideStatus(petition, item, side))));
}

export type SetSideKind = "none" | "waiting-result" | "returned" | "pending" | "approved";

/** สถานะฝั่งของชุด: ไม่มี / รอผล / ส่งกลับ / รออนุมัติ (มีรายการพร้อมตัดสิน) / ผ่านครบ */
export function setSideKind(petition: Petition, set: ApprovalSlipSet, side: ApprovalSide): SetSideKind {
  const items = setItems(petition, set).filter((item) => itemRequiresSide(petition, item, side));
  if (!items.length) return "none";
  const open = items.filter((item) => itemSideStatus(petition, item, side) !== "approved");
  if (!open.length) return "approved";
  if (open.some((item) => isItemSideReady(petition, item.seq, side))) return "pending";
  if (open.some((item) => itemSideStatus(petition, item, side) === "rejected")) return "returned";
  return "waiting-result";
}

/**
 * แท็บหน้าอนุมัติ: "pending" (รอตัดสิน) เมื่อทุกฝั่งที่ใบต้องมีส่งผลแล้ว (รวมผ่านครบรอ Final),
 * "waiting" (รอผล Lab / QC) เมื่อยังมีฝั่งที่ยังไม่มีผลหรือถูกส่งกลับ
 */
export function setApprovalView(petition: Petition, set: ApprovalSlipSet): "pending" | "waiting" | "approved" | "none" {
  const kinds = (["qc", "lab"] as ApprovalSide[]).map((side) => setSideKind(petition, set, side)).filter((kind) => kind !== "none");
  if (!kinds.length) return "none";
  if (kinds.some((kind) => kind === "waiting-result" || kind === "returned")) return "waiting";
  return kinds.every((kind) => kind === "approved") ? "approved" : "pending";
}

/** วันที่ส่งใบนำส่งของชุด: สแกนส่งจริงของชุดก่อน → วันเก็บตัวอย่างของรายการ → วันที่ส่งคำร้อง (ข้อมูลเก่า) */
export function setSendDayKey(petition: Petition, set: ApprovalSlipSet): string | null {
  const items = setItems(petition, set);
  const keys = new Set(items.map(sampleLabelGroupKey));
  const sent = (petition.labelDeliveries ?? []).filter((d) => keys.has(d.key)).map((d) => toDayKey(d.sentAt));
  const days = (sent.some(Boolean) ? sent : items.map((item) => toDayKey(item.labelSampledDate))).filter((day): day is string => Boolean(day)).sort();
  return days[0] ?? petitionSendDayKey(petition);
}

/** คอลัมน์กายภาพ: ทุกค่าปกติ → "ปกติ", มีค่าไม่ปกติ → "มีค่าผิดปกติ"; ยังไม่มีผล → null */
export function physicalSummary(groups: ApprovalItemGroup[]): string | null {
  const rows = groups.flatMap((group) => group.params.filter((param) => param.scope === "qc" && !/%\s*ai/i.test(param.parameterName)).flatMap((param) => param.rows))
    .filter((row) => row.value !== "");
  if (!rows.length) return null;
  return rows.some((row) => row.abnormal) ? "มีค่าผิดปกติ" : "ปกติ";
}

/**
 * คอลัมน์ AI จาก %AI ที่ QC ตรวจ (เกณฑ์กรม + เกณฑ์ 25%) ต่อสาร คั่นด้วย " · "
 * - ผ่านทั้งสอง → "<ค่า> ปกติ"
 * - ผ่านกรมไม่ผ่าน 25% → "<ค่า> เกินกว่าเกณฑ์ 25%" / "<ค่า> น้อยกว่าเกณฑ์ 25%"
 * - ไม่ผ่านกรม → "<ค่า> ผิดปกติ"
 */
export function qcAiSummary(groups: ApprovalItemGroup[]): string | null {
  const texts = groups.flatMap((group) => group.params
    .filter((param) => /%\s*ai/i.test(param.parameterName))
    .flatMap((param) => param.rows)
    .filter((row) => /^%\s*ai\b/i.test(row.label.trim()) && row.phase === 1 && row.value !== "")
    .map((row) => {
      if (row.abnormal) return `${row.value} ผิดปกติ`;
      if (row.statusText) return `${row.value} ${row.toleranceDirection === "under" ? "น้อยกว่า" : "เกินกว่า"}เกณฑ์ 25%`;
      return `${row.value} ปกติ`;
    }));
  return texts.length ? texts.join(" · ") : null;
}
