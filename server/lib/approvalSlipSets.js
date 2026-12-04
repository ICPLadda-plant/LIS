// ชุดใบนำส่งสำหรับหน้า /qc-approval: 1 ชุด = 1 กลุ่ม batch + ส่วน (ใบ P และใบ L ที่มาด้วยกัน เช่น "P417/69, L207/69")
// อนุมัติ/ไม่อนุมัติ/ออก Final Result ทีละชุด. คำร้องเก่าที่ไม่มีเลขกลุ่ม = ชุดเดียวทั้งคำร้อง (key '')
// Pure functions — mirror ฝั่ง FE: src/lib/approvalSlipSets.ts
const { sampleLabelGroupKey } = require('./sampleLabelNumber');
const { itemRequiresSide } = require('./itemApprovals');

function shortYear(petition) {
  const year = Number(petition?.sampleLabelNumbers?.year);
  return year ? String(year % 100).padStart(2, '0') : '';
}

function approvalSlipSets(petition) {
  const items = petition?.items || [];
  const stored = petition?.sampleLabelNumbers?.groups || [];
  if (!stored.length) return [{ key: '', labels: [], itemSeqs: items.map((it) => Number(it.seq)) }];
  const year = shortYear(petition);
  const fmt = (seq) => (year ? `${seq}/${year}` : String(seq));
  const order = [];
  const bySet = new Map();
  for (const item of items) {
    const key = sampleLabelGroupKey(item);
    if (!bySet.has(key)) { bySet.set(key, []); order.push(key); }
    bySet.get(key).push(Number(item.seq));
  }
  return order.map((key) => {
    const group = stored.find((entry) => entry.key === key);
    const labels = group ? ['qc', 'lab'].filter((side) => group[side]).map((side) => fmt(group[side])) : [];
    return { key, labels, itemSeqs: bySet.get(key) };
  });
}

function findSlipSet(petition, key) {
  return approvalSlipSets(petition).find((set) => set.key === String(key ?? '')) || null;
}

function qcSlipSeqs(petition) {
  return new Set((petition?.qcCompletedSlips || []).flatMap((slip) => slip.itemSeqs || []).map(Number));
}

function labApprovedSlipSeqs(petition) {
  return new Set((petition?.labCompletedSlips || []).filter((slip) => slip.approvedAt).flatMap((slip) => slip.itemSeqs || []).map(Number));
}

// รายการนี้ให้ผ่าน/ไม่ผ่านฝั่งนั้นได้แล้ว: QC บันทึกผล (ทั้งคำร้องหรือใบ P ของรายการ),
// Lab หัวหน้า Lab ออกผล (ทั้งคำร้องหรือใบ L ของรายการ) — ใบ L ออกผลก่อนใบ P ได้ (อนุมัติส่วน L ก่อน)
function isItemSideReady(petition, seq, side) {
  if (side === 'lab') return Boolean(petition?.labCompletedAt && petition?.labApprovedAt) || labApprovedSlipSeqs(petition).has(Number(seq));
  return Boolean(petition?.qcCompletedAt) || qcSlipSeqs(petition).has(Number(seq));
}

function setItems(petition, set) {
  const seqs = new Set(set.itemSeqs.map(Number));
  return (petition?.items || []).filter((item) => seqs.has(Number(item.seq)));
}

function itemStatus(petition, item, side) {
  if (!itemRequiresSide(petition, item, side)) return 'none';
  const entry = (petition?.itemApprovals || []).find((e) => Number(e.seq) === Number(item.seq) && e.side === side);
  if (entry) return entry.status;
  return petition?.status === 'approved' ? 'approved' : 'pending';
}

function isSetFullyApproved(petition, set) {
  const items = setItems(petition, set);
  return items.length > 0 && items.every((item) => ['qc', 'lab'].every((side) => ['approved', 'none'].includes(itemStatus(petition, item, side))));
}

function isSetFinal(petition, set) {
  if (petition?.status === 'approved') return true;
  return (petition?.finalResultSets || []).some((entry) => entry.key === set.key);
}

module.exports = { approvalSlipSets, findSlipSet, isItemSideReady, setItems, isSetFullyApproved, isSetFinal, qcSlipSeqs };
