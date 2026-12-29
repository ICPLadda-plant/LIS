const test = require('node:test');
const assert = require('node:assert/strict');
const {
  batchFromRow,
  batchSimilarity,
  densityForBatch,
  densityBatchFamily,
  findBestDensityBatch,
  findBestCoaHistorySample,
  findBestLabItem,
  findBestLegacyLabResult,
  findLatestAiLabItems,
  findBestRequestItem,
  formKindForCommonName,
  legacyProductMatchScore,
  latestDensityProductionDate,
  lotSnapshot,
  mergeResultRows,
  normalizeIsoDate,
  physicalFromQc,
  productionDateForDensityBatch,
  isAfterDryingLabItem,
  resultRowsFromLegacyLab,
  resultRowsFromLegacyLabs,
  resultRowsFromQc,
  sampleFromSources,
} = require('./coaErp');

test('COA history matches the requested sale order and line before item history', () => {
  const match = findBestCoaHistorySample([
    {
      externalCoaRequest: { saleOrderNo: 'SO-OTHER' },
      sampleSnapshots: [{ itemSeq: 10000, sampleId: 'ITEM-A', batchNo: 'WRONG', productionDate: '2026-11-29' }],
      updatedAt: '2026-11-29',
    },
    {
      externalCoaRequest: { saleOrderNo: 'SO-REQUESTED' },
      sampleSnapshots: [
        { itemSeq: 10000, sampleId: 'OLD-ITEM', batchNo: 'BATCH-1', productionDate: '2026-11-20' },
        { itemSeq: 20000, sampleId: 'ITEM-A', batchNo: 'WRONG-LINE', productionDate: '2026-11-21' },
      ],
      updatedAt: '2026-11-20',
    },
  ], {
    externalCoaRequest: { saleOrderNo: 'so-requested', line: 10000, itemNo: 'ITEM-A' },
    sampleSnapshots: [{ itemSeq: 10000, sampleId: 'ITEM-A' }],
  });

  assert.equal(match.sample.batchNo, 'BATCH-1');
});

test('averages every valid density reading from the same batch before autofill', () => {
  const density = densityForBatch([
    { 'Sample name': '26S-ACT50-095 TOP', 'Density [g/cm³]': '1.0514', 'Measurement status': 'valid', 'Date & time': '10/17/2026 9:00 AM' },
    { 'Sample name': '26S-ACT50-095 bottom', 'Density [g/cm³]': '1.0526', 'Measurement status': 'Valid', 'Date & time': '10/17/2026 9:05 AM' },
    { 'Sample name': '26S-ACT50-095 repeat', 'Density [g/cm³]': '1.0520', 'Measurement status': 'valid', 'Date & time': '10/17/2026 9:06 AM' },
    { 'Sample name': '26S-ACT50-096', 'Density [g/cm³]': '1.9000', 'Measurement status': 'valid', 'Date & time': '10/17/2026 9:10 AM' },
  ], '26S-ACT50-095');

  assert.equal(density, '1.052');
});

test('ignores failed density readings when deciding whether to average', () => {
  const density = densityForBatch([
    { 'Sample name': 'FG260902-008', 'Density [g/cm³]': '1.158', 'Measurement status': 'valid', 'Date & time': '10/7/2026 9:00 AM' },
    { 'Sample name': 'FG260902-008', 'Density [g/cm³]': '3.071', 'Measurement status': 'Error', 'Date & time': '10/7/2026 9:05 AM' },
  ], 'FG260902-008');

  assert.equal(density, '1.158');
});

test('uses the attached dry-product COA form for every requested common-name suffix', () => {
  for (const suffix of ['WG', 'WP', 'ST', 'GR', 'DS', 'SP', 'SG', 'GB']) {
    assert.equal(formKindForCommonName(`THIAMETHOXAM 25% ${suffix}`), 'grWpSp');
    assert.equal(formKindForCommonName(`BROMADIOLONE 0.005% ${suffix}`), 'grWpSp');
  }
  for (const suffix of ['SL', 'EC', 'EW', 'SC', 'ME', 'ZC']) {
    assert.equal(formKindForCommonName(`GLYPHOSATE 48% W/V ${suffix}`), 'liquid');
  }
});

test('LOT No. FGYYMMDD-NNN supplies its encoded production date', () => {
  assert.deepEqual(lotSnapshot('FG260902-008'), {
    lotNo: 'FG260902-008',
    batchNo: 'FG260902-008',
    productionDate: '2026-09-02',
  });
});

test('finished-product LOT supplies the batch segment and Buddhist production date', () => {
  assert.deepEqual(lotSnapshot('26S-PCB25-480-091069'), {
    lotNo: '26S-PCB25-480-091069',
    batchNo: '480',
    productionDate: '2026-10-09',
  });
  assert.equal(lotSnapshot('26S-PCB25-480X091069').productionDate, '2026-10-09');
});

test('normalizes Buddhist-era dates from the legacy Lab database', () => {
  assert.equal(normalizeIsoDate('26/06/2569'), '2026-06-26');
  assert.equal(normalizeIsoDate('31/02/2569'), '');
});

test('normalizes ERP UTC timestamps to the Thailand label date', () => {
  assert.equal(normalizeIsoDate('2026-11-18T17:00:00.000Z'), '2026-11-19');
  assert.equal(normalizeIsoDate('2026-11-19T00:00:00.000+07:00'), '2026-11-19');
  assert.equal(normalizeIsoDate('2026-11-18T00:00:00.000Z'), '2026-11-18');
  assert.equal(normalizeIsoDate('20260430'), '');
  assert.equal(lotSnapshot('20260430').productionDate, '');
});

test('invalid numeric request date falls back to the nearest ERP MF date', () => {
  const result = sampleFromSources({
    selectedItemSeqs: [10000],
    sampleSnapshots: [{
      sampleName: 'ธันเดอร์ มอร์',
      commonName: 'EMAMECTIN BENZOATE 2.0% W/V ME',
      batchNo: '20260430',
      productionDate: '20260430',
    }],
    externalCoaRequest: {
      itemNo: 'F-THDMR-1000X12',
      shipmentDate: '2026-11-19T00:00:00.000Z',
    },
  }, [], [{
    item_no: 'F-THDMR-1000X12',
    prod_order_no: 'MF26110134',
    create_date: '2026-11-17T00:00:00.000Z',
    __mfClosed: true,
  }, {
    item_no: 'F-THDMR-1000X12',
    prod_order_no: 'MF26110137',
    create_date: '2026-11-12T00:00:00.000Z',
  }]);

  assert.equal(result.sample.batchNo, '20260430');
  assert.equal(result.sample.productionDate, '2026-11-16');
  assert.equal(result.mfCandidates[0].productionDate, '2026-11-16');
});

test('closed ERP MF date wins over current MF and generic Stock dates', () => {
  const result = sampleFromSources({
    selectedItemSeqs: [10000],
    sampleSnapshots: [{ sampleName: 'Product', commonName: 'COMMON A' }],
    externalCoaRequest: { itemNo: 'ITEM-A', shipmentDate: '2026-11-20T00:00:00.000Z' },
  }, [{
    item_no: 'ITEM-A', lot_no: 'FG261119-001', registering_date: '2026-11-19T00:00:00.000Z',
  }], [{
    item_no: 'ITEM-A', prod_order_no: 'MF-CURRENT', create_date: '2026-11-19T00:00:00.000Z',
  }, {
    item_no: 'ITEM-A', prod_order_no: 'MF-CLOSED', create_date: '2026-11-17T00:00:00.000Z', __mfClosed: true,
  }]);

  assert.equal(result.sample.productionDate, '2026-11-16');
  assert.equal(result.mfCandidates[0].productionDate, '2026-11-16');
});

test('legacy Lab matching handles reversed substances and historical spelling', () => {
  const source = {
    sampleSnapshots: [{ commonName: 'PROPANIL 36% + ANILOFOS 18% W/V EC' }],
    externalCoaRequest: { packingSize: '12*1 L', shipmentDate: '2026-10-09' },
  };
  const match = findBestLegacyLabResult([{
    _id: 'legacy-1', sample_name: 'Anilophos 18+Propanil 36%EC',
    batch_no: '26S-ANF18+PPN36-013', production_date: '07/08/2569', test_date: '08/08/2569',
    tests: [
      { test_name: 'Anilophos', result: '18.39 % W/V', criteria: '16.92-19.08' },
      { test_name: 'Propanil', result: '36.70 % W/V', criteria: '34.20-37.80' },
      { test_name: 'Density', result: '1.091 g/cm³' },
    ],
  }], source);

  assert.ok(legacyProductMatchScore(source.sampleSnapshots[0].commonName, 'Anilophos 18+Propanil 36%EC') >= 0.75);
  assert.equal(match.batchNo, '26S-ANF18+PPN36-013');
  assert.equal(match.productionDate, '2026-08-07');
  assert.equal(match.matchKind, 'productHistory');
});

test('legacy Lab matching accepts established product-name aliases', () => {
  assert.ok(legacyProductMatchScore(
    'PACLOBUTRAZOL 25% SC',
    'Paclobutrazole 25% SC',
  ) >= 0.75);
  assert.ok(legacyProductMatchScore(
    '2,4-D-BUTYL 3.76% + ANILOFOS 1.5% GR',
    'Anilophos 1.5+2,4-D BE3.76 %GR',
  ) >= 0.75);
  assert.ok(legacyProductMatchScore(
    'TRIFLOXYSTROBIN + TEBUCONAZOLE 25% + 50% WG',
    'Trifloxystrobin 25%+Tebuconazole 50% WG',
  ) >= 0.75);
  assert.equal(findBestLegacyLabResult([{
    sample_name: 'Trifloxystrobin 25%+Tebuconazole 50% WG',
    batch_no: '2026052501', production_date: '22/07/2569', test_date: '14/08/2569',
    tests: [
      { test_name: 'Trifloxystronin', result: '24.73 % W/W', criteria: '23.5-26.5' },
      { test_name: 'Tebuconazole', result: '52.26 % W/W', criteria: '47.5-52.5' },
    ],
  }], {
    sampleSnapshots: [{ commonName: 'TRIFLOXYSTROBIN + TEBUCONAZOLE 25% + 50% WG' }],
    externalCoaRequest: { packingSize: '24*250 g', shipmentDate: '2026-11-09' },
  })?.batchNo, '2026052501');
});

test('legacy Lab matching selects Difenoconazole and Azoxystrobin for a shared Batch', () => {
  const commonName = 'DIFENOCONAZOLE + AZOXYSTROBIN 12.5%+20% W/V';
  const rows = [{
    sample_name: 'Pretilachlor 30% EC', batch_no: '20260413',
    production_date: '26/04/2569', test_date: '26/04/2569',
    tests: [{ test_name: 'Pretilachlor', result: '30.10 %W/V' }],
  }, {
    sample_name: 'Difenoconazole 12.5+Azoxystrobin 20% SC', batch_no: '20260413',
    production_date: '27/05/2569', test_date: '27/05/2569',
    sample_condition: 'ของเหลวขุ่นสีขาว',
    tests: [
      { test_name: 'Difenoconazole', result: '12.32 %W/V', criteria: '11.75-13.25', method: 'CIPAC 1C' },
      { test_name: 'Azozystrobin', result: '20.36 %W/V', criteria: '18.80-21.20', method: 'CIPAC M' },
      { test_name: 'Density', result: '1.100 g/cm³' },
    ],
  }];
  const source = {
    sampleSnapshots: [{ sampleName: 'อะเคสซี่', commonName }],
    externalCoaRequest: { shipmentDate: '2026-12-17' },
  };
  const match = findBestLegacyLabResult(rows, source, { batchNo: '20260413', commonName });
  const result = resultRowsFromLegacyLabs(match.matchingRows, commonName);

  assert.equal(match.row.sample_name, 'Difenoconazole 12.5+Azoxystrobin 20% SC');
  assert.equal(match.productionDate, '2026-05-27');
  assert.equal(result.ai.result, '12.32 %W/V + 20.36 %W/V');
  assert.equal(result.density, '1.100');
  assert.equal(result.analysisDate, '2026-05-27');
});

test('legacy Lab matching uses package type to choose the compatible formulation', () => {
  const source = {
    sampleSnapshots: [{ commonName: 'อะซีทามิพิด (acetamiprid)' }],
    externalCoaRequest: { packingSize: '12*500 g', shipmentDate: '2026-10-15' },
  };
  const match = findBestLegacyLabResult([
    {
      sample_name: 'Acetamiprid 2.85% EC', batch_no: 'LIQUID-NEW',
      production_date: '01/07/2569', test_date: '02/07/2569',
      tests: [{ test_name: 'Acetamiprid', result: '2.89 % W/V', criteria: '2.57-3.14' }],
    },
    {
      sample_name: 'Acetamiprid 20 %SP', batch_no: 'DRY-OLDER',
      production_date: '20/03/2569', test_date: '09/07/2569',
      tests: [{ test_name: 'Acetamiprid', result: '20.53 %W/W', criteria: '18.80-21.20' }],
    },
  ], source);

  assert.equal(match.batchNo, 'DRY-OLDER');
});

test('legacy Lab AI ranges become center plus-minus criteria without a percentage in the common name', () => {
  const result = resultRowsFromLegacyLab({
    tests: [{ test_name: 'Acetamiprid', result: '20.53 %W/W', criteria: '18.80-21.20' }],
  }, 'Acetamiprid SP');

  assert.equal(result.rows[1].criteria, '20% ± 1.20');
});

test('legacy Lab AI falls back to the nearest previous Batch with an AI result', () => {
  const source = {
    sampleSnapshots: [{ sampleName: 'กะรัต 35', commonName: 'CYPERMETHRIN 35% W/V EC' }],
    externalCoaRequest: { shipmentDate: '2026-11-17' },
  };
  const match = findBestLegacyLabResult([{
    sample_name: 'CYPERMETHRIN 35% W/V EC', batch_no: '26S-CY35-084',
    production_date: '15/11/2569', test_date: '16/11/2569',
    tests: [{ test_name: 'Density', result: '0.989' }],
  }, {
    sample_name: 'CYPERMETHRIN 35% W/V EC', batch_no: '26S-CY35-081',
    production_date: '10/11/2569', test_date: '11/11/2569',
    tests: [{ test_name: 'Cypermethrin', result: '35.20 % W/V', criteria: '33.25-36.75' }],
  }], source, { batchNo: '26S-CY35-084', commonName: 'CYPERMETHRIN 35% W/V EC' }, {
    requireAi: true, allowPreviousBatch: true,
  });

  assert.equal(match.batchNo, '26S-CY35-081');
  assert.equal(match.matchKind, 'previousBatch');
});

test('legacy Lab matching rejects a different chemical with a similar name', () => {
  const source = {
    sampleSnapshots: [{ commonName: 'PHOSPHONIC ACID 40% W/V SL' }],
    externalCoaRequest: { packingSize: '16*1 L', shipmentDate: '2026-10-07' },
  };
  const match = findBestLegacyLabResult([{
    sample_name: 'Phosphoric acid 40% SL', batch_no: '2605202',
    production_date: '22/07/2569', test_date: '14/08/2569',
    tests: [{ test_name: 'Phosphoric acid', result: '42.40 % W/V', criteria: '38.00-42.00' }],
  }], source);

  assert.equal(match, null);
});

test('legacy Lab matching rejects a mislabeled row whose tests belong to another product', () => {
  const source = {
    sampleSnapshots: [{ commonName: '2,4-D-BUTYL 3.76% + ANILOFOS 1.5% GR' }],
    externalCoaRequest: { packingSize: '1*15 kg', shipmentDate: '2026-10-07' },
  };
  const match = findBestLegacyLabResult([{
    sample_name: 'Anilophos 1.5+2,4-D BE3.76 %GR', batch_no: '26S-OMT50-456',
    production_date: '17/08/2569', test_date: '17/08/2569',
    tests: [{ test_name: 'Omethoate', result: '51.94 % W/V', criteria: '47.50-52.50' }],
  }], source);

  assert.equal(match, null);
});

test('legacy Lab results fill every required COA result field and clean repeat suffixes', () => {
  const source = {
    sampleSnapshots: [{ commonName: 'EMAMECTIN BENZOATE 2.0% W/V ME' }],
    externalCoaRequest: { packingSize: '24*500 cc', shipmentDate: '2026-10-15' },
  };
  const row = {
    sample_name: 'Emamectin bensoate 2 % ME', batch_no: '20260430 P1',
    production_date: '18/06/2569', test_date: '31/08/2569', sample_condition: 'ของเหลวใสสีเหลือง',
    tests: [
      { test_name: 'Emamectin bensoate', result: '2.09 % W/V', criteria: '1.70-2.30', method: 'CIPAC 1C' },
      { test_name: 'Density', result: '0.946 g/cm³' },
    ],
  };
  const match = findBestLegacyLabResult([row], source);
  const result = resultRowsFromLegacyLab(row, source.sampleSnapshots[0].commonName);

  assert.equal(match.batchNo, '20260430');
  assert.equal(result.rows[0].testItem, 'Appearance');
  assert.equal(result.rows[0].criteria, 'Yellow clear liquid');
  assert.equal(result.rows[1].testItem, '%AI content');
  assert.equal(result.rows[1].criteria, '2% ± 0.30');
  assert.match(result.rows[2].testItem, /Density at 30/);
  assert.equal(result.rows[3].testItem, 'Date of analysis');
  assert.equal(result.rows[1].result, '2.09 % W/V');
  assert.equal(result.rows[2].result, '0.946');
  assert.equal(result.rows[3].result, '2026-08-31');
});

test('legacy Lab excludes the named submitter and averages duplicate AI and density results', () => {
  const result = resultRowsFromLegacyLabs([
    {
      customer_name: 'Production A', test_date: '17/09/2569',
      tests: [
        { test_name: 'Omethoate', result: '51.20 %W/V', criteria: '47.50-52.50', method: 'CIPAC E' },
        { test_name: 'Density', result: '0.949 g/cm³' },
      ],
    },
    {
      customer_name: 'Production B', test_date: '17/09/2569',
      tests: [
        { test_name: 'Omethoate', result: '51.40 %W/V', criteria: '47.50-52.50', method: 'CIPAC E' },
        { test_name: 'Density', result: '0.953 g/cm³' },
      ],
    },
    {
      customer_name: 'Production C', test_date: '10/09/2569',
      tests: [{ test_name: 'Omethoate', result: '48.00 %W/V', criteria: '47.50-52.50', method: 'CIPAC E' }],
    },
    {
      customer_name: '\u0e27\u0e18\u0e32\u0e18\u0e23 \u0e2a\u0e2d\u0e19\u0e0b\u0e35', test_date: '18/09/2569',
      tests: [
        { test_name: 'Omethoate', result: '0.0045 %W/V', criteria: '47.50-52.50', method: 'CIPAC E' },
        { test_name: 'Density', result: '9.999 g/cm³' },
      ],
    },
  ], 'OMETHOATE 50% W/V SL');

  assert.equal(result.ai.result, '51.30 %W/V');
  assert.equal(result.ai.valueCount, 2);
  assert.equal(result.density, '0.951');
  assert.equal(result.analysisDate, '2026-09-17');
  assert.equal(result.rows[0].criteria, '50% ± 2.50');
});

test('legacy Lab averages P1 and P2 but excludes after-drying results', () => {
  const commonName = 'TRIFLOXYSTROBIN + TEBUCONAZOLE 25% + 50% WG';
  const rows = [
    {
      customer_name: 'คลังสินค้า', sample_name: 'Trifloxystrobin 25%+Tebuconazole 50% WG',
      batch_no: '2026052501 P1', production_date: '22/07/2569', test_date: '22/07/2569',
      tests: [
        { test_name: 'Trifloxystronin', result: '25.16 % W/W' },
        { test_name: 'Tebuconazole', result: '50.59 % W/W' },
      ],
    },
    {
      customer_name: 'คลังสินค้า', sample_name: 'Trifloxystrobin 25%+Tebuconazole 50% WG',
      batch_no: '2026052501 P2', production_date: '22/07/2569', test_date: '22/07/2569',
      tests: [
        { test_name: 'Trifloxystronin', result: '25.61 % W/W' },
        { test_name: 'Tebuconazole', result: '51.55 % W/W' },
      ],
    },
    {
      customer_name: 'QC', note: 'หลังอบ', sample_name: 'Trifloxystrobin 25%+Tebuconazole 50% WG',
      batch_no: '2026052501', production_date: '22/07/2569', test_date: '14/08/2569',
      tests: [
        { test_name: 'Trifloxystronin', result: '24.73 % W/W' },
        { test_name: 'Tebuconazole', result: '52.26 % W/W' },
      ],
    },
  ];
  const source = {
    sampleSnapshots: [{ commonName }],
    externalCoaRequest: { packingSize: '24*250 g', shipmentDate: '2026-11-09' },
  };
  const match = findBestLegacyLabResult(rows, source);
  const result = resultRowsFromLegacyLabs(match.matchingRows, commonName);

  assert.equal(match.matchingRows.length, 2);
  assert.equal(result.ai.result, '25.39 % W/W + 51.07 % W/W');
});

test('legacy Lab fallback fills placeholder values without replacing live results', () => {
  const rows = mergeResultRows([
    { testItem: 'Appearance', criteria: 'Clear liquid', result: 'Conform', method: 'Visual', unit: '' },
    { testItem: '%AI content', criteria: '-', result: '-', method: '', unit: '%' },
  ], [
    { testItem: 'Appearance', criteria: 'Yellow liquid', result: 'Conform', method: 'Legacy', unit: '' },
    { testItem: '%AI content', criteria: '1.70-2.30', result: '2.09 % W/V', method: 'CIPAC 1C', unit: '%' },
  ]);

  assert.equal(rows[0].criteria, 'Clear liquid');
  assert.equal(rows[0].method, 'Visual');
  assert.equal(rows[1].criteria, '1.70-2.30');
  assert.equal(rows[1].result, '2.09 % W/V');
  assert.equal(rows[1].method, 'CIPAC 1C');
});

test('stock LOT autofill preserves the full LOT while using its real batch and production date', () => {
  const result = sampleFromSources({
    selectedItemSeqs: [10000],
    sampleSnapshots: [{ sampleName: 'Trade A', commonName: 'PACLOBUTRAZOL 25% SC' }],
    externalCoaRequest: { itemNo: 'F-TWI25-1000X12' },
  }, [{
    item_no: 'F-TWI25-1000X12',
    lot_no: '26S-PCB25-480-091069',
    registering_date: '2026-10-10T00:00:00.000Z',
    stock_qty: 100,
  }], []);

  assert.equal(result.sample.lotNo, '26S-PCB25-480-091069');
  assert.equal(result.sample.batchNo, '480');
  assert.equal(result.sample.productionDate, '2026-10-09');
  assert.equal(result.stockCandidates[0].batchNo, '480');
});

test('dated ERP Lot No. overrides stale request values for the COA production date', () => {
  const result = sampleFromSources({
    selectedItemSeqs: [10000],
    sampleSnapshots: [{
      sampleName: 'Trade A',
      commonName: 'BROMADIOLONE 0.005% W/W GR',
      batchNo: 'OLD-BATCH',
      productionDate: '2026-06-18',
    }],
    externalCoaRequest: { itemNo: 'F-BROML0_005' },
  }, [{
    item_no: 'F-BROML0_005',
    lot_no: 'NEW-26S-BRM0.005-GR(ER)-176-110869',
    stock_qty: 100,
  }], []);

  assert.equal(result.sample.lotNo, 'NEW-26S-BRM0.005-GR(ER)-176-110869');
  assert.equal(result.sample.batchNo, '176');
  assert.equal(result.sample.productionDate, '2026-08-11');
});

test('dated ERP Lot Description overrides stale Lot and Batch values', () => {
  const result = sampleFromSources({
    selectedItemSeqs: [10000],
    sampleSnapshots: [{
      sampleName: 'Trade A',
      commonName: 'OMETHOATE 50% W/V SL',
      batchNo: '26S-OMT50-256',
      productionDate: '2026-05-09',
    }],
    externalCoaRequest: {
      itemNo: 'F-OMT50-1X20',
      shipmentDate: '2026-09-17T00:00:00.000Z',
    },
  }, [{
    item_no: 'F-OMT50-1X20',
    lot_no: '26S-OMT50-256',
    'Lot Description': '26S-OMT50-526-170969',
    registering_date: '2026-09-18T00:00:00.000Z',
    stock_qty: 100,
  }], []);

  assert.equal(result.erpLotDescription, '26S-OMT50-526-170969');
  assert.equal(result.sample.lotNo, '26S-OMT50-526-170969');
  assert.equal(result.sample.batchNo, '526');
  assert.equal(result.sample.productionDate, '2026-09-18');
});

test('density history selects the matching batch family nearest the shipment date', () => {
  assert.equal(densityBatchFamily('26S-OMT50-256'), '26S-OMT50');
  const result = findBestDensityBatch([
    { 'Sample name': '26S-OMT50-256', 'Date & time': '5/9/2026 1:33 PM' },
    { 'Sample name': '26S-OMT50-524', 'Date & time': '9/17/2026 1:29 PM' },
    { 'Sample name': '26S-OMT50-526', 'Date & time': '9/17/2026 1:31 PM' },
    { 'Sample name': '26S-OMT50-531', 'Date & time': '9/18/2026 1:39 PM' },
  ], {
    externalCoaRequest: { shipmentDate: '2026-09-17T00:00:00.000Z' },
  }, '26S-OMT50-256');

  assert.deepEqual(result, {
    batchNo: '526',
    sourceBatchNo: '26S-OMT50-526',
    productionDate: '2026-09-17',
    productionTime: Date.parse('2026-09-17T00:00:00.000Z'),
  });
});

test('density history identifies an ERP batch by product when the legacy batch has no family', () => {
  const result = findBestDensityBatch([
    { 'Sample name': 'Emamectin benzoate 2% ME B. 20261106', 'Date & time': '11/13/2026 12:48 PM' },
    { 'Sample name': 'Emamectin benzoate 2.0% ME B.20261201', 'Date & time': '12/12/2026 10:44 AM' },
    { 'Sample name': 'Unrelated product B.999', 'Date & time': '11/18/2026 10:00 AM' },
  ], {
    sampleSnapshots: [{ commonName: 'EMAMECTIN BENZOATE 2.0% W/V ME' }],
    externalCoaRequest: { shipmentDate: '2026-11-19T00:00:00.000Z' },
  }, '20260430');

  assert.equal(result.batchNo, '20261106');
  assert.equal(result.productionDate, '2026-11-13');
});

test('production lookup uses the latest Density reading of the selected Batch', () => {
  assert.equal(latestDensityProductionDate([
    { 'Sample name': 'Product B. 20261106', 'Date & time': '11/13/2026 12:48 PM' },
    { 'Sample name': 'Product B.20261106-P1', 'Date & time': '12/12/2026 9:12 AM' },
    { 'Sample name': 'Product B.OTHER', 'Date & time': '12/15/2026 9:12 AM' },
  ], '20261106'), '2026-12-12');
});

test('ERP Lot Description supplies the batch and its trailing date', () => {
  const result = sampleFromSources({
    selectedItemSeqs: [10000],
    sampleSnapshots: [{ sampleName: 'Trade A', commonName: 'EMAMECTIN BENZOATE 2.0% W/V ME' }],
    externalCoaRequest: { itemNo: 'FC-LINOI-1X16' },
  }, [{
    item_no: 'FC-LINOI-1X16',
    lot_no: 'FG260404-002',
    'Lot Description': '26S-EMB2-ME-240-151069',
    stock_qty: 64,
  }], []);

  assert.equal(result.sample.lotNo, '26S-EMB2-ME-240-151069');
  assert.equal(result.sample.batchNo, '240');
  assert.equal(result.sample.productionDate, '2026-10-15');
});

test('registiondate is the authoritative production date', () => {
  const result = sampleFromSources({
    selectedItemSeqs: [10000],
    sampleSnapshots: [{ sampleName: 'Trade A', commonName: 'PRODUCT 10% SL' }],
    externalCoaRequest: { itemNo: 'F-TEST-001' },
  }, [{
    item_no: 'F-TEST-001',
    lot_no: 'BATCH-001',
    registiondate: '2026-12-20',
    production_date: '2026-12-18',
    registering_date: '2026-12-19',
    stock_qty: 1,
  }], []);

  assert.equal(result.sample.productionDate, '2026-12-20');
});

test('Inventory Product Date and compact Lot Description supply the requested Batch', () => {
  const result = sampleFromSources({
    selectedItemSeqs: [10000],
    sampleSnapshots: [{ sampleName: 'Seaweed Extract', commonName: 'PROTEIN HYDROLYSATE 40%' }],
    externalCoaRequest: { itemNo: 'FG260709-002' },
  }, [{
    item_no: 'FG260709-002',
    lot_no: 'FG260905-004',
    'Lot Description': '400S+002262-260868',
    'Prod. Date': '28/08/2568',
    stock_qty: 100,
  }], []);

  assert.equal(result.sample.lotNo, '400S+002262-260868');
  assert.equal(result.sample.batchNo, '400S+002262');
  assert.equal(result.sample.productionDate, '2025-08-28');
  assert.equal(result.stockCandidates[0].lotDescription, '400S+002262-260868');
  assert.equal(result.stockCandidates[0].productDate, '2025-08-28');
});

test('Stock registering_date overrides the date encoded in Lot Description', () => {
  const result = sampleFromSources({
    strictLotDescriptionDate: true,
    selectedItemSeqs: [10000],
    sampleSnapshots: [{
      sampleName: 'Trade A',
      commonName: 'PACLOBUTRAZOL 25% SC',
      batchNo: '480',
      productionDate: '2026-06-16',
    }],
    externalCoaRequest: { itemNo: 'F-TWI25-1000X12' },
  }, [{
    item_no: 'F-TWI25-1000X12',
    'Lot Description': '26S-PCB25-480-091069',
    registering_date: '2026-10-10T00:00:00.000Z',
    stock_qty: 100,
  }], [{
    item_no: 'F-TWI25-1000X12',
    batch_no: '480',
    create_date: '2026-06-17T00:00:00.000Z',
    registering_date: '2026-06-18T00:00:00.000Z',
  }]);

  assert.equal(result.sample.lotNo, '26S-PCB25-480-091069');
  assert.equal(result.sample.batchNo, '480');
  assert.equal(result.sample.productionDate, '2026-10-10');
});

test('request Batch keeps its matching request production date instead of an unrelated FG stock date', () => {
  const result = sampleFromSources({
    selectedItemSeqs: [10000],
    sampleSnapshots: [{
      sampleName: 'Trade A',
      commonName: 'PACLOBUTRAZOL 25% SC',
      batchNo: 'B-CUSTOMER-001',
      productionDate: '2026-06-16',
    }],
    externalCoaRequest: { itemNo: 'F-TWI25-1000X12' },
  }, [{
    item_no: 'F-TWI25-1000X12', lot_no: 'FG260615-022', stock_qty: 100,
  }, {
    item_no: 'F-TWI25-1000X12', lot_no: 'FG260902-008', stock_qty: 50,
  }], []);

  assert.equal(result.sample.batchNo, 'B-CUSTOMER-001');
  assert.equal(result.sample.productionDate, '2026-06-16');
});

test('does not take a production Batch from a different Item No even when the formula matches', () => {
  const match = findBestRequestItem([{
    _id: 'petition-format', updatedAt: '2026-11-24',
    items: [{
      itemNo: 'RS-CMX64-WP', sampleName: 'CYMOXANIL MANCOZEB',
      commonName: 'CYMOXANIL+MANCOZEB 8%+64% WP',
      batchNo: '26S-CMX64-091', productionDate: '2026-11-24',
    }],
  }], {
    externalCoaRequest: { itemNo: 'F-SYNOL-1000X12', shipmentDate: '2026-11-25' },
    sampleSnapshots: [{ commonName: 'CYMOXANIL + MANCOZEB 8% + 64% WP', sampleName: 'ไซโนลิน' }],
  });

  assert.equal(match, null);
});

test('label withdrawal production date overrides the ERP MF create date', () => {
  const result = sampleFromSources({
    selectedItemSeqs: [10000],
    sampleSnapshots: [{
      sampleName: 'แจ๊ส 50 อีซี',
      commonName: 'FENOBUCARB 50% EC',
      batchNo: '029',
      sampleId: 'F-JAZ50-200',
      productionDate: '2026-11-20',
    }],
    externalCoaRequest: { itemNo: 'F-JAZ50-200', shipmentDate: '2026-11-10T00:00:00.000Z' },
  }, [], [{
    item_no: 'F-JAZ50-200',
    prod_descript: 'แจ๊ส 50 อีซี',
    create_date: '2026-11-09T00:00:00.000Z',
  }], {
    itemNo: 'F-JAZ50-200',
    batchNo: '029',
    productionDate: '2026-11-07',
  });

  assert.equal(result.sample.batchNo, '029');
  assert.equal(result.sample.productionDate, '2026-11-20');
});

test('customer COA request batch, lot and production date take precedence over ERP references', () => {
  const result = sampleFromSources({
    selectedItemSeqs: [10000],
    sampleSnapshots: [{
      sampleName: 'Trade A',
      commonName: 'PACLOBUTRAZOL 25% SC',
      batchNo: 'B-CUSTOMER-001',
      lotNo: 'L-CUSTOMER-001',
      productionDate: '2026-04-18T00:00:00.000Z',
    }],
    externalCoaRequest: { itemNo: 'F-TWI25-1000X12' },
  }, [{
    item_no: 'F-TWI25-1000X12',
    lot_no: '26S-PCB25-480-091069',
    registering_date: '2026-10-10T00:00:00.000Z',
    stock_qty: 100,
  }], [{
    item_no: 'F-TWI25-1000X12',
    batch_no: 'FG260518-019',
    create_date: '2026-05-18T00:00:00.000Z',
  }]);

  assert.equal(result.sample.batchNo, 'B-CUSTOMER-001');
  assert.equal(result.sample.lotNo, 'L-CUSTOMER-001');
  assert.equal(result.sample.productionDate, '2026-04-18');
});

test('LIS petition keeps the label production date instead of deriving it from Lot', () => {
  const source = {
    selectedItemSeqs: [10000],
    sampleSnapshots: [{ sampleName: 'Trade A', commonName: 'COMMON A' }],
    externalCoaRequest: {
      itemNo: 'ITEM-A',
      saleOrderDate: '2026-05-01',
      shipmentDate: '2026-09-20',
    },
  };
  const petitionMatch = findBestRequestItem([
    {
      updatedAt: '2026-10-16',
      items: [{ itemNo: 'ITEM-A', sampleName: 'Trade A', commonName: 'COMMON A', batchNo: 'B-NEW', productionDate: '2026-10-15' }],
    },
    {
      updatedAt: '2026-09-13',
      items: [{ itemNo: 'ITEM-A', sampleName: 'Trade A', commonName: 'COMMON A', batchNo: 'B-CUSTOMER', lotNo: 'FG260912-001', productionDate: '2026-06-16' }],
    },
  ], source);
  const result = sampleFromSources(source, [{
    item_no: 'ITEM-A', lot_no: 'FG260915-004', stock_qty: 100,
  }], [], petitionMatch.item);

  assert.equal(petitionMatch.item.batchNo, 'B-NEW');
  assert.equal(result.sample.batchNo, 'B-NEW');
  assert.equal(result.sample.productionDate, '2026-10-15');
});

test('ERP report lookup uses the requested FG date without matching stock or MF batch', () => {
  const result = sampleFromSources({
    strictLotDescriptionDate: true,
    sampleSnapshots: [{ lotNo: 'FG260803-010' }],
    externalCoaRequest: { itemNo: 'ITEM-A' },
  }, [], [{ item_no: 'ITEM-A', batch_no: 'OTHER', create_date: '2026-08-11' }]);

  assert.equal(result.sample.productionDate, '2026-08-03');
});

test('FG request uses the production date encoded in the matching inventory Batch', () => {
  const source = {
    selectedItemSeqs: [10000],
    sampleSnapshots: [{ sampleName: 'ไคร์ลอฟ', commonName: 'THIAMETHOXAM 25% WG' }],
    externalCoaRequest: { itemNo: 'FC-KLOFT-1X20', shipmentDate: '2026-11-21' },
  };
  const requestMatch = findBestRequestItem([{
    updatedAt: '2026-11-21',
    items: [{
      itemNo: 'FC-KLOFT-1X20', sampleName: 'ไคร์ลอฟ', commonName: 'THIAMETHOXAM 25% WG',
      batchNo: 'FG261121-012', productionDate: '2026-10-19',
    }],
  }], source);
  const result = sampleFromSources(source, [{
    item_no: 'FC-KLOFT-1X20', loca_code: 'NORMAL', lot_no: 'FG261121-012',
    registering_date: '2026-10-20T00:00:00.000Z', stock_qty: 1400,
  }], [], requestMatch.item);

  assert.equal(requestMatch.item.productionDate, '2026-10-19');
  assert.equal(result.sample.batchNo, 'FG261121-012');
  assert.equal(result.sample.productionDate, '2026-11-21');
});

test('ERP COA request keeps the requested Batch date instead of inventory registering date', () => {
  const source = {
    status: 'requested',
    selectedItemSeqs: [10000],
    sampleSnapshots: [{
      itemSeq: 10000, sampleId: 'FC-NATE-15', sampleName: 'นาเต้',
      commonName: '2,4-D-BUTYL 3.76% + ANILOFOS 1.5% GR', batchNo: '26S-ANF1.5+24D3.76-458',
    }],
    externalCoaRequest: { itemNo: 'FC-NATE-15', shipmentDate: '2026-11-26' },
  };
  const result = sampleFromSources(source, [{
    item_no: 'FC-NATE-15', lot_no: 'FG261128-006',
    registering_date: '2026-11-28T00:00:00.000Z', stock_qty: 4365,
  }], [], {
    itemNo: 'FC-NATE-15', batchNo: '26S-ANF1.5+24D3.76-458', productionDate: '2026-11-26',
  });

  assert.equal(result.sample.batchNo, '26S-ANF1.5+24D3.76-458');
  assert.equal(result.sample.productionDate, '2026-11-26');
});

test('finished-good COA request does not use a bulk-item Batch by common name', () => {
  const source = {
    sampleSnapshots: [{ sampleName: 'กะรัต 35', commonName: 'CYPERMETHRIN 35% W/V EC' }],
    externalCoaRequest: {
      itemNo: 'F-KRT35-200',
      shipmentDate: '2026-11-05',
    },
  };
  const requestMatch = findBestRequestItem([{
    updatedAt: '2026-11-04',
    items: [{
      itemNo: 'RS-CY35-V',
      sampleName: 'CYPERMETHRIN 35% W/V EC',
      commonName: 'CYPERMETHRIN 35% W/V EC',
      batchNo: '074-079',
      productionDate: '2026-11-04',
    }],
  }], source);
  assert.equal(requestMatch, null);
});

test('finished-good COA uses the exact common-name Batch after MF confirms the formula', () => {
  const requestMatch = findBestRequestItem([{
    updatedAt: '2026-12-17',
    items: [{
      itemNo: 'RS-FPN0_3', commonName: 'FIPRONIL 0.3% GR',
      batchNo: '26S-FPN0.3-226', productionDate: '2026-12-17',
    }],
  }], {
    allowCommonNameBatchFallback: true,
    sampleSnapshots: [{ commonName: 'FIPRONIL 0.3% GR' }],
    externalCoaRequest: { itemNo: 'F-FACHA-15', shipmentDate: '2026-12-19' },
  });

  assert.equal(requestMatch.item.batchNo, '26S-FPN0.3-226');
  assert.equal(requestMatch.item.productionDate, '2026-12-17');
});

test('finished-good production date uses the nearest closed MF before Stock registration', () => {
  const result = sampleFromSources({
    strictLotDescriptionDate: true,
    selectedItemSeqs: [10000],
    sampleSnapshots: [{
      itemSeq: 10000, sampleName: 'กะรัต 35', commonName: 'CYPERMETHRIN 35% W/V EC',
      batchNo: '26S-CY35-084', productionDate: '2026-11-28', sampleId: 'F-KRT35-200',
    }],
    externalCoaRequest: { itemNo: 'F-KRT35-200', shipmentDate: '2026-11-17' },
  }, [{
    item_no: 'RS-CY35-V', lot_no: 'RM261128-008', registering_date: '2026-11-30', stock_qty: 2000,
  }], [{
    __mfClosed: true, item_no: 'F-KRT35-200', prod_descript: 'กะรัต 35',
    common_name: 'CYPERMETHRIN 35% W/V EC', create_date: '2026-11-16',
  }], {
    itemNo: 'F-KRT35-200', batchNo: '26S-CY35-084', productionDate: '2026-11-28',
  });

  assert.equal(result.sample.batchNo, '26S-CY35-084');
  assert.equal(result.sample.productionDate, '2026-11-16');
});

test('finished-good COA does not use a raw-material label withdrawal by common name', () => {
  const source = {
    sampleSnapshots: [{ sampleName: 'โบรมาดิโอการ์ด - อ.ย.', commonName: 'BROMADIOLONE 0.005% W/W (PUBLIC HEALTH)' }],
    externalCoaRequest: { itemNo: 'FPH-BROMD-1X20', shipmentDate: '2026-11-05' },
  };
  const requestMatch = findBestRequestItem([{
    updatedAt: '2026-11-05',
    items: [{
      itemNo: 'RSPH-BML0_005-RD',
      sampleName: 'BROMADIOLONE 0.005% W/W (PUBLIC HEALTH)',
      commonName: 'BROMADIOLONE 0.005% W/W (PUBLIC HEALTH)',
      batchNo: '26S-BRM0.005-GMP(R)-240',
      productionDate: '2026-11-05',
    }],
  }], source);
  assert.equal(requestMatch, null);
});

test('batch matching ranks the exact number first and nearby numbers above unrelated batches', () => {
  assert.equal(batchSimilarity('26S-GLY48-005', '26S-GLY48-005'), 1);
  assert.ok(batchSimilarity('26S-GLY48-005', '26S-GLY48-006') > batchSimilarity('26S-GLY48-005', '26S-OMT50-515'));
});

test('reads the batch field between the product name and production date', () => {
  const source = {
    selectedItemSeqs: [10000],
    sampleSnapshots: [{ sampleName: 'Trade A', commonName: 'COMMON A' }],
    externalCoaRequest: { itemNo: 'ITEM-A' },
  };
  const result = sampleFromSources(source, [], [{
    item_no: 'item-a',
    prod_descript: 'Trade A',
    batch_no: 'FG260518-019',
    create_date: '2026-05-18T00:00:00.000Z',
    prod_order_no: 'MF26050019',
  }]);

  assert.equal(batchFromRow({ batch_no: 'FG260518-019', prod_order_no: 'MF26050019' }), 'FG260518-019');
  assert.equal(result.sample.batchNo, 'FG260518-019');
  assert.equal(result.sample.productionDate, '2026-05-18');
  assert.equal(result.mfCandidates[0].batchNo, 'FG260518-019');
});

test('reads the production date after Batch instead of the MF opening date', () => {
  const result = sampleFromSources({
    selectedItemSeqs: [10000],
    sampleSnapshots: [{ sampleName: 'Trade A', commonName: 'COMMON A', batchNo: '080' }],
    externalCoaRequest: { itemNo: 'ITEM-A' },
  }, [], [{
    company_source: 'ICPL',
    item_no: 'ITEM-A',
    prod_order_no: 'MF26110140',
    create_date: '2026-11-12T00:00:00.000Z',
    prod_descript: 'Trade A',
    batch_no: '080',
    finished_date: '2026-11-18T00:00:00.000Z',
  }]);

  assert.equal(result.sample.batchNo, '080');
  assert.equal(result.sample.productionDate, '2026-11-18');
});

test('uses the ERP MF date for the requested Batch instead of the LIS request date', () => {
  const result = sampleFromSources({
    strictLotDescriptionDate: true,
    selectedItemSeqs: [10000],
    sampleSnapshots: [{
      sampleId: 'F-FLACH-1X24', commonName: 'FIPRONIL 0.3% GR',
      batchNo: '26S-FPN0.3-206', productionDate: '2026-12-04',
    }],
    externalCoaRequest: { itemNo: 'F-FLACH-1X24' },
  }, [], [{
    __mfClosed: true,
    item_no: 'F-FLACH-1X24',
    batch_no: '26S-FPN0.3-206',
    create_date: '2026-12-07T00:00:00.000Z',
  }]);

  assert.equal(result.sample.batchNo, '26S-FPN0.3-206');
  assert.equal(result.sample.productionDate, '2026-12-07');
});

test('uses the ERP MF production date without mistaking its order number for Batch No.', () => {
  const result = sampleFromSources({
    selectedItemSeqs: [1],
    sampleSnapshots: [{ commonName: 'COMMON A' }],
    externalCoaRequest: { itemNo: 'ITEM-A' },
  }, [], [{
    item_no: 'ITEM-A',
    prod_descript: 'Trade A',
    prod_order_no: 'MF26050019',
    create_date: '2026-05-18T00:00:00.000Z',
  }]);

  assert.equal(result.sample.batchNo, '');
  assert.equal(result.sample.productionDate, '2026-05-18');
  assert.equal(result.mfCandidates.length, 1);
  assert.equal(result.mfCandidates[0].batchNo, '');
});

test('density Batch reads production day from the matching closed MF position', () => {
  const productionDate = productionDateForDensityBatch([{
    __mfClosed: true, item_no: 'F-THDMR-1000X12', prod_order_no: 'MF26120240',
    create_date: '2026-12-16T00:00:00.000Z',
  }], 'F-THDMR-1000X12', '2026-12-12');

  assert.equal(productionDate, '2026-12-15');
});

test('uses the nearest ERP MF production date even when it is just after shipment', () => {
  const result = sampleFromSources({
    selectedItemSeqs: [1],
    sampleSnapshots: [{ commonName: 'COMMON A', batchNo: '080' }],
    externalCoaRequest: { itemNo: 'ITEM-A', shipmentDate: '2026-11-09T00:00:00.000Z' },
  }, [], [
    { item_no: 'ITEM-A', prod_order_no: 'MF26100003', create_date: '2026-10-03T00:00:00.000Z' },
    { item_no: 'ITEM-A', prod_order_no: 'MF26110010', create_date: '2026-11-10T00:00:00.000Z' },
  ]);

  assert.equal(result.sample.batchNo, '080');
  assert.equal(result.sample.productionDate, '2026-11-10');
  assert.equal(result.mfCandidates[0].productionDate, '2026-11-10');
});

test('ignores an implausible legacy ERP production date', () => {
  const result = sampleFromSources({
    selectedItemSeqs: [1],
    sampleSnapshots: [{ commonName: 'CARBENDAZIM 50% W/V SC', productionDate: '2026-04-26' }],
    externalCoaRequest: { itemNo: 'ITEM-A' },
  }, [], [{
    item_no: 'ITEM-A',
    prod_descript: 'CARBENDAZIM 50% W/V SC',
    create_date: '1977-04-26T00:00:00.000Z',
  }]);

  assert.equal(result.sample.productionDate, '2026-04-26');
  assert.equal(result.mfCandidates[0].productionDate, '');
});

test('reads positional Batch values after the product name and before production date', () => {
  const source = {
    selectedItemSeqs: [1],
    sampleSnapshots: [{ sampleName: '\u0e0a\u0e49\u0e32\u0e07\u0e21\u0e32\u0e23\u0e4c\u0e01\u0e35\u0e49', commonName: 'BROMADIOLONE 0.005% W/W' }],
    externalCoaRequest: { itemNo: 'FCPH-TO-CK-1X10' },
  };
  const result080 = sampleFromSources(source, [], [[
    'FCPH-TO-CK-1X10', '\u0e0a\u0e49\u0e32\u0e07\u0e21\u0e32\u0e23\u0e4c\u0e01\u0e35\u0e49', '080', '2026-07-22',
  ]]);
  const result081 = sampleFromSources({
    ...source,
    externalCoaRequest: { itemNo: 'FCPH-TO-CK-1000X12' },
  }, [], [[
    'FCPH-TO-CK-1000X12', '\u0e0a\u0e49\u0e32\u0e07\u0e21\u0e32\u0e23\u0e4c\u0e01\u0e35\u0e49', '081', '2026-03-28',
  ]]);

  assert.equal(batchFromRow(['FCPH-TO-CK-1X10', '\u0e0a\u0e49\u0e32\u0e07\u0e21\u0e32\u0e23\u0e4c\u0e01\u0e35\u0e49', '080', '2026-07-22']), '080');
  assert.equal(batchFromRow(['FCPH-TO-CK-1000X12', '\u0e0a\u0e49\u0e32\u0e07\u0e21\u0e32\u0e23\u0e4c\u0e01\u0e35\u0e49', '081', '2026-03-28']), '081');
  assert.equal(batchFromRow({
    saleDate: '2026-06-19', TradeName: '\u0e0a\u0e49\u0e32\u0e07\u0e21\u0e32\u0e23\u0e4c\u0e01\u0e35\u0e49', unnamedBatch: '080', shipmentDate: '2026-07-22',
  }), '080');
  assert.equal(result080.sample.batchNo, '080');
  assert.equal(result080.sample.productionDate, '2026-07-22');
  assert.equal(result081.sample.batchNo, '081');
  assert.equal(result081.sample.productionDate, '2026-03-28');
});

test('physical QC values are translated to English and preserve unknown values for review', () => {
  assert.deepEqual(physicalFromQc({ values: { 'ลักษณะ': 'ของเหลวใส', 'สี': 'สีส้ม' } }), {
    raw: 'ของเหลวใส สีส้ม',
    english: 'Clear liquid, Orange',
    complete: true,
  });
  assert.equal(physicalFromQc({ values: { 'ลักษณะ': 'ผงละเอียด', 'สี': 'สีขาวนวล' } }).english, 'Off white powder');
  assert.equal(physicalFromQc({ values: { 'ลักษณะ': 'ผงละเอียดสีเหลือง' } }).english, 'Fine yellow powder');
  assert.equal(physicalFromQc({ values: { 'ลักษณะ': 'ของเหลวใส', 'สี': 'สีที่ยังไม่ได้แปล' } }).complete, false);
});

test('QC results become COA rows with common-name criteria and density', () => {
  const rows = resultRowsFromQc([
    { parameterName: 'กายภาพ', values: { 'ลักษณะ': 'ของเหลวใส', 'สี': 'ขาว' }, updatedAt: '2026-09-04T03:19:13.206Z' },
    { parameterName: '%AI', values: { '%AI::glyphosate': '48.35' } },
    {
      parameterName: 'ค่า ถพ.',
      entries: [
        { 'ค่าถพ.::glyphosate': 1.1574 },
        { 'ค่าถพ.::glyphosate': 1.1586 },
      ],
    },
  ], 'GLYPHOSATE 48% W/V SL');
  assert.deepEqual(rows.rows.map((row) => row.testItem), ['Appearance', '%AI content', 'Density at 30°C (g/cm³)', 'Date of analysis']);
  assert.equal(rows.rows[1].result, '48.35%');
  assert.equal(rows.rows[1].criteria, '48% ± 2.40');
  assert.equal(rows.rows[2].result, '1.158');
});

test('Lab result selection excludes the named submitter before using LIS density', () => {
  const commonName = 'GLYPHOSATE 48% W/V SL';
  const sample = { sampleName: 'Product A', commonName, batchNo: 'BATCH-1' };
  const selection = findBestLabItem([
    {
      _id: 'excluded', updatedAt: '2026-10-20T00:00:00.000Z',
      submittedBy: { name: '\u0e27\u0e18\u0e32\u0e18\u0e23 \u0e2a\u0e2d\u0e19\u0e0b\u0e35' },
      items: [{ seq: 1, sampleName: 'Product A', commonName, batchNo: 'BATCH-1' }],
    },
    {
      _id: 'eligible', updatedAt: '2026-10-19T00:00:00.000Z',
      submittedBy: { name: 'Production' },
      items: [{ seq: 1, sampleName: 'Product A', commonName, batchNo: 'BATCH-1' }],
    },
  ], sample);

  assert.equal(selection.best.petition._id, 'eligible');
});

test('Lab result selection falls back to the nearest previous Batch and never a future Batch', () => {
  const commonName = 'GLYPHOSATE 48% W/V SL';
  const selection = findBestLabItem([{
    _id: 'history', updatedAt: '2026-10-20T00:00:00.000Z',
    items: [
      { seq: 1, sampleName: 'Product A', commonName, batchNo: '079' },
      { seq: 2, sampleName: 'Product A', commonName, batchNo: '080' },
      { seq: 3, sampleName: 'Product A', commonName, batchNo: '082' },
    ],
  }], { sampleName: 'Product A', commonName, batchNo: '081' });

  assert.equal(selection.best.item.batchNo, '080');
  assert.equal(selection.best.matchKind, 'previous');

  const crossYear = findBestLabItem([{
    _id: 'years', items: [{ seq: 1, commonName, batchNo: '25S-GLY48-026' }, { seq: 2, commonName, batchNo: '26S-GLY48-024' }],
  }], { commonName, batchNo: '26S-GLY48-028' });
  assert.equal(crossYear.best.item.batchNo, '26S-GLY48-024');
});

test('common names with multiple AI percentages receive every plus-minus criterion', () => {
  const rows = resultRowsFromQc([
    { parameterName: '%AI', values: { '%AI::2,4-d': '45.1' } },
  ], '2,4-D 45.2% + PICLORAM 11.6% SL');

  assert.equal(rows.rows[0].criteria, '45.2% ± 2.26 / 11.6% ± 0.70');
});

test('AI results prefer the substance-specific value over a generic total', () => {
  const rows = resultRowsFromQc([
    { parameterName: '%AI', values: { '%AI': '1', '%AI::fipronil': '0.2650' } },
  ], 'FIPRONIL 0.3% GR');
  assert.equal(rows.ai.result, '0.2650%');
});

test('AI results preserve every substance in a compound product', () => {
  const rows = resultRowsFromQc([{
    parameterName: '%AI',
    values: { '%AI::cartap': '3.00', '%AI::fenobucarb': '2.99' },
  }], 'CARTAP HYDROCHLORIDE 3% + FENOBUCARB 3% GR');

  assert.equal(rows.ai.result, '3.00% + 2.99%');
});

test('Bromadiolone COA reads wax block weight from QC results', () => {
  const rows = resultRowsFromQc([{
    parameterName: 'ชั่งน้ำหนักยาหนู', values: { 'น้ำหนัก': '5.95' }, updatedAt: '2026-12-07T04:59:19.476Z',
  }], 'BROMADIOLONE 0.005% W/W (PUBLIC HEALTH)');

  assert.deepEqual(rows.rows[0], {
    testItem: 'Wax block size', criteria: '5.88 gm ± 5%', result: '5.95', unit: 'g', method: '',
  });
});

test('AI Lab selection uses approved results, prefers exact batch, and excludes after-drying items', () => {
  const commonName = 'GLYPHOSATE 48% W/V SL';
  const regularItems = [
    { seq: 1, sampleName: 'Product A', commonName, batchNo: '2026031601' },
    { seq: 2, sampleName: 'Product A', commonName, batchNo: '2025120701' },
  ];
  const result = findLatestAiLabItems([
    {
      _id: 'excluded-submitter', labApprovedAt: '2026-10-13T00:00:00.000Z',
      submittedBy: { name: '\u0e27\u0e18\u0e32\u0e18\u0e23 \u0e2a\u0e2d\u0e19\u0e0b\u0e35' }, items: regularItems,
    },
    {
      _id: 'rnd-newest', labApprovedAt: '2026-10-12T00:00:00.000Z',
      submittedBy: { department: 'R&D' }, items: regularItems,
    },
    {
      _id: 'after-drying', labApprovedAt: '2026-10-11T00:00:00.000Z',
      submittedBy: { department: 'QC' },
      items: [{ seq: 1, sampleName: 'ยาหลังอบ', commonName, batchNo: '2026031601' }],
    },
    {
      _id: 'warehouse-latest', approvedAt: '2026-10-10T00:00:00.000Z',
      submittedBy: { department: 'Warehouse Product' }, items: regularItems,
    },
    {
      _id: 'qc-older', labApprovedAt: '2026-10-09T00:00:00.000Z',
      submittedBy: { department: 'QC' }, items: regularItems.slice(0, 1),
    },
  ], { commonName, batchNo: '2026031601' });

  assert.equal(result.best.petition._id, 'rnd-newest');
  assert.deepEqual(result.best.items.map((item) => item.seq), [1]);
  assert.equal(isAfterDryingLabItem({ note: 'ทดสอบยาหลังอบ' }), true);

  const fallback = findLatestAiLabItems([
    {
      _id: 'latest-in-progress', status: 'inProgress', updatedAt: '2026-10-15T00:00:00.000Z',
      items: [{ seq: 7, sampleName: 'Product B', commonName, batchNo: 'B-OTHER' }],
    },
  ], { commonName, batchNo: 'B-NOT-FOUND', sampleName: 'Product A' });
  assert.equal(fallback.best, null);
});

test('AI Lab selection falls back to the nearest previous Batch when the requested Batch has no result', () => {
  const commonName = 'PRODUCT 5% SL';
  const result = findLatestAiLabItems([{
    _id: 'approved-history', labApprovedAt: '2026-12-01T00:00:00.000Z',
    items: [
      { seq: 1, sampleName: 'Product A', commonName, batchNo: 'B-099' },
      { seq: 2, sampleName: 'Product A', commonName, batchNo: 'B-100' },
      { seq: 3, sampleName: 'Product A', commonName, batchNo: 'B-102' },
    ],
  }], { sampleName: 'Product A', commonName, batchNo: 'B-101' });

  assert.equal(result.best.item.batchNo, 'B-100');
  assert.equal(result.best.matchKind, 'previous');
});

test('AI results average duplicate entries and ignore after-drying phase values', () => {
  const rows = resultRowsFromQc([{
    parameterName: '%AI',
    entries: [
      { '%AI::glyphosate': '24.28' },
      { '%AI::glyphosate': '24.33' },
    ],
    valuesPhase2: { '%AI::glyphosate': '99.99' },
  }], 'GLYPHOSATE 48% W/V SL');

  assert.equal(rows.ai.result, '24.305%');
  assert.equal(rows.ai.valueCount, 2);

  const latestDay = resultRowsFromQc([
    { parameterName: '%AI', values: { '%AI::glyphosate': '23.00' }, updatedAt: '2026-12-01T03:00:00.000Z' },
    { parameterName: '%AI', values: { '%AI::glyphosate': '24.28' }, updatedAt: '2026-12-05T03:00:00.000Z' },
    { parameterName: '%AI', values: { '%AI::glyphosate': '24.33' }, updatedAt: '2026-12-05T08:00:00.000Z' },
  ], 'GLYPHOSATE 48% W/V SL');
  assert.equal(latestDay.ai.result, '24.305%');
});

test('AI results average matching values from multiple Lab result documents', () => {
  const rows = resultRowsFromQc([
    { parameterName: '%AI', values: { '%AI::glyphosate': '24.28' } },
    { parameterName: '%AI', values: { '%AI::glyphosate': '24.33' } },
  ], 'GLYPHOSATE 48% W/V SL');

  assert.equal(rows.ai.result, '24.305%');
  assert.equal(rows.ai.valueCount, 2);
});

test('COA result averaging excludes values entered by วธาธร', () => {
  const result = resultRowsFromQc([
    { values: { '%AI': '25.20' }, enteredBy: { name: 'นักวิเคราะห์ A' } },
    { values: { '%AI': '25.40' }, updatedBy: { name: 'นักวิเคราะห์ B' } },
    { values: { '%AI': '99.99' }, enteredBy: { name: 'วธาธร สอนซี' } },
  ], 'TRIFLOXYSTROBIN 25% WG');

  assert.equal(result.ai.result, '25.3%');
  assert.equal(result.ai.valueCount, 2);
});
