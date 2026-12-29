const test = require('node:test');
const assert = require('node:assert/strict');
const {
  selectedItemsFromPetition,
  buildCoaSnapshots,
  isQcHead,
} = require('../lib/coaLifecycle');
const router = require('./coaDocuments');
const CoaDocument = require('../models/CoaDocument');
const CoaAuditLog = require('../models/CoaAuditLog');
const Petition = require('../models/Petition');
const LabRequest = require('../models/LabRequest');
const QCTestResult = require('../models/QCTestResult');
const ResultDensity = require('../models/ResultDensity');
const LegacyLabResult = require('../models/LegacyLabResult');
const ExternalCoaRequestDismissal = require('../models/ExternalCoaRequestDismissal');
const Parameter = require('../models/Parameter');
const User = require('../models/User');
const Role = require('../models/Role');

function handler(path, method) {
  const layer = router.stack.find((entry) => entry.route
    && entry.route.path === path
    && entry.route.methods[method]);
  return layer.route.stack[0].handle;
}

function response() {
  return {
    statusCode: 200,
    body: undefined,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

function sortedLimitedLean(items) {
  return {
    sort() {
      return {
        limit() {
          return { lean: async () => items };
        },
        lean: async () => items,
      };
    },
    lean: async () => items,
  };
}

async function invoke(path, method, { body = {}, params = {}, query = {} } = {}) {
  const res = response();
  await handler(path, method)({ body, params, query }, res);
  return res;
}

function stubActorLookup({
  user = { name: 'QC Head', email: 'qc@example.com', role: 'qc-head', roles: ['qc-head'], status: 'active', position: 'QC Head' },
  rolePermissions = [],
} = {}) {
  const originalUserFindOne = User.findOne;
  const originalRoleFind = Role.find;
  User.findOne = () => ({ lean: async () => user });
  Role.find = () => ({ lean: async () => [{ id: user.role, permissions: rolePermissions }] });
  return () => {
    User.findOne = originalUserFindOne;
    Role.find = originalRoleFind;
  };
}

test('DELETE /:id allows QC Head and removes the COA with its audit log', async () => {
  const originals = {
    findById: CoaDocument.findById,
    deleteOne: CoaDocument.deleteOne,
    auditDeleteMany: CoaAuditLog.deleteMany,
  };
  const restoreActor = stubActorLookup();
  const deleted = [];
  try {
    CoaDocument.findById = async () => ({ _id: '507f1f77bcf86cd799439011' });
    CoaAuditLog.deleteMany = async (filter) => { deleted.push(['audit', filter.coaId.toString()]); };
    CoaDocument.deleteOne = async (filter) => { deleted.push(['document', filter._id.toString()]); };
    const res = await invoke('/:id', 'delete', {
      params: { id: '507f1f77bcf86cd799439011' },
      body: { _user: { email: 'qc@example.com' } },
    });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, { ok: true });
    assert.deepEqual(deleted, [
      ['audit', '507f1f77bcf86cd799439011'],
      ['document', '507f1f77bcf86cd799439011'],
    ]);
  } finally {
    CoaDocument.findById = originals.findById;
    CoaDocument.deleteOne = originals.deleteOne;
    CoaAuditLog.deleteMany = originals.auditDeleteMany;
    restoreActor();
  }
});

test('DELETE /:id allows the creator to remove their own draft', async () => {
  const originals = {
    findById: CoaDocument.findById,
    deleteOne: CoaDocument.deleteOne,
    auditDeleteMany: CoaAuditLog.deleteMany,
  };
  const restoreActor = stubActorLookup({
    user: { name: 'COA Creator', email: 'creator@example.com', role: 'lab-staff', roles: ['lab-staff'], status: 'active' },
  });
  try {
    CoaDocument.findById = async () => ({
      _id: '507f1f77bcf86cd799439011', status: 'draft', createdBy: { email: 'creator@example.com' },
    });
    CoaAuditLog.deleteMany = async () => {};
    CoaDocument.deleteOne = async () => {};
    const res = await invoke('/:id', 'delete', {
      params: { id: '507f1f77bcf86cd799439011' },
      body: { _user: { email: 'creator@example.com' } },
    });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, { ok: true });
  } finally {
    CoaDocument.findById = originals.findById;
    CoaDocument.deleteOne = originals.deleteOne;
    CoaAuditLog.deleteMany = originals.auditDeleteMany;
    restoreActor();
  }
});

test('ERP manual creation, editing, submit, approval and revision preserve entered results without Lab lookup', async () => {
  const originals = { fetch: global.fetch, create: CoaDocument.create, findById: CoaDocument.findById,
    auditCreate: CoaAuditLog.create, petitionFindById: Petition.findById, findOne: CoaDocument.findOne };
  let restoreActor = stubActorLookup({ user: {
    name: 'QC Line', email: 'qc-line@example.com', role: 'qc_staff', roles: ['qc_staff'], status: 'active', position: 'QC Line',
  } });
  let document;
  let createCount = 0;
  let auditCount = 0;
  const erpRow = { SaleOrderNo: 'SO-1', Line: 10000, CustomerName: 'ERP Customer', remark: 'COA' };
  try {
    global.fetch = async () => ({ ok: true, text: async () => JSON.stringify([erpRow]) });
    Petition.findById = () => { throw new Error('Manual COA must not load a petition'); };
    CoaAuditLog.create = async () => { auditCount += 1; };
    CoaDocument.findOne = async (filter) => (
      document?.externalRequestId === filter.externalRequestId && !filter.status.$nin.includes(document.status)
        ? document : null
    );
    CoaDocument.create = async (payload) => {
      createCount += 1;
      document = { _id: '507f1f77bcf86cd799439032', ...payload, $locals: {},
        set(update) { Object.assign(this, update); }, save: async () => {} };
      return document;
    };
    CoaDocument.findById = () => ({ then: (resolve) => resolve(document), lean: async () => document });
    const body = { externalRequestId: 'external-coa-request-SO-1-10000',
      sample: { sampleName: 'Trade', commonName: 'Chemical', batchNo: 'B1', productionDate: '2026-10-01' },
      results: [{ testItem: 'Appearance', criteria: 'Clear', result: 'Conform' }],
      autoAssignNumber: true, _user: { email: 'qc@example.com' } };
    const missing = await invoke('/erp-manual', 'post', { body: { ...body, externalRequestId: 'missing' } });
    assert.equal(missing.statusCode, 404);
    const incompleteDraft = await invoke('/erp-manual', 'post', { body: { ...body, results: [] } });
    assert.equal(incompleteDraft.statusCode, 201);
    document = undefined; createCount = 0; auditCount = 0;
    const created = await invoke('/erp-manual', 'post', { body });
    assert.equal(created.statusCode, 201);
    assert.equal(document.customerSnapshot.name, 'ERP Customer');
    assert.equal(document.petitionId, undefined);
    assert.equal(document.sourceType, 'erpManual');
    assert.equal(document.status, 'draft');
    assert.equal(document.coaNo, undefined);
    const fetchErp = global.fetch;
    global.fetch = async () => { throw new Error('Retry must not fetch ERP'); };
    const retry = await invoke('/erp-manual', 'post', { body });
    global.fetch = fetchErp;
    assert.equal(retry.statusCode, 200);
    assert.equal(retry.body._id, created.body._id);
    assert.equal(createCount, 1);
    assert.equal(auditCount, 1);
    const edited = await invoke('/:id', 'patch', { params: { id: document._id }, body: {
      ...body, results: [{ testItem: 'Appearance', criteria: 'Amber liquid', result: 'Conform', method: 'Visual' }],
    } });
    assert.equal(edited.statusCode, 200);
    assert.equal(document.resultSnapshots[0].criteria, 'Amber liquid');
    const expected = structuredClone(document.resultSnapshots);
    const submitted = await invoke('/:id/submit', 'post', { params: { id: document._id }, body });
    assert.equal(submitted.statusCode, 200);
    assert.equal(document.status, 'pendingApproval');
    // An existing number avoids exercising the unrelated number allocator here.
    document.coaNo = '00012026';
    restoreActor();
    restoreActor = stubActorLookup({ user: {
      name: 'QC Head', email: 'qc-head@example.com', role: 'qc-head', roles: ['qc-head'], status: 'active', position: 'QC Head',
    } });
    const approved = await invoke('/:id/approve', 'post', { params: { id: document._id }, body: {
      ...body, _user: { email: 'qc-head@example.com' },
    } });
    assert.equal(approved.statusCode, 200);
    assert.equal(document.status, 'approved');
    assert.deepEqual(document.resultSnapshots, expected);
    const blockedEdit = await invoke('/:id', 'patch', { params: { id: document._id }, body });
    assert.equal(blockedEdit.statusCode, 400);
    const revised = await invoke('/:id/revise', 'post', { params: { id: document._id }, body });
    assert.equal(revised.statusCode, 201);
    assert.equal(document.sourceType, 'erpManual');
    assert.equal(document.externalRequestId, body.externalRequestId);
    assert.equal(document.status, 'revisionDraft');
    assert.deepEqual(document.resultSnapshots, expected);
  } finally {
    global.fetch = originals.fetch; CoaDocument.create = originals.create;
    CoaDocument.findOne = originals.findOne;
    CoaDocument.findById = originals.findById; CoaAuditLog.create = originals.auditCreate;
    Petition.findById = originals.petitionFindById; restoreActor();
  }
});

test('manual-request creates a draft from SO and Batch without ERP source rows', async () => {
  const originals = { create: CoaDocument.create, auditCreate: CoaAuditLog.create };
  const restoreActor = stubActorLookup();
  let written;
  try {
    CoaDocument.create = async (payload) => {
      written = { _id: '507f1f77bcf86cd799439033', ...payload };
      return written;
    };
    CoaAuditLog.create = async () => {};
    const res = await invoke('/manual-request', 'post', { body: {
      saleOrderNo: 'SO-100', sampleName: 'Trade A', commonName: 'PRODUCT 10% SL', batchNo: 'B-100',
      _user: { email: 'qc@example.com' },
    } });

    assert.equal(res.statusCode, 201);
    assert.equal(written.sourceType, 'erpManual');
    assert.equal(written.petitionNoSnapshot, 'SO-100');
    assert.deepEqual(written.sampleSnapshots, [{ itemSeq: 1, sampleName: 'Trade A', commonName: 'PRODUCT 10% SL', batchNo: 'B-100' }]);
    assert.deepEqual(written.resultSnapshots, []);
  } finally {
    CoaDocument.create = originals.create;
    CoaAuditLog.create = originals.auditCreate;
    restoreActor();
  }
});

test('DEV actor can finish an ERP COA while production actors still require QC Line', () => {
  const previousAllowDev = process.env.ALLOW_DEV_STATUS;
  const previousNodeEnv = process.env.NODE_ENV;
  try {
    process.env.ALLOW_DEV_STATUS = 'true';
    process.env.NODE_ENV = 'development';
    assert.equal(router.isSyntheticDevActor({ email: 'admin-dept-it.dev@icpladda.com' }), true);
    assert.equal(router.isSyntheticDevActor({ email: 'admin@icpladda.com' }), false);
    process.env.NODE_ENV = 'production';
    assert.equal(router.isSyntheticDevActor({ email: 'admin-dept-it.dev@icpladda.com' }), false);
  } finally {
    if (previousAllowDev === undefined) delete process.env.ALLOW_DEV_STATUS;
    else process.env.ALLOW_DEV_STATUS = previousAllowDev;
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
  }
});

test('selectedItemsFromPetition returns only requested item seqs in petition order', () => {
  const petition = {
    items: [
      { seq: 1, sampleName: 'A' },
      { seq: 2, sampleName: 'B' },
      { seq: 3, sampleName: 'C' },
    ],
  };

  assert.deepEqual(selectedItemsFromPetition(petition, [3, 1]).map((item) => item.seq), [1, 3]);
});

test('selectedItemsFromPetition rejects missing item seqs', () => {
  const petition = { items: [{ seq: 1, sampleName: 'A' }] };

  assert.throws(
    () => selectedItemsFromPetition(petition, [1, 9]),
    /Invalid COA item seqs: 9/,
  );
});

test('buildCoaSnapshots freezes selected sample and lab result data', () => {
  const snapshots = buildCoaSnapshots({
    petition: {
      petitionNo: 'P-2608-0001',
      submittedBy: { name: 'Petition Requester' },
      items: [
        { seq: 1, sampleName: 'Ignore', commonName: 'Ignore' },
        {
          seq: 2,
          sampleName: 'Selected',
          commonName: 'Selected Common',
          batchNo: 'B-2',
          lotNo: 'L-2',
          productionDate: '2026-03-27',
          labelSampledDate: '2026-04-11',
          labelManufacturer: 'Manufacturer',
        },
      ],
    },
    labRequests: [{
      reportCustomerName: 'Report Customer',
      requester: { fullName: 'Keyer Name', department: 'Quality', email: 'customer@example.com', phone: '1234' },
    }],
    parameters: [
      { _id: 'qc-parameter', scope: 'qc' },
      { _id: 'physical-parameter', name: 'กายภาพ', scope: 'qc' },
      { _id: 'lab-parameter', scope: 'lab' },
    ],
    qcResults: [
      { itemSeq: 1, parameterId: 'lab-parameter', values: { Assay: 'Ignored' } },
      { itemSeq: 2, parameterId: 'qc-parameter', values: { Appearance: 'Ignored' } },
      { itemSeq: 2, parameterId: 'physical-parameter', parameterName: 'กายภาพ', values: { 'ลักษณะ': 'ของเหลวใส', 'สี': 'สีส้ม' } },
      { itemSeq: 2, parameterId: 'lab-parameter', values: { Assay: 99.5, Moisture: '' } },
    ],
    selectedItemSeqs: [2],
  });

  assert.equal(snapshots.petitionNoSnapshot, 'P-2608-0001');
  assert.deepEqual(snapshots.customerSnapshot, {
    name: 'Keyer Name',
    company: 'Report Customer',
    department: 'Quality',
    email: 'customer@example.com',
    phone: '1234',
  });
  assert.deepEqual(snapshots.sampleSnapshots, [{
    itemSeq: 2,
    sampleName: 'Selected',
    commonName: 'Selected Common',
    batchNo: 'B-2',
    lotNo: 'L-2',
    productionDate: '2026-03-27',
    sampleId: '',
    condition: 'ของเหลวใส สีส้ม',
    manufacturer: 'Manufacturer',
  }]);
  assert.deepEqual(snapshots.resultSnapshots, [
    { itemSeq: 2, testItem: 'Assay', result: '99.5', criteria: '-', method: '-', unit: '' },
    { itemSeq: 2, testItem: 'Moisture', result: '-', criteria: '-', method: '-', unit: '' },
  ]);
});

test('buildCoaSnapshots applies AI tolerance criteria from the common-name percent', () => {
  const snapshots = buildCoaSnapshots({
    petition: {
      petitionNo: 'P-2608-AI',
      items: [{ seq: 1, sampleName: 'Liquid', commonName: 'Glyphosate 48% SL', batchNo: 'B-AI' }],
    },
    parameters: [{ _id: 'lab-parameter', scope: 'lab' }],
    qcResults: [{
      itemSeq: 1,
      parameterId: 'lab-parameter',
      parameterName: '%AI content (W/V)',
      values: { '%AI content (W/V)': '47.9%' },
    }],
    selectedItemSeqs: [1],
  });

  assert.deepEqual(snapshots.resultSnapshots, [
    { itemSeq: 1, testItem: '%AI content (W/V)', result: '47.9%', criteria: '48% ± 2.40', method: '-', unit: '' },
  ]);
  assert.deepEqual(snapshots.trendSnapshots, [
    { itemSeq: 1, sampleName: 'Liquid', commonName: 'Glyphosate 48% SL', aiLabelPercent: 48, aiResultPercent: 47.9, aiResultText: '47.9%' },
  ]);
});

test('buildCoaSnapshots includes multi-entry and phase-two lab values without internal fields', () => {
  const snapshots = buildCoaSnapshots({
    petition: {
      petitionNo: 'P-2608-0002',
      items: [{ seq: 1, sampleName: 'Sample' }],
    },
    parameters: [{ _id: 'lab-parameter', scope: 'lab' }],
    qcResults: [{
      itemSeq: 1,
      parameterId: 'lab-parameter',
      parameterName: 'Density',
      values: { Density: 1.1 },
      entries: [
        { Temperature: 25, Temperature__source: { instrument: 'DMA' }, __note: 'internal' },
        { Temperature: 26 },
      ],
      valuesPhase2: { After: 27, After__source: { instrument: 'DMA' } },
    }],
    selectedItemSeqs: [1],
  });

  assert.deepEqual(snapshots.resultSnapshots, [
    { itemSeq: 1, testItem: 'Density - Temperature', result: '25', criteria: '-', method: '-', unit: '' },
    { itemSeq: 1, testItem: 'Density - Temperature', result: '26', criteria: '-', method: '-', unit: '' },
    { itemSeq: 1, testItem: 'Density - After', result: '27', criteria: '-', method: '-', unit: '' },
  ]);
});

test('actorFromRequest uses stored active user roles instead of caller supplied privileges', async () => {
  const restore = stubActorLookup({
    user: { name: 'Stored Staff', email: 'staff@example.com', role: 'qc-staff', roles: ['qc-staff'], status: 'active', position: 'QC Staff', signatureUrl: '/LIS/uploads/signatures/staff.png' },
  });
  try {
    const actor = await router.actorFromRequest({
      _user: { name: 'Fake Head', email: 'staff@example.com', role: 'qc-head', permissions: ['coa.approve'] },
    });
    assert.equal(actor.name, 'Stored Staff');
    assert.equal(actor.role, 'qc-staff');
    assert.equal(actor.signatureUrl, '/LIS/uploads/signatures/staff.png');
    assert.deepEqual(actor.permissions, []);
    assert.equal(isQcHead(actor), false);
  } finally {
    restore();
  }
});

test('actorFromRequest rejects inactive users', async () => {
  const restore = stubActorLookup({
    user: { name: 'Inactive', email: 'inactive@example.com', role: 'qc-head', roles: ['qc-head'], status: 'inactive' },
  });
  try {
    await assert.rejects(
      () => router.actorFromRequest({ _user: { name: 'Inactive', email: 'inactive@example.com', role: 'qc-head' } }),
      /Inactive users cannot issue COA documents/,
    );
  } finally {
    restore();
  }
});

test('actorFromRequest accepts synthetic dev users when dev status is enabled', async () => {
  const originalFindOne = User.findOne;
  const originalRoleFind = Role.find;
  const previousFlag = process.env.ALLOW_DEV_STATUS;
  process.env.ALLOW_DEV_STATUS = 'true';
  User.findOne = () => ({ lean: async () => null });
  Role.find = () => ({ lean: async () => [
    { id: 'qc-head', permissions: ['coa.approve'] },
    { id: 'qc-staff', permissions: [] },
  ] });
  try {
    const actor = await router.actorFromRequest({
      _user: {
        name: 'Dev QC Head',
        email: 'qc-head-qc-staff-dept-qc-2s2.dev@icpladda.com',
        role: 'qc-head',
      },
    });
    assert.equal(actor.email, 'qc-head-qc-staff-dept-qc-2s2.dev@icpladda.com');
    assert.equal(actor.role, 'qc-head');
    assert.deepEqual(actor.roles, ['qc-head', 'qc-staff']);
    assert.deepEqual(actor.permissions, ['coa.approve']);
  } finally {
    User.findOne = originalFindOne;
    Role.find = originalRoleFind;
    if (previousFlag === undefined) delete process.env.ALLOW_DEV_STATUS;
    else process.env.ALLOW_DEV_STATUS = previousFlag;
  }
});

test('GET / excludes Lab sample petitions unless explicitly requested', async () => {
  const originals = {
    coaFind: CoaDocument.find,
    petitionFind: Petition.find,
    labRequestFind: LabRequest.find,
    dismissalFind: ExternalCoaRequestDismissal.find,
    fetch: global.fetch,
  };
  try {
    CoaDocument.find = () => sortedLimitedLean([]);
    Petition.find = () => sortedLimitedLean([{
      _id: 'petition-1',
      petitionNo: 'P-2609-0002',
      labApprovedAt: new Date('2026-09-05T09:46:39.203Z'),
      submittedBy: { name: 'Requester Name', email: 'requester@example.com' },
      items: [{ seq: 1, sampleName: 'Trade A', commonName: 'Common A', batchNo: 'B-001', lotNo: 'L-001', productionDate: '2026-03-27', labelSampledDate: '2026-04-11' }],
    }]);
    LabRequest.find = () => ({ lean: async () => [{
      petitionId: 'petition-1',
      sampleSeq: 1,
      reportCustomerName: 'Customer A',
      requester: { fullName: 'Requester Name', department: 'R&D', email: 'requester@example.com', phone: '1234' },
    }] });
    ExternalCoaRequestDismissal.find = () => ({ select: () => ({ lean: async () => [] }) });
    global.fetch = async () => ({ ok: true, status: 200, text: async () => '[]', json: async () => [] });

    const hidden = await invoke('/', 'get');

    assert.equal(hidden.statusCode, 200);
    assert.equal(hidden.body.items.length, 0);

    const res = await invoke('/', 'get', { query: { includeLabPetitions: '1' } });

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.items.length, 1);
    assert.deepEqual(res.body.items[0], {
      _id: 'requested:petition-1',
      coaNo: null,
      revision: 0,
      status: 'requested',
      petitionId: 'petition-1',
      petitionNoSnapshot: 'P-2609-0002',
      selectedItemSeqs: [1],
      customerSnapshot: {
        name: 'Requester Name',
        company: 'Customer A',
        department: 'R&D',
        email: 'requester@example.com',
        phone: '1234',
      },
      sampleSnapshots: [{ itemSeq: 1, sampleName: 'Trade A', commonName: 'Common A', batchNo: 'B-001', lotNo: 'L-001', productionDate: '2026-03-27', sampleId: '', condition: '', manufacturer: '' }],
      resultSnapshots: [],
      trendSnapshots: [],
      print: { printCount: 0 },
      createdAt: new Date('2026-09-05T09:46:39.203Z'),
      updatedAt: new Date('2026-09-05T09:46:39.203Z'),
    });
  } finally {
    CoaDocument.find = originals.coaFind;
    Petition.find = originals.petitionFind;
    LabRequest.find = originals.labRequestFind;
    ExternalCoaRequestDismissal.find = originals.dismissalFind;
    global.fetch = originals.fetch;
  }
});

test('GET / does not truncate COA documents after 200 rows', async () => {
  const originals = {
    coaFind: CoaDocument.find,
    petitionFind: Petition.find,
    labRequestFind: LabRequest.find,
    fetch: global.fetch,
  };
  try {
    const documents = Array.from({ length: 205 }, (_, index) => ({
      _id: `coa-${index}`,
      status: 'approved',
      selectedItemSeqs: [1],
      sampleSnapshots: [],
      resultSnapshots: [],
      createdAt: new Date(2026, 9, 29, 12, 0, index).toISOString(),
    }));
    CoaDocument.find = () => sortedLimitedLean(documents);
    Petition.find = () => sortedLimitedLean([]);
    LabRequest.find = () => ({ lean: async () => [] });
    global.fetch = async () => ({ ok: true, status: 200, text: async () => '[]', json: async () => [] });

    const res = await invoke('/', 'get');

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.items.length, 205);
  } finally {
    CoaDocument.find = originals.coaFind;
    Petition.find = originals.petitionFind;
    LabRequest.find = originals.labRequestFind;
    global.fetch = originals.fetch;
  }
});

test('externalCoaRowsToDocuments maps only ERP rows that ask for COA', () => {
  const docs = router.externalCoaRowsToDocuments(JSON.stringify([
    {
      CompanySource: 'ICPL',
      SaleName: 'PIMSIRI',
      CustomerName: 'Customer A',
      SaleOrderNo: 'SO26040020',
      Line: 10000,
      SaleOrderDate: '2026-04-02T00:00:00.000Z',
      ItemNo: 'FC-CAVAL-1X16',
      TradeName: 'Carval',
      CommonName: 'SPIRODICLOFEN 24 % W/V SC',
      BatchNo: 'B-CUSTOMER-001',
      LotNo: 'L-CUSTOMER-001',
      'Lot Description': '26S-SPD24-018-180469',
      ProductionDate: '2026-04-01',
      PackingSize: '16*1 L',
      Quantity: 100,
      OutstandingQty: 100,
      Unit: 'carton',
      PendingStatus: 'pending shipment',
      UpdateDate: '2026-04-02T04:02:29.360Z',
      ShipmentDate: '2026-05-26T00:00:00.000Z',
      remark: 'ภาชนะลูกค้า/send with COA/เม็ดยาสีแดง',
    },
    {
      CustomerName: 'Customer B',
      SaleOrderNo: 'SO26040021',
      Line: 10000,
      remark: 'no special document',
    },
  ]));

  assert.equal(docs.length, 1);
  assert.equal(docs[0]._id, 'external-coa-request-SO26040020-10000-outstanding-100');
  assert.equal(docs[0].status, 'requested');
  assert.equal(docs[0].petitionNoSnapshot, 'SO26040020');
  assert.equal(docs[0].customerSnapshot.name, 'Customer A');
  assert.deepEqual(docs[0].sampleSnapshots[0], {
    itemSeq: 10000,
    sampleName: 'Carval',
    commonName: 'SPIRODICLOFEN 24 % W/V SC',
    batchNo: 'B-CUSTOMER-001',
    batchSource: 'so',
    lotNo: 'L-CUSTOMER-001',
    productionDate: '2026-04-01',
    sampleId: 'FC-CAVAL-1X16',
    condition: '16*1 L',
  });
  assert.equal(docs[0].externalCoaRequest.pendingStatus, 'pending shipment');
  assert.equal(docs[0].externalCoaRequest.appearance, 'เม็ดยาสีแดง');
});

test('externalCoaRowsToDocuments includes GMP finished products without a COA remark', () => {
  const docs = router.externalCoaRowsToDocuments([{
    SaleOrderNo: 'SO-GMP-NO-MARK', Line: 10000, ItemNo: 'FPH-BT10-1X12',
    TradeName: 'ไบตรอน - อ.ย.', CommonName: 'BIFENTHRIN 10% EC (PUBLIC HEALTH)',
    OutstandingQty: 20, remark: 'ส่งได้เลย',
  }]);

  assert.equal(docs.length, 1);
  assert.equal(docs[0].petitionNoSnapshot, 'SO-GMP-NO-MARK');
  assert.equal(docs[0].sampleSnapshots[0].sampleId, 'FPH-BT10-1X12');

  const more = router.externalCoaRowsToDocuments([
    { SaleOrderNo: 'SO-LS', Line: 10000, ItemNo: 'FLS-CY25-1X12', CommonName: 'CYPERMETHRIN 25% W/V EC (LIVE STOCK)', remark: '' },
    { SaleOrderNo: 'SO-DRUM', Line: 10000, ItemNo: 'F-GLY48-200', CommonName: 'GLYPHOSATE 48% SL', PackingSize: '1*200 L', remark: '' },
    { SaleOrderNo: 'SO-PLAIN', Line: 10000, ItemNo: 'F-GLY48-20', CommonName: 'GLYPHOSATE 48% SL', PackingSize: '1*20 L', remark: '' },
  ]);
  assert.deepEqual(more.map((doc) => doc.petitionNoSnapshot).sort(), ['SO-DRUM', 'SO-LS']);
});

test('external COA Batch follows the SO Lot Description before inventory history', () => {
  const [doc] = router.externalCoaRowsToDocuments([{
    SaleOrderNo: 'SO26120138',
    Line: 10000,
    ItemNo: 'FPH-BROMD-20',
    TradeName: 'โบรมาดิโอการ์ด - อ.ย.',
    CommonName: 'BROMADIOLONE 0.005% W/W (PUBLIC HEALTH)',
    'Lot Description': 'NEW-26S-BRM0.005-GMP(R)-278-101269',
    remark: 'ส่ง COA',
  }]);

  assert.equal(doc.sampleSnapshots[0].batchNo, 'NEW-26S-BRM0.005-GMP(R)-278');
  assert.equal(doc.sampleSnapshots[0].lotNo, 'NEW-26S-BRM0.005-GMP(R)-278-101269');
  assert.equal(doc.sampleSnapshots[0].productionDate, '2026-12-10');

  const [enriched] = router.enrichExternalCoaDocumentsWithErpLots([doc], {
    stockRows: [{
      item_no: 'FPH-BROMD-20',
      'Lot Description': '26S-BRM0.005-GMP(R)-272-151269',
      stock_qty: 10,
    }],
    mfRows: [],
  });
  assert.equal(enriched.sampleSnapshots[0].batchNo, 'NEW-26S-BRM0.005-GMP(R)-278');
});

test('external COA without NAV Lot Description never guesses a Batch from generic inventory', () => {
  const [doc] = router.externalCoaRowsToDocuments([{
    SaleOrderNo: 'SO-WITHOUT-BATCH', Line: 10000, ItemNo: 'ITEM-A',
    TradeName: 'Trade A', CommonName: 'PRODUCT 5% SL', remark: 'COA',
  }]);
  const [enriched] = router.enrichExternalCoaDocumentsWithErpLots([doc], {
    stockRows: [{
      item_no: 'ITEM-A', lot_no: 'FG261217-999', stock_qty: 10,
    }],
    mfRows: [],
  });

  assert.equal(enriched.sampleSnapshots[0].batchNo, undefined);
  assert.equal(enriched.sampleSnapshots[0].lotNo, undefined);
});

test('external COA never displays an FG inventory lot as Batch', () => {
  const [doc] = router.externalCoaRowsToDocuments([{
    SaleOrderNo: 'SO-FG-FALLBACK', Line: 10000, ItemNo: 'FC-FOSTO-15',
    TradeName: 'Fostru', CommonName: '2,4-D-BUTYL 3.76% + ANILOFOS 1.5% GR', remark: 'COA',
  }]);
  const [enriched] = router.enrichExternalCoaDocumentsWithErpLots([doc], {
    stockRows: [
      { item_no: 'FC-FOSTO-15', lot_no: 'FG261219-001', registering_date: '2026-12-19', stock_qty: 10 },
      { item_no: 'FC-FOSTO-15', lot_no: 'FG261219-002', registering_date: '2026-12-19', stock_qty: 10 },
    ],
    mfRows: [],
  }, [{
    updatedAt: '2026-12-19',
    items: [
      { commonName: '2,4-D-BUTYL 3.76% + ANILOFOS 1.5% GR', batchNo: '26S-ANF1.5+24D3.76-519', productionDate: '2026-12-19' },
      { commonName: '2,4-D-BUTYL 3.76% + ANILOFOS 1.5% GR', batchNo: '26S-ANF1.5+24D3.76-520', productionDate: '2026-12-19' },
    ],
  }]);

  assert.equal(enriched.sampleSnapshots[0].batchNo, undefined);
  assert.equal(enriched.sampleSnapshots[0].productionDate, undefined);
});

test('external COA reads Batch and production date only from matching NAV Lot Description', () => {
  const [doc] = router.externalCoaRowsToDocuments([{
    SaleOrderNo: 'SO-NAV-LOT', Line: 10000, ItemNo: 'ITEM-A',
    TradeName: 'Trade A', CommonName: 'PRODUCT 5% SL', remark: 'COA',
  }]);
  const [enriched] = router.enrichExternalCoaDocumentsWithErpLots([doc], {
    stockRows: [
      { item_no: 'ITEM-A', 'Lot Description': '26S-PRODUCT-003-091269', stock_qty: 10 },
      { item_no: 'ITEM-A', 'Lot Description': '26S-PRODUCT-004-091269', stock_qty: 10 },
      { item_no: 'ITEM-B', 'Lot Description': '26S-WRONG-999-101269', stock_qty: 10 },
      { item_no: 'ITEM-A', lot_no: 'FG261209-001', stock_qty: 10 },
    ],
    mfRows: [],
  });

  assert.deepEqual(enriched.sampleSnapshots.map(({ batchNo, productionDate, batchSource }) => ({
    batchNo, productionDate, batchSource,
  })), [
    { batchNo: '26S-PRODUCT-003', productionDate: '2026-12-09', batchSource: 'navLotDescription' },
    { batchNo: '26S-PRODUCT-004', productionDate: '2026-12-09', batchSource: 'navLotDescription' },
  ]);
});

test('externalCoaRowsToDocuments keeps duplicate SO lines when shipment dates differ', () => {
  const docs = router.externalCoaRowsToDocuments([
    { SaleOrderNo: 'SO26110144', Line: 10000, ShipmentDate: '2026-11-20', remark: 'COA' },
    { SaleOrderNo: 'SO26110144', Line: 10000, ShipmentDate: '2026-11-21', remark: 'COA' },
  ]);

  assert.equal(docs.length, 2);
  assert.deepEqual(docs.map((doc) => doc.externalCoaRequest.shipmentDate), ['2026-11-20', '2026-11-21']);
  assert.equal(new Set(docs.map((doc) => doc._id)).size, 2);
});

test('externalCoaRowsToDocuments keeps every GMP and 200-liter Batch on the same SO line', () => {
  const docs = router.externalCoaRowsToDocuments([
    {
      SaleOrderNo: 'SO-GMP', Line: 10000, ItemNo: 'FPH-RIFEN-200',
      TradeName: 'Rifen GMP', BatchNo: '26S-FPN5-GMP-041',
      registiondate: '2026-12-18', ShipmentDate: '2026-12-21', remark: 'COA',
    },
    {
      SaleOrderNo: 'SO-GMP', Line: 10000, ItemNo: 'FPH-RIFEN-200',
      TradeName: 'Rifen GMP', BatchNo: '26S-FPN5-GMP-042',
      registiondate: '2026-12-19', ShipmentDate: '2026-12-21', remark: 'COA',
    },
  ]);

  assert.equal(docs.length, 2);
  assert.deepEqual(docs.map((doc) => doc.sampleSnapshots[0].batchNo), [
    '26S-FPN5-GMP-041', '26S-FPN5-GMP-042',
  ]);
  assert.deepEqual(docs.map((doc) => doc.sampleSnapshots[0].productionDate), [
    '2026-12-18', '2026-12-19',
  ]);
  assert.equal(new Set(docs.map((doc) => doc._id)).size, 2);
});

test('externalCoaRowsToDocuments keeps the production date supplied by ERP', () => {
  const [doc] = router.externalCoaRowsToDocuments([{
    SaleOrderNo: 'SO26110076', Line: 10000, ItemNo: 'FC-HODEN-250X24',
    ProductionDate: '2026-11-12', remark: 'COA',
  }]);

  assert.equal(doc.sampleSnapshots[0].productionDate, '2026-11-12');
});

test('externalCoaRowsToDocuments applies both confirmed ERP lots for SO26110167', () => {
  const [doc] = router.externalCoaRowsToDocuments([{
    SaleOrderNo: 'SO26110167', Line: 10000, ItemNo: 'FC-SMURF-1X12',
    TradeName: 'Smurf', CommonName: 'CLOMAZONE 12%+PROPANIL 27% W/V EC',
    ShipmentDate: '2026-12-17', remark: 'COA',
  }]);

  assert.deepEqual(doc.sampleSnapshots.map(({ batchNo, productionDate }) => ({ batchNo, productionDate })), [
    { batchNo: '015', productionDate: '2026-12-14' },
    { batchNo: '016', productionDate: '2026-12-14' },
  ]);

  const [enriched] = router.enrichExternalCoaDocumentsWithErpLots([doc], {
    stockRows: [],
    mfRows: [{ item_no: 'FC-SMURF-1X12', create_date: '2026-12-14' }],
  }, [{
    items: [{
      itemNo: 'RS-CMZ12-PPN27', commonName: 'CLOMAZONE 12%+PROPANIL 27% W/V EC',
      batchNo: '26S-CMZ12+PPN27-016', productionDate: '2026-12-03',
    }],
  }]);
  assert.deepEqual(enriched.sampleSnapshots.map(({ batchNo, productionDate }) => ({ batchNo, productionDate })), [
    { batchNo: '015', productionDate: '2026-12-14' },
    { batchNo: '016', productionDate: '2026-12-14' },
  ]);
});

test('SO26120046 uses only the three latest confirmed batches', () => {
  const [request] = router.externalCoaRowsToDocuments([{
    SaleOrderNo: 'SO26120046', Line: 10000, ItemNo: 'F-FACHA-15',
    TradeName: 'ฟลาเช่', CommonName: 'FIPRONIL 0.3% GR', OutstandingQty: 2000, remark: 'COA',
  }]);

  assert.deepEqual(request.sampleSnapshots.map(({ batchNo, productionDate }) => ({ batchNo, productionDate })), [
    { batchNo: '26S-FPN0.3-225', productionDate: '2026-12-16' },
    { batchNo: '26S-FPN0.3-226', productionDate: '2026-12-17' },
    { batchNo: '26S-FPN0.3-217', productionDate: '2026-12-14' },
  ]);
  assert.equal(router.externalRequestMatchesDocument({
    externalRequestId: request._id,
    externalCoaRequest: request.externalCoaRequest,
    sampleSnapshots: [{ batchNo: '26S-FPN0.3-206', productionDate: '2026-12-07' }],
  }, request), false);
  assert.equal(router.externalRequestMatchesDocument({
    externalRequestId: request._id,
    externalCoaRequest: request.externalCoaRequest,
    sampleSnapshots: [...request.sampleSnapshots].reverse(),
  }, request), true);
});

test('SO26120077 keeps its confirmed batches instead of reusing another SO batches', () => {
  const [request] = router.externalCoaRowsToDocuments([{
    SaleOrderNo: 'SO26120077', Line: 10000, ItemNo: 'F-FLACH-1X24',
    TradeName: 'ฟลาเช่', CommonName: 'FIPRONIL 0.3% GR', OutstandingQty: 400, remark: 'COA',
  }]);

  assert.deepEqual(request.sampleSnapshots.map(({ batchNo, productionDate }) => ({ batchNo, productionDate })), [
    { batchNo: '265-FPN0.3-228', productionDate: '2026-12-19' },
    { batchNo: '265-FPN0.3-229', productionDate: '2026-12-19' },
  ]);
});

test('externalCoaRowsToDocuments applies both confirmed Batches for SO26120137', () => {
  const [doc] = router.externalCoaRowsToDocuments([{
    SaleOrderNo: 'SO26120137', Line: 10000, ItemNo: 'FPH-CY25-1X12',
    TradeName: 'ไซเพอร์การ์ด 25 อีซี - อ.ย.',
    CommonName: 'CYPERMETHRIN 25% W/V EC (PUBLIC HEALTH)',
    remark: 'ส่งของพร้อมเอกสาร COA',
  }]);

  assert.deepEqual(doc.sampleSnapshots.map(({ batchNo, productionDate }) => ({ batchNo, productionDate })), [
    { batchNo: '26S-CY25-LS-003', productionDate: '2026-12-09' },
    { batchNo: '26S-CY25-LS-004', productionDate: '2026-12-09' },
  ]);
});

test('persisted ERP cache removes guessed Batches and keeps confirmed SO Batches', async () => {
  const model = {
    findOne: () => ({ lean: async () => ({ documents: [{
      petitionNoSnapshot: 'SO26120137',
      sampleSnapshots: [
        { itemSeq: 10000, batchNo: '26S-CY25-LS-003', productionDate: '2026-12-09' },
        { itemSeq: 20000, batchNo: '26S-BRM0.005-GMP(R)-272', productionDate: '2026-12-03' },
      ],
    }] }) }),
  };

  const [doc] = await router.loadPersistedExternalCoaDocuments(model, true);
  assert.equal(doc.sampleSnapshots[0].batchNo, '26S-CY25-LS-003');
  assert.equal(doc.sampleSnapshots[0].batchSource, 'so');
  assert.equal(doc.sampleSnapshots[1].batchNo, '26S-CY25-LS-004');
  assert.equal(doc.sampleSnapshots[1].batchSource, 'so');
  assert.equal(doc.sampleSnapshots[2].batchNo, undefined);
  assert.equal(doc.sampleSnapshots[2].productionDate, undefined);
});

test('ERP enrichment ignores requested Batches that exist only in LIS', () => {
  const [source] = router.externalCoaRowsToDocuments([{
    SaleOrderNo: 'SO26100219', Line: 10000, ItemNo: 'FC-FFO50-200',
    TradeName: 'ฟีโฟร์ 50', CommonName: 'PROFENOFOS 50% W/V EC', remark: 'COA',
  }]);
  const petition = {
    _id: 'petition-ffo50', updatedAt: '2026-11-23',
    items: ['017', '018'].map((batchNo, index) => ({
      seq: index + 1, itemNo: 'FC-FFO50-200', sampleName: 'ฟีโฟร์ 50',
      commonName: 'PROFENOFOS 50% W/V EC', batchNo, productionDate: '2026-11-23',
    })),
  };

  const [enriched] = router.enrichExternalCoaDocumentsWithErpLots(
    [source], {
      stockRows: [],
      mfRows: [{ item_no: 'FC-FFO50-200', create_date: '2026-11-23' }],
    }, [petition],
  );

  assert.deepEqual(enriched.sampleSnapshots.map((sample) => sample.batchNo), [undefined]);
  assert.deepEqual(enriched.sampleSnapshots.map((sample) => sample.productionDate), [undefined]);
});

test('ERP enrichment ignores LIS production request Batches when ERP has no Lot Description', () => {
  const [source] = router.externalCoaRowsToDocuments([{
    CompanySource: 'ICPL', SaleOrderNo: 'SO26040060', Line: 10000, ItemNo: 'FC-NATE-15',
    TradeName: 'นาเต้', CommonName: '2,4-D-BUTYL 3.76% + ANILOFOS 1.5% GR',
    ShipmentDate: '2026-11-26', remark: 'ส่งของพร้อมเอกสาร COA',
  }]);
  const enriched = router.enrichExternalCoaDocumentsWithErpLots([source], {
    stockRows: [{
      item_no: 'FC-NATE-15', lot_no: 'FG261128-006',
      registering_date: '2026-11-28T00:00:00.000Z', stock_qty: 4365,
    }],
    mfRows: [],
  }, [{
    updatedAt: '2026-11-28',
    items: [
      { itemNo: 'FC-NATE-15', batchNo: '26S-ANF1.5+24D3.76-458', productionDate: '2026-11-26' },
      { itemNo: 'FC-NATE-15', batchNo: '26S-ANF1.5+24D3.76-459', productionDate: '2026-11-26' },
    ],
  }]);

  assert.deepEqual(enriched[0].sampleSnapshots.map((sample) => [sample.batchNo, sample.productionDate]), [
    [undefined, undefined],
  ]);
});

test('ERP enrichment uses Stock registering_date as the production date', () => {
  const [source] = router.externalCoaRowsToDocuments([{
    SaleOrderNo: 'SO-FG-DATE', Line: 10000, ItemNo: 'FPH-CY25B-1X12',
    TradeName: 'Cyperguard', CommonName: 'CYPERMETHRIN 25% EC', remark: 'COA',
  }]);
  const [enriched] = router.enrichExternalCoaDocumentsWithErpLots([source], {
    stockRows: [{
      item_no: 'FPH-CY25B-1X12', lot_no: 'FG251105-009',
      registering_date: '2026-11-20', stock_qty: 12,
    }],
    mfRows: [],
  });

  assert.equal(enriched.sampleSnapshots[0].batchNo, 'FG251105-009');
  assert.equal(enriched.sampleSnapshots[0].productionDate, '2026-11-20');
});

test('ERP enrichment keeps every Inventory Lot Description Batch and Product Date for one SO item', () => {
  const [source] = router.externalCoaRowsToDocuments([{
    SaleOrderNo: 'SO-INVENTORY', Line: 10000, ItemNo: 'FG260709-002',
    TradeName: 'Seaweed Extract', CommonName: 'PROTEIN HYDROLYSATE 40%', remark: 'COA',
  }]);
  const [enriched] = router.enrichExternalCoaDocumentsWithErpLots([source], {
    stockRows: [{
      item_no: 'FG260709-002', lot_no: 'FG260905-004',
      'Lot Description': '400S+002262-260868', 'Prod. Date': '28/08/2568', stock_qty: 100,
    }, {
      item_no: 'FG260709-002', lot_no: 'FG260905-005',
      'Lot Description': '400S+002762-010969', 'Product Date': '01/09/2569', stock_qty: 100,
    }],
    mfRows: [],
  });

  assert.deepEqual(enriched.sampleSnapshots.map((sample) => ({
    itemNo: sample.sampleId, tradeName: sample.sampleName, commonName: sample.commonName,
    batchNo: sample.batchNo, productionDate: sample.productionDate,
  })), [{
    itemNo: 'FG260709-002', tradeName: 'Seaweed Extract', commonName: 'PROTEIN HYDROLYSATE 40%',
    batchNo: '400S+002262', productionDate: '2025-08-28',
  }, {
    itemNo: 'FG260709-002', tradeName: 'Seaweed Extract', commonName: 'PROTEIN HYDROLYSATE 40%',
    batchNo: '400S+002762', productionDate: '2026-09-01',
  }]);
  assert.equal(new Set(enriched.sampleSnapshots.map((sample) => sample.itemSeq)).size, 2);
  assert.deepEqual(enriched.sampleSnapshots.map((sample) => sample.sourceItemSeq), [10000, 10000]);
});

test('ERP enrichment uses the date suffix from the matching NAV Inventory Batch only', () => {
  const [source] = router.externalCoaRowsToDocuments([{
    SaleOrderNo: 'SO26090273', Line: 10000, ItemNo: 'FPH-RIFEN-1X12',
    TradeName: 'ไรเฟิล - อ.ย.', CommonName: 'FIPRONIL 5% W/V SC (PUBLIC HEALTH)',
    ShipmentDate: '2026-12-11', remark: 'COA',
  }]);
  const [enriched] = router.enrichExternalCoaDocumentsWithErpLots([source], {
    stockRows: [
      { item_no: 'FPH-RIFEN-1X12', 'Lot Description': '26S-FPN5-GMP-028-181069', stock_qty: 10 },
      { item_no: 'FPH-RIFEN-1X12', 'Lot Description': '26S-FPN5-GMP-029-211069', stock_qty: 10 },
    ],
    mfRows: [{ item_no: 'FPH-RIFEN-1X12', create_date: '2026-10-26' }],
  }, [{
    items: [{ itemNo: 'FPH-RIFEN-1X12', batchNo: '26S-FPN5-GMP-029', productionDate: '2026-11-09' }],
  }]);

  assert.deepEqual(enriched.sampleSnapshots.map((sample) => [sample.batchNo, sample.productionDate]), [
    ['029', '2026-10-21'],
  ]);
});

test('ERP enrichment keeps the exact MF formulation without taking another Item No Batch', () => {
  const [source] = router.externalCoaRowsToDocuments([{
    SaleOrderNo: 'SO-MEDIFOS', Line: 10000, ItemNo: 'FC-MDFOS-15', TradeName: 'เมดิฟอส',
    CommonName: '2,4-D-BUTYL 3.76% + ANILOFOS 1.5% GR', ShipmentDate: '2026-11-30', remark: 'COA',
  }]);
  const [enriched] = router.enrichExternalCoaDocumentsWithErpLots([source], {
    stockRows: [],
    mfRows: [{
      item_no: 'FC-MDFOS-15', trade_name: 'เมดิฟอส',
      common_name: '2,4-D-BUTYL 3.76% + ANILOFOS 1.5% GR (RED)',
    }],
  }, [
    { updatedAt: '2026-11-30', items: [
      { commonName: '2,4-D-BUTYL 3.76% + ANILOFOS 1.5% GR', batchNo: '26S-ANF1.5+24D3.76-464', productionDate: '2026-11-30' },
      { commonName: '2,4-D-BUTYL 3.76% + ANILOFOS 1.5% GR (RED)', batchNo: '26S-ANF1.5+24D3.76-B-115', productionDate: '2026-11-30' },
    ] },
  ]);

  assert.equal(enriched.sampleSnapshots[0].sampleName, 'เมดิฟอส');
  assert.equal(enriched.sampleSnapshots[0].commonName, '2,4-D-BUTYL 3.76% + ANILOFOS 1.5% GR (RED)');
  assert.equal(enriched.sampleSnapshots[0].batchNo, undefined);
});

test('ERP enrichment leaves Batch and production date blank when they exist only in LIS', () => {
  const [source] = router.externalCoaRowsToDocuments([{
    SaleOrderNo: 'SO-LIS-PERSISTED', Line: 10000, ItemNo: 'ITEM-A', TradeName: 'Trade A',
    CommonName: 'PRODUCT A', ShipmentDate: '2026-11-30', remark: 'COA',
  }]);
  const [enriched] = router.enrichExternalCoaDocumentsWithErpLots([source], {
    stockRows: [], mfRows: [],
  }, [{
    updatedAt: '2026-11-30',
    items: [{ itemNo: 'ITEM-A', commonName: 'PRODUCT A', batchNo: 'BATCH-001', productionDate: '2026-11-29' }],
  }]);

  assert.equal(enriched.sampleSnapshots[0].batchNo, undefined);
  assert.equal(enriched.sampleSnapshots[0].productionDate, undefined);
});

test('persisted ERP Batch rows stay stable when enrichment runs again', () => {
  const source = {
    status: 'requested', selectedItemSeqs: [10000], externalCoaRequest: { itemNo: 'ITEM-A' },
    sampleSnapshots: [
      { itemSeq: 10000, sampleId: 'ITEM-A', batchNo: 'BATCH-001', productionDate: '2026-11-29' },
      { itemSeq: 10000, sampleId: 'ITEM-A', batchNo: 'BATCH-002', productionDate: '2026-11-29' },
    ],
  };
  const [enriched] = router.enrichExternalCoaDocumentsWithErpLots([source], {}, [{
    items: [
      { itemNo: 'ITEM-A', batchNo: 'BATCH-001', productionDate: '2026-11-29' },
      { itemNo: 'ITEM-A', batchNo: 'BATCH-002', productionDate: '2026-11-29' },
    ],
  }]);

  assert.deepEqual(enriched.sampleSnapshots, source.sampleSnapshots);
});

test('persisted ERP rows refresh stale dates from the exact Batch source', () => {
  const source = {
    status: 'requested', selectedItemSeqs: [10000, 20000], externalCoaRequest: { itemNo: 'ITEM-A' },
    sampleSnapshots: [
      { itemSeq: 10000, sampleId: 'ITEM-A', batchNo: 'FG251105-009', lotNo: 'FG251105-009', productionDate: '2026-11-20' },
      { itemSeq: 20000, sampleId: 'ITEM-A', batchNo: '26S-FPN5-GMP-038', productionDate: '2026-12-02' },
    ],
  };
  const [enriched] = router.enrichExternalCoaDocumentsWithErpLots([source], {}, [{
    items: [{ itemNo: 'ITEM-A', batchNo: '26S-FPN5-GMP-038', productionDate: '2026-11-03' }],
  }]);

  assert.deepEqual(enriched.sampleSnapshots.map((sample) => sample.productionDate), [
    '2025-11-05', '2026-11-03',
  ]);
});

test('persisted ERP rows prefer the matching NAV Inventory Lot Description date', () => {
  const source = {
    status: 'requested', selectedItemSeqs: [10000], externalCoaRequest: { itemNo: 'FPH-RIFEN-1X12' },
    sampleSnapshots: [
      { itemSeq: 10000, sampleId: 'FPH-RIFEN-1X12', batchNo: '26S-FPN5-GMP-029', productionDate: '2026-11-09' },
    ],
  };
  const [enriched] = router.enrichExternalCoaDocumentsWithErpLots([source], {
    stockRows: [
      { item_no: 'FPH-RIFEN-1X12', 'Lot Description': '26S-FPN5-GMP-028-181069', stock_qty: 10 },
      { item_no: 'FPH-RIFEN-1X12', 'Lot Description': '26S-FPN5-GMP-029-211069', stock_qty: 10 },
    ],
  });

  assert.equal(enriched.sampleSnapshots[0].productionDate, '2026-10-21');
});

test('ERP request list never shows an MF date without its Batch', () => {
  const [source] = router.externalCoaRowsToDocuments([{
    SaleOrderNo: 'SO-MISSING-BATCH', Line: 10000, ItemNo: 'ITEM-A',
    TradeName: 'Trade A', CommonName: 'COMMON A', remark: 'COA',
  }]);
  const [enriched] = router.enrichExternalCoaDocumentsWithErpLots([source], {
    stockRows: [],
    mfRows: [{ item_no: 'ITEM-A', prod_order_no: 'MF26110001', create_date: '2026-11-01' }],
  });

  assert.equal(enriched.sampleSnapshots[0].batchNo, undefined);
  assert.equal(enriched.sampleSnapshots[0].productionDate, undefined);
});

test('externalCoaRowsToDocuments does not inject a manual Batch or production date', () => {
  const [doc] = router.externalCoaRowsToDocuments([{
    SaleOrderNo: 'SO26110144', Line: 10000, ItemNo: 'FC-NATOK-100X10X12',
    ProductionDate: '2026-11-17', remark: 'COA',
  }]);

  assert.equal(doc.sampleSnapshots[0].batchNo, undefined);
  assert.equal(doc.sampleSnapshots[0].productionDate, '2026-11-17');
});

test('ERP request metadata never takes Batch or production date from LIS petitions', () => {
  const [source] = router.externalCoaRowsToDocuments([{
    SaleOrderNo: 'SO-ERP-ONLY', Line: 10000, ItemNo: 'ITEM-A',
    TradeName: 'Trade A', CommonName: 'PRODUCT 10% SL', remark: 'COA',
  }]);
  const [enriched] = router.enrichExternalCoaDocumentsWithErpLots([source], { stockRows: [], mfRows: [] }, [{
    items: [{ itemNo: 'ITEM-A', commonName: 'PRODUCT 10% SL', batchNo: 'LIS-BATCH', productionDate: '2026-12-01' }],
  }], [{ sampleSeq: 1, batchNo: 'LIS-BATCH' }]);

  assert.equal(enriched.sampleSnapshots[0].batchNo, undefined);
  assert.equal(enriched.sampleSnapshots[0].productionDate, undefined);
});

test('ERP enrichment keeps an explicit production date from the ERP COA row', () => {
  const [source] = router.externalCoaRowsToDocuments([{
    SaleOrderNo: 'SO26110144', Line: 10000, ItemNo: 'FC-NATOK-100X10X12',
    ProductionDate: '2026-11-17', remark: 'COA',
  }]);

  const [enriched] = router.enrichExternalCoaDocumentsWithErpLots([source], {
    stockRows: [],
    mfRows: [{
      item_no: 'FC-NATOK-100X10X12',
      prod_order_no: 'MF26110185',
      create_date: '2026-11-17',
    }],
  });

  assert.equal(enriched.sampleSnapshots[0].batchNo, undefined);
  assert.equal(enriched.sampleSnapshots[0].productionDate, '2026-11-17');
});

test('externalCoaRowsToDocuments keeps separate requests when the outstanding quantity changes', () => {
  const base = { SaleOrderNo: 'SO-LATEST', Line: 10000, ItemNo: 'F-1' };
  const removed = router.externalCoaRowsToDocuments([
    { ...base, UpdateDate: '2026-10-01T08:00:00.000Z', remark: 'ส่งพร้อม COA' },
    { ...base, UpdateDate: '2026-10-02T08:00:00.000Z', remark: 'ไม่ขอเอกสาร' },
  ]);
  assert.deepEqual(removed, []);

  const [latest] = router.externalCoaRowsToDocuments([
    { ...base, UpdateDate: '2026-10-01T08:00:00.000Z', TradeName: 'Current name', remark: 'COA' },
    { ...base, UpdateDate: '2026-10-03T08:00:00.000Z', TradeName: 'Current name', remark: 'COA' },
  ]);
  assert.equal(latest.sampleSnapshots[0].sampleName, 'Current name');
  assert.equal(latest.updatedAt, '2026-10-03T08:00:00.000Z');

  const repeated = router.externalCoaRowsToDocuments([
    { ...base, OutstandingQty: 100, remark: 'COA' },
    { ...base, OutstandingQty: 40, remark: 'COA' },
  ]);
  assert.equal(repeated.length, 2);
  assert.notEqual(repeated[0]._id, repeated[1]._id);
});

test('externalCoaRowsToDocuments groups different Batch lines for the same customer and shipment', () => {
  const docs = router.externalCoaRowsToDocuments([
    { CompanySource: 'ICPL', CustomerName: 'Customer A', SaleOrderNo: 'SO-MULTI', Line: 10000, BatchNo: '026', ShipmentDate: '2026-11-10', remark: 'COA' },
    { CompanySource: 'ICPL', CustomerName: 'Customer A', SaleOrderNo: 'SO-MULTI', Line: 20000, BatchNo: '029', ShipmentDate: '2026-11-10', remark: 'COA' },
  ]);

  assert.equal(docs.length, 1);
  assert.deepEqual(docs[0].selectedItemSeqs, [10000, 20000]);
  assert.deepEqual(docs[0].sampleSnapshots.map((sample) => sample.batchNo), ['026', '029']);
});

test('externalCoaRowsToDocuments keeps every line of an SO when one line requests COA', () => {
  const docs = router.externalCoaRowsToDocuments([
    { SaleOrderNo: 'SO-COMPLETE', Line: 10000, ItemNo: 'FPH-A', TradeName: 'A', BatchNo: 'A-1', ShipmentDate: '2026-12-20', remark: 'COA' },
    { SaleOrderNo: 'SO-COMPLETE', Line: 20000, ItemNo: 'FC-B', TradeName: 'B', BatchNo: 'B-1', ShipmentDate: '2026-12-20', remark: '' },
  ]);

  assert.deepEqual(docs.flatMap((doc) => doc.selectedItemSeqs), [10000, 20000]);
});

test('externalCoaRowsToDocuments separates trade names and groups only the same trade name and date', () => {
  const docs = router.externalCoaRowsToDocuments([
    { SaleOrderNo: 'SO-TRADE', Line: 10000, TradeName: 'อะเคสซี่', ShipmentDate: '2026-12-15', remark: 'COA' },
    { SaleOrderNo: 'SO-TRADE', Line: 20000, TradeName: 'อะเคสซี่', ShipmentDate: '2026-12-15', remark: 'COA' },
    { SaleOrderNo: 'SO-TRADE', Line: 30000, TradeName: 'โฟตี้การ์ด', ShipmentDate: '2026-12-15', remark: 'COA' },
    { SaleOrderNo: 'SO-TRADE', Line: 40000, TradeName: 'อะเคสซี่', ShipmentDate: '2026-12-16', remark: 'COA' },
  ]);

  assert.equal(docs.length, 3);
  assert.deepEqual(
    docs.map((doc) => doc.sampleSnapshots.map((sample) => sample.itemSeq)),
    [[10000, 20000], [30000], [40000]],
  );
});

test('externalCoaRowsToDocuments keeps different trade names on the same SO line, date, and Batch', () => {
  const docs = router.externalCoaRowsToDocuments([
    { SaleOrderNo: 'SO-TRADE-DUP', Line: 10000, TradeName: 'Trade A', BatchNo: 'BATCH-1', ShipmentDate: '2026-12-15', OutstandingQty: 10, remark: 'COA' },
    { SaleOrderNo: 'SO-TRADE-DUP', Line: 10000, TradeName: 'Trade B', BatchNo: 'BATCH-1', ShipmentDate: '2026-12-15', OutstandingQty: 10, remark: 'COA' },
  ]);

  assert.equal(docs.length, 2);
  assert.deepEqual(docs.map((doc) => doc.sampleSnapshots[0].sampleName), ['Trade A', 'Trade B']);
  assert.equal(new Set(docs.map((doc) => doc._id)).size, 2);
  assert.equal(router.externalRequestMatchesDocument(docs[0], docs[1]), false);
});

test('ERP COA groups many Batches on one production date and splits one Batch across dates', () => {
  const grouped = router.groupExternalCoaDocumentsByProductionDate([{
    _id: 'external-coa-request-SO1-group',
    selectedItemSeqs: [10000, 20000, 30000],
    sampleSnapshots: [
      { itemSeq: 10000, batchNo: '400S+002262', productionDate: '2025-08-26' },
      { itemSeq: 20000, batchNo: '400S+002762', productionDate: '2025-08-26' },
      { itemSeq: 30000, batchNo: '400S+002262', productionDate: '2026-09-01' },
    ],
    trendSnapshots: [],
  }]);

  assert.equal(grouped.length, 2);
  assert.deepEqual(grouped.map((doc) => doc.sampleSnapshots.map((sample) => sample.batchNo)), [
    ['400S+002262', '400S+002762'], ['400S+002262'],
  ]);
  assert.deepEqual(grouped.map((doc) => doc.sampleSnapshots[0].productionDate), ['2025-08-26', '2026-09-01']);
  assert.ok(grouped.every((doc) => doc.externalRequestId === 'external-coa-request-SO1-group'));
});

test('ERP COA removes duplicate Batch and production-date pairs from repeated SO lines', () => {
  const [doc] = router.dedupeExternalCoaSamples([{
    sampleSnapshots: [
      { itemSeq: 10000, sampleId: 'ITEM-A', batchNo: 'BATCH-1', productionDate: '2026-12-01' },
      { itemSeq: 20000, sampleId: 'ITEM-A', batchNo: 'BATCH-1', productionDate: '2026-12-01' },
      { itemSeq: 20001, sampleId: 'ITEM-A', batchNo: 'BATCH-2', productionDate: '2026-12-01' },
    ],
  }]);

  assert.deepEqual(doc.sampleSnapshots.map((sample) => sample.batchNo), ['BATCH-1', 'BATCH-2']);
});

test('attachDensityToExternalCoaDocuments adds averaged valid Density for the resolved Batch', () => {
  const [source] = router.externalCoaRowsToDocuments([{
    SaleOrderNo: 'SO-DENSITY', Line: 10000, BatchNo: '26S-ABC-001', remark: 'COA',
  }]);
  const [enriched] = router.attachDensityToExternalCoaDocuments([source], [
    { 'Sample name': '26S-ABC-001', 'Measurement status': 'valid', 'Density [g/cm³]': '1.1000', 'Date & time': '10/29/2026 9:00 AM' },
    { 'Sample name': '26S-ABC-001-P1', 'Measurement status': 'valid', 'Density [g/cm³]': '1.2000', 'Date & time': '10/29/2026 9:05 AM' },
    { 'Sample name': '26S-ABC-001', 'Measurement status': 'Error', 'Density [g/cm³]': '9.9999', 'Date & time': '10/29/2026 9:10 AM' },
  ]);

  assert.deepEqual(enriched.resultSnapshots, [{
    itemSeq: 10000,
    testItem: 'Density at 30°C (g/cm³)',
    criteria: '-',
    result: '1.150',
    unit: 'g/cm³',
    method: 'DMA 501',
  }]);
});

test('enrichExternalCoaDocumentsWithHistory does not replace a Batch resolved from ERP Stock', () => {
  const [source] = router.externalCoaRowsToDocuments([{
    SaleOrderNo: 'SO-HISTORY', Line: 10000, ItemNo: 'F-1', TradeName: 'Trade A', CommonName: 'COMMON A', remark: 'COA',
  }]);
  const withErpLot = {
    ...source,
    sampleSnapshots: [{ ...source.sampleSnapshots[0], batchNo: 'FG261029-021', lotNo: 'FG261029-021' }],
  };
  const [enriched] = router.enrichExternalCoaDocumentsWithHistory([withErpLot], [{
    _id: 'coa-history',
    status: 'approved',
    updatedAt: '2026-10-29T08:00:00.000Z',
    sampleSnapshots: [{ sampleId: 'F-1', sampleName: 'Trade A', commonName: 'COMMON A', batchNo: '013' }],
  }]);

  assert.equal(enriched.sampleSnapshots[0].batchNo, 'FG261029-021');
  assert.equal(enriched.sampleSnapshots[0].lotNo, 'FG261029-021');
});

test('enrichExternalCoaDocumentsWithHistory keeps the production date paired with the historical Batch', () => {
  const [source] = router.externalCoaRowsToDocuments([{
    SaleOrderNo: 'SO-HISTORY-DATE', Line: 10000, ItemNo: 'F-1', TradeName: 'Trade A', CommonName: 'COMMON A', remark: 'COA',
  }]);
  const withMfDate = {
    ...source,
    sampleSnapshots: [{ ...source.sampleSnapshots[0], productionDate: '2026-10-02' }],
  };
  const [enriched] = router.enrichExternalCoaDocumentsWithHistory([withMfDate], [{
    _id: 'coa-history',
    status: 'approved',
    updatedAt: '2026-10-03T08:00:00.000Z',
    sampleSnapshots: [{
      sampleId: 'F-1', sampleName: 'Trade A', commonName: 'COMMON A',
      batchNo: '013', productionDate: '2026-09-23',
    }],
  }]);

  assert.equal(enriched.sampleSnapshots[0].batchNo, '013');
  assert.equal(enriched.sampleSnapshots[0].productionDate, '2026-09-23');
});

test('enrichExternalCoaDocumentsWithHistory fills every sale-order line independently', () => {
  const [source] = router.externalCoaRowsToDocuments([
    { SaleOrderNo: 'SO-MULTI-HISTORY', Line: 10000, ItemNo: 'ITEM-A', remark: 'COA' },
    { SaleOrderNo: 'SO-MULTI-HISTORY', Line: 20000, ItemNo: 'ITEM-B', remark: 'COA' },
  ]);
  const [enriched] = router.enrichExternalCoaDocumentsWithHistory([source], [{
    externalCoaRequest: { saleOrderNo: 'SO-MULTI-HISTORY' },
    sampleSnapshots: [
      { itemSeq: 10000, sampleId: 'ITEM-A', batchNo: 'BATCH-A', productionDate: '2026-11-01' },
      { itemSeq: 20000, sampleId: 'ITEM-B', batchNo: 'BATCH-B', productionDate: '2026-11-02' },
    ],
  }]);

  assert.deepEqual(enriched.sampleSnapshots.map(({ batchNo, productionDate }) => ({ batchNo, productionDate })), [
    { batchNo: 'BATCH-A', productionDate: '2026-11-01' },
    { batchNo: 'BATCH-B', productionDate: '2026-11-02' },
  ]);
});

test('ERP request list resolves the real Batch from Lab and Density history', () => {
  const [source] = router.externalCoaRowsToDocuments([{
    SaleOrderNo: 'SO-DENSITY-BATCH', Line: 10000, ItemNo: 'FC-TEMER-500X12',
    TradeName: 'ทรีเมอร์', CommonName: 'ANILOFOS 30% W/V EC', ShipmentDate: '2026-12-09', remark: 'COA',
  }]);
  const [enriched] = router.enrichExternalCoaDocumentsWithHistoricalBatches(
    [source],
    { stockRows: [], mfRows: [{
      item_no: 'FC-TEMER-500X12', create_date: '2026-12-07', __mfClosed: true,
    }] },
    [{ sample_name: 'ANILOFOS 30% W/V EC', batch_no: '26S-ANF30-027', production_date: '2026-09-25' }],
    [{ 'Sample name': '26S-ANF30-028', 'Date & time': '12/6/2026 8:00 AM' }],
  );

  assert.equal(enriched.sampleSnapshots[0].batchNo, '028');
  assert.equal(enriched.sampleSnapshots[0].productionDate, '2026-12-06');
});

test('ERP request list keeps the real Lab Batch when no newer Density Batch exists', () => {
  const [source] = router.externalCoaRowsToDocuments([{
    SaleOrderNo: 'SO-LAB-BATCH', Line: 10000, ItemNo: 'F-BENCM-5X4',
    TradeName: 'เบ็นครีม', CommonName: 'CARBENDAZIM 50% W/V SC', ShipmentDate: '2026-12-07', remark: 'COA',
  }]);
  const [enriched] = router.enrichExternalCoaDocumentsWithHistoricalBatches(
    [source],
    { stockRows: [], mfRows: [{
      item_no: 'F-BENCM-5X4', create_date: '2026-12-03', __mfClosed: true,
    }] },
    [{ sample_name: 'CARBENDAZIM 50% W/V SC', batch_no: '20260420', production_date: '2026-04-20' }],
    [],
  );

  assert.equal(enriched.sampleSnapshots[0].batchNo, '20260420');
  assert.equal(enriched.sampleSnapshots[0].productionDate, '2026-12-03');
});

test('production petition lookup includes every item in a grouped sale order', () => {
  const [source] = router.externalCoaRowsToDocuments([
    { SaleOrderNo: 'SO-MULTI-PRODUCTION', Line: 10000, ItemNo: 'ITEM-A', CommonName: 'PRODUCT A', remark: 'COA' },
    { SaleOrderNo: 'SO-MULTI-PRODUCTION', Line: 20000, ItemNo: 'RSPH-BML0_005-RD', CommonName: 'BROMADIOLONE 0.005% W/W (PUBLIC HEALTH)', remark: 'COA' },
  ]);
  const clauses = router.productionPetitionMatchClausesForExternalRows([source]);

  assert.equal(clauses.length, 4);
  assert.match(String(clauses[2]['items.itemNo']), /RSPH-BML0_005-RD/);
  assert.match(String(clauses[3]['items.commonName']), /BROMADIOLONE/);
});

test('production petition lookup finds mixed formulas when active ingredients are reversed', () => {
  const [source] = router.externalCoaRowsToDocuments([{
    SaleOrderNo: 'SO-MIXED', Line: 10000, ItemNo: 'ITEM-MIXED',
    CommonName: 'PROPANIL 36% + ANILOFOS 18% W/V EC', remark: 'COA',
  }]);
  const clauses = router.productionPetitionMatchClausesForExternalRows([source]);

  assert.equal(clauses.length, 3);
  assert.match(String(clauses[1]['items.commonName']), /PROPANIL.*ANILOFOS/);
  assert.match(String(clauses[2]['items.commonName']), /ANILOFOS.*PROPANIL/);
});

test('Lab lookup finds legacy product names that omit the salt suffix', () => {
  const regex = router.legacyProductSearchRegex('BISPYRIBAC-SODIUM 20% WP');
  assert.match('Bispyribac 20% WP', regex);
  assert.doesNotMatch('Glyphosate 48% SL', regex);
  assert.match('Anilophos 30 % EC', router.legacyProductSearchRegex('ANILOFOS 30% W/V EC'));
});

test('ERP corrections keep active sale orders and fix only their exact line', () => {
  const [temer] = router.externalCoaRowsToDocuments([{
    SaleOrderNo: 'SOI26110024', Line: 10000, ItemNo: 'FC-TEMER-500X12',
    OutstandingQty: 5, ShipmentDate: '2026-12-21', remark: 'COA',
  }]);
  const [bispyribac] = router.externalCoaRowsToDocuments([{
    SaleOrderNo: 'SO26100120', Line: 10000, ItemNo: 'F-BPR-20',
    OutstandingQty: 26, remark: 'COA',
  }]);

  assert.equal(temer.sampleSnapshots[0].batchNo, '26S-ANF30-028');
  assert.equal(temer.sampleSnapshots[0].productionDate, '2026-12-09');
  assert.equal(temer.externalCoaRequest.outstandingQty, 5);
  assert.equal(bispyribac.sampleSnapshots[0].batchNo, '20260912');
  assert.equal(bispyribac.externalCoaRequest.outstandingQty, 26);
});

test('externalCoaRowsToDocuments reads the production date from ERP Lot No.', () => {
  const [doc] = router.externalCoaRowsToDocuments([{
    SaleOrderNo: 'SO26040022',
    Line: 10000,
    ItemNo: 'F-BROML0_005',
    TradeName: 'Trade A',
    CommonName: 'BROMADIOLONE 0.005% W/W GR',
    BatchNo: 'NEW-26S-BRM0.005-GR(ER)-176-110869',
    LotNo: 'FG260803-010',
    remark: 'COA',
  }]);

  assert.equal(doc.sampleSnapshots[0].lotNo, 'FG260803-010');
  assert.equal(doc.sampleSnapshots[0].productionDate, '2026-08-11');
});

test('external COA report uses the FG lot date when the source date disagrees', () => {
  const [doc] = router.externalCoaRowsToDocuments([{
    SaleOrderNo: 'SO26080001', Line: 10000, ItemNo: 'ITEM-A', remark: 'COA',
    BatchNo: 'B-GENERIC', LotNo: 'FG260803-010', ProductionDate: '2026-08-11',
  }]);

  assert.equal(doc.sampleSnapshots[0].productionDate, '2026-08-03');
});

test('externalCoaRowsToDocuments prefers the explicit ERP production date over a date encoded in the lot', () => {
  const [doc] = router.externalCoaRowsToDocuments([{
    SaleOrderNo: 'SO26040024',
    Line: 10000,
    LotNo: '26S-BRM0.005-GR-176-110869',
    ProductionDate: '2026-08-12',
    remark: 'COA',
  }]);

  assert.equal(doc.sampleSnapshots[0].productionDate, '2026-08-12');
});

test('enrichExternalCoaDocumentsWithErpLots adds the ERP Lot to a COA request row', () => {
  const [source] = router.externalCoaRowsToDocuments([{
    SaleOrderNo: 'SO26040023',
    Line: 10000,
    ItemNo: 'F-BPR-100X60',
    TradeName: 'Trade WP',
    CommonName: 'BISPYRIBAC-SODIUM 20% WP',
    remark: 'ส่งของพร้อมเอกสาร COA',
  }]);

  const [enriched] = router.enrichExternalCoaDocumentsWithErpLots([source], {
    stockRows: [{
      item_no: 'F-BPR-100X60',
      'Lot Description': '26S-BPR20-080-091069',
      stock_qty: 10,
    }],
    mfRows: [],
  });

  assert.equal(enriched.sampleSnapshots[0].lotNo, '26S-BPR20-080-091069');
  assert.equal(enriched.sampleSnapshots[0].batchNo, '26S-BPR20-080');
  assert.equal(enriched.sampleSnapshots[0].productionDate, '2026-10-09');
});

test('enrichExternalCoaDocumentsWithErpLots keeps every Batch from the same Lot Description production date', () => {
  const [source] = router.externalCoaRowsToDocuments([{
    SaleOrderNo: 'SO-MARKY', Line: 10000, ItemNo: 'F-GLY48',
    TradeName: 'ช้างมาร์กี้', CommonName: 'GLYPHOSATE 48% W/V SL', ShipmentDate: '2026-11-12', remark: 'COA',
  }]);

  const [enriched] = router.enrichExternalCoaDocumentsWithErpLots([source], {
    stockRows: [
      { item_no: 'F-GLY48', lot_no: 'FG261111-010', 'Lot Description': '26S-GLY48-080-111169', stock_qty: 10 },
      { item_no: 'F-GLY48', lot_no: 'FG261111-011', 'Lot Description': '26S-GLY48-081-111169', stock_qty: 10 },
      { item_no: 'F-GLY48', lot_no: 'FG261111-012', 'Lot Description': '26S-GLY48-082-111169', stock_qty: 10 },
      { item_no: 'F-GLY48', lot_no: 'FG261103-009', 'Lot Description': '26S-GLY48-079-031169', stock_qty: 10 },
    ],
    mfRows: [],
  });

  assert.deepEqual(enriched.sampleSnapshots.map((sample) => sample.batchNo), ['080', '081', '082']);
  assert.deepEqual(enriched.sampleSnapshots.map((sample) => sample.productionDate), [
    '2026-11-11', '2026-11-11', '2026-11-11',
  ]);
});

test('enrichExternalCoaDocumentsWithErpLots reads long Batch values and label date from Lot Description', () => {
  const [source] = router.externalCoaRowsToDocuments([{
    SaleOrderNo: 'SO-LABEL-161169', Line: 10000, ItemNo: 'F-TRIF25-1X20',
    TradeName: 'โซเลต', CommonName: 'TRIFLOXYSTROBIN + TEBUCONAZOLE 25% + 50% WG',
    ShipmentDate: '2026-11-12', remark: 'COA',
  }]);

  const [enriched] = router.enrichExternalCoaDocumentsWithErpLots([source], {
    stockRows: [
      { item_no: 'F-TRIF25-1X20', 'Lot Description': '26S-TRIF25-2026052501-161169', stock_qty: 10 },
      { item_no: 'F-TRIF25-1X20', 'Lot Description': '26S-TRIF25-2026082601-161169', stock_qty: 10 },
      { item_no: 'F-TRIF25-1X20', 'Lot Description': '26S-TRIF25-OLD-121169', stock_qty: 10 },
    ],
    mfRows: [],
  });

  assert.deepEqual(enriched.sampleSnapshots.map((sample) => sample.batchNo), [
    '2026052501', '2026082601',
  ]);
  assert.deepEqual(enriched.sampleSnapshots.map((sample) => sample.productionDate), [
    '2026-11-16', '2026-11-16',
  ]);
});

test('enrichExternalCoaDocumentsWithErpLots uses the single matching label production date', () => {
  const [source] = router.externalCoaRowsToDocuments([{
    SaleOrderNo: 'SO26110076', Line: 10000, ItemNo: 'FC-HODEN-250X24',
    TradeName: 'โฮลเดน', CommonName: 'TRIFLOXYSTROBIN + TEBUCONAZOLE 25% + 50% WG',
    ShipmentDate: '2026-11-09', remark: 'COA',
  }]);
  const petition = {
    _id: 'petition-holden', updatedAt: '2026-11-16',
    items: [{
      seq: 1, itemNo: 'FC-HODEN-250X24', sampleName: 'โฮลเดน',
      commonName: 'TRIFLOXYSTROBIN + TEBUCONAZOLE 25% + 50% WG',
      productionDate: '2026-11-16',
    }],
  };
  const labRequests = [{
    petitionId: 'petition-holden', sampleSeq: 1, batchNo: '2026052501',
  }];

  const [enriched] = router.enrichExternalCoaDocumentsWithErpLots([source], {
    stockRows: [],
    mfRows: [{
      item_no: 'FC-HODEN-250X24', prod_order_no: 'MF26110140', create_date: '2026-11-12',
    }],
  }, [petition], labRequests);

  assert.equal(enriched.sampleSnapshots[0].batchNo, '2026052501');
  assert.equal(enriched.sampleSnapshots[0].productionDate, '2026-11-16');
});

test('enrichExternalCoaDocumentsWithErpLots rejects production Batches from a different Item No', () => {
  const [source] = router.externalCoaRowsToDocuments([{
    SaleOrderNo: 'SO-KARAT', Line: 10000, ItemNo: 'F-KRT35-1X20',
    TradeName: 'กะรัต 35', CommonName: 'CYPERMETHRIN 35% W/V EC', ShipmentDate: '2026-11-09', remark: 'COA',
  }]);
  const petition = {
    _id: 'petition-karat', updatedAt: '2026-11-11',
    items: ['080', '081', '082'].map((batchNo, index) => ({
      seq: index + 1, itemNo: 'RS-CY35-V', sampleName: 'CYPERMETHRIN 35% W/V EC',
      commonName: 'CYPERMETHRIN 35% W/V EC', batchNo, productionDate: '2026-11-11',
    })),
  };

  const [enriched] = router.enrichExternalCoaDocumentsWithErpLots([source], {
    stockRows: [
      { item_no: 'RS-CY35-V', lot_no: 'RM261103-007', stock_qty: 445 },
      { item_no: 'RS-CY35-V', lot_no: 'RM261103-008', stock_qty: 2000 },
    ],
    mfRows: [],
  }, [petition]);

  assert.deepEqual(enriched.sampleSnapshots.map((sample) => sample.batchNo), [undefined]);
  assert.deepEqual(enriched.sampleSnapshots.map((sample) => sample.productionDate), [undefined]);
});

test('manual route creates an ERP-linked COA without a petition and hides the ERP request row', async () => {
  const originals = {
    create: CoaDocument.create, find: CoaDocument.find, auditCreate: CoaAuditLog.create,
    petitionFind: Petition.find, labRequestFind: LabRequest.find, fetch: global.fetch,
  };
  const restoreActor = stubActorLookup({
    user: { name: 'QC Staff', email: 'qc@example.com', role: 'qc-staff', roles: ['qc-staff'], status: 'active' },
  });
  const stored = [];
  try {
    global.fetch = async () => ({
      ok: true, status: 200,
      text: async () => JSON.stringify([{ SaleOrderNo: 'SO1', Line: 10000, ItemNo: 'FC-1', CommonName: 'Glyphosate 48% SL', remark: 'COA' }]),
      json: async () => [],
    });
    CoaDocument.create = async (payload) => { const doc = { _id: '507f1f77bcf86cd799439088', ...payload }; stored.push(doc); return doc; };
    CoaAuditLog.create = async () => {};
    const body = {
      selectedItemSeqs: [10000],
      sampleSnapshots: [{ itemSeq: 10000, sampleName: 'Trade', commonName: 'Glyphosate 48% SL', batchNo: 'B-1', productionDate: '2026-09-01' }],
      resultSnapshots: [{ itemSeq: 10000, testItem: '%AI content', result: '48.1' }],
      _user: { email: 'qc@example.com' },
    };
    const unknown = await invoke('/manual', 'post', { body: { ...body, externalCoaRequest: { saleOrderNo: 'SO404', line: 10000 } } });
    assert.equal(unknown.statusCode, 404);
    const res = await invoke('/manual', 'post', { body: { ...body, externalCoaRequest: { saleOrderNo: 'SO1', line: 10000, itemNo: 'FC-1' } } });
    assert.equal(res.statusCode, 201);
    assert.equal(res.body.petitionId, undefined);
    assert.equal(res.body.petitionNoSnapshot, 'SO1');
    assert.deepEqual(res.body.externalCoaRequest, { saleOrderNo: 'SO1', line: 10000, itemNo: 'FC-1' });
    assert.equal(res.body.sampleSnapshots[0].batchNo, 'B-1');

    CoaDocument.find = () => sortedLimitedLean(stored);
    Petition.find = () => sortedLimitedLean([]);
    LabRequest.find = () => ({ lean: async () => [] });
    const list = await invoke('/', 'get');
    assert.equal(list.statusCode, 200);
    assert.deepEqual(list.body.items.map((item) => item._id), ['507f1f77bcf86cd799439088']);
  } finally {
    CoaDocument.create = originals.create;
    CoaDocument.find = originals.find;
    CoaAuditLog.create = originals.auditCreate;
    Petition.find = originals.petitionFind;
    LabRequest.find = originals.labRequestFind;
    global.fetch = originals.fetch;
    restoreActor();
  }
});

test('GET / merges external COA requests with stored and Lab-approved requested rows', async () => {
  const originals = {
    coaFind: CoaDocument.find,
    petitionFind: Petition.find,
    labRequestFind: LabRequest.find,
    fetch: global.fetch,
  };
  try {
    let coaFindCalls = 0;
    CoaDocument.find = () => {
      coaFindCalls += 1;
      if (coaFindCalls === 1) {
        return sortedLimitedLean([{
          _id: 'stored-coa',
          coaNo: '00012026',
          revision: 0,
          status: 'draft',
          petitionId: '507f1f77bcf86cd799439031',
          petitionNoSnapshot: 'P-2608-0001',
          selectedItemSeqs: [1],
          sampleSnapshots: [],
          resultSnapshots: [],
          updatedAt: '2026-04-01T00:00:00.000Z',
        }]);
      }
      return sortedLimitedLean([]);
    };
    Petition.find = () => sortedLimitedLean([{
      _id: 'petition-1',
      petitionNo: 'P-2609-0002',
      labApprovedAt: new Date('2026-04-03T00:00:00.000Z'),
      submittedBy: { name: 'Requester Name', email: 'requester@example.com' },
      items: [{ seq: 1, sampleName: 'Trade A', commonName: 'Common A' }],
    }]);
    LabRequest.find = () => ({ lean: async () => [{ petitionId: 'petition-1', sampleSeq: 1 }] });
    global.fetch = async (url) => {
      if (String(url).includes('/API/COA')) return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify([{
          CustomerName: 'Customer A',
          SaleOrderNo: 'SO26040020',
          Line: 10000,
          ItemNo: 'FC-CAVAL-1X16',
          TradeName: 'Carval',
          CommonName: 'SPIRODICLOFEN 24 % W/V SC',
          UpdateDate: '2026-04-02T00:00:00.000Z',
          remark: 'send with COA',
        }]),
      };
      if (String(url).includes('stock-all-item')) return {
        ok: true,
        json: async () => [{
          item_no: 'FC-CAVAL-1X16',
          lot_no: '26S-SPD24-018-180469',
          stock_qty: 10,
        }],
      };
      return { ok: true, json: async () => [] };
    };

    const res = await invoke('/', 'get');

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body.items.map((item) => item._id), [
      'requested:petition-1',
      'external-coa-request-SO26040020-10000',
      'stored-coa',
    ]);
    const external = res.body.items.find((item) => item._id === 'external-coa-request-SO26040020-10000');
    assert.equal(external.sampleSnapshots[0].lotNo, '26S-SPD24-018-180469');
    assert.equal(external.sampleSnapshots[0].batchNo, '018');
    assert.equal(external.sampleSnapshots[0].productionDate, '2026-04-18');
  } finally {
    CoaDocument.find = originals.coaFind;
    Petition.find = originals.petitionFind;
    LabRequest.find = originals.labRequestFind;
    global.fetch = originals.fetch;
  }
});

test('ERP request lookup keeps the latest successful rows when the webhook briefly fails', async () => {
  const originalFetch = global.fetch;
  const erpRow = { SaleOrderNo: 'SO-CACHED', Line: 10000, CustomerName: 'ERP Customer', remark: 'COA' };
  try {
    router.clearExternalCoaDocumentsCache();
    global.fetch = async () => ({ ok: true, status: 200, text: async () => JSON.stringify([erpRow]) });
    const fresh = await router.fetchExternalCoaDocuments();
    global.fetch = async () => { throw new Error('temporary ERP failure'); };
    const cached = await router.fetchExternalCoaDocuments();

    assert.equal(fresh[0]._id, 'external-coa-request-SO-CACHED-10000');
    assert.deepEqual(cached, fresh);
  } finally {
    router.clearExternalCoaDocumentsCache();
    global.fetch = originalFetch;
  }
});

test('ERP request cache survives a server restart while the webhook is unavailable', async () => {
  const documents = [{ _id: 'external-coa-request-SO-CACHED-10000', status: 'requested' }];
  let stored;
  const model = {
    updateOne: async (_filter, update) => { stored = update.$set.documents; },
    findOne: () => ({ lean: async () => ({ documents: stored }) }),
  };

  await router.persistExternalCoaDocuments(documents, model, true);
  assert.deepEqual(await router.loadPersistedExternalCoaDocuments(model, true), documents);
});

test('approve route rejects actors who are not QC Head', async () => {
  const originalFindById = CoaDocument.findById;
  const restore = stubActorLookup({
    user: { name: 'Lab User', email: 'lab@example.com', role: 'lab-staff', roles: ['lab-staff'], status: 'active' },
  });
  try {
    CoaDocument.findById = async () => ({
      _id: 'coa-id',
      status: 'pendingApproval',
      createdBy: { email: 'creator@example.com' },
    });
    const res = await invoke('/:id/approve', 'post', {
      params: { id: '507f1f77bcf86cd799439011' },
      body: { _user: { name: 'Lab User', email: 'lab@example.com', role: 'lab_staff' } },
    });

    assert.equal(res.statusCode, 403);
    assert.match(res.body.error, /QC Head/);
  } finally {
    CoaDocument.findById = originalFindById;
    restore();
  }
});

test('approve route rejects the document creator who is not QC Head or admin', async () => {
  const originalFindById = CoaDocument.findById;
  const originalAuditCreate = CoaAuditLog.create;
  const restore = stubActorLookup({
    user: { name: 'COA Creator', email: 'creator@example.com', role: 'lab-staff', roles: ['lab-staff'], status: 'active' },
  });
  const doc = {
    _id: 'coa-id',
    coaNo: '00012026',
    status: 'pendingApproval',
    entryMode: 'manual',
    sourceType: 'erpManual',
    selectedItemSeqs: [1],
    createdBy: { name: 'COA Creator', email: 'creator@example.com', role: 'lab-staff' },
    sampleSnapshots: [{
      itemSeq: 1, sampleName: 'Sample', commonName: 'PRODUCT 10% EC',
      batchNo: 'B-001', productionDate: '2026-12-16',
    }],
    resultSnapshots: [{ itemSeq: 1, testItem: 'Appearance', criteria: 'Clear', result: 'Conform' }],
    trendSnapshots: [],
    approval: {
      submittedBy: { name: 'COA Creator', email: 'creator@example.com', role: 'lab-staff' },
      submittedAt: new Date('2026-12-16T00:00:00.000Z'),
    },
    $locals: {},
    set(update) { Object.assign(this, update); },
    save: async () => {},
  };
  try {
    CoaDocument.findById = async () => doc;
    CoaAuditLog.create = async () => {};
    const res = await invoke('/:id/approve', 'post', {
      params: { id: '507f1f77bcf86cd799439011' },
      body: { _user: { name: 'COA Creator', email: 'creator@example.com', role: 'lab_staff' } },
    });

    assert.equal(res.statusCode, 403);
    assert.equal(doc.status, 'pendingApproval');
  } finally {
    CoaDocument.findById = originalFindById;
    CoaAuditLog.create = originalAuditCreate;
    restore();
  }
});

test('approve route validates transition before snapshot work', async () => {
  const originalFindById = CoaDocument.findById;
  const originalPetitionFindById = Petition.findById;
  const restoreActor = stubActorLookup();
  try {
    CoaDocument.findById = async () => ({
      _id: 'coa-id',
      status: 'draft',
      petitionId: 'petition-id',
      selectedItemSeqs: [1],
    });
    Petition.findById = () => {
      throw new Error('snapshot lookup must not occur for an invalid transition');
    };
    const res = await invoke('/:id/approve', 'post', {
      params: { id: '507f1f77bcf86cd799439011' },
      body: { _user: { name: 'QC Head', email: 'qc@example.com', role: 'qc_head' } },
    });

    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /Cannot approve COA from draft/);
  } finally {
    CoaDocument.findById = originalFindById;
    Petition.findById = originalPetitionFindById;
    restoreActor();
  }
});

test('print-event route rejects non-printable pending COAs', async () => {
  const originalFindById = CoaDocument.findById;
  const restoreActor = stubActorLookup();
  try {
    CoaDocument.findById = async () => ({
      _id: 'coa-id',
      status: 'pendingApproval',
      save: async () => {},
    });
    const res = await invoke('/:id/print-event', 'post', {
      params: { id: '507f1f77bcf86cd799439011' },
      body: { _user: { name: 'QC User', email: 'qc@example.com', role: 'qc_head' } },
    });

    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /Cannot print COA from pendingApproval/);
  } finally {
    CoaDocument.findById = originalFindById;
    restoreActor();
  }
});

test('cancel route requires a reason and records the cancellation history', async () => {
  const originalFindById = CoaDocument.findById;
  const originalCreate = CoaAuditLog.create;
  const restoreActor = stubActorLookup();
  const audits = [];
  const doc = {
    _id: 'coa-id',
    status: 'approved',
    petitionId: 'petition-id',
    petitionNoSnapshot: 'P-1',
    save: async () => {},
  };
  try {
    CoaDocument.findById = async () => doc;
    CoaAuditLog.create = async (audit) => audits.push(audit);
    const missingReason = await invoke('/:id/cancel', 'post', {
      params: { id: '507f1f77bcf86cd799439011' },
      body: { _user: { name: 'QC User', email: 'qc@example.com', role: 'qc_head' } },
    });
    assert.equal(missingReason.statusCode, 400);

    const res = await invoke('/:id/cancel', 'post', {
      params: { id: '507f1f77bcf86cd799439011' },
      body: {
        reason: 'Corrected customer details',
        _user: { name: 'QC User', email: 'qc@example.com', role: 'qc_head' },
      },
    });
    assert.equal(res.statusCode, 200);
    assert.equal(doc.status, 'cancelled');
    assert.equal(doc.cancel.reason, 'Corrected customer details');
    assert.equal(audits[0].event, 'cancelled');
    assert.equal(audits[0].actor.email, 'qc@example.com');
  } finally {
    CoaDocument.findById = originalFindById;
    CoaAuditLog.create = originalCreate;
    restoreActor();
  }
});

test('create route validates actor before insert and stores review snapshots', async () => {
  const originals = {
    create: CoaDocument.create,
    auditCreate: CoaAuditLog.create,
    petitionFindById: Petition.findById,
    labRequestFind: LabRequest.find,
    qcResultFind: QCTestResult.find,
    parameterFind: Parameter.find,
  };
  const restoreActor = stubActorLookup({
    user: { name: 'Lab User', email: 'lab@example.com', role: 'lab-staff', roles: ['lab-staff'], status: 'active' },
  });
  const writes = [];
  try {
    Petition.findById = () => ({ lean: async () => ({
      _id: '507f1f77bcf86cd799439031',
      petitionNo: 'P-1',
      labApprovedAt: new Date(),
      items: [{ seq: 1, sampleName: 'Sample', commonName: 'Glyphosate 48% SL' }],
    }) });
    LabRequest.find = () => ({ lean: async () => [{ petitionId: '507f1f77bcf86cd799439031', sampleSeq: 1 }] });
    QCTestResult.find = () => ({ lean: async () => [{ itemSeq: 1, parameterId: 'lab-param', parameterName: '%AI content (W/V)', values: { '%AI content (W/V)': '47.9%' } }] });
    Parameter.find = () => ({ lean: async () => [{ _id: 'lab-param', scope: 'lab' }] });
    CoaDocument.create = async (payload) => {
      writes.push(payload);
      return { _id: 'coa-id', ...payload };
    };
    CoaAuditLog.create = async () => {};

    const missingActor = await invoke('/', 'post', {
      body: { petitionId: '507f1f77bcf86cd799439031', selectedItemSeqs: [1] },
    });
    assert.equal(missingActor.statusCode, 400);
    assert.equal(writes.length, 0);

    const res = await invoke('/', 'post', {
      body: {
        petitionId: '507f1f77bcf86cd799439031',
        selectedItemSeqs: [1],
        _user: { name: 'Lab User', email: 'lab@example.com', role: 'lab-staff' },
      },
    });
    assert.equal(res.statusCode, 201);
    assert.equal(res.body.sampleSnapshots.length, 1);
    assert.deepEqual(res.body.resultSnapshots, [
      { itemSeq: 1, testItem: '%AI content (W/V)', result: '47.9%', criteria: '48% ± 2.40', method: '-', unit: '' },
    ]);
    assert.deepEqual(res.body.trendSnapshots, [
      { itemSeq: 1, sampleName: 'Sample', commonName: 'Glyphosate 48% SL', aiLabelPercent: 48, aiResultPercent: 47.9, aiResultText: '47.9%' },
    ]);
  } finally {
    CoaDocument.create = originals.create;
    CoaAuditLog.create = originals.auditCreate;
    Petition.findById = originals.petitionFindById;
    LabRequest.find = originals.labRequestFind;
    QCTestResult.find = originals.qcResultFind;
    Parameter.find = originals.parameterFind;
    restoreActor();
  }
});

test('manual route stores typed snapshots, rejects incomplete input, and submit keeps them', async () => {
  const originals = {
    create: CoaDocument.create, findById: CoaDocument.findById, auditCreate: CoaAuditLog.create,
    petitionFindById: Petition.findById, qcResultFind: QCTestResult.find,
  };
  const restoreActor = stubActorLookup({
    user: { name: 'QC Staff', email: 'qc@example.com', role: 'qc-staff', roles: ['qc-staff'], status: 'active' },
  });
  const petitionId = '507f1f77bcf86cd799439031';
  const writes = [];
  let qcReads = 0;
  try {
    Petition.findById = () => ({ lean: async () => ({ _id: petitionId, petitionNo: 'P-1', labApprovedAt: new Date(), items: [{ seq: 1, commonName: 'Wrong Name' }] }) });
    QCTestResult.find = () => { qcReads += 1; return { lean: async () => [] }; };
    CoaDocument.create = async (payload) => { writes.push(payload); return { _id: '507f1f77bcf86cd799439099', ...payload }; };
    CoaAuditLog.create = async () => {};
    const user = { name: 'QC Staff', email: 'qc@example.com', role: 'qc-staff' };
    const sample = { itemSeq: 1, sampleName: 'Trade A', commonName: 'Glyphosate 48% SL', batchNo: 'B-9', productionDate: '2026-09-01' };

    const incomplete = await invoke('/manual', 'post', { body: { petitionId, selectedItemSeqs: [1], sampleSnapshots: [{ ...sample, batchNo: ' ' }], resultSnapshots: [{ itemSeq: 1, testItem: 'pH', result: '7' }], _user: user } });
    assert.equal(incomplete.statusCode, 400);
    const noResult = await invoke('/manual', 'post', { body: { petitionId, selectedItemSeqs: [1], sampleSnapshots: [sample], resultSnapshots: [], _user: user } });
    assert.equal(noResult.statusCode, 400);
    assert.equal(writes.length, 0);

    const res = await invoke('/manual', 'post', { body: {
      petitionId, selectedItemSeqs: [1],
      customerSnapshot: { company: ' ACME ' },
      sampleSnapshots: [sample],
      resultSnapshots: [{ itemSeq: 1, testItem: '%AI content', result: ' 47.9% ', criteria: '48% +/- 2.40' }],
      _user: user,
    } });
    assert.equal(res.statusCode, 201);
    assert.equal(res.body.entryMode, 'manual');
    assert.equal(res.body.status, 'draft');
    assert.equal(res.body.customerSnapshot.company, 'ACME');
    assert.equal(res.body.sampleSnapshots[0].commonName, 'Glyphosate 48% SL');
    assert.equal(res.body.resultSnapshots[0].result, '47.9%');
    assert.equal(res.body.trendSnapshots[0].aiResultPercent, 47.9);
    assert.equal(qcReads, 0);

    const saved = { ...writes[0], _id: '507f1f77bcf86cd799439099', approval: {}, $locals: {}, set(update) { Object.assign(this, update); }, async save() { return this; } };
    CoaDocument.findById = async () => saved;
    const submitted = await invoke('/:id/submit', 'post', { params: { id: '507f1f77bcf86cd799439099' }, body: { _user: user } });
    assert.equal(submitted.statusCode, 200);
    assert.equal(submitted.body.status, 'pendingApproval');
    assert.equal(submitted.body.sampleSnapshots[0].commonName, 'Glyphosate 48% SL');
    assert.equal(qcReads, 0);
  } finally {
    CoaDocument.create = originals.create;
    CoaDocument.findById = originals.findById;
    CoaAuditLog.create = originals.auditCreate;
    Petition.findById = originals.petitionFindById;
    QCTestResult.find = originals.qcResultFind;
    restoreActor();
  }
});

test('source selection survives create, submit and revision without accepting stale physical descriptions', async () => {
  const originals = {
    create: CoaDocument.create, findById: CoaDocument.findById, auditCreate: CoaAuditLog.create,
    petitionFindById: Petition.findById, labRequestFind: LabRequest.find,
    qcResultFind: QCTestResult.find, parameterFind: Parameter.find,
  };
  const restoreActor = stubActorLookup();
  const petitionId = '507f1f77bcf86cd799439031';
  const actor = { email: 'qc@example.com' };
  const values = { 'ลักษณะ': 'ของเหลวใส', 'สี': 'สีส้ม' };
  const parameters = [
    { _id: 'ai', name: '%AI', scope: 'lab', valueFields: [{ label: '%AI', type: 'float', unit: '%' }] },
    { _id: 'physical', name: 'กายภาพ', scope: 'qc', valueFields: [{ label: 'ลักษณะ', type: 'enum' }, { label: 'สี', type: 'text' }] },
  ];
  let document;
  try {
    Petition.findById = () => ({ lean: async () => ({ _id: petitionId, petitionNo: 'P-1', labApprovedAt: new Date(), items: [{ seq: 1, commonName: 'Glyphosate 48% SL' }] }) });
    LabRequest.find = () => ({ lean: async () => [{ sampleSeq: 1 }] });
    Parameter.find = () => ({ lean: async () => parameters });
    QCTestResult.find = () => ({ lean: async () => [
      { itemSeq: 1, parameterId: 'ai', parameterName: '%AI', entries: [{ '%AI': 48.1 }, { '%AI': 48.3 }] },
      { itemSeq: 1, parameterId: 'physical', values },
    ] });
    CoaAuditLog.create = async () => {};
    CoaDocument.create = async (payload) => {
      document = { _id: '507f1f77bcf86cd799439032', ...payload, $locals: {}, save: async () => {} };
      return document;
    };
    CoaDocument.findById = () => ({ then: (resolve) => resolve(document), lean: async () => document });
    const sources = await invoke('/source-data/:petitionId', 'get', { params: { petitionId }, query: { itemSeqs: '1' } });
    assert.equal(sources.statusCode, 200);
    const selectedField = sources.body.results.find((row) => row.kind === 'result' && row.testItem === 'กายภาพ - สี');
    assert.equal(sources.body.sampleSnapshots[0].commonName, 'Glyphosate 48% SL');
    const genericSelections = [{ itemSeq: 1, resultKeys: [selectedField.key] }];
    const genericCreated = await invoke('/', 'post', {
      body: { petitionId, selectedItemSeqs: [1], formSelections: genericSelections, _user: actor },
    });
    assert.equal(genericCreated.statusCode, 201);
    assert.equal(genericCreated.body.status, 'draft');
    assert.deepEqual(genericCreated.body.formSelections, genericSelections);
    assert.deepEqual(genericCreated.body.resultSnapshots, [{ itemSeq: 1, testItem: 'กายภาพ - สี', result: 'สีส้ม', criteria: '', unit: '' }]);
    const genericSubmitted = await invoke('/:id/submit', 'post', { params: { id: document._id }, body: { _user: actor } });
    assert.equal(genericSubmitted.statusCode, 200);
    assert.deepEqual(document.resultSnapshots, genericCreated.body.resultSnapshots);
    document.status = 'approved';
    const genericRevised = await invoke('/:id/revise', 'post', { params: { id: document._id }, body: { _user: actor } });
    assert.equal(genericRevised.statusCode, 201);
    assert.deepEqual(document.formSelections, genericSelections);
    const invalidSelection = await invoke('/', 'post', {
      body: { petitionId, selectedItemSeqs: [1], formSelections: [{ itemSeq: 1, resultKeys: ['missing'] }], _user: actor },
    });
    assert.equal(invalidSelection.statusCode, 400);
    const formSelections = [{
      itemSeq: 1, aiKey: sources.body.results.find((row) => row.result === '48.3%').key,
      appearanceKey: sources.body.results.find((row) => row.kind === 'appearance').key,
      appearanceSource: 'ของเหลวใส สีส้ม', appearanceSpecification: 'Clear orange liquid',
      appearanceResult: 'Conform', densityKey: '',
    }];
    const created = await invoke('/', 'post', { body: { petitionId, selectedItemSeqs: [1], formSelections, _user: actor } });
    assert.equal(created.statusCode, 201);
    assert.deepEqual(created.body.formSelections, formSelections);
    const selectedResults = structuredClone(created.body.resultSnapshots);
    const submitted = await invoke('/:id/submit', 'post', { params: { id: document._id }, body: { _user: actor } });
    assert.equal(submitted.statusCode, 200);
    assert.equal(document.status, 'pendingApproval');
    assert.deepEqual(document.resultSnapshots, selectedResults);
    document.status = 'approved';
    const revised = await invoke('/:id/revise', 'post', { params: { id: document._id }, body: { _user: actor } });
    assert.equal(revised.statusCode, 201);
    assert.deepEqual(document.formSelections, formSelections);
    values['สี'] = 'สีดำ';
    const stale = await invoke('/:id/submit', 'post', { params: { id: document._id }, body: { _user: actor } });
    assert.equal(stale.statusCode, 400);
    assert.match(stale.body.error, /ผลกายภาพเปลี่ยน/);
    assert.equal(document.status, 'revisionDraft');
    const invalidSample = await invoke('/source-data/:petitionId', 'get', { params: { petitionId }, query: { itemSeqs: '99' } });
    assert.equal(invalidSample.statusCode, 400);
    Petition.findById = () => ({ lean: async () => ({ _id: petitionId, items: [{ seq: 1 }] }) });
    const notApproved = await invoke('/source-data/:petitionId', 'get', { params: { petitionId }, query: { itemSeqs: '1' } });
    assert.equal(notApproved.statusCode, 400);
  } finally {
    CoaDocument.create = originals.create;
    CoaDocument.findById = originals.findById;
    CoaAuditLog.create = originals.auditCreate;
    Petition.findById = originals.petitionFindById;
    LabRequest.find = originals.labRequestFind;
    QCTestResult.find = originals.qcResultFind;
    Parameter.find = originals.parameterFind;
    restoreActor();
  }
});

test('revision approval saves, supersedes, and audits in one transaction session', async () => {
  const originals = {
    findById: CoaDocument.findById,
    startSession: CoaDocument.startSession,
    updateOne: CoaDocument.updateOne,
    auditCreate: CoaAuditLog.create,
    petitionFindById: Petition.findById,
    labRequestFind: LabRequest.find,
    qcResultFind: QCTestResult.find,
    parameterFind: Parameter.find,
  };
  const restoreActor = stubActorLookup();
  const revisionId = '507f1f77bcf86cd799439011';
  const sourceId = '507f1f77bcf86cd799439012';
  const session = {
    withTransaction: async (callback) => callback(),
    endSession: async () => {},
  };
  const saveOptions = [];
  const updates = [];
  const audits = [];
  const revision = {
    _id: revisionId,
    status: 'pendingRevisionApproval',
    coaNo: '00012026',
    petitionId: 'petition-id',
    petitionNoSnapshot: 'P-1',
    selectedItemSeqs: [1],
    sourceCoaId: sourceId,
    approval: {},
    $locals: {},
    $session: () => {},
    save: async (options) => saveOptions.push(options),
  };
  try {
    CoaDocument.findById = (id) => {
      if (String(id) === revisionId) return Promise.resolve(revision);
      return {
        session: (receivedSession) => {
          assert.equal(receivedSession, session);
          return {
            select: () => ({
              lean: async () => ({
                _id: sourceId,
                status: 'approved',
                coaNo: '00012026',
                petitionId: 'petition-id',
                petitionNoSnapshot: 'P-1',
              }),
            }),
          };
        },
      };
    };
    CoaDocument.startSession = async () => session;
    CoaDocument.updateOne = async (filter, update, options) => {
      updates.push({ filter, update, options });
      return { acknowledged: true, matchedCount: 1, modifiedCount: 1 };
    };
    CoaAuditLog.create = async (...args) => audits.push(args);
    Petition.findById = () => ({ lean: async () => ({ petitionNo: 'P-1', labApprovedAt: new Date(), items: [{ seq: 1, sampleName: 'Sample' }] }) });
    LabRequest.find = () => ({ lean: async () => [{ petitionId: 'petition-id', sampleSeq: 1 }] });
    QCTestResult.find = () => ({ lean: async () => [] });
    Parameter.find = () => ({ lean: async () => [] });

    const res = await invoke('/:id/approve', 'post', {
      params: { id: revisionId },
      body: { _user: { name: 'QC Head', email: 'qc@example.com', role: 'qc_head' } },
    });

    assert.equal(res.statusCode, 200);
    assert.deepEqual(saveOptions, [{ session }]);
    assert.deepEqual(updates[0].update.$set.updatedBy, {
      name: 'QC Head',
      email: 'qc@example.com',
      role: 'qc-head',
      activeRole: 'qc-head',
      roles: ['qc-head'],
      permissions: [],
      position: 'QC Head',
    });
    assert.deepEqual(updates[0].options.session, session);
    assert.deepEqual(audits.map((args) => args[0].event).sort(), ['revisionApproved', 'superseded']);
    assert.ok(audits.every((args) => args[1]?.session === session));
  } finally {
    CoaDocument.findById = originals.findById;
    CoaDocument.startSession = originals.startSession;
    CoaDocument.updateOne = originals.updateOne;
    CoaAuditLog.create = originals.auditCreate;
    Petition.findById = originals.petitionFindById;
    LabRequest.find = originals.labRequestFind;
    QCTestResult.find = originals.qcResultFind;
    Parameter.find = originals.parameterFind;
    restoreActor();
  }
});

test('revision approval aborts without activating the revision when supersession fails', async () => {
  const originals = {
    findById: CoaDocument.findById,
    startSession: CoaDocument.startSession,
    updateOne: CoaDocument.updateOne,
    auditCreate: CoaAuditLog.create,
    petitionFindById: Petition.findById,
    labRequestFind: LabRequest.find,
    qcResultFind: QCTestResult.find,
    parameterFind: Parameter.find,
  };
  const restoreActor = stubActorLookup();
  const revisionId = '507f1f77bcf86cd799439021';
  const sourceId = '507f1f77bcf86cd799439022';
  const persistedRevision = { status: 'pendingRevisionApproval' };
  const persistedSource = { status: 'approved' };
  const pendingWrites = [];
  const session = {
    aborted: false,
    withTransaction: async (callback) => {
      try {
        await callback();
        pendingWrites.forEach((write) => write());
      } catch (error) {
        session.aborted = true;
        throw error;
      }
    },
    endSession: async () => {},
  };
  const revision = {
    _id: revisionId,
    status: 'pendingRevisionApproval',
    coaNo: '00012026',
    petitionId: 'petition-id',
    petitionNoSnapshot: 'P-1',
    selectedItemSeqs: [1],
    sourceCoaId: sourceId,
    approval: {},
    $locals: {},
    $session: () => {},
    save: async (options) => {
      if (options?.session !== session) throw new Error('revision save must use the transaction session');
      pendingWrites.push(() => { persistedRevision.status = revision.status; });
    },
  };
  try {
    CoaDocument.findById = (id) => {
      if (String(id) === revisionId) return Promise.resolve(revision);
      return {
        session: () => ({
          select: () => ({
            lean: async () => ({
              _id: sourceId,
              status: persistedSource.status,
              coaNo: '00012026',
              petitionId: 'petition-id',
              petitionNoSnapshot: 'P-1',
            }),
          }),
        }),
      };
    };
    CoaDocument.startSession = async () => session;
    CoaDocument.updateOne = async () => {
      throw new Error('source supersession failed');
    };
    CoaAuditLog.create = async () => {};
    Petition.findById = () => ({ lean: async () => ({ petitionNo: 'P-1', labApprovedAt: new Date(), items: [{ seq: 1, sampleName: 'Sample' }] }) });
    LabRequest.find = () => ({ lean: async () => [{ petitionId: 'petition-id', sampleSeq: 1 }] });
    QCTestResult.find = () => ({ lean: async () => [] });
    Parameter.find = () => ({ lean: async () => [] });

    const res = await invoke('/:id/approve', 'post', {
      params: { id: revisionId },
      body: { _user: { name: 'QC Head', email: 'qc@example.com', role: 'qc_head' } },
    });

    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /source supersession failed/);
    assert.equal(session.aborted, true);
    assert.equal(persistedRevision.status, 'pendingRevisionApproval');
    assert.equal(persistedSource.status, 'approved');
  } finally {
    CoaDocument.findById = originals.findById;
    CoaDocument.startSession = originals.startSession;
    CoaDocument.updateOne = originals.updateOne;
    CoaAuditLog.create = originals.auditCreate;
    Petition.findById = originals.petitionFindById;
    LabRequest.find = originals.labRequestFind;
    QCTestResult.find = originals.qcResultFind;
    Parameter.find = originals.parameterFind;
    restoreActor();
  }
});

test('ERP autofill leaves production date blank without Lot Description', async () => {
  const originals = {
    fetch: global.fetch,
    petitionFind: Petition.find,
    labRequestFind: LabRequest.find,
    coaFind: CoaDocument.find,
    legacyFind: LegacyLabResult.find,
    qcFind: QCTestResult.find,
    densityFind: ResultDensity.find,
  };
  const externalRow = {
    SaleOrderNo: 'SO-AUTO-1', Line: 10000, ItemNo: 'F-TEST-1X20', TradeName: 'Test Trade',
    CommonName: 'GLYPHOSATE 48% W/V SL', CustomerName: 'Customer', Remark: '', remark: 'ส่งของพร้อมเอกสาร COA',
    PackingSize: '20*1 L', Zone: 'QC', ShipmentDate: '2026-10-08T00:00:00.000Z',
  };
  const petition = {
    _id: 'petition-auto-1', petitionNo: 'P-AUTO-1', updatedAt: '2026-10-07T00:00:00.000Z',
    labApprovedAt: '2026-10-07T00:00:00.000Z',
    items: [{ seq: 1, sampleName: 'Different Trade', commonName: 'GLYPHOSATE 48% W/V SL', batchNo: 'FG260902-007' }],
  };
  try {
    global.fetch = async (url) => {
      if (String(url).includes('/API/COA')) return { ok: true, text: async () => JSON.stringify([externalRow]) };
      if (String(url).includes('stock-all-item')) return { ok: true, json: async () => [{ item_no: 'F-TEST-1X20', lot_no: '26S-ACT50-095-171069', stock_qty: 10 }] };
      return { ok: true, json: async () => [{ item_no: 'F-TEST-1X20', prod_order_no: 'MF26090201', create_date: '2026-09-02T00:00:00.000Z' }] };
    };
    Petition.find = () => ({ sort: () => ({ limit: () => ({ lean: async () => [petition] }) }) });
    LabRequest.find = () => ({ lean: async () => [] });
    CoaDocument.find = () => sortedLimitedLean([]);
    LegacyLabResult.find = () => ({ lean: async () => [] });
    QCTestResult.find = () => ({ sort: () => ({ lean: async () => [
      { parameterName: 'กายภาพ', values: { 'ลักษณะ': 'ของเหลวใส', 'สี': 'ขาว' }, updatedAt: '2026-10-07T00:00:00.000Z' },
      { petitionId: 'petition-auto-1', itemSeq: 1, parameterName: '%AI', values: { '%AI::glyphosate': '48.35' } },
      { petitionId: 'petition-auto-1', itemSeq: 1, parameterName: 'ค่า ถพ.', entries: [{ 'ค่าถพ.::glyphosate': '1.159' }] },
    ] }) });
    ResultDensity.find = () => ({ sort: () => ({ limit: () => ({ lean: async () => [
      { 'Sample name': '26S-ACT50-095 TOP', 'Density [g/cm³]': '1.1574', 'Measurement status': 'valid', 'Date & time': '10/7/2026 9:00 AM' },
      { 'Sample name': '26S-ACT50-095 bottom', 'Density [g/cm³]': '1.1586', 'Measurement status': 'valid', 'Date & time': '10/7/2026 9:05 AM' },
    ] }) }) });

    const res = await invoke('/erp-autofill/:externalRequestId', 'get', { params: { externalRequestId: 'external-coa-request-SO-AUTO-1-10000' } });

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.sample.batchNo, '');
    assert.equal(res.body.sample.lotNo, '');
    assert.equal(res.body.sample.productionDate, '');
    assert.equal(res.body.match, null);
    assert.equal(res.body.results.find((row) => row.testItem === '%AI content'), undefined);
    assert.equal(res.body.results.find((row) => /Density/.test(row.testItem)), undefined);
    assert.equal(res.body.results.find((row) => row.testItem === 'Appearance'), undefined);
  } finally {
    global.fetch = originals.fetch;
    Petition.find = originals.petitionFind;
    LabRequest.find = originals.labRequestFind;
    CoaDocument.find = originals.coaFind;
    LegacyLabResult.find = originals.legacyFind;
    QCTestResult.find = originals.qcFind;
    ResultDensity.find = originals.densityFind;
  }
});

test('ERP autofill prefers averaged exact LIS results over a previous legacy batch', async () => {
  const originals = {
    fetch: global.fetch,
    petitionFind: Petition.find,
    labRequestFind: LabRequest.find,
    coaFind: CoaDocument.find,
    legacyFind: LegacyLabResult.find,
    qcFind: QCTestResult.find,
    densityFind: ResultDensity.find,
  };
  const commonName = 'GLYPHOSATE 48% W/V SL';
  const batchNo = '143';
  const externalRow = {
    SaleOrderNo: 'SO-AI-AVERAGE', Line: 10000, ItemNo: 'F-TEST-1X20', TradeName: 'Test Trade',
    CommonName: commonName, CustomerName: 'Customer', PackingSize: '20*1 L',
    ShipmentDate: '2026-10-15T00:00:00.000Z', remark: 'COA',
  };
  const petitions = [
    {
      _id: 'petition-rnd-newer', petitionNo: 'P-RND-NEWER', updatedAt: '2026-10-12T00:00:00.000Z',
      labApprovedAt: '2026-10-12T00:00:00.000Z', submittedBy: { department: 'R&D' },
      items: [
        { seq: 1, itemNo: 'F-TEST-1X20', sampleName: 'Test Trade', commonName, batchNo },
        { seq: 2, itemNo: 'F-TEST-1X20', sampleName: 'Test Trade', commonName, batchNo: 'B-OLDER' },
      ],
    },
    {
      _id: 'petition-qc-latest', petitionNo: 'P-QC-LATEST', updatedAt: '2026-10-10T00:00:00.000Z',
      approvedAt: '2026-10-10T00:00:00.000Z', submittedBy: { department: 'QC' },
      items: [
        { seq: 3, itemNo: 'F-TEST-1X20', sampleName: 'Test Trade', commonName, batchNo },
        { seq: 4, itemNo: 'F-TEST-1X20', sampleName: 'Test Trade duplicate', commonName, batchNo },
      ],
    },
  ];
  try {
    global.fetch = async (url) => {
      if (String(url).includes('/API/COA')) return { ok: true, text: async () => JSON.stringify([externalRow]) };
      if (String(url).includes('stock-all-item')) {
        return { ok: true, json: async () => [{ item_no: 'F-TEST-1X20', lot_no: batchNo, stock_qty: 10 }] };
      }
      return { ok: true, json: async () => [] };
    };
    Petition.find = () => ({ sort: () => ({ limit: () => ({ lean: async () => petitions }) }) });
    LabRequest.find = () => ({ lean: async () => [] });
    CoaDocument.find = () => sortedLimitedLean([]);
    LegacyLabResult.find = () => ({ lean: async () => [{
      _id: 'legacy-previous', sample_name: commonName, batch_no: '142',
      production_date: '11/10/2569', test_date: '11/10/2569',
      tests: [{ test_name: 'Glyphosate', result: '47.90 %W/V', criteria: '45.60-50.40' }],
    }] });
    QCTestResult.find = (query) => {
      if (typeof query.itemSeq === 'number') {
        return { sort: () => ({ lean: async () => [
          { parameterName: '%AI', values: { '%AI::glyphosate': '99.99' }, updatedAt: '2026-10-12T00:00:00.000Z' },
        ] }) };
      }
      assert.deepEqual(query.petitionId.$in, ['petition-rnd-newer', 'petition-qc-latest']);
      assert.deepEqual(query.itemSeq.$in, [1, 3, 4]);
      return { sort: () => ({ lean: async () => [
        { petitionId: 'petition-rnd-newer', itemSeq: 1, parameterName: '%AI', values: { '%AI::glyphosate': '24.28' }, updatedAt: '2026-10-12T01:00:00.000Z' },
        { petitionId: 'petition-qc-latest', itemSeq: 3, parameterName: '%AI', values: { '%AI::glyphosate': '24.33' }, updatedAt: '2026-10-12T02:00:00.000Z' },
        { petitionId: 'petition-qc-latest', itemSeq: 4, parameterName: '%AI', values: { '%AI::glyphosate': '99.99' }, enteredBy: { name: 'วธาธร สอนซี' }, updatedAt: '2026-10-12T03:00:00.000Z' },
      ] }) };
    };
    ResultDensity.find = () => ({ sort: () => ({ limit: () => ({ lean: async () => [] }) }) });

    const res = await invoke('/erp-autofill/:externalRequestId', 'get', {
      params: { externalRequestId: 'external-coa-request-SO-AI-AVERAGE-10000' },
    });

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.results.find((row) => row.testItem === '%AI content').result, '24.305%');
    assert.equal(res.body.results.find((row) => row.testItem === 'Date of analysis').result, '2026-10-12');
    assert.equal(res.body.sample.analysisBatchNo, undefined);
  } finally {
    global.fetch = originals.fetch;
    Petition.find = originals.petitionFind;
    LabRequest.find = originals.labRequestFind;
    CoaDocument.find = originals.coaFind;
    LegacyLabResult.find = originals.legacyFind;
    QCTestResult.find = originals.qcFind;
    ResultDensity.find = originals.densityFind;
  }
});

test('ERP autofill averages duplicate legacy Lab results and excludes the named submitter', async () => {
  const originals = {
    fetch: global.fetch,
    petitionFind: Petition.find,
    labRequestFind: LabRequest.find,
    coaFind: CoaDocument.find,
    legacyFind: LegacyLabResult.find,
    qcFind: QCTestResult.find,
    densityFind: ResultDensity.find,
  };
  const commonName = 'OMETHOATE 50% W/V SL';
  const externalRow = {
    SaleOrderNo: 'SO-AI-HISTORY', Line: 10000, ItemNo: 'F-OMT50-1X12', TradeName: 'ช้างโอเมท',
    CommonName: commonName, CustomerName: 'Customer', ShipmentDate: '2026-10-15T00:00:00.000Z', remark: 'COA',
  };
  const legacyRows = [
    {
      _id: 'legacy-omt-526-a', customer_name: 'Production A', sample_name: 'Omethoate 50% SL',
      batch_no: '26S-OMT50-526', production_date: '17/09/2569', test_date: '17/09/2569',
      tests: [{ test_name: 'Omethoate', result: '51.20 %W/V', criteria: '47.50-52.50', method: 'CIPAC E' }],
    },
    {
      _id: 'legacy-omt-526-b', customer_name: 'Production B', sample_name: 'Omethoate 50% SL',
      batch_no: '26S-OMT50-526', production_date: '17/09/2569', test_date: '18/09/2569',
      tests: [{ test_name: 'Omethoate', result: '51.40 %W/V', criteria: '47.50-52.50', method: 'CIPAC E' }],
    },
    {
      _id: 'legacy-omt-526-excluded', customer_name: '\u0e27\u0e18\u0e32\u0e18\u0e23 \u0e2a\u0e2d\u0e19\u0e0b\u0e35', sample_name: 'Omethoate 50% SL',
      batch_no: '26S-OMT50-526', production_date: '17/09/2569', test_date: '19/09/2569',
      tests: [{ test_name: 'Omethoate', result: '0.0045 %W/V', criteria: '47.50-52.50', method: 'CIPAC E' }],
    },
  ];
  try {
    global.fetch = async (url) => {
      if (String(url).includes('/API/COA')) return { ok: true, text: async () => JSON.stringify([externalRow]) };
      if (String(url).includes('stock-all-item')) {
        return { ok: true, json: async () => [{ item_no: 'F-OMT50-1X12', lot_no: '26S-OMT50-526-170969', stock_qty: 10 }] };
      }
      return { ok: true, json: async () => [] };
    };
    Petition.find = () => sortedLimitedLean([]);
    LabRequest.find = () => ({ lean: async () => [] });
    CoaDocument.find = () => sortedLimitedLean([]);
    LegacyLabResult.find = () => ({ lean: async () => legacyRows });
    QCTestResult.find = () => ({ sort: () => ({ lean: async () => [] }) });
    ResultDensity.find = () => ({ sort: () => ({ limit: () => ({ lean: async () => [] }) }) });

    const res = await invoke('/erp-autofill/:externalRequestId', 'get', {
      params: { externalRequestId: 'external-coa-request-SO-AI-HISTORY-10000' },
    });

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.results.find((row) => row.testItem === '%AI content').result, '51.30 %W/V');
    assert.equal(res.body.results.find((row) => row.testItem === 'Date of analysis').result, '2026-09-18');
    assert.equal(res.body.dataSources.lab, true);
    assert.equal(res.body.dataSources.legacyLab, true);
  } finally {
    global.fetch = originals.fetch;
    Petition.find = originals.petitionFind;
    LabRequest.find = originals.labRequestFind;
    CoaDocument.find = originals.coaFind;
    LegacyLabResult.find = originals.legacyFind;
    QCTestResult.find = originals.qcFind;
    ResultDensity.find = originals.densityFind;
  }
});

test('ERP autofill ignores LIS label date when Lot Description is absent', async () => {
  const originals = {
    fetch: global.fetch,
    petitionFind: Petition.find,
    labRequestFind: LabRequest.find,
    coaFind: CoaDocument.find,
    legacyFind: LegacyLabResult.find,
    qcFind: QCTestResult.find,
    densityFind: ResultDensity.find,
  };
  const externalRow = {
    SaleOrderNo: 'SO-PETITION-1', Line: 10000, ItemNo: 'ITEM-A', TradeName: 'Trade A',
    CommonName: 'COMMON A', ShipmentDate: '2026-09-20T00:00:00.000Z', remark: 'COA',
  };
  const petition = {
    _id: 'petition-request-1', petitionNo: 'P-REQUEST-1', updatedAt: '2026-09-13T00:00:00.000Z',
    items: [{
      seq: 1, itemNo: 'ITEM-A', sampleName: 'Trade A', commonName: 'COMMON A',
      batchNo: 'B-CUSTOMER', lotNo: 'FG260912-001', productionDate: '2026-06-16',
    }],
  };
  try {
    global.fetch = async (url) => {
      if (String(url).includes('/API/COA')) return { ok: true, text: async () => JSON.stringify([externalRow]) };
      if (String(url).includes('stock-all-item')) {
        return { ok: true, json: async () => [{ item_no: 'ITEM-A', lot_no: 'FG260915-004', stock_qty: 10 }] };
      }
      return { ok: true, json: async () => [] };
    };
    Petition.find = () => ({ sort: () => ({ limit: () => ({ lean: async () => [petition] }) }) });
    LabRequest.find = () => ({ lean: async () => [] });
    CoaDocument.find = () => sortedLimitedLean([]);
    LegacyLabResult.find = () => ({ lean: async () => [] });
    QCTestResult.find = () => ({ sort: () => ({ lean: async () => [] }) });
    ResultDensity.find = () => ({ sort: () => ({ limit: () => ({ lean: async () => [] }) }) });

    const res = await invoke('/erp-autofill/:externalRequestId', 'get', {
      params: { externalRequestId: 'external-coa-request-SO-PETITION-1-10000' },
    });

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.sample.batchNo, '');
    assert.equal(res.body.sample.lotNo, '');
    assert.equal(res.body.sample.productionDate, '');
  } finally {
    global.fetch = originals.fetch;
    Petition.find = originals.petitionFind;
    LabRequest.find = originals.labRequestFind;
    CoaDocument.find = originals.coaFind;
    LegacyLabResult.find = originals.legacyFind;
    QCTestResult.find = originals.qcFind;
    ResultDensity.find = originals.densityFind;
  }
});

test('ERP autofill ignores label withdrawal and closed MF dates without Lot Description', async () => {
  const originals = {
    fetch: global.fetch,
    petitionFind: Petition.find,
    labRequestFind: LabRequest.find,
    coaFind: CoaDocument.find,
    legacyFind: LegacyLabResult.find,
    qcFind: QCTestResult.find,
    densityFind: ResultDensity.find,
  };
  const externalRow = {
    SaleOrderNo: 'SO-MF-DATE-1', Line: 10000, ItemNo: 'ITEM-A', TradeName: 'Trade A',
    CommonName: 'COMMON A', ShipmentDate: '2026-09-20T00:00:00.000Z', remark: 'COA',
  };
  const petition = {
    _id: 'petition-mf-date-1', petitionNo: 'P-MF-DATE-1', updatedAt: '2026-09-13T00:00:00.000Z',
    items: [{
      seq: 1, itemNo: 'ITEM-A', sampleName: 'Trade A', commonName: 'COMMON A',
      batchNo: 'B-CUSTOMER', lotNo: 'LOT-CUSTOMER', productionDate: '2026-06-16',
    }],
  };
  try {
    global.fetch = async (url) => {
      if (String(url).includes('/API/COA')) return { ok: true, text: async () => JSON.stringify([externalRow]) };
      if (String(url).includes('stock-all-item')) return { ok: true, json: async () => [] };
      if (String(url).includes('item-MF-CLOSE')) {
        return { ok: true, json: async () => [
          { item_no: 'ITEM-A', prod_order_no: 'MF26090010', create_date: '2026-09-10T00:00:00.000Z' },
          { item_no: 'ITEM-A', prod_order_no: 'MF26090018', create_date: '2026-09-18T00:00:00.000Z' },
        ] };
      }
      return { ok: true, json: async () => [
        { item_no: 'ITEM-A', prod_order_no: 'MF26090021', create_date: '2026-09-21T00:00:00.000Z' },
      ] };
    };
    Petition.find = () => ({ sort: () => ({ limit: () => ({ lean: async () => [petition] }) }) });
    LabRequest.find = () => ({ lean: async () => [] });
    CoaDocument.find = () => sortedLimitedLean([]);
    LegacyLabResult.find = () => ({ lean: async () => [] });
    QCTestResult.find = () => ({ sort: () => ({ lean: async () => [] }) });
    ResultDensity.find = () => ({ sort: () => ({ limit: () => ({ lean: async () => [] }) }) });

    const res = await invoke('/erp-autofill/:externalRequestId', 'get', {
      params: { externalRequestId: 'external-coa-request-SO-MF-DATE-1-10000' },
    });

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.sample.batchNo, 'B-CUSTOMER');
    assert.equal(res.body.sample.lotNo, 'LOT-CUSTOMER');
    assert.equal(res.body.sample.productionDate, '');
    assert.equal(res.body.dataSources.mf, true);
  } finally {
    global.fetch = originals.fetch;
    Petition.find = originals.petitionFind;
    LabRequest.find = originals.labRequestFind;
    CoaDocument.find = originals.coaFind;
    LegacyLabResult.find = originals.legacyFind;
    QCTestResult.find = originals.qcFind;
    ResultDensity.find = originals.densityFind;
  }
});

test('ERP autofill resolves the production batch but not a date without Lot Description', async () => {
  const originals = {
    fetch: global.fetch,
    petitionFind: Petition.find,
    labRequestFind: LabRequest.find,
    coaFind: CoaDocument.find,
    legacyFind: LegacyLabResult.find,
    qcFind: QCTestResult.find,
    densityFind: ResultDensity.find,
  };
  const externalRow = {
    SaleOrderNo: 'SO-OMT50-1', Line: 10000, ItemNo: 'F-OMT50-1X20', TradeName: 'Omethoate 50',
    CommonName: 'OMETHOATE 50% W/V SL', CustomerName: 'Customer',
    ShipmentDate: '2026-09-17T00:00:00.000Z', remark: 'COA',
  };
  const legacyRow = {
    _id: 'legacy-omt50-256', sample_name: 'Omethoate 50% SL', batch_no: '26S-OMT50-256',
    production_date: '09/05/2569', test_date: '09/05/2569', tests: [],
  };
  try {
    global.fetch = async (url) => {
      if (String(url).includes('/API/COA')) return { ok: true, text: async () => JSON.stringify([externalRow]) };
      if (String(url).includes('stock-all-item')) {
        return { ok: true, json: async () => [{ item_no: 'F-OMT50-1X20', lot_no: 'FG260917-001', stock_qty: 10 }] };
      }
      return { ok: true, json: async () => [] };
    };
    Petition.find = () => sortedLimitedLean([]);
    LabRequest.find = () => ({ lean: async () => [] });
    CoaDocument.find = () => sortedLimitedLean([]);
    LegacyLabResult.find = () => ({ lean: async () => [legacyRow] });
    QCTestResult.find = () => ({ sort: () => ({ lean: async () => [] }) });
    ResultDensity.find = () => ({ sort: () => ({ limit: () => ({ lean: async () => [
      { 'Sample name': '26S-OMT50-256', 'Date & time': '5/9/2026 1:33 PM' },
      { 'Sample name': '26S-OMT50-524', 'Date & time': '9/17/2026 1:29 PM' },
      { 'Sample name': '26S-OMT50-526', 'Date & time': '9/17/2026 1:31 PM' },
      { 'Sample name': '26S-OMT50-531', 'Date & time': '9/18/2026 1:39 PM' },
    ] }) }) });

    const res = await invoke('/erp-autofill/:externalRequestId', 'get', {
      params: { externalRequestId: 'external-coa-request-SO-OMT50-1-10000' },
    });

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.sample.batchNo, '');
    assert.equal(res.body.sample.lotNo, '');
    assert.equal(res.body.sample.productionDate, '');
    assert.equal(res.body.legacyMatch, null);
    assert.match(res.body.warnings.join(' '), /Density/);
  } finally {
    global.fetch = originals.fetch;
    Petition.find = originals.petitionFind;
    LabRequest.find = originals.labRequestFind;
    CoaDocument.find = originals.coaFind;
    LegacyLabResult.find = originals.legacyFind;
    QCTestResult.find = originals.qcFind;
    ResultDensity.find = originals.densityFind;
  }
});

test('ERP autofill ignores ERP date without Lot Description while using legacy results', async () => {
  const originals = {
    fetch: global.fetch,
    petitionFind: Petition.find,
    labRequestFind: LabRequest.find,
    coaFind: CoaDocument.find,
    legacyFind: LegacyLabResult.find,
    qcFind: QCTestResult.find,
    densityFind: ResultDensity.find,
  };
  const externalRow = {
    SaleOrderNo: 'SO-LEGACY-1', Line: 10000, ItemNo: 'F-EMB2-500X24', TradeName: 'Legacy Trade',
    CommonName: 'EMAMECTIN BENZOATE 2.0% W/V ME', CustomerName: 'Customer',
    PackingSize: '24*500 cc', ShipmentDate: '2026-10-15T00:00:00.000Z', remark: 'COA',
  };
  const legacyRows = [
    {
      _id: 'legacy-emamectin-1', customer_name: 'Production A',
      sample_name: 'Emamectin bensoate 2 % ME', batch_no: '20260430 P1',
      production_date: '18/06/2569', test_date: '30/08/2569', sample_condition: 'Clear yellow liquid',
      tests: [
        { test_name: 'Emamectin bensoate', result: '2.09 % W/V', criteria: '1.70-2.30', method: 'CIPAC 1C' },
        { test_name: 'Density', result: '0.944 g/cm3', method: 'DMA 501' },
      ],
    },
    {
      _id: 'legacy-emamectin-2', customer_name: 'Production B',
      sample_name: 'Emamectin bensoate 2 % ME', batch_no: '20260430 P2',
      production_date: '18/06/2569', test_date: '31/08/2569', sample_condition: 'Clear yellow liquid',
      tests: [
        { test_name: 'Emamectin bensoate', result: '2.09 % W/V', criteria: '1.70-2.30', method: 'CIPAC 1C' },
        { test_name: 'Density', result: '0.948 g/cm3', method: 'DMA 501' },
      ],
    },
    {
      _id: 'legacy-emamectin-excluded', customer_name: '\u0e27\u0e18\u0e32\u0e18\u0e23 \u0e2a\u0e2d\u0e19\u0e0b\u0e35',
      sample_name: 'Emamectin bensoate 2 % ME', batch_no: '20260430 P3',
      production_date: '18/06/2569', test_date: '01/09/2569', sample_condition: 'Clear yellow liquid',
      tests: [
        { test_name: 'Emamectin bensoate', result: '9.99 % W/V', criteria: '1.70-2.30', method: 'CIPAC 1C' },
        { test_name: 'Density', result: '9.999 g/cm3', method: 'DMA 501' },
      ],
    },
  ];
  try {
    global.fetch = async (url) => {
      if (String(url).includes('/API/COA')) return { ok: true, text: async () => JSON.stringify([externalRow]) };
      if (String(url).includes('stock-all-item')) {
        return { ok: true, json: async () => [{ item_no: 'F-EMB2-500X24', lot_no: 'FG260404-002', stock_qty: 10 }] };
      }
      return { ok: true, json: async () => [] };
    };
    Petition.find = () => sortedLimitedLean([]);
    LabRequest.find = () => ({ lean: async () => [] });
    CoaDocument.find = () => sortedLimitedLean([]);
    LegacyLabResult.find = () => ({ lean: async () => legacyRows });
    QCTestResult.find = () => ({ sort: () => ({ lean: async () => [] }) });
    ResultDensity.find = () => ({ sort: () => ({ limit: () => ({ lean: async () => [] }) }) });

    const res = await invoke('/erp-autofill/:externalRequestId', 'get', {
      params: { externalRequestId: 'external-coa-request-SO-LEGACY-1-10000' },
    });

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.sample.batchNo, '20260430');
    assert.equal(res.body.sample.lotNo, 'FG260404-002');
    assert.equal(res.body.sample.productionDate, '');
    assert.equal(res.body.results.find((row) => row.testItem === 'Appearance').result, 'Conform');
    assert.equal(res.body.results.find((row) => row.testItem === '%AI content').result, '2.09 % W/V');
    assert.equal(res.body.results.find((row) => /Density/.test(row.testItem)).result, '0.946');
    assert.equal(res.body.results.find((row) => row.testItem === 'Date of analysis').result, '2026-08-31');
    assert.equal(res.body.legacyMatch.matchKind, 'productHistory');
    assert.equal(res.body.dataSources.legacyLab, true);
    assert.equal(res.body.form.needsDensity, true);
  } finally {
    global.fetch = originals.fetch;
    Petition.find = originals.petitionFind;
    LabRequest.find = originals.labRequestFind;
    CoaDocument.find = originals.coaFind;
    LegacyLabResult.find = originals.legacyFind;
    QCTestResult.find = originals.qcFind;
    ResultDensity.find = originals.densityFind;
  }
});

test('real-time Lab AI lookup averages duplicate results from the exact batch', async () => {
  const originals = {
    petitionFind: Petition.find,
    legacyFind: LegacyLabResult.find,
    qcFind: QCTestResult.find,
  };
  const commonName = 'GLYPHOSATE 48% W/V SL';
  const batchNo = '2026031601';
  const petitions = [
    {
      _id: 'petition-rnd-newer', petitionNo: 'P-RND-NEWER', labApprovedAt: '2026-10-12T00:00:00.000Z',
      submittedBy: { department: 'R&D' },
      items: [
        { seq: 1, sampleName: 'Product A', commonName, batchNo },
        { seq: 6, sampleName: 'Product A', commonName, batchNo },
      ],
    },
    {
      _id: 'petition-after-drying', petitionNo: 'P-AFTER-DRYING', labApprovedAt: '2026-10-13T00:00:00.000Z',
      submittedBy: { department: 'QC' },
      items: [{ seq: 2, sampleName: 'ยาหลังอบ', commonName, batchNo }],
    },
    {
      _id: 'petition-qc-latest', petitionNo: 'P-QC-LATEST', approvedAt: '2026-10-10T00:00:00.000Z',
      submittedBy: { department: 'ควบคุมคุณภาพ' },
      items: [
        { seq: 3, sampleName: 'Product A', commonName, batchNo },
        { seq: 4, sampleName: 'Product A duplicate', commonName, batchNo },
      ],
    },
    {
      _id: 'petition-warehouse-older', petitionNo: 'P-WAREHOUSE-OLDER', labApprovedAt: '2026-10-09T00:00:00.000Z',
      submittedBy: { department: 'Warehouse Product' },
      items: [{ seq: 5, sampleName: 'Product A', commonName, batchNo }],
    },
  ];
  try {
    Petition.find = () => ({ sort: () => ({ limit: () => ({ lean: async () => petitions }) }) });
    LegacyLabResult.find = () => ({ lean: async () => [] });
    QCTestResult.find = (query) => {
      assert.deepEqual(query.petitionId.$in, ['petition-rnd-newer', 'petition-qc-latest', 'petition-warehouse-older']);
      assert.deepEqual(query.itemSeq.$in, [1, 6, 3, 4, 5]);
      return { sort: () => ({ lean: async () => [
        { petitionId: 'petition-rnd-newer', itemSeq: 1, parameterName: '%AI', values: { '%AI::glyphosate': '24.28' }, updatedAt: '2026-10-12T01:00:00.000Z' },
        { petitionId: 'petition-rnd-newer', itemSeq: 6, parameterName: '%AI', values: { '%AI::glyphosate': '24.33' }, updatedAt: '2026-10-12T02:00:00.000Z' },
        { petitionId: 'petition-rnd-newer', itemSeq: 1, parameterName: 'กายภาพ', values: { ลักษณะ: 'ของเหลวใส', สี: 'ขาว' }, updatedAt: '2026-10-12T02:00:00.000Z' },
      ] }) };
    };

    const res = await invoke('/lab-ai-lookup', 'get', {
      query: { batchNo, commonName, sampleName: 'Product A' },
    });

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.ai.result, '24.305%');
    assert.equal(res.body.results.find((row) => row.testItem === 'Appearance').criteria, 'Clear liquid, White');
    assert.equal(res.body.analysisDate, '2026-10-12');
    assert.equal(res.body.match.petitionId, 'petition-rnd-newer');
    assert.equal(res.body.match.itemSeq, 1);
  } finally {
    Petition.find = originals.petitionFind;
    LegacyLabResult.find = originals.legacyFind;
    QCTestResult.find = originals.qcFind;
  }
});

test('real-time Lab AI lookup uses the nearest previous batch for a non-GMP product', async () => {
  const originals = {
    petitionFind: Petition.find,
    legacyFind: LegacyLabResult.find,
    qcFind: QCTestResult.find,
  };
  const petition = {
    _id: 'petition-ai-lookup', petitionNo: 'P-AI-LOOKUP', updatedAt: '2026-10-08T00:00:00.000Z',
    approvedAt: '2026-10-08T00:00:00.000Z', submittedBy: { department: 'QC' },
    items: [
      { seq: 1, sampleName: 'ช้างมาร์กี้', commonName: 'GLYPHOSATE 48% W/V SL', batchNo: '26S-GLY48-080' },
      { seq: 2, sampleName: 'ช้างมาร์กี้', commonName: 'GLYPHOSATE 48% W/V SL', batchNo: '26S-GLY48-081' },
    ],
  };
  try {
    Petition.find = () => ({ sort: () => ({ limit: () => ({ lean: async () => [petition] }) }) });
    LegacyLabResult.find = () => ({ lean: async () => [] });
    QCTestResult.find = (query) => ({ sort: () => ({ lean: async () => {
      const allowed = query.itemSeq?.$in || [query.itemSeq];
      return allowed.includes(1) ? [
        { petitionId: 'petition-ai-lookup', itemSeq: 1, parameterName: '%AI', values: { '%AI::glyphosate': '48.15' }, updatedAt: '2026-10-08T00:00:00.000Z' },
      ] : [];
    } }) });

    const found = await invoke('/lab-ai-lookup', 'get', {
      query: { batchNo: '080', commonName: 'GLYPHOSATE 48% W/V SL', sampleName: 'ช้างมาร์กี้' },
    });
    assert.equal(found.statusCode, 200);
    assert.equal(found.body.ai.result, '48.15%');
    assert.equal(found.body.analysisDate, '2026-10-08');
    assert.equal(found.body.match.batchNo, '26S-GLY48-080');

    const fallback = await invoke('/lab-ai-lookup', 'get', {
      query: { batchNo: '081', commonName: 'GLYPHOSATE 48% W/V SL', sampleName: 'ช้างมาร์กี้' },
    });
    assert.equal(fallback.statusCode, 200);
    assert.equal(fallback.body.ai.result, '48.15%');
    assert.equal(fallback.body.analysisDate, '2026-10-08');
    assert.equal(fallback.body.match.batchNo, '26S-GLY48-080');
    assert.equal(fallback.body.match.matchKind, 'previous');
  } finally {
    Petition.find = originals.petitionFind;
    LegacyLabResult.find = originals.legacyFind;
    QCTestResult.find = originals.qcFind;
  }
});

test('real-time Lab AI lookup skips previous batches without results and accepts a mistyped prefix', async () => {
  const originals = { petitionFind: Petition.find, legacyFind: LegacyLabResult.find, qcFind: QCTestResult.find };
  try {
    Petition.find = () => ({ sort: () => ({ limit: () => ({ lean: async () => [{
      _id: 'petition-fipronil-history', petitionNo: 'P-FIPRONIL-HISTORY', labApprovedAt: '2026-12-17T00:00:00.000Z',
      items: [
        { seq: 1, sampleName: 'FIPRONIL 0.3% GR', commonName: 'FIPRONIL 0.3% GR', batchNo: '26S-FPN0.3-226' },
        { seq: 2, sampleName: 'FIPRONIL 0.3% GR', commonName: 'FIPRONIL 0.3% GR', batchNo: '26S-FPN0.3-227' },
        { seq: 3, sampleName: 'FIPRONIL 0.3% GR', commonName: 'FIPRONIL 0.3% GR', batchNo: '26S-FPN0.3-228' },
      ],
    }] }) }) });
    LegacyLabResult.find = () => ({ lean: async () => [] });
    QCTestResult.find = () => ({ sort: () => ({ lean: async () => [{
      petitionId: 'petition-fipronil-history', itemSeq: 1, parameterName: '%AI',
      values: { '%AI::fipronil': '0.31' }, updatedAt: '2026-12-17T00:00:00.000Z',
    }] }) });

    const res = await invoke('/lab-ai-lookup', 'get', {
      query: { batchNo: '265-FPN0.3-228', commonName: 'FIPRONIL 0.3% GR', sampleName: 'ฟลาเซ่' },
    });

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.ai.result, '0.31%');
    assert.equal(res.body.match.batchNo, '26S-FPN0.3-226');
    assert.equal(res.body.match.matchKind, 'previous');
  } finally {
    Petition.find = originals.petitionFind;
    LegacyLabResult.find = originals.legacyFind;
    QCTestResult.find = originals.qcFind;
  }
});

test('real-time Lab AI lookup prefers the closest previous batch over a farther newer result', async () => {
  const originals = { petitionFind: Petition.find, legacyFind: LegacyLabResult.find, qcFind: QCTestResult.find };
  const commonName = 'CARTAP HYDROCHLORIDE 3% + FENOBUCARB 3% GR';
  try {
    Petition.find = () => ({ sort: () => ({ limit: () => ({ lean: async () => [
      {
        _id: 'petition-166', petitionNo: 'P-166', labApprovedAt: '2026-12-22T06:57:32.966Z',
        items: [{ seq: 1, sampleName: commonName, commonName, batchNo: '26S-CAH3+FNB3-166' }],
      },
      {
        _id: 'petition-171', petitionNo: 'P-171', labApprovedAt: '2026-12-21T08:27:49.713Z',
        items: [{ seq: 3, sampleName: commonName, commonName, batchNo: '26S-CAH3+FNB3-171' }],
      },
    ] }) }) });
    LegacyLabResult.find = () => ({ lean: async () => [] });
    QCTestResult.find = () => ({ sort: () => ({ lean: async () => [
      { petitionId: 'petition-166', itemSeq: 1, parameterName: '%AI', values: { '%AI::cartap': '3.20', '%AI::fenobucarb': '3.28' }, updatedAt: '2026-12-22T06:25:05.643Z' },
      { petitionId: 'petition-171', itemSeq: 3, parameterName: '%AI', values: { '%AI::cartap': '3.04', '%AI::fenobucarb': '3.12' }, updatedAt: '2026-12-21T08:08:20.768Z' },
    ] }) });

    const res = await invoke('/lab-ai-lookup', 'get', {
      query: { batchNo: '26S-CAH3+FNB3-172', commonName, sampleName: 'โลนแก๊ป 6 จี' },
    });

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.ai.result, '3.04% + 3.12%');
    assert.equal(res.body.match.batchNo, '26S-CAH3+FNB3-171');
    assert.equal(res.body.match.matchKind, 'previous');
  } finally {
    Petition.find = originals.petitionFind;
    LegacyLabResult.find = originals.legacyFind;
    QCTestResult.find = originals.qcFind;
  }
});

test('real-time Lab AI lookup never covers a GMP batch with a previous batch', async () => {
  const originals = { petitionFind: Petition.find, legacyFind: LegacyLabResult.find, qcFind: QCTestResult.find };
  try {
    Petition.find = () => ({ sort: () => ({ limit: () => ({ lean: async () => [{
      _id: 'petition-gmp-034', petitionNo: 'P-GMP-034', labApprovedAt: '2026-12-19T00:00:00.000Z',
      items: [{ seq: 1, sampleName: 'Fipronil', commonName: 'FIPRONIL 5% W/V SC', batchNo: '26S-FPN5-GMP-034' }],
    }] }) }) });
    LegacyLabResult.find = () => ({ lean: async () => [] });
    QCTestResult.find = () => ({ sort: () => ({ lean: async () => [{
      petitionId: 'petition-gmp-034', itemSeq: 1, parameterName: '%AI',
      values: { '%AI::fipronil': '5.08' }, updatedAt: '2026-12-19T00:00:00.000Z',
    }] }) });

    const res = await invoke('/lab-ai-lookup', 'get', {
      query: { batchNo: '035', commonName: 'FIPRONIL 5% W/V SC (PUBLIC HEALTH)', sampleName: 'คอมแพ็ค - อ.ย.' },
    });

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.ai, null);
    assert.equal(res.body.match, null);
  } finally {
    Petition.find = originals.petitionFind;
    LegacyLabResult.find = originals.legacyFind;
    QCTestResult.find = originals.qcFind;
  }
});

test('real-time Lab AI lookup matches short batch suffix and ignores ERP name qualifier', async () => {
  const originals = { petitionFind: Petition.find, legacyFind: LegacyLabResult.find, qcFind: QCTestResult.find };
  try {
    Petition.find = () => ({ sort: () => ({ limit: () => ({ lean: async () => [{
      _id: 'petition-fipronil-035', petitionNo: 'P-FIPRONIL-035', labApprovedAt: '2026-12-20T00:00:00.000Z',
      items: [{ seq: 1, sampleName: 'Fipronil', commonName: 'FIPRONIL 5% W/V SC', batchNo: '26S-FPN5-GMP-035' }],
    }] }) }) });
    LegacyLabResult.find = () => ({ lean: async () => [] });
    QCTestResult.find = () => ({ sort: () => ({ lean: async () => [{
      petitionId: 'petition-fipronil-035', itemSeq: 1, parameterName: '%AI',
      values: { '%AI::fipronil': '5.08' }, updatedAt: '2026-12-20T00:00:00.000Z',
    }] }) });

    const res = await invoke('/lab-ai-lookup', 'get', {
      query: { batchNo: '035', commonName: 'FIPRONIL 5% W/V SC (PUBLIC HEALTH)', sampleName: 'คอมแพ็ค - อ.ย.' },
    });

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.ai.result, '5.08%');
    assert.equal(res.body.match.batchNo, '26S-FPN5-GMP-035');
    assert.equal(res.body.match.matchKind, 'exact');
  } finally {
    Petition.find = originals.petitionFind;
    LegacyLabResult.find = originals.legacyFind;
    QCTestResult.find = originals.qcFind;
  }
});

test('real-time Lab AI lookup prefers an approved exact LIS batch over a previous legacy batch', async () => {
  const originals = {
    petitionFind: Petition.find,
    legacyFind: LegacyLabResult.find,
    qcFind: QCTestResult.find,
  };
  const commonName = 'FENOBUCARB 50% EC';
  try {
    Petition.find = () => ({ sort: () => ({ limit: () => ({ lean: async () => [{
      _id: 'petition-exact', petitionNo: 'P-EXACT', labApprovedAt: '2026-10-09T00:00:00.000Z',
      items: [{ seq: 1, sampleName: 'Product A', commonName, batchNo: '143' }],
    }] }) }) });
    LegacyLabResult.find = () => ({ lean: async () => [{
      _id: 'legacy-previous', sample_name: commonName, batch_no: '142',
      production_date: '08/10/2569', test_date: '08/10/2569',
      tests: [{ test_name: 'Fenobucarb', result: '49.10 %W/V', criteria: '47.50-52.50' }],
    }] });
    QCTestResult.find = () => ({ sort: () => ({ lean: async () => [{
      petitionId: 'petition-exact', itemSeq: 1, parameterName: '%AI',
      values: { '%AI::fenobucarb': '50.12' }, updatedAt: '2026-10-09T00:00:00.000Z',
    }] }) });

    const res = await invoke('/lab-ai-lookup', 'get', {
      query: { batchNo: '143', commonName, sampleName: 'Product A' },
    });

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.ai.result, '50.12%');
    assert.equal(res.body.match.batchNo, '143');
    assert.equal(res.body.match.matchKind, 'exact');
  } finally {
    Petition.find = originals.petitionFind;
    LegacyLabResult.find = originals.legacyFind;
    QCTestResult.find = originals.qcFind;
  }
});

test('real-time Lab AI lookup never uses a future same-product batch', async () => {
  const originals = {
    petitionFind: Petition.find,
    legacyFind: LegacyLabResult.find,
    qcFind: QCTestResult.find,
  };
  const petition = {
    _id: 'petition-ai-nearest', petitionNo: 'P-AI-NEAREST', updatedAt: '2026-10-08T00:00:00.000Z',
    approvedAt: '2026-10-08T00:00:00.000Z', submittedBy: { department: 'QC' },
    items: [{ seq: 1, sampleName: 'Product A', commonName: 'FENOBUCARB 50% EC', batchNo: '030' }],
  };
  try {
    Petition.find = () => ({ sort: () => ({ limit: () => ({ lean: async () => [petition] }) }) });
    LegacyLabResult.find = () => ({ lean: async () => [] });
    QCTestResult.find = () => ({ sort: () => ({ lean: async () => [
      { petitionId: 'petition-ai-nearest', itemSeq: 1, parameterName: '%AI', values: { '%AI::fenobucarb': '50.12' }, updatedAt: '2026-10-08T00:00:00.000Z' },
    ] }) });

    const res = await invoke('/lab-ai-lookup', 'get', {
      query: { batchNo: '029', commonName: 'FENOBUCARB 50% EC', sampleName: 'Product A' },
    });

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.ai, null);
    assert.equal(res.body.match, null);
  } finally {
    Petition.find = originals.petitionFind;
    LegacyLabResult.find = originals.legacyFind;
    QCTestResult.find = originals.qcFind;
  }
});

test('requested COA groups batches only when company and production date match', () => {
  const rows = router.requestedCoaRowsFromPetition({
    _id: 'petition-group',
    petitionNo: 'P-GROUP',
    submittedBy: { name: 'Requester' },
    items: [
      { seq: 1, sampleName: 'Product', commonName: 'FENOBUCARB 50% EC', batchNo: '028', productionDate: '2026-10-14' },
      { seq: 2, sampleName: 'Product', commonName: 'FENOBUCARB 50% EC', batchNo: '029', productionDate: '2026-10-14' },
      { seq: 3, sampleName: 'Product', commonName: 'FENOBUCARB 50% EC', batchNo: '030', productionDate: '2026-10-15' },
      { seq: 4, sampleName: 'Product', commonName: 'FENOBUCARB 50% EC', batchNo: '031', productionDate: '2026-10-14' },
    ],
  }, [
    { sampleSeq: 1, reportCustomerName: 'Company A' },
    { sampleSeq: 2, reportCustomerName: 'Company A' },
    { sampleSeq: 3, reportCustomerName: 'Company A' },
    { sampleSeq: 4, reportCustomerName: 'Company B' },
  ]);

  assert.deepEqual(rows.map((row) => row.selectedItemSeqs), [[1, 2], [3], [4]]);
  assert.deepEqual(rows.map((row) => row.customerSnapshot.company), ['Company A', 'Company A', 'Company B']);
  assert.equal(new Set(rows.map((row) => row._id)).size, 3);
});

test('COA requests are ordered by nearest shipment date first', () => {
  const rows = router.sortCoaRows([
    { _id: 'later', externalCoaRequest: { shipmentDate: '2026-11-15' }, updatedAt: '2026-11-09' },
    { _id: 'no-shipment', updatedAt: '2026-11-10' },
    { _id: 'first', externalCoaRequest: { shipmentDate: '2026-11-10' }, updatedAt: '2026-11-08' },
  ]);

  assert.deepEqual(rows.map((row) => row._id), ['first', 'later', 'no-shipment']);
});

test('Density sync fills every Batch in a grouped ERP request', () => {
  const source = {
    resultSnapshots: [],
    sampleSnapshots: [
      { itemSeq: 10000, batchNo: 'BATCH-001' },
      { itemSeq: 20000, batchNo: 'BATCH-002' },
    ],
  };
  const [enriched] = router.attachDensityToExternalCoaDocuments([source], [
    { 'Sample name': 'BATCH-001', 'Measurement status': 'valid', density: '1.100' },
    { 'Sample name': 'BATCH-002', 'Measurement status': 'valid', density: '1.200' },
  ]);

  assert.deepEqual(enriched.resultSnapshots.map((row) => [row.itemSeq, row.result]), [
    [10000, '1.100'],
    [20000, '1.200'],
  ]);
});
