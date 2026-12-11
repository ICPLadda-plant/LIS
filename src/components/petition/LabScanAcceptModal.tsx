import { useCallback, useEffect, useRef, useState } from 'react';
import { nameWithSamplePart } from '@/lib/samplePart';
import { Html5Qrcode, Html5QrcodeScannerState } from 'html5-qrcode';
import { startFirstWorkingCamera, describeCameraError, resetScanner } from '@/lib/qrCameraFallback';
import { AlertCircle, Camera, CheckCircle2, Keyboard, QrCode, X } from 'lucide-react';
import { api } from '@/lib/api';
import type { Petition } from '@/types/petition.types';
import { PETITION_STATUS_CONFIG } from '@/types/petition.types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { useAuth } from '@/hooks/useAuth';
import { normalizeRoles } from '@/lib/roles';
import { isAssignedTo } from '@/lib/assignment';
import { isResearchAndDevelopmentPetition, shouldSendItemToLab } from '@/lib/petitionRouting';
import { isLabAwaitingSgConfirmation, SG_PENDING_LABEL } from '@/lib/sgConfirmation';
import { petitionDepartmentLabel } from '@/lib/petitionDepartment';
import { additionalSamplePayload, extractScannedCode, extractScannedItemSeq, fetchPetitionByScannedCode, getScannedAdditionalSample, resolvedScannedItemSeq, type AdditionalSampleRequest } from '@/lib/additionalSampleQr';
import { earliestDayPendingKeys, labelReceiptStatus, pickScannedLabels, sideLabelText, type SideLabel } from '@/lib/labelReceipt';
import { sampleLabelGroupKey } from '@/lib/petitionSampler';
import PendingPetitionSelect from '@/components/petition/PendingPetitionSelect';
import LabelReceiptPicker from '@/components/petition/LabelReceiptPicker';
import LabAgreementReviewDialog from '@/components/review/LabAgreementReviewDialog';
import { fetchLabRequestsByPetition, saveLabAgreementReview } from '@/hooks/usePetition';
import { currentAgreementReview, isReadyToReceive } from '@/lib/labAgreementReview';
import type { LabAgreementReview, LabRequest } from '@/types/labRequest.types';
import { toast } from 'sonner';
import { readPetitionLabelCodeFromImage } from '@/lib/aiApi';

import { displayDrugName } from '@/lib/drugDisplayName';
import { pairBatchResults, ReceiveBatchQueue, type ReceiveBatchDraft } from '@/components/petition/ReceiveBatchQueue';
const READER_ID = 'lab-accept-qr-reader';
const FULL_ACCESS_ROLES = new Set(['admin', 'lab-head']);
// ทุกคนที่รับงาน Lab ได้ต้องเลือกเลขตัวอย่างก่อนรับ
const LAB_RECEIVER_ROLES = new Set(['admin', 'lab-head', 'lab-analyze']);

function apiErrorMessage(err: unknown, fallback: string) {
  const data = (err as { response?: { data?: { message?: string; error?: { message?: string } } } })?.response?.data;
  return data?.error?.message ?? data?.message ?? (err instanceof Error && err.message ? err.message : fallback);
}

const labReceivableItems = (petition: Petition) =>
  isResearchAndDevelopmentPetition(petition)
    ? (petition.items ?? [])
    : (petition.items ?? []).filter((it) => shouldSendItemToLab(it));

type Phase = 'scanning' | 'confirming' | 'loading' | 'success' | 'error' | 'no-camera';


interface Props {
  open: boolean;
  onClose: () => void;
  onAccepted: (petition?: Petition) => void;
  /** เปิดเพื่อใส่/แก้เลขตัวอย่าง แม้ Lab รับตัวอย่างแล้ว */
  editSampleNumbers?: boolean;
  /** โหมดกรอกเลขคำร้องอย่างเดียว (ไม่เปิดกล้อง) — ใช้กับปุ่ม "กรอกเลขรับงาน" */
  manualOnly?: boolean;
  /** ช่วงมอบหมายอิสระ: รับตัวอย่างแล้ว assign งานให้คนที่กดรับทันที */
  claimOnReceive?: boolean;
  /** เปิดมาพร้อมเลขคำร้อง (กดจากการ์ด) — ข้ามการสแกน ไปหน้ายืนยันทันที */
  initialCode?: string;
  /** คำร้องที่รอรับ — ถ้าส่งมาจะแสดง Dropdown ให้เลือกแทนการพิมพ์/สแกน */
  pendingPetitions?: Petition[];
  batchQueue?: boolean;
}

// รับทีละป้าย: กรอกเลขตัวอย่างเฉพาะรายการของป้ายที่เลือกรอบนี้
function labSampleItemsForReceipt(petition: Petition, labelChoices: SideLabel[] | null, labelKeys: string[]) {
  const items = (petition.items ?? []).filter(shouldSendItemToLab);
  return labelChoices ? items.filter((item) => labelKeys.includes(sampleLabelGroupKey(item))) : items;
}

function fillSequentialSampleNumbers(items: Petition['items'], changedSeq: number, value: string, current: Record<number, string>) {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return { ...current, [changedSeq]: value };
  const changedIndex = items.findIndex((item) => item.seq === changedSeq);
  if (changedIndex < 0) return { ...current, [changedSeq]: value };
  const next = { ...current, [changedSeq]: value };
  const start = Number(trimmed);
  items.slice(changedIndex + 1).forEach((item, offset) => {
    if (!next[item.seq]?.trim()) next[item.seq] = String(start + offset + 1);
  });
  return next;
}

export default function LabScanAcceptModal({ open, onClose, onAccepted, manualOnly = false, claimOnReceive = false, initialCode, pendingPetitions, editSampleNumbers = false, batchQueue = false }: Props) {
  const { user } = useAuth();
  const isFullAccess = normalizeRoles(user).some((r) => FULL_ACCESS_ROLES.has(r));
  const canPickSampleNumbers = normalizeRoles(user).some((r) => LAB_RECEIVER_ROLES.has(r));

  const [phase, setPhase] = useState<Phase>('scanning');
  const [petition, setPetition] = useState<Petition | null>(null);
  const [pendingId, setPendingId] = useState('');
  const [additionalRequest, setAdditionalRequest] = useState<AdditionalSampleRequest | null>(null);
  const [labelChoices, setLabelChoices] = useState<SideLabel[] | null>(null);
  const [labelKeys, setLabelKeys] = useState<string[]>([]);
  const [receiptText, setReceiptText] = useState('');
  // ใบ L ของคำร้อง — ต้องทบทวนคำขอ (พร้อมรับงาน) ก่อนรับตัวอย่าง Lab
  const [labRequests, setLabRequests] = useState<LabRequest[]>([]);
  const [reviewOpen, setReviewOpen] = useState(false);
  const reviewOutcomeRef = useRef<{ accept: boolean; reason?: string } | null>(null);
  const scanBusy = useRef(false);
  const receiveBusy = useRef(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [manualCode, setManualCode] = useState('');
  const [sampleNumberOptions, setSampleNumberOptions] = useState<string[]>([]);
  const [sampleNumbers, setSampleNumbers] = useState<Record<number, string>>({});
  const [ocrBusy, setOcrBusy] = useState(false);
  const [ocrMsg, setOcrMsg] = useState('');
  const [drafts, setDrafts] = useState<ReceiveBatchDraft[]>([]);
  const [batchBusy, setBatchBusy] = useState(false);
  const scannerRef = useRef<Html5Qrcode | null>(null);

  useEffect(() => {
    if (open) {
      scanBusy.current = false;
      receiveBusy.current = false;
      setAdditionalRequest(null);
      setLabelChoices(null);
      setLabelKeys([]);
      setReceiptText('');
      setLabRequests([]);
      setReviewOpen(false);
      setPhase('scanning');
      setPetition(null);
      setPendingId('');
      setErrorMsg('');
      setManualCode('');
      setSampleNumberOptions([]);
      setSampleNumbers({});
      setOcrBusy(false);
      setOcrMsg('');
      setDrafts([]);
    }
  }, [open]);

  const fetchAndCheck = useCallback(async (rawCode: string) => {
    if (batchQueue && !/^[\x20-\x7E]+$/.test(rawCode)) {
      setErrorMsg('QR ต้องมีเฉพาะอักขระ ASCII');
      setPhase('error');
      return;
    }
    const code = extractScannedCode(rawCode);
    if (!code || scanBusy.current) return;
    scanBusy.current = true;
    setPendingId(code);
    setPhase('loading');
    try {
      const found = await fetchPetitionByScannedCode(code);
      const request = getScannedAdditionalSample(found, rawCode, 'lab');
      if (request && !normalizeRoles(user).some((role) => ['admin', 'lab-head', 'lab-analyze'].includes(role))) {
        throw new Error('คุณไม่มีสิทธิ์รับตัวอย่างฝั่ง LAB');
      }
      setAdditionalRequest(request ?? null);
      setLabelChoices(null);
      setLabelKeys([]);
      const sampleItems = (found.items ?? []).filter(shouldSendItemToLab);
      if (!request && canPickSampleNumbers && sampleItems.length) {
        setSampleNumbers(Object.fromEntries(sampleItems.map((item) => [item.seq, item.sampleId ?? ''])));
        const options = await api.get<string[]>(`/petitions/lab-sample-number-options${found.adminOnly ? '?adminOnly=1' : ''}`).catch(() => null);
        setSampleNumberOptions(options?.data.data ?? []);
      }

      // Must have at least one lab item
      if (labReceivableItems(found).length === 0) {
        setErrorMsg('คำร้องนี้ไม่มีรายการ Lab');
        setPhase('error');
        return;
      }

      // ตัวอย่างกลุ่มน้ำ: รอ QC ยืนยันค่า ถพ. ก่อน Lab จึงรับได้
      if (!request && isLabAwaitingSgConfirmation(found)) {
        setErrorMsg(`${SG_PENDING_LABEL} — Lab จะรับตัวอย่างได้หลัง QC ยืนยันค่า ถพ.`);
        setPhase('error');
        return;
      }

      // Assignment is intentionally performed after Lab receives the sample.
      // ช่วงมอบหมายอิสระ: Lab คนใดก็รับตัวอย่างได้ แม้งานถูก assign ให้คนอื่น (ไม่ claim ทับ)
      if (found.assignedTo && !claimOnReceive && !isFullAccess && !isAssignedTo(found.assignedTo, user)) {
        setErrorMsg(`คุณไม่ได้ถูก assign งานนี้ (มอบหมายให้: ${found.assignedTo.name})`);
        setPhase('error');
        return;
      }

      // Already completed
      if (!request && found.status === 'success') {
        setErrorMsg(`คำร้องนี้ทดสอบเสร็จสิ้นแล้ว`);
        setPhase('error');
        return;
      }

      // Already received by Lab
      if (!request && found.labReceivedAt && !editSampleNumbers && !(claimOnReceive && !found.assignedTo)) {
        onAccepted();
        return;
      }

      const labelPick = request ? null : pickScannedLabels(found, 'lab', resolvedScannedItemSeq(found, rawCode), code);
      if (labelPick && 'error' in labelPick) {
        setErrorMsg(`${found.petitionNo}: ${labelPick.error}`);
        setPhase('error');
        return;
      }
      if (labelPick && 'labels' in labelPick) {
        setLabelChoices(labelPick.labels);
        // หัวหน้าเลือกป้ายที่ค้างของวันส่งแรกไว้ก่อน (ส่งคนละวันรับทีละวัน; ติ๊กเพิ่ม/เอาออกได้)
        setLabelKeys(!request && isFullAccess && extractScannedItemSeq(rawCode) == null && !code.match(/^[A-Za-z]+\d+\/\d+$/)
          ? earliestDayPendingKeys(found, labelPick.labels)
          : labelPick.keys);
      }

      setLabRequests(request || found.labReceivedAt ? [] : await fetchLabRequestsByPetition(found._id).catch(() => []));
      setPetition(found);
      setPendingId(found._id);
      setPhase('confirming');
    } catch (err: unknown) {
      setErrorMsg(apiErrorMessage(err, 'ไม่พบข้อมูลคำร้อง'));
      setPhase('error');
    }
  }, [batchQueue, canPickSampleNumbers, claimOnReceive, editSampleNumbers, isFullAccess, onAccepted, user]);

  // ใช้ ref เพื่อไม่ให้กล้องถูกปิด/เปิดใหม่ทุกครั้งที่ parent re-render (fetchAndCheck เปลี่ยน identity)
  const fetchAndCheckRef = useRef(fetchAndCheck);
  useEffect(() => { fetchAndCheckRef.current = fetchAndCheck; }, [fetchAndCheck]);

  useEffect(() => {
    if (open && initialCode) void fetchAndCheck(initialCode);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialCode]);

  useEffect(() => {
    if (!open || phase !== 'scanning' || manualOnly || (initialCode && scanBusy.current)) return;
    let active = true;

    (async () => {
      let scanner = new Html5Qrcode(READER_ID);
      const config = { fps: 15 };
      const onScan = (text: string) => {
        if (!active) return;
        void fetchAndCheckRef.current(text);
      };

      const startWith = async (source: MediaTrackConstraints | string) => {
        try {
          await scanner.start(source, config, onScan, () => {});
        } catch (startErr) {
          // ครั้งที่ล้มอาจจับกล้องค้าง + ทำ instance พัง → ปล่อยกล้องแล้วสร้างใหม่ก่อนลองตัวถัดไป
          scanner = await resetScanner(scanner);
          throw startErr;
        }
        };

      try {
        try {
          // html5-qrcode รับ cameraIdOrConfig ได้แค่ 1 key — ใส่ width/height ด้วยจะ error ทันที
          await startWith({ facingMode: 'environment' });
        } catch {
          const cameras = await Html5Qrcode.getCameras();
          if (cameras.length === 0) {
            if (active) setPhase('no-camera');
            return;
          }
          await startFirstWorkingCamera(cameras, (id) => startWith(id));
        }
        if (!active) { scanner.stop().catch(() => {}); return; }
        scannerRef.current = scanner;
      } catch (camErr) {
        // เปิดกล้องไม่ได้ (PC ไม่มีกล้อง / permission โดน block / enumerate ล้ม)
        // → fallback ไปกรอกเลขเอง แทนที่จะค้างหน้า error ทางตัน
        if (active) {
          console.warn('[QR camera]', camErr);
          setErrorMsg(describeCameraError(camErr));
          setPhase('no-camera');
        }
      }
    })();

    return () => {
      active = false;
      const s = scannerRef.current;
      scannerRef.current = null;
      if (s) {
        try {
          const state = s.getState();
          if (state === Html5QrcodeScannerState.SCANNING || state === Html5QrcodeScannerState.PAUSED) {
            s.stop().catch(() => {});
          }
        } catch { /* ignore */ }
      }
    };
  }, [open, phase, manualOnly, initialCode]);

  async function readPrintedCode() {
    const video = document.getElementById(READER_ID)?.querySelector('video');
    if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
      setOcrMsg('กล้องยังไม่พร้อม กรุณาลองอีกครั้ง');
      return;
    }
    const scale = Math.min(1, 1280 / video.videoWidth, 1280 / video.videoHeight);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const context = canvas.getContext('2d');
    if (!context) return;
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    setOcrBusy(true);
    setOcrMsg('กำลังอ่านเลขใต้ QR...');
    const result = await readPetitionLabelCodeFromImage(canvas.toDataURL('image/jpeg', 0.85));
    setOcrBusy(false);
    if (!result.labelCode) {
      setOcrMsg(result.error || 'อ่านเลขไม่สำเร็จ กรุณาจัดภาพให้ชัดแล้วลองใหม่');
      return;
    }
    setOcrMsg(`พบเลข ${result.labelCode}`);
    void fetchAndCheck(result.labelCode);
  }

  async function confirmAccept() {
    const id = petition?._id || pendingId;
    const sampleItems = petition ? labSampleItemsForReceipt(petition, labelChoices, labelKeys) : [];
    const needsSampleNumbers = canPickSampleNumbers && !additionalRequest && sampleItems.length > 0;
    if (!id || receiveBusy.current || phase !== 'confirming' || (labelChoices && !labelKeys.length) || (needsSampleNumbers && sampleItems.some((item) => !sampleNumbers[item.seq]?.trim()))) return;
    receiveBusy.current = true;
    setPhase('loading');
    try {
      let updated = petition as Petition;
      const shouldReceive = additionalRequest || !petition?.labReceivedAt;
      const pickedNumbers = needsSampleNumbers ? sampleItems.map((item) => ({ itemSeq: item.seq, sampleId: sampleNumbers[item.seq].trim() })) : null;
      if (shouldReceive) {
        // ส่งเลขตัวอย่างไปพร้อมการรับ — server บังคับให้ครบก่อนรับ
        const received = await api.patch<Petition>(`/petitions/${id}/receive`, {
          actor: user?.name || user?.email,
          side: 'lab',
          ...additionalSamplePayload(additionalRequest),
          ...(labelChoices ? { labelKeys } : {}),
          ...(pickedNumbers ? { sampleNumbers: pickedNumbers } : {}),
        });
        updated = received.data.data;
      } else if (pickedNumbers) {
        const saved = await api.patch<Petition>(`/petitions/${id}/lab-sample-numbers`, { sampleNumbers: pickedNumbers });
        updated = saved.data.data;
      }
      // รับทีละป้าย: รอรับครบทุกป้ายก่อนจึงกดรับงาน (claim)
      if (claimOnReceive && !updated.assignedTo?.employeeId && updated.labReceivedAt) {
        // server ใช้ตัวตนจาก session; employeeId ใช้เฉพาะ role จำลองตอน dev
        const claimed = await api.post<Petition>(`/petitions/${id}/claim`, { employeeId: user?.employeeId });
        updated = claimed.data.data;
      }
      if (labelChoices) {
        const picked = labelChoices.filter((label) => labelKeys.includes(label.key)).map((label) => label.label).join(', ');
        setReceiptText(`${picked} · ${labelReceiptStatus(labelChoices, labelKeys).text}`);
      }
      setPetition(updated);
      setPhase('success');
      onAccepted(updated);
    } catch (err: unknown) {
      setErrorMsg(apiErrorMessage(err, 'เกิดข้อผิดพลาด กรุณาลองใหม่'));
      setPhase('error');
    }
  }

  function enqueueAccept() {
    if (!petition) return;
    const items = labSampleItemsForReceipt(petition, labelChoices, labelKeys);
    const pickedNumbers = canPickSampleNumbers && !additionalRequest
      ? items.map((item) => ({ itemSeq: item.seq, sampleId: sampleNumbers[item.seq]?.trim() }))
      : undefined;
    if ((labelChoices && !labelKeys.length) || pickedNumbers?.some((row) => !row.sampleId)) return;
    const request = additionalSamplePayload(additionalRequest);
    const key = JSON.stringify([petition._id, request.additionalSampleCode || '', request.itemSeq || null, [...labelKeys].sort()]);
    if (drafts.some((draft) => draft.key === key)) {
      setErrorMsg(`คำร้อง ${petition.petitionNo} อยู่ในรายการรอยืนยันแล้ว`);
      setPhase('error');
      return;
    }
    setDrafts((current) => [...current, {
      key, petitionId: petition._id, petitionNo: petition.petitionNo,
      label: labelChoices?.filter((label) => labelKeys.includes(label.key)).map((label) => label.label).join(', '),
      ...(labelChoices ? { labelKeys: [...labelKeys] } : {}), ...(pickedNumbers ? { sampleNumbers: pickedNumbers as Array<{ itemSeq: number; sampleId: string }> } : {}), ...request,
    }]);
    rescan();
  }

  async function submitBatch() {
    setBatchBusy(true);
    const submittedDrafts = drafts;
    try {
      const claimOnlyDrafts = submittedDrafts.filter((draft) => draft.claimPending);
      const receiveDrafts = submittedDrafts.filter((draft) => !draft.claimPending);
      const claimSucceeded = new Set<string>();
      for (const draft of claimOnlyDrafts) {
        try {
          await api.post(`/petitions/${draft.petitionId}/claim`, { employeeId: user?.employeeId });
          claimSucceeded.add(draft.key);
        } catch { /* คงไว้ retry claim เท่านั้น */ }
      }
      if (!receiveDrafts.length) {
        setDrafts(claimOnlyDrafts.flatMap((draft) => claimSucceeded.has(draft.key) ? [] : [{ ...draft, error: 'รับตัวอย่างแล้ว แต่รับงานไม่สำเร็จ' }]));
        if (claimSucceeded.size === claimOnlyDrafts.length) onAccepted();
        return;
      }
      const response = await api.post<{ results: Array<{ petitionId: string; ok: boolean; petition?: Petition; error?: string }> }>('/petitions/receive-batch', {
        side: 'lab', entries: receiveDrafts.map(({ key: _key, petitionNo: _petitionNo, label: _label, error: _error, claimPending: _claimPending, ...entry }) => entry),
      });
      const results = response.data.data.results;
      const pairs = pairBatchResults<Petition>(receiveDrafts, results);
      const nextDrafts: ReceiveBatchDraft[] = claimOnlyDrafts.flatMap((draft) => claimSucceeded.has(draft.key) ? [] : [{ ...draft, error: 'รับตัวอย่างแล้ว แต่รับงานไม่สำเร็จ' }]);
      for (const { draft, result } of pairs) {
        if (!result.ok) {
          nextDrafts.push({ ...draft, error: result.error || 'รับตัวอย่างไม่สำเร็จ' });
          continue;
        }
        if (result.ok && claimOnReceive && result.petition && !result.petition.assignedTo?.employeeId && result.petition.labReceivedAt) {
          try {
            await api.post(`/petitions/${result.petitionId}/claim`, { employeeId: user?.employeeId });
          } catch {
            nextDrafts.push({ ...draft, claimPending: true, error: 'รับตัวอย่างแล้ว แต่รับงานไม่สำเร็จ' });
          }
        }
      }
      setDrafts(nextDrafts);
      if (!nextDrafts.length) onAccepted(pairs.at(-1)?.result.petition);
    } catch (err) {
      setErrorMsg(apiErrorMessage(err, 'ยืนยันรายการไม่สำเร็จ กรุณาลองใหม่'));
    } finally { setBatchBusy(false); }
  }

  // ทุกตัวอย่างต้องทบทวนคำขอก่อนรับงาน แม้คำร้องไม่มีใบ L (ใช้ผลที่เก็บที่คำร้องแทน)
  const reviewRequired = !!petition && !additionalRequest && !petition.labReceivedAt
    && !isReadyToReceive(labRequests, petition.labAgreementReview);

  function handleAcceptClick() {
    if (!reviewRequired) {
      if (batchQueue) enqueueAccept(); else void confirmAccept();
      return;
    }
    reviewOutcomeRef.current = null;
    setReviewOpen(true);
  }

  async function handleSaveReview(draft: Omit<LabAgreementReview, 'reviewedAt' | 'reviewedBy'>) {
    if (!petition) return;
    try {
      const { review } = await saveLabAgreementReview(petition._id, draft, user?.name || user?.email || 'system');
      setLabRequests((prev) => prev.map((request) => ({ ...request, labAgreementReview: review })));
      setPetition((prev) => (prev ? { ...prev, labAgreementReview: review } : prev));
      reviewOutcomeRef.current = { accept: review.acceptable !== false, reason: review.notAcceptableReason };
    } catch {
      toast.error('บันทึกการทบทวนไม่สำเร็จ');
      throw new Error('save review failed');
    }
  }

  function handleReviewOpenChange(next: boolean) {
    setReviewOpen(next);
    if (next) return;
    const outcome = reviewOutcomeRef.current;
    reviewOutcomeRef.current = null;
    if (!outcome) return; // ปิดฟอร์มโดยไม่บันทึก — ยังไม่รับงาน
    if (outcome.accept) {
      if (batchQueue) enqueueAccept(); else void confirmAccept();
      return;
    }
    setErrorMsg(`ทบทวนคำขอแล้ว: ไม่พร้อมรับงาน${outcome.reason ? ` (${outcome.reason})` : ''} จึงยังไม่รับตัวอย่าง`);
    setPhase('error');
  }

  function rescan() {
    scanBusy.current = false;
    receiveBusy.current = false;
    setAdditionalRequest(null);
    setLabelChoices(null);
    setLabelKeys([]);
    setReceiptText('');
    setLabRequests([]);
    setReviewOpen(false);
    setPetition(null);
    setPendingId('');
    setErrorMsg('');
    setSampleNumberOptions([]);
    setSampleNumbers({});
    setOcrBusy(false);
    setOcrMsg('');
    setPhase('scanning');
  }

  if (!open) return null;

  const labItemCount = petition ? labReceivableItems(petition).length : 0;
  const sampleItems = petition ? labSampleItemsForReceipt(petition, labelChoices, labelKeys) : [];
  const needsSampleNumbers = canPickSampleNumbers && !additionalRequest && sampleItems.length > 0;
  const labelStatus = labelChoices ? labelReceiptStatus(labelChoices, labelKeys) : null;
  const labHeadline = petition
    ? (labelChoices ? labelChoices.filter((label) => labelKeys.includes(label.key)).map((label) => label.label).join(', ') : sideLabelText(petition, 'lab'))
    : '';

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
      <div className="w-full max-w-md max-h-[92vh] overflow-y-auto rounded-xl border border-border bg-card text-card-foreground shadow-lg">
        <div className="flex items-center justify-between border-b border-border px-5 py-3">
          <div className="flex items-center gap-2">
            {manualOnly ? (
              <Keyboard className="h-5 w-5 text-primary" />
            ) : (
              <QrCode className="h-5 w-5 text-primary" />
            )}
            <h2 className="text-base font-bold">
              {manualOnly ? 'กรอกเลขรับงาน Lab' : 'สแกน QR รับงาน Lab'}
            </h2>
          </div>
          <button onClick={onClose} className="text-muted-foreground hover:text-foreground">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* Camera reader — keep mounted during scanning (ไม่ใช้ในโหมด manualOnly) */}
          <div className={phase === 'scanning' && !manualOnly ? 'block' : 'hidden'}>
            <div id={READER_ID} className="w-full rounded-lg overflow-hidden border" />
            <p className="mt-2 text-center text-sm text-muted-foreground">
              เล็งกล้องไปที่ QR หรือกดอ่านเลขที่พิมพ์ใต้ QR
            </p>
            <Button type="button" variant="outline" className="mt-2 w-full gap-2" disabled={ocrBusy} onClick={() => void readPrintedCode()}>
              <Camera className="h-4 w-4" />
              {ocrBusy ? 'กำลังอ่านเลข...' : 'อ่านเลขใต้ QR'}
            </Button>
            {ocrMsg && <p className="mt-2 text-center text-xs text-muted-foreground">{ocrMsg}</p>}
          </div>
          {phase !== 'scanning' && <div id={READER_ID} className="hidden" />}

          {phase === 'loading' && (
            <p className="text-center text-sm text-muted-foreground animate-pulse">
              กำลังดำเนินการ...
            </p>
          )}

          {phase === 'no-camera' && (
            <p className="text-center text-sm text-muted-foreground">{errorMsg || 'ไม่พบกล้องในอุปกรณ์นี้'}</p>
          )}

          {(phase === 'scanning' || phase === 'no-camera') && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const code = manualCode.trim();
                if (!code) return;
                setManualCode('');
                fetchAndCheck(code);
              }}
              className="space-y-2"
            >
              {pendingPetitions && (
                <PendingPetitionSelect side="lab" petitions={pendingPetitions} onPick={(code) => { void fetchAndCheck(code); }} />
              )}
              {!manualOnly && (
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <div className="h-px flex-1 bg-border" />
                  <span>หรือ</span>
                  <div className="h-px flex-1 bg-border" />
                </div>
              )}
              <div className="flex gap-2">
                <input
                  type="text"
                  value={manualCode}
                  onChange={(e) => setManualCode(e.target.value)}
                  placeholder="พิมพ์เลขนำส่ง เช่น L01/69 หรือเลขคำร้อง"
                  autoFocus={manualOnly}
                  className="flex-1 rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground outline-none placeholder:text-muted-foreground focus:ring-2 focus:ring-ring"
                />
                <Button type="submit" variant="primary" disabled={!manualCode.trim()}>
                  รับงาน
                </Button>
              </div>
            </form>
          )}

          {phase === 'confirming' && petition && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="min-w-0">
                  <span className="text-lg font-bold text-primary">{labHeadline || petition.petitionNo}</span>
                  {labHeadline && <p className="text-xs text-muted-foreground">อ้างอิง {petition.petitionNo}</p>}
                </div>
                {labelStatus && !labelStatus.complete ? (
                  <Badge variant="yellow-soft">{labelStatus.text}</Badge>
                ) : (
                  <Badge variant={PETITION_STATUS_CONFIG.pendingReview.variant}>
                    → {PETITION_STATUS_CONFIG.pendingReview.label}
                  </Badge>
                )}
              </div>
              <div className="text-sm space-y-1 text-muted-foreground">
                {additionalRequest && <p className="font-semibold text-foreground">ตัวอย่างเพิ่ม · LAB · {additionalRequest.reason}</p>}
                <p>แผนก: <span className="text-foreground">{petitionDepartmentLabel(petition)}</span></p>
                <p>รายการ Lab: <span className="text-foreground">{labItemCount} รายการ</span></p>
                {petition.assignedTo && (
                  <p>มอบหมายให้: <span className="font-medium text-primary">{petition.assignedTo.name}</span></p>
                )}
                {!additionalRequest && !petition.labReceivedAt && (
                  <p>ทบทวนคำขอ: <span className="text-foreground">{reviewRequired ? 'ต้องทบทวนก่อนรับงาน' : 'พร้อมรับงาน'}</span></p>
                )}
              </div>
              {labelChoices && <LabelReceiptPicker labels={labelChoices} selected={labelKeys} onChange={setLabelKeys} />}
              {needsSampleNumbers && (
                <div className="space-y-3 rounded-lg border border-border bg-muted/40 p-3">
                  <p className="text-sm font-semibold text-foreground">เลือกเลขตัวอย่าง Lab</p>
                  {sampleItems.map((item) => (
                    <label key={item.seq} className="grid gap-1.5 text-sm">
                      <span className="font-medium">{displayDrugName(nameWithSamplePart(item.sampleName, item.part))} · {item.batchNo || `รายการ ${item.seq}`}</span>
                      <Input
                        placeholder="พิมพ์เลขตัวอย่าง"
                        value={sampleNumbers[item.seq] ?? ''}
                        onChange={(event) => setSampleNumbers((current) => fillSequentialSampleNumbers(sampleItems, item.seq, event.target.value, current))}
                      />
                      {/* select จริงของ browser: datalist ใช้บน iPad/Safari ไม่ได้ */}
                      <select
                        aria-label="เลือกเลขตัวอย่างจากรายการ"
                        className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                        value=""
                        onChange={(event) => { const picked = event.target.value; if (picked) setSampleNumbers((current) => ({ ...current, [item.seq]: picked })); }}
                      >
                        <option value="">หรือเลือกจากรายการ</option>
                        {[item.sampleId, ...sampleNumberOptions].filter((value, index, all): value is string => Boolean(value) && all.indexOf(value) === index && !Object.entries(sampleNumbers).some(([seq, picked]) => Number(seq) !== item.seq && picked === value)).map((value) => <option key={value} value={value}>{value}</option>)}
                      </select>
                    </label>
                  ))}
                </div>
              )}
              <div className="flex gap-2 pt-2">
                <Button variant="ghost" className="flex-1" onClick={rescan}>
                  {manualOnly ? 'กรอกใหม่' : 'สแกนใหม่'}
                </Button>
                <Button variant="primary" className="flex-1" onClick={handleAcceptClick} disabled={(!!labelChoices && !labelKeys.length) || (needsSampleNumbers && sampleItems.some((item) => !sampleNumbers[item.seq]?.trim()))}>
                  {batchQueue ? 'เพิ่มเข้ารายการรอยืนยัน' : 'รับงาน'}
                </Button>
              </div>
            </div>
          )}

          {phase === 'success' && petition && (
            <div className="rounded-lg border border-green-500/30 bg-green-500/10 p-5 text-center space-y-2">
              <CheckCircle2 className="w-10 h-10 text-green-500 mx-auto" />
              <p className="text-base font-bold text-green-700 dark:text-green-300">{receiptText ? 'รับตัวอย่างแล้ว' : 'รับงานแล้ว'}</p>
              <p className="text-sm text-muted-foreground">{petition.petitionNo}</p>
              {receiptText && <p className="text-sm text-muted-foreground">{receiptText}</p>}
            </div>
          )}

          {phase === 'error' && (
            <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-5 text-center space-y-3">
              <AlertCircle className="w-10 h-10 text-red-400 mx-auto" />
              <p className="text-destructive text-sm">{errorMsg || 'เกิดข้อผิดพลาด'}</p>
              <div className="flex gap-2">
                <Button variant="ghost" className="flex-1" onClick={onClose}>
                  ปิด
                </Button>
                <Button variant="primary" className="flex-1" onClick={rescan}>
                  {manualOnly ? 'กรอกใหม่' : 'สแกนใหม่'}
                </Button>
              </div>
            </div>
          )}
          {batchQueue && <ReceiveBatchQueue drafts={drafts} busy={batchBusy} onRemove={(key) => setDrafts((current) => current.filter((draft) => draft.key !== key))} onSubmit={() => void submitBatch()} />}
        </div>
      </div>

      <LabAgreementReviewDialog
        open={reviewOpen}
        onOpenChange={handleReviewOpenChange}
        initial={currentAgreementReview(labRequests, petition?.labAgreementReview)}
        onSave={handleSaveReview}
        testMethod={labRequests[0]?.serviceAgreement?.testMethod}
      />
    </div>
  );
}
