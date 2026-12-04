const test = require('node:test');
const assert = require('node:assert/strict');
const { isForcedWwReportingItem, isLabAwaitingSgConfirmation, isWaterFormulationItem, readSgReading } = require('./sgConfirmation');

const waterItem = { seq: 1, sampleName: 'ไซเปอร์', commonName: 'CYPERMETHRIN 25% W/V EC', batchNo: '26S-CYP-001', sendToLab: true, sendToQc: true };
const petition = (overrides = {}) => ({ status: 'sampleSent', submittedBy: { department: 'LDI' }, items: [waterItem], ...overrides });

test('water formulation detection mirrors the frontend', () => {
  assert.equal(isWaterFormulationItem({ commonName: 'CYPERMETHRIN 25% W/V EC' }), true);
  assert.equal(isWaterFormulationItem({ commonName: 'THIAMETHOXAM 25% WG' }), false);
  assert.equal(isWaterFormulationItem({ commonName: 'ABAMECTIN 1.8% W/V' }), false);
  assert.equal(isWaterFormulationItem({ commonName: 'X', formulation: 'w/v' }), true);
});

test('forces %w/w reporting for SAND-named products and the ANILOFOS+2,4-D BE combo', () => {
  assert.equal(isForcedWwReportingItem({ commonName: 'BROMADIOLONE 0.005% W/W SAND GRANULE' }), true);
  assert.equal(isForcedWwReportingItem({ commonName: 'ANILOFOS 27.84% + 2,4-D BE 66.55%' }), true);
  assert.equal(isForcedWwReportingItem({ commonName: 'CYPERMETHRIN 25% W/V EC' }), false);
  assert.equal(isWaterFormulationItem({ commonName: 'ANILOFOS 27.84% + 2,4-D BE 66.55%', formulation: 'W/V' }), false);
});

test('forces %w/w reporting for products with a standalone GR token, but not words merely containing GR', () => {
  assert.equal(isForcedWwReportingItem({ commonName: 'FIPRONIL 0.3% GR' }), true);
  assert.equal(isForcedWwReportingItem({ commonName: 'CARBOFURAN 3% GR' }), true);
  assert.equal(isForcedWwReportingItem({ commonName: 'GRAMOXONE 20% SL' }), false);
  assert.equal(isWaterFormulationItem({ commonName: 'FIPRONIL 0.3% GR', formulation: 'W/V' }), false);
});

test('Lab does not wait for the ถพ. confirmation of water samples', () => {
  assert.equal(isLabAwaitingSgConfirmation(petition()), false);
  assert.equal(isLabAwaitingSgConfirmation(petition({ items: [{ ...waterItem, sendToLab: false }] })), false);
  assert.equal(isLabAwaitingSgConfirmation(petition({ labReceivedAt: new Date() })), false);
  assert.equal(isLabAwaitingSgConfirmation(petition({ submittedBy: { department: 'R&D' } })), false);
});

test('reads the ถพ. value and temperature from the chosen entry', () => {
  assert.deepEqual(readSgReading({ values: {}, entries: [{ 'ค่าถพ.': 1.052, 'อุณหภูมิ': 30 }] }), { value: '1.052', temperature: '30' });
  assert.deepEqual(readSgReading({ values: { __formEntryIndex: 1 }, entries: [{ 'ค่าถพ.': 1 }, { 'ค่าถพ.::A': '1.100', 'อุณหภูมิ': '' }] }), { value: '1.100', temperature: '' });
  assert.deepEqual(readSgReading(null), { value: '', temperature: '' });
});

test('labSgPendingItems: ยาน้ำส่งทั้ง Lab+QC ที่ยังไม่ยืนยัน ถพ. ต้องรอ; ยืนยันแล้ว/ส่ง Lab อย่างเดียว/GR/R&D ไม่รอ', () => {
  const { labSgPendingItems, labSgPendingMessage } = require('./sgConfirmation');
  const gr = { seq: 2, commonName: 'CARBOFURAN 3% GR', batchNo: 'G1', sendToLab: true, sendToQc: true };
  const labOnly = { ...waterItem, seq: 3, sendToQc: false };
  assert.deepEqual(labSgPendingItems(petition({ items: [waterItem, gr, labOnly] })).map((i) => i.seq), [1]);
  assert.deepEqual(labSgPendingItems(petition({ items: [{ ...waterItem, sgConfirmedAt: new Date() }] })), []);
  assert.deepEqual(labSgPendingItems(petition({ submittedBy: { department: 'R&D' } })), []);
  assert.deepEqual(labSgPendingItems(petition({ items: [waterItem, gr] }), [2]), []);
  assert.match(labSgPendingMessage([waterItem]), /^รอยืนยันค่า ถพ\.: CYPERMETHRIN 25% W\/V EC \(26S-CYP-001\)$/);
});

test('mirror: split QC-only/Lab-only items of the same water sample need confirmation', () => {
  const { itemNeedsSgConfirmation, sgPairedLabItems, labSgPendingItems } = require('./sgConfirmation');
  const qc = { ...waterItem, seq: 1, sendToLab: false, sendToQc: true };
  const lab = { ...waterItem, seq: 2, sendToLab: true, sendToQc: false };
  assert.equal(itemNeedsSgConfirmation(qc, [qc, lab]), true);
  assert.equal(itemNeedsSgConfirmation(qc, [qc]), false);
  assert.deepEqual(sgPairedLabItems(qc, [qc, lab]).map((i) => i.seq), [2]);
  assert.deepEqual(labSgPendingItems(petition({ items: [qc, lab] }), [2]).map((i) => i.seq), [2]);
  assert.equal(itemNeedsSgConfirmation(waterItem), true);
});
