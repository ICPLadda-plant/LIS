'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { correctedAiValues } = require('./aiResultBackfill');

test('แก้ %AI คำร้องเก่าด้วยค่า ถพ. รายสาร', () => {
  const result = correctedAiValues(
    { '% Sample Average::OMETHOATE': '50.00', '%AI::OMETHOATE': '50.00' },
    { entries: [{ 'ค่าถพ.::OMETHOATE': '1.075' }] },
  );
  assert.equal(result.values['%AI::OMETHOATE'], '53.75');
  assert.equal(result.changes.length, 1);
});

test('ไม่แก้เมื่อไม่มีค่าเฉลี่ยหรือค่า ถพ.', () => {
  assert.equal(correctedAiValues({ '%AI::OMETHOATE': '50.00' }, {}).changes.length, 0);
});

test('แก้ OMETHOATE ที่เคยใช้ ถพ. = 1 ด้วยค่า ถพ. แบบมีเว้นวรรค', () => {
  const result = correctedAiValues(
    { '% Sample Average': '70.50', '%AI::omethoate': '70.50' },
    { values: { 'ค่า ถพ.': '1.135' } },
  );
  assert.equal(result.values['%AI::omethoate'], '80.02');
});

test('ไม่แตะ %AI ที่คำนวณด้วยค่า ถพ. ไปแล้วหรือถูกแก้มือ', () => {
  const density = { values: { 'ค่าถพ.': '1.135' } };
  assert.equal(correctedAiValues({ '% Sample Average': '70.50', '%AI': '80.02' }, density).changes.length, 0);
  assert.equal(correctedAiValues({ '% Sample Average': '70.50', '%AI': '79.90' }, density).changes.length, 0);
});

test('glyphosate: backfill does not rewrite a %AI that already includes the 1.3496 factor and density', () => {
  const { correctedAiValues } = require('./aiResultBackfill');
  const density = { values: { 'ค่าถพ.': 1.2 } };
  const name = 'GLYPHOSATE ISOPROPYLAMMONIUM 48% W/V SL (IPA)';
  assert.equal(correctedAiValues({ '%AI': '48.59', '% Sample Average': '30.00' }, density, name).changes.length, 0);
  // ค่าเก่าที่ = avg (ไม่มีตัวคูณ) ไม่ถูกเดาแก้เป็นค่าใหม่
  assert.equal(correctedAiValues({ '%AI': '30.00', '% Sample Average': '30.00' }, density, name).changes.length, 0);
  // ถพ.=1 แต่คูณ factor แล้ว → แก้เป็น ×ถพ.
  assert.equal(correctedAiValues({ '%AI': '40.49', '% Sample Average': '30.00' }, density, name).values['%AI'], '48.59');
  // สารอื่นเหมือนเดิม
  assert.equal(correctedAiValues({ '%AI': '30.00', '% Sample Average': '30.00' }, density, 'GLUFOSINATE-AMMONIUM 15% W/V SL').values['%AI'], '36.00');
  assert.equal(correctedAiValues({ '%AI': '40.49', '% Sample Average': '30.00' }, density, 'GLYPHOSATE 48% SL').values['%AI'], '48.59');
});
