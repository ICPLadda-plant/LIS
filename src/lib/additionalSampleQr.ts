import { api } from '@/lib/api';
import { normalizeRoles, type RoleHolder } from '@/lib/roles';
import type { AdditionalSampleRequest, Petition } from '@/types/petition.types';
import { sampleLabelSideNumber } from '@/lib/petitionSampler';

export type { AdditionalSampleRequest } from '@/types/petition.types';

export function extractScannedCode(raw: string): string {
  const text = raw.trim();
  if (!text || text.startsWith('LIS-EXTRA-')) return text;
  try {
    const payload = JSON.parse(text);
    // ป้ายรุ่นใหม่ใช้เลขใบนำส่งเป็นตัวตนหลัก; รหัสรอบและฟิลด์เก่าเป็น fallback เมื่อไม่มี label
    const value = payload?.label ?? payload?.additionalSampleCode ?? payload?.qrCode ?? payload?.id ?? payload?.petitionId ?? payload?.petitionNo ?? payload?.sampleId;
    if (typeof value === 'string' && value.trim()) return value.trim();
  } catch {
    if (text.startsWith('{')) return text;
  }
  try {
    const url = new URL(text);
    const parts = url.pathname.split('/').filter(Boolean);
    return decodeURIComponent(parts[parts.length - 1] || text).trim();
  } catch {
    return text;
  }
}

/** ลำดับรายการจาก QR บนป้ายนำส่ง ({ id, petitionNo, sampleId, itemSeq }) — QR อื่น/พิมพ์เลขเองคืน null */
export function extractScannedItemSeq(raw: string): number | null {
  try {
    const seq = Number(JSON.parse(raw.trim())?.itemSeq);
    return Number.isInteger(seq) && seq > 0 ? seq : null;
  } catch {
    return null;
  }
}

export async function fetchPetitionByScannedCode(code: string): Promise<Petition> {
  // เลขนำส่งแบบ P122/69 มี "/" — ส่งทาง query เพราะ %2F ใน path ถูกเว็บเซิร์ฟเวอร์ตอบ 404
  if (code.includes('/')) {
    const response = await api.get<Petition>(`/petitions/scan?code=${encodeURIComponent(code)}`);
    return response.data.data;
  }
  try {
    const response = await api.get<Petition>(`/petitions/scan/${encodeURIComponent(code)}`);
    return response.data.data;
  } catch (error) {
    if (code.startsWith('LIS-EXTRA-')) throw error;
    const response = await api.get<Petition>(`/petitions/${encodeURIComponent(code)}`);
    return response.data.data;
  }
}

export function getScannedAdditionalSample(petition: Petition, code: string, side?: 'qc' | 'lab'): AdditionalSampleRequest | undefined {
  const requests = petition.additionalSampleRequests ?? [];
  let embeddedCode = '';
  try {
    const payload = JSON.parse(code.trim());
    embeddedCode = typeof payload?.additionalSampleCode === 'string' ? payload.additionalSampleCode.trim() : '';
  } catch { /* ไม่ใช่ QR JSON */ }
  const scannedCode = embeddedCode || code;
  if (!scannedCode.startsWith('LIS-EXTRA-') && !petition.scannedAdditionalSampleId && !petition.scannedAdditionalSampleCode) {
    const pending = requests.find((request) => request.status !== 'received' && (!side || request.side === side));
    if (pending) throw new Error('มีตัวอย่างเพิ่มรอรับ กรุณาสแกน QR รอบเพิ่ม');
    return undefined;
  }
  const request = requests.find((entry) => embeddedCode ? entry.qrCode === embeddedCode : entry._id === petition.scannedAdditionalSampleId);
  if (!request || !scannedCode.startsWith('LIS-EXTRA-') || request.qrCode !== scannedCode || (!embeddedCode && petition.scannedAdditionalSampleCode !== scannedCode)) {
    throw new Error('QR ไม่ตรงกับรอบตัวอย่างเพิ่ม กรุณาสแกนใบนำส่งใหม่');
  }
  if (side && request.side !== side) throw new Error(`QR นี้สำหรับฝั่ง ${request.side.toUpperCase()} ไม่สามารถรับต่างฝั่งได้`);
  if (request.status === 'received' || request.receivedAt) throw new Error('ตัวอย่างเพิ่มรอบนี้รับแล้ว ไม่สามารถรับซ้ำได้');
  if (request.status !== 'requested' && request.status !== 'sent') throw new Error('รอบตัวอย่างเพิ่มไม่อยู่ในสถานะรอรับ');
  return request;
}

export function additionalSamplePayload(request?: AdditionalSampleRequest | null) {
  return request ? { additionalSampleId: request._id, additionalSampleCode: request.qrCode, side: request.side } : {};
}

export function resolvedScannedItemSeq(petition: Petition, raw: string): number | null {
  return extractScannedItemSeq(raw) ?? petition.scannedItemSeq ?? null;
}

export function additionalSampleQrValue(
  petition: Petition,
  request: AdditionalSampleRequest,
  itemSeq: number,
): string {
  const item = petition.items.find((entry) => entry.seq === itemSeq);
  const number = item && sampleLabelSideNumber(petition, request.side, item);
  return JSON.stringify({
    ...(number ? { label: `${number.seq}/${number.year}` } : {}),
    additionalSampleCode: request.qrCode,
    petitionNo: petition.petitionNo,
    itemSeq,
  });
}

export function canPrintAdditionalSamples(
  petition: Petition,
  user?: (RoleHolder & { employeeId?: string; email?: string; name?: string }) | null,
): boolean {
  if (normalizeRoles(user).includes('admin')) return true;
  const employeeId = user?.employeeId?.trim();
  const email = user?.email?.trim().toLowerCase();
  return Boolean(
    (employeeId && employeeId === petition.submittedBy?.employeeId?.trim()) ||
    (email && email === petition.productionWorkflow?.requesterEmail?.trim().toLowerCase()),
  );
}
