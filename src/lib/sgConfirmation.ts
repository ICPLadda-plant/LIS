import type { Petition, PetitionItem } from "@/types/petition.types";
import { getClassification, getCommonName } from "./productClassification";
import { isResearchAndDevelopmentPetition, requiresQcTrack, shouldSendItemToLab, shouldSendItemToQc } from "./petitionRouting";

// mirror: server/lib/sgConfirmation.js — แก้กฎต้องแก้ทั้งสองฝั่ง
export const SG_PENDING_LABEL = "รอยืนยันค่า ถพ.";

type SgItem = Pick<PetitionItem, "commonName" | "sendToLab" | "sendToQc" | "batchNo" | "sampleName"> & {
  formulation?: unknown;
  sgConfirmedAt?: string | null;
};

type SgPetition = Pick<Petition, "submittedBy" | "routeTargets"> & {
  items?: SgItem[];
  labReceivedAt?: string | null;
  qcReceivedAt?: string | null;
  receivedAt?: string | null;
  labCompletedAt?: string | null;
  labApprovedAt?: string | null;
  assignedTo?: unknown;
};

/**
 * ยาที่ไม่มีค่า ถพ. (Density) ให้รายงานผลเป็น %w/w เสมอ (ใช้ ถพ. default = 1.00)
 * แม้จะมีการตั้งค่าพารามิเตอร์ ถพ. ไว้ก็ตาม: ชื่อยาที่มีคำว่า "SAND" หรือ "GR" และสูตรผสม
 * ANILOFOS 27.84% + 2,4-D BE 66.55% (ไม่มี Density ให้)
 */
export function isForcedWwReportingItem(item: Pick<SgItem, "commonName"> | null | undefined): boolean {
  const name = String(item?.commonName ?? "").toUpperCase();
  if (!name) return false;
  if (/(^|[^A-Z0-9])SAND([^A-Z0-9]|$)/.test(name)) return true;
  if (/(^|[^A-Z0-9])GR([^A-Z0-9]|$)/.test(name)) return true;
  return name.includes("ANILOFOS 27.84") && name.includes("2,4-D BE 66.55");
}

/** ตัวอย่างกลุ่มน้ำ (ULV, EC, EW, SC, SL, ME, ZC, W/V) จาก formulation หรือ commonName */
export function isWaterFormulationItem(item: Pick<SgItem, "commonName" | "formulation"> | null | undefined): boolean {
  if (!item) return false;
  if (isForcedWwReportingItem(item)) return false;
  const formulation = String(item.formulation ?? "").trim();
  if (formulation) {
    const byFormulation = getClassification(formulation);
    if (byFormulation) return byFormulation.group === "water";
  }
  const code = getCommonName(item.commonName);
  return code ? getClassification(code)?.group === "water" : false;
}

/** ตัวอย่างที่ต้องให้ QC ยืนยันค่า ถพ. ก่อนปล่อยไป Lab */
export function itemNeedsSgConfirmation(item: SgItem | null | undefined): boolean {
  return Boolean(item) && isWaterFormulationItem(item) && shouldSendItemToLab(item) && shouldSendItemToQc(item);
}

export function itemAwaitingSgConfirmation(item: SgItem | null | undefined): boolean {
  return itemNeedsSgConfirmation(item) && !item?.sgConfirmedAt;
}

function labTrackStarted(petition: SgPetition): boolean {
  const legacyReceived = !petition.labReceivedAt && !petition.qcReceivedAt && Boolean(petition.receivedAt);
  return Boolean(petition.labReceivedAt || legacyReceived || petition.labCompletedAt || petition.labApprovedAt || petition.assignedTo);
}

/**
 * Lab ยังรับ/มอบหมายงานคำร้องนี้ไม่ได้ เพราะมีตัวอย่างกลุ่มน้ำที่ส่ง Lab แต่ QC ยังไม่ยืนยันค่า ถพ.
 * งานที่ Lab รับหรือเริ่มไปแล้วไม่ถูกดึงกลับ
 */
// ปิดการรอยืนยันค่า ถพ. — คำร้องที่ส่ง Lab ไป Lab ทันที ไม่ต้องรอ QC ยืนยันค่า ถพ.
export const LAB_WAITS_FOR_SG_CONFIRMATION = false;

/**
 * ตัวอย่างที่ยังรอ QC ยืนยันค่า ถพ. — Lab รับงาน/กรอก/บันทึกร่างได้ แต่ยังส่งบันทึกผลและพิมพ์ใบคำนวณไม่ได้
 * itemSeqs = จำกัดเฉพาะรายการ (บันทึกทีละใบนำส่ง); งาน R&D / ไม่มี track QC ไม่ต้องรอ
 * mirror: server/lib/sgConfirmation.js labSgPendingItems
 */
export function labSgPendingItems<T extends SgItem & { seq?: number }>(
  petition: (Pick<Petition, "submittedBy" | "routeTargets"> & { items?: T[] }) | null | undefined,
  itemSeqs?: number[],
): T[] {
  if (!petition || !Array.isArray(petition.items)) return [];
  if (isResearchAndDevelopmentPetition(petition) || !requiresQcTrack(petition)) return [];
  return petition.items.filter((item) => (!itemSeqs || itemSeqs.includes(Number(item.seq))) && itemAwaitingSgConfirmation(item));
}

/** ข้อความแจ้งเหตุที่ปุ่มส่งผล/พิมพ์ใบคำนวณใช้ไม่ได้ เช่น "รอยืนยันค่า ถพ.: ยา A (B1)" */
export function labSgPendingMessage(items: SgItem[]): string {
  if (!items.length) return "";
  const names = items.map((item) => [item.commonName || item.sampleName, item.batchNo && `(${item.batchNo})`].filter(Boolean).join(" "));
  return `${SG_PENDING_LABEL}: ${[...new Set(names)].join(", ")}`;
}

export function isLabAwaitingSgConfirmation(petition: SgPetition | null | undefined): boolean {
  if (!LAB_WAITS_FOR_SG_CONFIRMATION) return false;
  if (!petition || !Array.isArray(petition.items)) return false;
  if (isResearchAndDevelopmentPetition(petition as Petition) || !requiresQcTrack(petition)) return false;
  if (labTrackStarted(petition)) return false;
  return petition.items.some((item) => itemAwaitingSgConfirmation(item));
}
