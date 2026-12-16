import { describe, expect, it } from 'vitest';
import { GLYPHOSATE_FACTOR, aiReportsTwoDecimals, aiSubstanceFactor, calculateAi, calculateCcs, calculatedAiFieldKind, ccsDifference, controlRangeFor, setControlRangesFromParameters, findAiDensity, formatCalculatedAi, formatCorrelationInput, isSharedDailyAiField } from './aiCalculation';

describe('formatCorrelationInput', () => {
  it('auto inserts decimal point and pads 5 decimals on blur', () => {
    expect(formatCorrelationInput('1')).toBe('1');
    expect(formatCorrelationInput('099999')).toBe('0.99999');
    expect(formatCorrelationInput('0.999')).toBe('0.999');
    expect(formatCorrelationInput('1', true)).toBe('1.00000');
    expect(formatCorrelationInput('0999', true)).toBe('0.99900');
    expect(formatCorrelationInput('', true)).toBe('');
  });
});

describe('controlRangeFor', () => {
  it('matches by substance name only, ignoring % and formulation', () => {
    expect(controlRangeFor('ACETOCHLOR 50% EC')).toEqual(['49.51', '52.60']);
    expect(controlRangeFor('bromadiolone')).toEqual(['0.24692', '0.27363']);
    expect(controlRangeFor('Cartap HCl 4% GR')).toEqual(['3.62', '4.51']);
    expect(controlRangeFor('CARTAP HYDROCHLORIDE 4% GR')).toEqual(['3.62', '4.51']);
    expect(controlRangeFor('cartap')).toEqual(['3.62', '4.51']);
    expect(controlRangeFor('GLUFOSINATE AMMONIUM 15% SL')).toEqual(['14.32', '14.82']);
    expect(controlRangeFor('PACLOBUTRAZOL 25% SC')).toBeUndefined();
  });
});

describe('calculateAi', () => {
  it('calculates separate averages, sample RSD and AI using density', () => {
    const result = calculateAi({ 'Area Inj.1': '10', 'Area Inj.2': '20', 'Area Inj.3': '30', '% Sample 1': '0.00145', '% Sample 2': '0.00155', '% Sample 3': '0.00150' }, 1.2);
    expect(result.areaAverage).toBe(20);
    expect(result.sampleAverage).toBeCloseTo(0.0015);
    expect(result.sampleRsd).toBeCloseTo(3.333333);
    expect(result.ai).toBeCloseTo(0.0018);
  });

  it('divides the sample average by the number of filled samples', () => {
    const zero = calculateAi({ '% Sample 1': '0.304644', '% Sample 2': '0.300615', '% Sample 3': '0' });
    expect(zero.sampleAverage).toBeCloseTo(0.30263, 5);
    const result = calculateAi({ '% Sample 1': '45.998766', '% Sample 2': '46.659601', '% Sample 3': '' });
    expect(result.sampleAverage).toBeCloseTo((45.998766 + 46.659601) / 2);
  });

  it('leaves %AI empty until a specific gravity is available', () => {
    expect(calculateAi({ '% Sample 1': '2' }).ai).toBeNull();
    expect(calculateAi({ '% Sample 1': '2' }, 0).ai).toBeNull();
    expect(calculateAi({ '% Sample 1': '2' }).sampleAverage).toBe(2);
    expect(findAiDensity([{ 'ค่าถพ.': '' }])).toBeNull();
  });

  it('reads density scoped to an active ingredient', () => {
    const density = findAiDensity([{ 'ค่าถพ.::OMETHOATE': '1.075' }]);
    expect(calculateAi({ '% Sample 1': '50' }, density).ai).toBe(53.75);
  });

  it('calculates OMETHOATE %AI as Sample Average × specific gravity', () => {
    const values = { '% Sample 1': '70.4', '% Sample 2': '70.5', '% Sample 3': '70.6' };
    const density = findAiDensity([{ 'ค่า ถพ.': '1.135' }], 'omethoate');
    expect(formatCalculatedAi(calculateAi(values, density, 'omethoate').ai)).toBe('80.02');
  });

  it('prefers the specific gravity of the same substance and accepts spelling variants', () => {
    const instrumentEntry = { 'ค่าถพ.::omethoate': 1.041, 'ค่าถพ.::omethoate__source': { source: 'instrument' } };
    expect(findAiDensity([instrumentEntry], 'omethoate')).toBe(1.041);
    const records = [{ 'ค่า ถ.พ.::ABAMECTIN': '0.950', 'ค่าถพ.::OMETHOATE': '1.135', 'Density': '1.000' }];
    expect(findAiDensity(records, 'omethoate')).toBe(1.135);
    expect(findAiDensity(records, 'abamectin')).toBe(0.95);
    expect(findAiDensity(records, 'imidacloprid')).toBe(1);
    // ถพ. เป็นค่าของตัวอย่างทั้งขวด: ยาผสมที่บันทึกช่องเดียวผูกสารแรก ใช้กับสารอื่นได้ด้วย
    expect(findAiDensity([{ 'ค่าถพ.::clomazone': 1.042 }], 'propanil')).toBe(1.042);
  });

  it('uses each substance own sample values in multi-ingredient products', () => {
    const values = { '% Sample 1::omethoate': '70', '% Sample 1::abamectin': '2', '%AI::omethoate': '' };
    expect(calculateAi(values, 1.1, 'omethoate').sampleAverage).toBe(70);
    expect(calculateAi({ '% Sample 1': '70', '%AI::omethoate': '' }, 1, 'omethoate').sampleAverage).toBe(70);
  });

  it('shows two decimals normally and three significant decimal digits below one', () => {
    expect(formatCalculatedAi(12.3456)).toBe('12.35');
    expect(formatCalculatedAi(0.00145)).toBe('0.00145');
  });

  it('reports %AI with two decimals for every substance except BROMADIOLONE', () => {
    expect(aiReportsTwoDecimals('FIPRONIL 0.3% GR')).toBe(true);
    expect(aiReportsTwoDecimals('BROMADIOLONE 0.005% W/W')).toBe(false);
    expect(formatCalculatedAi(0.2937, { twoDecimals: true })).toBe('0.29');
    expect(formatCalculatedAi(0.00145)).toBe('0.00145');
  });

  it('recognizes common result label word orders', () => {
    expect(calculatedAiFieldKind('Average Area')).toBe('areaAverage');
    expect(calculatedAiFieldKind('Sample Average')).toBe('sampleAverage');
    expect(calculatedAiFieldKind('% RSD Sample')).toBe('sampleRsd');
    expect(calculatedAiFieldKind('%AI — IMIDACLOPRID')).toBe('ai');
  });
});

describe('calculateCcs', () => {
  it('calculates % Difference and evaluates the 10% acceptance limit', () => {
    expect(calculateCcs('0.500', '0.525').difference).toBeCloseTo(5);
    expect(calculateCcs('0.500', '0.525').result).toBe('Pass');
    expect(ccsDifference('0.500', '0.525')).toBe('5.00');
    expect(calculateCcs('0.500', '0.560').result).toBe('No pass');
    expect(ccsDifference('100.637543', '99.946168')).toBe('-0.69');
    expect(calculateCcs('0.500', '0.400').result).toBe('No pass');
  });

  it('waits for complete non-zero numbers', () => {
    expect(calculateCcs('', '0.500')).toEqual({ difference: null, result: '' });
    expect(calculateCcs('0', '0.500')).toEqual({ difference: null, result: '' });
  });
});

describe('isSharedDailyAiField', () => {
  it('shares Standard, Area, CCS and Control inputs but keeps sample results separate', () => {
    expect(isSharedDailyAiField('เลขที่ Standard')).toBe(true);
    expect(isSharedDailyAiField('Area Inj.2::BROMADIOLONE')).toBe(true);
    expect(isSharedDailyAiField('Control ช่วงสูงสุด')).toBe(true);
    expect(isSharedDailyAiField('CCS Result')).toBe(false);
    expect(isSharedDailyAiField('% Sample 1')).toBe(false);
    expect(isSharedDailyAiField('%AI')).toBe(false);
    expect(isSharedDailyAiField('PBZ Std 1 Peak area 1')).toBe(true);
    expect(isSharedDailyAiField('PBZ Std 2 Internal std 2')).toBe(true);
    expect(isSharedDailyAiField('PBZ Sample 1 Peak area 1')).toBe(false);
  });

});

import { drugNameKey } from './aiCalculation';

describe('drugNameKey', () => {
  it('คงตัวเลขที่เป็นชื่อสาร ตัด % / สูตร / สี', () => {
    expect(drugNameKey('2,4-D-BUTYL 60% EC')).toBe('24dbutyl');
    expect(drugNameKey('2,4-D DIMETHYLAMMONIUM 84% SL')).not.toBe(drugNameKey('2,4-D-BUTYL 60% EC'));
    expect(drugNameKey('GLUFOSINATE-AMMONIUM 15% W/V SL (GREEN)')).toBe(drugNameKey('GLUFOSINATE-AMMONIUM 15% W/V SL (BLUE)'));
    expect(controlRangeFor('GLUFOSINATE-AMMONIUM 15% W/V SL (GREEN)')).toEqual(['14.32', '14.82']);
    expect(controlRangeFor('2,4-D-BUTYL 60% EC')).toBeUndefined();
  });
});

describe('GLYPHOSATE %W/V factor', () => {
  it('control range covers every glyphosate name', () => {
    expect(controlRangeFor('GLYPHOSATE ISOPROPYLAMMONIUM 48% W/V SL (IPA)')).toEqual(['28.92', '32.39']);
    expect(controlRangeFor('GLYPHOSATE IPA 48% SL')).toEqual(['28.92', '32.39']);
    setControlRangesFromParameters([{ name: 'ช่วง Control', valueFields: [{ substanceStandards: [{ substance: 'GLYPHOSATE', value: 29, value2: 33 }] }] }]);
    expect(controlRangeFor('GLYPHOSATE IPA 48% SL')).toEqual(['29', '33']);
    setControlRangesFromParameters([]);
  });
  const values = { '% Sample 1': 30, '% Sample 2': 30, '% Sample 3': 30 };
  it('multiplies by 1.3496 for glyphosate IPA (avg 30, ถพ. 1.2 → 48.59)', () => {
    expect(GLYPHOSATE_FACTOR).toBe(1.3496);
    expect(formatCalculatedAi(calculateAi(values, 1.2, '', 'GLYPHOSATE ISOPROPYLAMMONIUM 48% W/V SL (IPA)').ai, { twoDecimals: true })).toBe('48.59');
    expect(formatCalculatedAi(calculateAi(values, 1.2, 'glyphosate-isopropyl ammonium').ai, { twoDecimals: true })).toBe('48.59');
  });
  it('applies to every glyphosate name', () => {
    expect(formatCalculatedAi(calculateAi(values, 1.2, '', 'GLYPHOSATE 48% SL').ai, { twoDecimals: true })).toBe('48.59');
    expect(formatCalculatedAi(calculateAi(values, 1.2, '', 'GLYPHOSATE POTASSIUM 48% SL').ai, { twoDecimals: true })).toBe('48.59');
  });
  it('leaves non-glyphosate substances (incl. glufosinate) unchanged', () => {
        expect(calculateAi(values, 1.2, '', 'GLUFOSINATE-AMMONIUM 15% W/V SL').ai).toBeCloseTo(36, 10);
    expect(calculateAi(values, 1.2, '', 'CYPERMETHRIN 25% W/V EC').ai).toBeCloseTo(36, 10);
    expect(calculateAi(values, 1.2).ai).toBeCloseTo(36, 10);
  });
  it('mixtures multiply only the glyphosate IPA substance', () => {
    const mix = { '% Sample 1::glyphosate isopropylammonium': 30, '% Sample 1::2,4-d': 10 };
    const name = 'GLYPHOSATE ISOPROPYLAMMONIUM 30% + 2,4-D 10% SL';
    expect(formatCalculatedAi(calculateAi(mix, 1.2, 'glyphosate isopropylammonium', name).ai, { twoDecimals: true })).toBe('48.59');
    expect(calculateAi(mix, 1.2, '2,4-d', name).ai).toBeCloseTo(12, 10);
    // ช่องรวมของยาผสม (ไม่มี ::สาร) ไม่คูณ
    expect(aiSubstanceFactor('', name)).toBe(1);
  });
});
