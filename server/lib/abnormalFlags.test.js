const { computeAbnormalFlags, ensureRequestedIdsPresent, productTypeFromSpecJS } = require('./abnormalFlags');

const petition = { _id: 'p1', dept: 'fg', items: [{ seq: 1 }] };
const numberParam = {
  _id: 'par1',
  valueFields: [{ label: 'ค่า', type: 'number', standardOperator: 'lte', standardValue: 10 }],
};

describe('computeAbnormalFlags', () => {
  it('maps SAND GRANULE to sand through SG', () => {
    expect(productTypeFromSpecJS('BROMADIOLONE 0.005% W/W SAND GRANULE')).toBe('sand');
  });

  it('flags a petition whose numeric value breaks the standard', () => {
    const docs = [{ petitionId: 'p1', parameterId: 'par1', itemSeq: 1, values: { 'ค่า': 12 } }];
    expect(computeAbnormalFlags({ docs, params: [numberParam], petitions: [petition] }))
      .toEqual({ p1: true });
  });

  it('leaves a petition normal when every value is within the standard', () => {
    const docs = [{ petitionId: 'p1', parameterId: 'par1', itemSeq: 1, values: { 'ค่า': 5 } }];
    expect(computeAbnormalFlags({ docs, params: [numberParam], petitions: [petition] }))
      .toEqual({ p1: false });
  });

  it('flags a retest (Phase 2) value of the same parameter that breaks the standard', () => {
    const docs = [{ petitionId: 'p1', parameterId: 'par1', itemSeq: 1, values: { 'ค่า': 5 }, valuesPhase2: { 'ค่า': 12 } }];
    expect(computeAbnormalFlags({ docs, params: [numberParam], petitions: [petition] }))
      .toEqual({ p1: true });
  });

  it('checks only before/both fields in Phase 1 and after/both fields in Phase 2 for phased parameters', () => {
    const phased = {
      _id: 'par1',
      hasPhases: true,
      valueFields: [
        { label: 'ก่อน', type: 'number', phase: 'before', standardOperator: 'lte', standardValue: 10 },
        { label: 'หลัง', type: 'number', phase: 'after', standardOperator: 'lte', standardValue: 10 },
      ],
    };
    const docs = [{ petitionId: 'p1', parameterId: 'par1', itemSeq: 1, values: { 'ก่อน': 5, 'หลัง': 99 }, valuesPhase2: { 'ก่อน': 99, 'หลัง': 5 } }];
    expect(computeAbnormalFlags({ docs, params: [phased], petitions: [petition] }))
      .toEqual({ p1: false });
  });

  it('uses the exact substance standard before same-first-token standards', () => {
    const densityParam = {
      _id: 'density',
      multiEntry: true,
      valueFields: [{
        label: 'ค่าถพ.',
        type: 'float',
        substanceMode: true,
        substanceStandards: [
          { substance: 'GLYPHOSATE 48% W/V SL (AM)', operator: 'between', value: 1.186, value2: 1.191 },
          { substance: 'GLYPHOSATE 48% W/V SL (IPA)', operator: 'between', value: 1.155, value2: 1.187 },
        ],
      }],
    };
    const docs = [{
      petitionId: 'p1',
      parameterId: 'density',
      itemSeq: 1,
      commonName: 'GLYPHOSATE 48% W/V SL (IPA)',
      entries: [{ 'ค่าถพ.::glyphosate': 1.1568 }],
    }];

    expect(computeAbnormalFlags({ docs, params: [densityParam], petitions: [petition] }))
      .toEqual({ p1: false });
  });

  it('checks a mixture against its whole-product density standard (any order, IMPORTED ignored)', () => {
    const densityParam = {
      _id: 'density',
      multiEntry: true,
      valueFields: [{
        label: 'ค่าถพ.',
        type: 'float',
        substanceMode: true,
        substanceStandards: [
          { substance: 'DIFENOCONAZOLE 12.5% + AZOXYSTROBIN 20% W/V SC', operator: 'between', value: 1.1, value2: 1.12 },
          { substance: 'PROPANIL 36% W/V EC', operator: 'between', value: 1.0, value2: 1.03 },
          { substance: 'ANILOFOS 18% + PROPANIL 36% W/V EC', operator: 'between', value: 1.1, value2: 1.13 },
        ],
      }],
    };
    const run = (commonName, entry) => computeAbnormalFlags({
      docs: [{ petitionId: 'p1', parameterId: 'density', itemSeq: 1, commonName, entries: [entry] }],
      params: [densityParam],
      petitions: [petition],
    });

    expect(run('AZOXYSTROBIN 20%+DIFENOCONAZOLE 12.50% SC (IMPORTED)', { 'ค่าถพ.::azoxystrobin': 1.2 })).toEqual({ p1: true });
    expect(run('AZOXYSTROBIN 20%+DIFENOCONAZOLE 12.50% SC (IMPORTED)', { 'ค่าถพ.::azoxystrobin': 1.11 })).toEqual({ p1: false });
    // ไม่ยืมเกณฑ์ของ PROPANIL เดี่ยวมาใช้กับยาผสม
    expect(run('ANILOFOS 18% + PROPANIL 36% W/V EC', { 'ค่าถพ.::anilofos': 1.12 })).toEqual({ p1: false });
  });

  it('reports false for a petition that has no results yet', () => {
    expect(computeAbnormalFlags({ docs: [], params: [], petitions: [petition] }))
      .toEqual({ p1: false });
  });

  it('ignores results whose parameter has no valueFields', () => {
    const docs = [{ petitionId: 'p1', parameterId: 'ghost', itemSeq: 1, values: { 'ค่า': 999 } }];
    expect(computeAbnormalFlags({ docs, params: [], petitions: [petition] }))
      .toEqual({ p1: false });
  });
});

describe('ensureRequestedIdsPresent', () => {
  it('adds false for a requested id with no QCTestResult docs and no matching petition', () => {
    const map = computeAbnormalFlags({ docs: [], params: [], petitions: [] });
    expect(ensureRequestedIdsPresent(map, ['ghost-id'])).toEqual({ 'ghost-id': false });
  });

  it('keeps true for an id already flagged abnormal (does not clobber real results)', () => {
    const docs = [{ petitionId: 'p1', parameterId: 'par1', itemSeq: 1, values: { 'ค่า': 12 } }];
    const map = computeAbnormalFlags({ docs, params: [numberParam], petitions: [petition] });
    expect(ensureRequestedIdsPresent(map, ['p1'])).toEqual({ p1: true });
  });

  it('returns the map unchanged for an empty id list', () => {
    const map = computeAbnormalFlags({ docs: [], params: [], petitions: [petition] });
    expect(ensureRequestedIdsPresent(map, [])).toEqual(map);
  });
});

describe('substance standards: hyphen vs space (mirror)', () => {
  const { visibleSubstanceStandardJS, findLabelToleranceStandardJS, substanceNameMatchesJS } = require('./abnormalFlags');
  const field = (substance) => ({ label: 'ค่าถพ.', type: 'float', substanceMode: true, substanceStandards: [
    { substance, operator: 'between', value: 1.05, value2: 1.08 },
    { substance: '2,4-D', operator: 'between', value: 1.2, value2: 1.25 },
  ] });
  it('matches both directions without cross-matching', () => {
    expect(visibleSubstanceStandardJS(field('GLUFOSINATE AMMONIUM'), 'GLUFOSINATE-AMMONIUM 15% SL', true)?.value).toBe(1.05);
    expect(visibleSubstanceStandardJS(field('GLUFOSINATE-AMMONIUM'), 'GLUFOSINATE AMMONIUM 15% SL', true)?.value).toBe(1.05);
    expect(visibleSubstanceStandardJS(field('GLUFOSINATE AMMONIUM'), '2,4-D AMINE 84% SL', true)?.value).toBe(1.2);
    expect(visibleSubstanceStandardJS(field('GLUFOSINATE AMMONIUM'), 'GLUFOSINATE 15% SL', true)).toBeUndefined();
    expect(substanceNameMatchesJS('GLUFOSINATE AMMONIUM', 'GLYPHOSATE 48% SL')).toBe(false);
    const lt = { labelToleranceStandards: [{ substance: 'GLUFOSINATE AMMONIUM', autoPct: 2.5 }] };
    expect(findLabelToleranceStandardJS(lt, 'GLUFOSINATE-AMMONIUM 15% SL', '')?.autoPct).toBe(2.5);
  });
  it('flags abnormal density for a hyphenated item against a spaced standard', () => {
    const params = [{ _id: 'sg', valueFields: [field('GLUFOSINATE AMMONIUM')] }];
    const pet = { _id: 'p1', dept: 'fg', items: [{ seq: 1, commonName: 'GLUFOSINATE-AMMONIUM 15% SL' }] };
    const doc = (v) => [{ petitionId: 'p1', parameterId: 'sg', itemSeq: 1, commonName: 'GLUFOSINATE-AMMONIUM 15% SL', values: { 'ค่าถพ.::glufosinate-ammonium': v } }];
    expect(computeAbnormalFlags({ docs: doc(1.066), params, petitions: [pet] })).toEqual({ p1: false });
    expect(computeAbnormalFlags({ docs: doc(1.2), params, petitions: [pet] })).toEqual({ p1: true });
  });
});