const test = require('node:test');
const assert = require('node:assert/strict');
const { deriveProductionStatus, buildCallbackBody, buildCancelCallbackBody, batchResults, deliveryLabels } = require('./productionCallback');

const base = { petitionNo: 'P-1', productionWorkflow: { requestNo: 'SA1' }, items: [{ seq: 1, sampleName: 'A', batchNo: 'B1', sendToLab: true }] };
const s = (o) => deriveProductionStatus({ ...base, ...o });

test('ส่งแล้วยังไม่รับ = sent, รับฝั่งใดฝั่งหนึ่ง = received', () => {
  assert.equal(s({ status: 'sampleSent' }), 'sent');
  assert.equal(s({ status: 'pendingReview', labReceivedAt: new Date() }), 'received');
  assert.equal(s({ status: 'deliveringQC', labelReceipts: [{ key: 'b1', side: 'qc' }] }), 'received');
});

test('กรอกค่าแรก = analyzing', () => {
  assert.equal(s({ status: 'inProgress', qcReceivedAt: new Date() }), 'analyzing');
});

test('pre_result ต้องเสร็จครบทุกฝั่งที่ต้องตรวจ', () => {
  assert.equal(s({ status: 'inProgress', qcCompletedAt: new Date() }), 'analyzing');
  assert.equal(s({ status: 'inProgress', qcCompletedAt: new Date(), labCompletedAt: new Date() }), 'pre_result');
  assert.equal(s({ status: 'inProgress', qcCompletedAt: new Date(), labApprovedAt: new Date() }), 'pre_result');
  assert.equal(s({ status: 'success' }), 'pre_result');
});

test('Final Result = result_received, ตีกลับ = rejected', () => {
  assert.equal(s({ status: 'approved' }), 'result_received');
  assert.equal(s({ status: 'rejected' }), 'rejected');
});

test('Lab Re-check แล้วกลับเป็น analyzing เมื่อเริ่มกรอกใหม่', () => {
  const t0 = new Date('2026-10-01'); const t1 = new Date('2026-10-02');
  assert.equal(s({ status: 'pendingReview', labRecheckRequestedAt: t1, labApprovedAt: t0, firstResultAt: t0, qcCompletedAt: t0 }), 're_check');
  assert.equal(s({ status: 'inProgress', labRecheckRequestedAt: t1, labApprovedAt: t0, firstResultAt: t0, qcCompletedAt: t0 }), 'analyzing');
});

test('ตัวอย่างเพิ่ม: requested → more_sample, sent → more_sample_sent, received → analyzing', () => {
  const round = (status) => ({ additionalSampleRequests: [{ _id: 'r1', side: 'qc', reason: 'x', status, items: [{ itemSeq: 1, quantity: 2 }] }] });
  assert.equal(s({ status: 'inProgress', ...round('requested') }), 'more_sample');
  assert.equal(s({ status: 'inProgress', ...round('sent') }), 'more_sample_sent');
  assert.equal(s({ status: 'inProgress', ...round('received') }), 'analyzing');
});

test('callback ส่งรายการตัวอย่างที่ขอเพิ่ม และข้ามคำขอที่ไม่ได้มาจาก Production', () => {
  const body = buildCallbackBody({ ...base, status: 'inProgress', additionalSampleRequests: [{ _id: 'r1', side: 'qc', reason: 'ค่าไม่ผ่าน', status: 'requested', items: [{ itemSeq: 1, quantity: 2 }] }] });
  assert.equal(body.request_no, 'SA1');
  assert.equal(body.lis_status, 'more_sample');
  assert.deepEqual(body.more_sample.items[0], { item_seq: 1, quantity: 2, sample_name: 'A', batch_no: 'B1', lot_no: '', sent_amount: null, sent_unit: null });
  assert.equal(buildCallbackBody({ ...base, productionWorkflow: undefined, status: 'approved' }), null);
});

test('ยกเลิกคำขอ: ส่ง cancelled พร้อมเหตุผล ผู้ยกเลิก และเวลา', () => {
  const at = new Date('2026-11-03T03:00:00Z');
  const body = buildCancelCallbackBody({ ...base, status: 'pendingReview' }, { reason: 'ส่งคำขอซ้ำ', actor: 'หัวหน้า QC', at });
  assert.equal(body.request_no, 'SA1');
  assert.equal(body.lis_status, 'cancelled');
  assert.equal(body.cancel_reason, 'ส่งคำขอซ้ำ');
  assert.equal(body.cancelled_by, 'หัวหน้า QC');
  assert.equal(body.cancelled_at, at.toISOString());
  assert.equal(buildCancelCallbackBody({ ...base, productionWorkflow: undefined }, { reason: 'x' }), null);
});

test('ผลราย batch: ส่งค่า ถพ. ทันที แต่ส่ง %AI เมื่อ Lab อนุมัติแล้วเท่านั้น', () => {
  const petition = {
    ...base, status: 'inProgress', qcReceivedAt: new Date(), labReceivedAt: new Date(),
    items: [{ seq: 1, batchNo: 'B1', commonName: 'CYPERMETHRIN 35% W/V EC', sendToQc: true, sendToLab: true }],
  };
  const qcResults = [
    { itemSeq: 1, parameterId: 'sg', values: { 'ค่าถพ.': '1.0234', 'อุณหภูมิ': '30' } },
    { itemSeq: 1, parameterId: 'ai', values: { '%AI::CYPERMETHRIN': '35.12' } },
  ];
  const sgIds = new Set(['sg']);
  const pending = batchResults(petition, qcResults, sgIds)[0];
  assert.equal(pending.batch_no, 'B1');
  assert.equal(pending.sg, '1.0234');
  assert.equal(pending.sg_temp, '30');
  assert.equal(pending.ai_status, 'pending');
  assert.equal(pending.ai, '');

  const approved = { ...petition, itemApprovals: [
    { seq: 1, side: 'qc', status: 'approved' },
    { seq: 1, side: 'lab', status: 'approved', conclusion: 'accepted-oos' },
  ] };
  const done = batchResults(approved, qcResults, sgIds)[0];
  assert.equal(done.physical, 'approved');
  assert.equal(done.ai_status, 'fail');
  assert.equal(done.ai, '35.12%');
});

test('callback แนบ batch_results ไปด้วย', () => {
  const body = buildCallbackBody({ ...base, status: 'inProgress', qcReceivedAt: new Date() });
  assert.ok(Array.isArray(body.batch_results));
  assert.equal(body.batch_results[0].batch_no, 'B1');
});


test('delivery_labels: ใบนำส่งแต่ละใบต่อ batch (P ฝั่ง QC, L ฝั่ง Lab) และคำขอเก่าไม่มีเลข = []', () => {
  const petition = {
    ...base,
    status: 'sampleSent',
    submittedBy: { department: 'ผลิต 05' },
    items: [
      { seq: 1, batchNo: 'B-469', sendToQc: true, sendToLab: false, labelQuantitySides: ['qc'] },
      { seq: 2, batchNo: 'B-471', sendToQc: true, sendToLab: true, sampleQuantity: 2, labelQuantitySides: ['qc', 'lab'] },
    ],
    sampleLabelNumbers: { year: 2569, qc: 'P361', lab: 'L177', groups: [{ key: 'B-469|', qc: 'P361' }, { key: 'B-471|', qc: 'P363', lab: 'L177' }] },
  };
  assert.deepEqual(deliveryLabels(petition), [
    { key: 'B-469|', batch_no: 'B-469', part: '', qc: 'P361/69', lab: null },
    { key: 'B-471|', batch_no: 'B-471', part: '', qc: 'P363/69', lab: 'L177/69' },
  ]);
  assert.deepEqual(buildCallbackBody(petition).delivery_labels.map((d) => d.qc), ['P361/69', 'P363/69']);
  assert.deepEqual(deliveryLabels({ ...petition, sampleLabelNumbers: undefined }), []);
});

test('สารเดียว batch เดียวกันแต่คนละส่วน = คนละใบนำส่ง และแยกผลตามส่วน', () => {
  const petition = {
    ...base, status: 'inProgress', qcReceivedAt: new Date(),
    items: [
      { seq: 1, batchNo: 'B1', part: 'บน', commonName: 'X', sendToQc: true },
      { seq: 2, batchNo: 'B1', part: 'ล่าง', commonName: 'X', sendToQc: true },
    ],
  };
  const qcResults = [
    { itemSeq: 1, parameterId: 'sg', values: { 'ค่าถพ.': '1.01', 'อุณหภูมิ': '30' } },
    { itemSeq: 2, parameterId: 'sg', values: { 'ค่าถพ.': '1.05', 'อุณหภูมิ': '30' } },
  ];
  const rows = batchResults(petition, qcResults, new Set(['sg']));
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((r) => [r.batch_no, r.part, r.item_seqs, r.sg]), [['B1', 'บน', [1], '1.01'], ['B1', 'ล่าง', [2], '1.05']]);
});

test('labels: callback แยกรายใบ — รับ P409 แล้ว P410 ยัง not_received, ใบยกเลิกมี replaced_by', () => {
  const body = buildCallbackBody({
    petitionNo: 'P-2612-0031', status: 'pendingReview', productionWorkflow: { requestNo: 'R1' },
    sampleLabelNumbers: { year: 2569, groups: [{ key: '154|', qc: 'P409' }, { key: '155|', lab: 'L203' }] },
    labelReceipts: [{ key: '154|', side: 'qc', receivedAt: new Date('2026-12-01T00:00:00Z') }],
    cancelledLabels: [{ key: '155|', side: 'qc', labelNo: 'P410', at: new Date('2026-12-02T00:00:00Z'), replacedBy: 'L203' }],
    items: [
      { seq: 1, batchNo: '154', sampleName: 'A', sendToQc: true, sendToLab: false },
      { seq: 2, batchNo: '155', sampleName: 'A', sendToQc: false, sendToLab: true },
    ],
  });
  assert.deepEqual(body.labels, [
    { label_no: 'P409/69', side: 'qc', key: '154|', batch_no: '154', status: 'received', received_at: '2026-12-01T00:00:00.000Z', cancelled_at: null, replaced_by: null },
    { label_no: 'L203/69', side: 'lab', key: '155|', batch_no: '155', status: 'not_received', received_at: null, cancelled_at: null, replaced_by: null },
    { label_no: 'P410/69', side: 'qc', key: '155|', batch_no: '155', status: 'cancelled', received_at: null, cancelled_at: '2026-12-02T00:00:00.000Z', replaced_by: 'L203/69' },
  ]);
  assert.ok(body.delivery_labels);
});
