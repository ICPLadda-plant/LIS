const test = require('node:test');
const assert = require('node:assert/strict');
const router = require('./petitions');
const Petition = require('../models/Petition');
const DocumentNumberConfig = require('../models/DocumentNumberConfig');
const User = require('../models/User');
const LabFreeAssign = require('../models/LabFreeAssign');
const PetitionAuditLog = require('../models/PetitionAuditLog');
const QCTestResult = require('../models/QCTestResult');
const Parameter = require('../models/Parameter');
const { createLisSessionCookieValue } = require('../lib/lisSessionCookie');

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

async function invoke(path, method, { body = {}, params = {}, query = {}, headers = {}, authenticatedUser } = {}) {
  const res = response();
  const get = (name) => headers[Object.keys(headers).find((key) => key.toLowerCase() === String(name).toLowerCase())];
  await handler(path, method)({ body, params, query, headers, get, authenticatedUser }, res);
  return res;
}

// จำลองผู้ใช้ที่ล็อกอิน (currentUser หา User จาก header X-LIS-User) + สถานะมอบหมายอิสระ
async function withLabUser(user, freeUntil, run) {
  const originals = { userFindOne: User.findOne, freeFindOne: LabFreeAssign.findOne };
  User.findOne = () => ({ lean: async () => user });
  LabFreeAssign.findOne = () => ({ lean: async () => (freeUntil === undefined ? null : { key: 'lab', freeUntil, setBy: 'Head' }) });
  try {
    return await run({ 'X-LIS-User': user?.email || '' });
  } finally {
    User.findOne = originals.userFindOne;
    LabFreeAssign.findOne = originals.freeFindOne;
  }
}

const LAB_HEAD = { _id: 'u-head', email: 'head@lab.test', name: 'Lab Head', roles: ['lab-head'], status: 'active' };
const ANALYST = { _id: 'u-a', email: 'a@lab.test', name: 'Analyst A', employeeId: 'E77', roles: ['lab-analyze'], status: 'active' };

test('clear ถูกปฏิเสธก่อน write เมื่อมี scoped Lab edit session ค้าง', async () => {
  const originals = {
    findById: Petition.findById,
    auditCreate: PetitionAuditLog.create,
    resultFind: QCTestResult.find,
    resultDelete: QCTestResult.deleteMany,
    resultInsert: QCTestResult.insertMany,
  };
  const results = [
    { _id: 'r-a', petitionId: 'p1', parameterId: 'lab', itemSeq: 1, values: { result: 'A' } },
    { _id: 'r-b', petitionId: 'p1', parameterId: 'lab', itemSeq: 2, values: { result: 'B' } },
    { _id: 'r-c', petitionId: 'p1', parameterId: 'lab', itemSeq: 3, values: { result: 'C' } },
  ];
  let writes = 0;
  const doc = {
    _id: 'p1', petitionNo: 'P-1', status: 'inProgress', items: [{ seq: 1 }, { seq: 2 }, { seq: 3 }],
    labCompletedSlips: [
      { slip: 'A', itemSeqs: [1] },
      { slip: 'B', itemSeqs: [2] },
    ],
    labEditSession: { slip: 'A', itemSeqs: [1], snapshot: [results[0]] },
    markModified() {},
    async save() { writes += 1; },
  };
  Petition.findById = async () => doc;
  PetitionAuditLog.create = async () => { writes += 1; };
  QCTestResult.find = () => ({ lean: async () => results });
  QCTestResult.deleteMany = async () => { writes += 1; };
  QCTestResult.insertMany = async () => { writes += 1; };
  try {
    await withLabUser(LAB_HEAD, undefined, async (headers) => {
      for (const identity of [{ slip: 'A', itemSeqs: [1] }, { slip: 'B', itemSeqs: [2] }]) {
        const res = await invoke('/:id/lab-result-action', 'post', {
          params: { id: 'p1' }, body: { action: 'clear', reason: 'แก้ข้อมูล', ...identity }, headers,
        });
        assert.equal(res.statusCode, 409);
      }
    });
    assert.equal(writes, 0, 'ต้องปฏิเสธก่อน restore, clear, save และ audit');
    assert.deepEqual(results.map((row) => row.values.result), ['A', 'B', 'C']);
  } finally {
    Petition.findById = originals.findById;
    PetitionAuditLog.create = originals.auditCreate;
    QCTestResult.find = originals.resultFind;
    QCTestResult.deleteMany = originals.resultDelete;
    QCTestResult.insertMany = originals.resultInsert;
  }
});

test('edit-save/cancel ใช้ scope จาก session และปฏิเสธ identity ที่ขัดแย้ง', async () => {
  const originals = {
    findById: Petition.findById, auditCreate: PetitionAuditLog.create,
    resultFind: QCTestResult.find, resultDelete: QCTestResult.deleteMany, resultInsert: QCTestResult.insertMany,
    parameterFind: Parameter.find,
  };
  const baseResults = [
    { _id: 'r-a', petitionId: 'p1', parameterId: 'lab', itemSeq: 1, values: { result: 'old-A' } },
    { _id: 'r-b', petitionId: 'p1', parameterId: 'lab', itemSeq: 2, values: { result: 'keep-B' } },
  ];
  const writes = [];
  let results = baseResults.map((row) => ({ ...row, values: { ...row.values } }));
  const makeDoc = () => ({
    _id: 'p1', petitionNo: 'P-1', status: 'inProgress', items: [{ seq: 1 }, { seq: 2 }],
    labCompletedSlips: [{ slip: 'LQA-01', itemSeqs: [1] }, { slip: 'LQA-02', itemSeqs: [2] }],
    labEditSession: { slip: 'LQA-01', itemSeqs: [1], reason: 'แก้ A', snapshot: [baseResults[0]] },
    markModified() {}, async save() { writes.push('save'); },
  });
  let doc = makeDoc();
  Petition.findById = async () => doc;
  PetitionAuditLog.create = async () => { writes.push('audit'); };
  QCTestResult.find = () => ({ lean: async () => results });
  Parameter.find = () => ({ lean: async () => [{ _id: 'lab' }] });
  QCTestResult.deleteMany = async ({ _id: { $in: ids } }) => { writes.push(['delete', ...ids.map(String)]); results = results.filter((row) => !ids.map(String).includes(String(row._id))); };
  QCTestResult.insertMany = async (rows) => { writes.push(['insert', ...rows.map((row) => String(row._id))]); results.push(...rows); };
  try {
    await withLabUser(LAB_HEAD, undefined, async (headers) => {
      results[0].values.result = 'changed-A';
      const cancel = await invoke('/:id/lab-result-action', 'post', { params: { id: 'p1' }, body: { action: 'edit-cancel' }, headers });
      assert.equal(cancel.statusCode, 200);
      assert.deepEqual(results.map((row) => row.values.result).sort(), ['keep-B', 'old-A']);
      assert.deepEqual(writes.filter((entry) => Array.isArray(entry)), [['delete', 'r-a'], ['insert', 'r-a']]);

      writes.length = 0; results = baseResults.map((row) => ({ ...row, values: { ...row.values } })); doc = makeDoc();
      results[0].values.result = 'saved-A';
      const save = await invoke('/:id/lab-result-action', 'post', { params: { id: 'p1' }, body: { action: 'edit-save' }, headers });
      assert.equal(save.statusCode, 200);
      assert.deepEqual(results.map((row) => row.values.result), ['saved-A', 'keep-B']);

      writes.length = 0; doc = makeDoc();
      for (const body of [
        { action: 'edit-cancel', slip: 'LQA-02', itemSeqs: [2] },
        { action: 'edit-save', slip: 'LQA-01', itemSeqs: [2] },
      ]) {
        const conflict = await invoke('/:id/lab-result-action', 'post', { params: { id: 'p1' }, body, headers });
        assert.equal(conflict.statusCode, 409);
      }
      assert.deepEqual(writes, []);
    });
  } finally {
    Petition.findById = originals.findById; PetitionAuditLog.create = originals.auditCreate;
    QCTestResult.find = originals.resultFind; QCTestResult.deleteMany = originals.resultDelete; QCTestResult.insertMany = originals.resultInsert;
    Parameter.find = originals.parameterFind;
  }
});

test('sample number options route is registered before the petition id route', () => {
  const paths = router.stack.filter((entry) => entry.route).map((entry) => entry.route.path);
  assert.ok(paths.indexOf('/lab-sample-number-options') < paths.indexOf('/:id'));
});

test('GET / filters assigned petitions by current assignee before pagination', async () => {
  const originals = {
    petitionFind: Petition.find,
    petitionCountDocuments: Petition.countDocuments,
    petitionAggregate: Petition.aggregate,
  };
  let findQuery;
  try {
    Petition.find = (query) => {
      findQuery = query;
      return {
        sort: () => ({
          skip: () => ({
            limit: async () => [],
          }),
        }),
      };
    };
    Petition.countDocuments = async () => 0;
    Petition.aggregate = async () => [];

    const res = await invoke('/', 'get', {
      query: {
        status: 'sampleSent,pendingReview,inProgress',
        assignedToEmployeeId: 'E123',
        assignedToName: 'Analyst A',
      },
    });

    assert.equal(res.statusCode, 200);
    assert.deepEqual(findQuery.$or, [
      { 'assignedTo.employeeId': 'E123' },
      { 'substanceAssignments.employeeId': 'E123' },
      { 'slipStates.assignee.employeeId': 'E123' },
      { 'assignedTo.name': 'Analyst A' },
      { 'substanceAssignments.name': 'Analyst A' },
      { 'slipStates.assignee.name': 'Analyst A' },
    ]);
    assert.deepEqual(findQuery.status, { $in: ['sampleSent', 'pendingReview', 'inProgress'] });
  } finally {
    Petition.find = originals.petitionFind;
    Petition.countDocuments = originals.petitionCountDocuments;
    Petition.aggregate = originals.petitionAggregate;
  }
});

test('GET / qcPendingReceive filters sent, unreceived QC work before pagination', async () => {
  const originals = { petitionFind: Petition.find, petitionCountDocuments: Petition.countDocuments, petitionAggregate: Petition.aggregate };
  let findQuery;
  try {
    Petition.find = (query) => {
      findQuery = query;
      return { sort: () => ({ skip: () => ({ limit: async () => [] }) }) };
    };
    Petition.countDocuments = async () => 0;
    Petition.aggregate = async () => [];
    const res = await invoke('/', 'get', { query: { qcPendingReceive: 'true', limit: '100' } });
    assert.equal(res.statusCode, 200);
    assert.equal(findQuery.qcReceivedAt, null);
    assert.deepEqual(findQuery.status, { $in: ['deliveringQC', 'sampleSent', 'pendingReview', 'inProgress'] });
    assert.deepEqual(findQuery.$and[0], { $or: [
      { routeTargets: 'qc' },
      { 'routeTargets.0': { $exists: false }, 'submittedBy.department': { $not: /^\s*r\s*&\s*d\s*$/i } },
    ] });
    assert.deepEqual(findQuery.$and[1], { $or: [
      { status: { $ne: 'deliveringQC' } }, { sampleSentAt: { $ne: null } }, { 'labelDeliveries.0': { $exists: true } },
    ] });
  } finally {
    Petition.find = originals.petitionFind;
    Petition.countDocuments = originals.petitionCountDocuments;
    Petition.aggregate = originals.petitionAggregate;
  }
});

test('GET / qcTestingReceived filters received QC work before pagination', async () => {
  const originals = { petitionFind: Petition.find, petitionCountDocuments: Petition.countDocuments, petitionAggregate: Petition.aggregate };
  let findQuery;
  try {
    Petition.find = (query) => { findQuery = query; return { sort: () => ({ skip: () => ({ limit: async () => [] }) }) }; };
    Petition.countDocuments = async () => 0;
    Petition.aggregate = async () => [];
    const res = await invoke('/', 'get', { query: { qcTestingReceived: 'true', limit: '100' } });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(findQuery.status, { $in: ['deliveringQC', 'sampleSent', 'pendingReview', 'inProgress', 'success'] });
    assert.deepEqual(findQuery.$or, [
      { qcReceivedAt: { $ne: null } },
      { labelReceipts: { $elemMatch: { side: 'qc' } } },
      { qcReceivedAt: null, labReceivedAt: null, receivedAt: { $ne: null } },
    ]);
  } finally {
    Petition.find = originals.petitionFind;
    Petition.countDocuments = originals.petitionCountDocuments;
    Petition.aggregate = originals.petitionAggregate;
  }
});

test('GET / searches QC/Lab delivery labels while keeping the received-QC filter', async () => {
  const originals = { petitionFind: Petition.find, petitionCountDocuments: Petition.countDocuments, petitionAggregate: Petition.aggregate };
  const queries = [];
  try {
    Petition.find = () => ({ sort: () => ({ skip: () => ({ limit: async () => [] }) }) });
    Petition.countDocuments = async () => 0;
    Petition.aggregate = async (pipeline) => {
      if (pipeline.some((stage) => stage.$skip !== undefined)) queries.push(pipeline[0].$match);
      return [];
    };

    for (const search of ['P5', 'P52', 'P480', 'P480/69', 'L249/69']) {
      const res = await invoke('/', 'get', { query: { search, qcTestingReceived: 'true', limit: '100' } });
      assert.equal(res.statusCode, 200);
    }

    assert.ok(queries[0].$and[0].$or.find((part) => part['sampleLabelNumbers.groups.qc'])['sampleLabelNumbers.groups.qc'].test('P525'));
    assert.ok(queries[1].$and[0].$or.find((part) => part['sampleLabelNumbers.groups.qc'])['sampleLabelNumbers.groups.qc'].test('P525'));
    assert.match('P480', queries[2].$and[0].$or.find((part) => part['sampleLabelNumbers.groups.qc'])['sampleLabelNumbers.groups.qc']);
    assert.match('P480', queries[3].$and[0].$or.find((part) => part['sampleLabelNumbers.groups.qc'])['sampleLabelNumbers.groups.qc']);
    assert.match('L249', queries[4].$and[0].$or.find((part) => part['sampleLabelNumbers.groups.lab'])['sampleLabelNumbers.groups.lab']);
    for (const query of queries) {
      assert.ok(query.$and.some((condition) => condition.$or?.some((part) => part.labelReceipts?.$elemMatch?.side === 'qc')),
        'search must not bypass the received-QC filter');
    }
  } finally {
    Petition.find = originals.petitionFind;
    Petition.countDocuments = originals.petitionCountDocuments;
    Petition.aggregate = originals.petitionAggregate;
  }
});

test('GET / qcPendingReceive keeps list, total, summary and status counts on the same sent-unreceived filter', async () => {
  const originals = { petitionFind: Petition.find, petitionCountDocuments: Petition.countDocuments, petitionAggregate: Petition.aggregate };
  const counts = [];
  const matches = [];
  try {
    Petition.find = () => ({ sort: () => ({ skip: () => ({ limit: async () => [] }) }) });
    Petition.countDocuments = async (query) => { counts.push(query); return 101; };
    Petition.aggregate = async (pipeline) => { matches.push(pipeline[0].$match); return [{ _id: 'sampleSent', count: 101 }]; };

    const res = await invoke('/', 'get', { query: { qcPendingReceive: 'true', search: 'CY', dept: 'fg', page: '2', limit: '100' } });

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.total, 101);
    assert.equal(res.body.summaryTotal, 101);
    assert.deepEqual(res.body.statusCounts, { sampleSent: 101 });
    assert.equal(res.body.page, 2);
    assert.equal(res.body.limit, 100);
    for (const query of [...counts, ...matches]) {
      assert.equal(query.qcReceivedAt, null, 'received work excluded');
      assert.deepEqual(query.status, { $in: ['deliveringQC', 'sampleSent', 'pendingReview', 'inProgress'] });
      assert.ok(query.$and.some((condition) => condition.$or?.some((part) => part.sampleSentAt)), 'unsent deliveringQC excluded');
      assert.ok(query.$and.some((condition) => condition.$or?.some((part) => part.routeTargets === 'qc')), 'non-QC work excluded');
    }
  } finally {
    Petition.find = originals.petitionFind;
    Petition.countDocuments = originals.petitionCountDocuments;
    Petition.aggregate = originals.petitionAggregate;
  }
});

test('GET / awaitingQcApproval returns petitions after QC confirms or Lab head issues results', async () => {
  const originals = {
    petitionFind: Petition.find,
    petitionCountDocuments: Petition.countDocuments,
    petitionAggregate: Petition.aggregate,
  };
  let findQuery;
  try {
    Petition.find = (query) => {
      findQuery = query;
      return {
        sort: () => ({
          skip: () => ({
            limit: async () => [],
          }),
        }),
      };
    };
    Petition.countDocuments = async () => 0;
    Petition.aggregate = async () => [];

    const res = await invoke('/', 'get', { query: { awaitingQcApproval: 'true' } });

    assert.equal(res.statusCode, 200);
    assert.deepEqual(findQuery.status, { $nin: ['approved', 'rejected'] });
    assert.deepEqual(findQuery.$or, [
      { qcCompletedAt: { $ne: null } },
      { 'qcCompletedSlips.0': { $exists: true } },
      { labCompletedAt: { $ne: null }, labApprovedAt: { $ne: null } },
      // ใบ L ที่หัวหน้า Lab ออกผลแล้ว เข้าคิวอนุมัติได้ก่อนใบ P (อนุมัติทีละชุดใบนำส่ง)
      { labCompletedSlips: { $elemMatch: { approvedAt: { $ne: null } } } },
    ]);
  } finally {
    Petition.find = originals.petitionFind;
    Petition.countDocuments = originals.petitionCountDocuments;
    Petition.aggregate = originals.petitionAggregate;
  }
});

test('PATCH /:id/lab-sample-numbers saves a sample number after the sample was sent', async () => {
  const originalFindOne = Petition.findOne;
  const doc = {
    _id: 'doc-1',
    status: 'sampleSent',
    sampleSentAt: new Date(),
    items: [{ seq: 1, sendToLab: true }],
    markModified() {},
    async save() { throw new Error('stop-after-sample-number'); },
  };
  try {
    Petition.findOne = (query) => query?.['items.sampleId'] ? { lean: async () => null } : doc;
    const res = await withLabUser(LAB_HEAD, undefined, (headers) => invoke('/:id/lab-sample-numbers', 'patch', {
      params: { id: 'P-2609-0001' },
      body: { sampleNumbers: [{ itemSeq: 1, sampleId: '3450' }] },
      headers,
    }));
    assert.match(res.body.error.message, /stop-after-sample-number/);
    assert.equal(doc.items[0].sampleId, '3450');
  } finally {
    Petition.findOne = originalFindOne;
  }
});

test('PATCH /:id/lab-sample-numbers accepts number typed as shown on card (3701/69)', async () => {
  const originalFindOne = Petition.findOne;
  const doc = {
    _id: 'doc-1', status: 'sampleSent', sampleSentAt: new Date(),
    items: [{ seq: 1, sendToLab: true, sampleId: '' }],
    markModified() {}, async save() { throw new Error('stop-after-sample-number'); },
  };
  try {
    Petition.findOne = (query) => query?.['items.sampleId'] ? { lean: async () => null } : doc;
    const res = await withLabUser(LAB_HEAD, undefined, (headers) => invoke('/:id/lab-sample-numbers', 'patch', {
      params: { id: 'P-1' }, body: { sampleNumbers: [{ itemSeq: 1, sampleId: ' 3701/69 ' }] }, headers,
    }));
    assert.match(res.body.error.message, /stop-after-sample-number/);
    assert.equal(doc.items[0].sampleId, '3701');
  } finally {
    Petition.findOne = originalFindOne;
  }
});

test('PATCH /:id/lab-sample-numbers lets lab-analyze set missing numbers on own work but not edit existing ones', async () => {
  const originalFindOne = Petition.findOne;
  const makeDoc = (sampleId, holder) => ({
    _id: 'doc-1', status: 'sampleSent', sampleSentAt: new Date(),
    assignedTo: holder, items: [{ seq: 1, sendToLab: true, sampleId }],
    markModified() {}, async save() { throw new Error('stop-after-sample-number'); },
  });
  const analyst = { ...ANALYST, employeeId: 'E-ANALYST' };
  try {
    let doc = makeDoc('', { employeeId: 'E-ANALYST', name: 'Analyst' });
    Petition.findOne = (query) => query?.['items.sampleId'] ? { lean: async () => null } : doc;
    let res = await withLabUser(analyst, undefined, (headers) => invoke('/:id/lab-sample-numbers', 'patch', { params: { id: 'P-1' }, body: { sampleNumbers: [{ itemSeq: 1, sampleId: '3451' }] }, headers }));
    assert.match(res.body.error.message, /stop-after-sample-number/);
    assert.equal(doc.items[0].sampleId, '3451');

    doc = makeDoc('3450', { employeeId: 'E-ANALYST', name: 'Analyst' });
    res = await withLabUser(analyst, undefined, (headers) => invoke('/:id/lab-sample-numbers', 'patch', { params: { id: 'P-1' }, body: { sampleNumbers: [{ itemSeq: 1, sampleId: '3452' }] }, headers }));
    assert.equal(res.statusCode, 403);
    assert.equal(doc.items[0].sampleId, '3450');

    doc = makeDoc('', { employeeId: 'E-OTHER', name: 'Other' });
    res = await withLabUser(analyst, undefined, (headers) => invoke('/:id/lab-sample-numbers', 'patch', { params: { id: 'P-1' }, body: { sampleNumbers: [{ itemSeq: 1, sampleId: '3453' }] }, headers }));
    assert.equal(res.statusCode, 403);
  } finally {
    Petition.findOne = originalFindOne;
  }
});

test('PATCH /:id/lab-sample-numbers rejects selection before the sample was sent', async () => {
  const originalFindOne = Petition.findOne;
  try {
    Petition.findOne = async () => ({ _id: 'doc-1', items: [{ seq: 1, sendToLab: true }] });
    const res = await withLabUser(LAB_HEAD, undefined, (headers) => invoke('/:id/lab-sample-numbers', 'patch', {
      params: { id: 'P-2609-0001' },
      body: { sampleNumbers: [{ itemSeq: 1, sampleId: '3450' }] },
      headers,
    }));
    assert.match(res.body.error.message, /ต้องส่งตัวอย่างก่อน/);
  } finally {
    Petition.findOne = originalFindOne;
  }
});

test('POST /:id/accept requires Lab receipt before starting work', async () => {
  const originalFindOne = Petition.findOne;
  try {
    Petition.findOne = async () => ({ status: 'sampleSent', assignedTo: { employeeId: 'E77', name: 'Analyst A' } });
    const res = await withLabUser(ANALYST, undefined, (headers) => invoke('/:id/accept', 'post', {
      params: { id: 'P-2609-0001' },
      body: { machines: [] },
      headers,
    }));
    assert.equal(res.statusCode, 409);
    assert.match(res.body.error.message, /Lab ต้องรับตัวอย่างก่อนจึงจะเริ่มงานได้/);
  } finally {
    Petition.findOne = originalFindOne;
  }
});

test('POST /:id/accept starts work when only the received label has a sample number (other day pending)', async () => {
  const originalFindOne = Petition.findOne;
  const doc = {
    status: 'inProgress',
    labReceivedAt: new Date(),
    assignedTo: { employeeId: 'E77', name: 'Analyst A' },
    items: [
      { seq: 1, sendToLab: true, sampleId: '3618' },
      { seq: 2, sendToLab: true, sampleId: '3620' },
      { seq: 3, sendToLab: true },
    ],
    markModified() {},
    async save() { throw new Error('stop-after-accept'); },
  };
  try {
    Petition.findOne = async () => doc;
    const res = await withLabUser(ANALYST, undefined, (headers) => invoke('/:id/accept', 'post', {
      params: { id: 'P-2611-0210' },
      body: { machines: [] },
      headers,
    }));
    assert.match(res.body.error.message, /stop-after-accept/);
    assert.ok(doc.assignedTo.acceptedAt instanceof Date);
  } finally {
    Petition.findOne = originalFindOne;
  }
});

test('POST /:id/accept still blocks when no Lab item has a sample number yet', async () => {
  const originalFindOne = Petition.findOne;
  try {
    Petition.findOne = async () => ({
      status: 'inProgress',
      labReceivedAt: new Date(),
      assignedTo: { employeeId: 'E77', name: 'Analyst A' },
      items: [{ seq: 1, sendToLab: true }],
    });
    const res = await withLabUser(ANALYST, undefined, (headers) => invoke('/:id/accept', 'post', {
      params: { id: 'P-2611-0210' },
      body: { machines: [] },
      headers,
    }));
    assert.equal(res.statusCode, 409);
    assert.match(res.body.error.message, /เลือกเลขตัวอย่างก่อนเริ่มงาน/);
  } finally {
    Petition.findOne = originalFindOne;
  }
});

test('POST /:id/accept saves the machines chosen by the person starting work', async () => {
  const originalFindOne = Petition.findOne;
  const doc = {
    status: 'inProgress',
    labReceivedAt: new Date(),
    assignedTo: { employeeId: 'E77', name: 'Analyst A' },
    items: [{ seq: 1, sendToLab: true, sampleId: '3618' }],
    markModified() {},
    async save() { throw new Error('stop-after-accept'); },
  };
  try {
    Petition.findOne = async () => doc;
    const res = await withLabUser(ANALYST, undefined, (headers) => invoke('/:id/accept', 'post', {
      params: { id: 'P-2609-0001' },
      body: { machines: [{ machineId: 'm1', code: 'NOPE-1', name: 'No standard machine' }, { code: 'bad' }] },
      headers,
    }));
    assert.match(res.body.error.message, /stop-after-accept/);
    assert.ok(doc.assignedTo.acceptedAt instanceof Date);
    assert.deepEqual(doc.assignedMachines.map((m) => m.code), ['NOPE-1']);
  } finally {
    Petition.findOne = originalFindOne;
  }
});

test('POST /:id/lab-receive/reset clears assignee, Lab receipt and sample numbers', async () => {
  const originalFindOne = Petition.findOne;
  const doc = new Petition({
    petitionNo: 'P-2609-0002',
    status: 'inProgress',
    sampleSentAt: new Date(),
    receivedAt: new Date(),
    labReceivedAt: new Date(),
    labReceivedBy: 'Lab Head',
    assignedTo: { employeeId: 'E77', name: 'Analyst A', acceptedAt: new Date() },
    items: [{ seq: 1, sendToLab: true, sampleId: '3450' }],
  });
  doc.save = async () => doc;
  try {
    Petition.findOne = async () => doc;
    const res = await withLabUser(LAB_HEAD, undefined, (headers) => invoke('/:id/lab-receive/reset', 'post', { params: { id: 'P-2609-0002' }, headers }));
    assert.equal(res.statusCode, 200);
    assert.equal(doc.assignedTo, undefined);
    assert.equal(doc.labReceivedAt, undefined);
    assert.equal(doc.status, 'sampleSent');
    assert.ok(!doc.items[0].sampleId);
  } finally {
    Petition.findOne = originalFindOne;
  }
});

test('PATCH /:id/reassign: head moves started work to another person; analyst denied; saved work blocked', async () => {
  const denied = await withLabUser(ANALYST, undefined, (headers) => invoke('/:id/reassign', 'patch', {
    params: { id: 'P-2609-0003' }, body: { employeeId: 'E2', name: 'B', groupKeys: ['k2||'] }, headers,
  }));
  assert.equal(denied.statusCode, 403);
  const originalFindOne = Petition.findOne;
  const doc = new Petition({
    petitionNo: 'P-2609-0003',
    status: 'inProgress',
    assignedTo: { employeeId: 'E77', name: 'Analyst A', acceptedAt: new Date() },
    substanceAssignments: [
      { groupKey: 'k1||', employeeId: 'E77', name: 'Analyst A' },
      { groupKey: 'k2||', employeeId: 'E77', name: 'Analyst A', acceptedAt: new Date() },
    ],
    items: [{ seq: 1, sendToLab: true, sampleName: 'k1', commonName: '' }, { seq: 2, sendToLab: true, sampleName: 'k2', commonName: '' }],
  });
  doc.save = async () => doc;
  try {
    Petition.findOne = async () => doc;
    const res = await withLabUser(LAB_HEAD, undefined, (headers) => invoke('/:id/reassign', 'patch', {
      params: { id: 'P-2609-0003' }, body: { employeeId: 'E2', name: 'Analyst B', groupKeys: ['k2||'], allGroupKeys: ['k1||', 'k2||'] }, headers,
    }));
    assert.equal(res.statusCode, 200);
    const k2 = doc.substanceAssignments.find((e) => e.groupKey === 'k2||');
    assert.equal(k2.employeeId, 'E2');
    assert.equal(k2.acceptedAt, undefined);
    assert.equal(doc.substanceAssignments.find((e) => e.groupKey === 'k1||').employeeId, 'E77');
    doc.labCompletedAt = new Date();
    const blocked = await withLabUser(LAB_HEAD, undefined, (headers) => invoke('/:id/reassign', 'patch', {
      params: { id: 'P-2609-0003' }, body: { employeeId: 'E77', name: 'Analyst A', groupKeys: ['k2||'] }, headers,
    }));
    assert.equal(blocked.statusCode, 409);
  } finally {
    Petition.findOne = originalFindOne;
  }
});

test('PATCH /:id/assign: ย้ายกลุ่มที่เริ่มงานแล้ว → 409 ASSIGNMENT_STARTED; งานพรุ่งนี้ที่ assign ล่วงหน้าย้ายได้; ทั้งใบที่เริ่มแล้ว → 409', async () => {
  const originalFindOne = Petition.findOne;
  const today = new Date().toISOString().slice(0, 10);
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const kToday = `s||x@@${today}`;
  const kTomorrow = `s||x@@${tomorrow}`;
  const make = () => {
    const doc = new Petition({
      petitionNo: 'P-2609-0009',
      status: 'inProgress',
      assignedTo: { employeeId: 'E77', name: 'Analyst A', acceptedAt: new Date() },
      substanceAssignments: [
        { groupKey: kToday, employeeId: 'E77', name: 'Analyst A' },
        { groupKey: kTomorrow, employeeId: 'E77', name: 'Analyst A' },
      ],
      items: [{ seq: 1, sendToLab: true, sampleName: 'S', commonName: 'X' }, { seq: 2, sendToLab: true, sampleName: 'S', commonName: 'X' }],
    });
    doc.save = async () => doc;
    return doc;
  };
  try {
    let doc = make();
    Petition.findOne = async () => doc;
    const blocked = await withLabUser(LAB_HEAD, undefined, (headers) => invoke('/:id/assign', 'patch', {
      params: { id: 'P-2609-0009' }, body: { employeeId: 'E2', name: 'Analyst B', groupKeys: [kToday], allGroupKeys: [kToday, kTomorrow] }, headers,
    }));
    assert.equal(blocked.statusCode, 409);
    assert.equal(blocked.body.error.code, 'ASSIGNMENT_STARTED');
    assert.deepEqual(blocked.body.error.groupKeys, [kToday]);
    assert.equal(doc.substanceAssignments.find((e) => e.groupKey === kToday).employeeId, 'E77');

    const moved = await withLabUser(LAB_HEAD, undefined, (headers) => invoke('/:id/assign', 'patch', {
      params: { id: 'P-2609-0009' }, body: { employeeId: 'E2', name: 'Analyst B', groupKeys: [kTomorrow], allGroupKeys: [kToday, kTomorrow] }, headers,
    }));
    assert.equal(moved.statusCode, 200);
    assert.equal(doc.substanceAssignments.find((e) => e.groupKey === kTomorrow).employeeId, 'E2');
    assert.equal(doc.substanceAssignments.find((e) => e.groupKey === kToday).employeeId, 'E77');

    doc = new Petition({ petitionNo: 'P-2609-0010', status: 'inProgress', assignedTo: { employeeId: 'E77', name: 'Analyst A', acceptedAt: new Date() }, items: [{ seq: 1, sendToLab: true }] });
    doc.save = async () => doc;
    const whole = await withLabUser(LAB_HEAD, undefined, (headers) => invoke('/:id/assign', 'patch', {
      params: { id: 'P-2609-0010' }, body: { employeeId: 'E2', name: 'Analyst B' }, headers,
    }));
    assert.equal(whole.statusCode, 409);
    assert.equal(doc.assignedTo.employeeId, 'E77');
  } finally {
    Petition.findOne = originalFindOne;
  }
});

test('Security F1/F3/F5: collapse ไม่ทิ้งงานที่เริ่มแล้ว, DELETE assign ตรวจรายกลุ่ม, groupKeys/employeeId ถูก validate', async () => {
  const originalFindOne = Petition.findOne;
  const today = new Date().toISOString().slice(0, 10);
  const kA = `s||x@@${today}`;
  const kB = `s||x@@${today}$$1`;
  const make = () => {
    const doc = new Petition({
      petitionNo: 'P-2609-0011',
      status: 'inProgress',
      assignedTo: { employeeId: 'E1', name: 'A' },
      substanceAssignments: [
        { groupKey: kA, employeeId: 'E1', name: 'A' },
        { groupKey: kB, employeeId: 'E2', name: 'B', acceptedAt: new Date() },
      ],
      items: [{ seq: 1, sendToLab: true, sampleName: 'S', commonName: 'X' }],
    });
    doc.save = async () => doc;
    return doc;
  };
  try {
    // F1: ย้ายกลุ่มที่ผู้รับรองเริ่มแล้วไปหาผู้รับหลัก (ทำให้รวมเป็นคนเดียว) → 409 และ entry เดิมยังอยู่
    let doc = make();
    Petition.findOne = async () => doc;
    const collapse = await withLabUser(LAB_HEAD, undefined, (headers) => invoke('/:id/assign', 'patch', {
      params: { id: 'P-2609-0011' }, body: { employeeId: 'E1', name: 'A', groupKeys: [kB], allGroupKeys: [kA, kB] }, headers,
    }));
    assert.equal(collapse.statusCode, 409);
    assert.equal(collapse.body.error.code, 'ASSIGNMENT_STARTED');
    assert.ok(doc.substanceAssignments.find((e) => e.groupKey === kB && e.employeeId === 'E2' && e.acceptedAt));
    // F1: ย้ายกลุ่มที่ยังไม่เริ่ม (kA) ให้ E2 ซึ่งเริ่ม kB แล้ว → รวมเป็นคนเดียวได้ แต่ต้องไม่ทิ้ง acceptedAt ของ kB
    const toStarted = await withLabUser(LAB_HEAD, undefined, (headers) => invoke('/:id/assign', 'patch', {
      params: { id: 'P-2609-0011' }, body: { employeeId: 'E2', name: 'B', groupKeys: [kA], allGroupKeys: [kA, kB] }, headers,
    }));
    assert.equal(toStarted.statusCode, 200);
    const kbEntry = (doc.substanceAssignments || []).find((e) => e.groupKey === kB);
    assert.ok(kbEntry && kbEntry.acceptedAt, 'สถานะเริ่มงานของ kB ยังอยู่ (ไม่ collapse ทิ้ง)');

    // F3: DELETE คืนงานของผู้รับรองที่เริ่มแล้ว → 409; ทั้งใบ → 409
    doc = make();
    const back = await withLabUser(LAB_HEAD, undefined, (headers) => invoke('/:id/assign', 'delete', {
      params: { id: 'P-2609-0011' }, query: { employeeId: 'E2' }, headers,
    }));
    assert.equal(back.statusCode, 409);
    const all = await withLabUser(LAB_HEAD, undefined, (headers) => invoke('/:id/assign', 'delete', {
      params: { id: 'P-2609-0011' }, query: {}, headers,
    }));
    assert.equal(all.statusCode, 409);
    assert.equal(doc.substanceAssignments.length, 2);
    // คืนเฉพาะผู้รับที่ยังไม่เริ่ม (E1) ได้
    const okBack = await withLabUser(LAB_HEAD, undefined, (headers) => invoke('/:id/assign', 'delete', {
      params: { id: 'P-2609-0011' }, query: { employeeId: 'E1' }, headers,
    }));
    assert.equal(okBack.statusCode, 200);

    // F5: groupKey ที่ไม่ใช่รายการในคำร้อง / employeeId ผิดรูปแบบ → 400
    doc = make();
    const badKey = await withLabUser(LAB_HEAD, undefined, (headers) => invoke('/:id/assign', 'patch', {
      params: { id: 'P-2609-0011' }, body: { employeeId: 'E3', name: 'C', groupKeys: ['other||y'], allGroupKeys: [kA] }, headers,
    }));
    assert.equal(badKey.statusCode, 400);
    const badDay = await withLabUser(LAB_HEAD, undefined, (headers) => invoke('/:id/assign', 'patch', {
      params: { id: 'P-2609-0011' }, body: { employeeId: 'E3', name: 'C', groupKeys: ['s||x@@tomorrow'] }, headers,
    }));
    assert.equal(badDay.statusCode, 400);
    const badEmp = await withLabUser(LAB_HEAD, undefined, (headers) => invoke('/:id/assign', 'patch', {
      params: { id: 'P-2609-0011' }, body: { employeeId: '{"$ne":1}', name: 'C', groupKeys: [kA] }, headers,
    }));
    assert.equal(badEmp.statusCode, 400);
  } finally {
    Petition.findOne = originalFindOne;
  }
});

test('Security F1 regression (QA-AS-MULTI): ย้ายใบวันที่ 2 ไปหาคนที่เริ่มใบวันแรกแล้ว → ไม่ collapse ทิ้ง acceptedAt; ย้ายใบวันแรกต่อ → 409', async () => {
  const originalFindOne = Petition.findOne;
  const k1 = 's||x@@2026-12-03';
  const k2 = 's||x@@2026-12-04';
  const doc = new Petition({
    petitionNo: 'P-2609-0012',
    status: 'inProgress',
    assignedTo: { employeeId: 'EA', name: 'A' },
    substanceAssignments: [
      { groupKey: k1, employeeId: 'EA', name: 'A', acceptedAt: new Date('2026-12-03T02:00:00Z') },
      { groupKey: k2, employeeId: 'EB', name: 'B' },
    ],
    items: [{ seq: 1, sendToLab: true, sampleName: 'S', commonName: 'X' }],
  });
  doc.save = async () => doc;
  try {
    Petition.findOne = async () => doc;
    const step1 = await withLabUser(LAB_HEAD, undefined, (headers) => invoke('/:id/assign', 'patch', {
      params: { id: 'P-2609-0012' }, body: { employeeId: 'EA', name: 'A', groupKeys: [k2], allGroupKeys: [k1, k2] }, headers,
    }));
    assert.equal(step1.statusCode, 200);
    const e1 = doc.substanceAssignments.find((e) => e.groupKey === k1);
    assert.ok(e1 && e1.acceptedAt, 'entry วันแรกยังมี acceptedAt (ไม่ collapse เป็น [])');
    const step2 = await withLabUser(LAB_HEAD, undefined, (headers) => invoke('/:id/assign', 'patch', {
      params: { id: 'P-2609-0012' }, body: { employeeId: 'EB', name: 'B', groupKeys: [k1], allGroupKeys: [k1, k2] }, headers,
    }));
    assert.equal(step2.statusCode, 409);
    assert.equal(step2.body.error.code, 'ASSIGNMENT_STARTED');
    assert.equal(doc.substanceAssignments.find((e) => e.groupKey === k1).employeeId, 'EA');
  } finally {
    Petition.findOne = originalFindOne;
  }
});

test('Security R3-1: reset ล้างผู้รับรายกลุ่ม; /assign ทั้งใบและ /claim ไม่ล้าง acceptedAt ของ entry ที่ไม่มี assignedTo', async () => {
  const originalFindOne = Petition.findOne;
  const k1 = 's||x@@2026-12-03';
  const make = (extra = {}) => {
    const doc = new Petition({
      petitionNo: 'P-2609-0013',
      status: 'inProgress',
      labReceivedAt: new Date(),
      substanceAssignments: [{ groupKey: k1, employeeId: 'EA', name: 'A', acceptedAt: new Date() }],
      items: [{ seq: 1, sendToLab: true, sampleName: 'S', commonName: 'X' }],
      ...extra,
    });
    doc.save = async () => doc;
    return doc;
  };
  try {
    let doc = make();
    Petition.findOne = async () => doc;
    const whole = await withLabUser(LAB_HEAD, undefined, (headers) => invoke('/:id/assign', 'patch', {
      params: { id: 'P-2609-0013' }, body: { employeeId: 'EB', name: 'B' }, headers,
    }));
    assert.equal(whole.statusCode, 409);
    assert.equal(doc.substanceAssignments[0].acceptedAt instanceof Date, true);

    const claim = await withLabUser(ANALYST, new Date(Date.now() + 3600000), (headers) => invoke('/:id/claim', 'post', {
      params: { id: 'P-2609-0013' }, body: {}, headers,
    }));
    assert.equal(claim.statusCode, 409);
    assert.equal(doc.substanceAssignments.length, 1);

    doc = make({ assignedTo: { employeeId: 'EA', name: 'A' } });
    const reset = await withLabUser(LAB_HEAD, undefined, (headers) => invoke('/:id/lab-receive/reset', 'post', { params: { id: 'P-2609-0013' }, headers }));
    assert.equal(reset.statusCode, 200);
    assert.equal(doc.substanceAssignments.length, 0, 'reset = เริ่มรับใหม่ ล้างผู้รับรายกลุ่มด้วย');
    assert.equal(doc.assignedTo, undefined);
  } finally {
    Petition.findOne = originalFindOne;
  }
});

test('Security R3-3: /reassign validate employeeId และ groupKeys', async () => {
  const originalFindOne = Petition.findOne;
  const doc = new Petition({ petitionNo: 'P-2609-0014', status: 'inProgress', assignedTo: { employeeId: 'EA', name: 'A' }, items: [{ seq: 1, sendToLab: true, sampleName: 'S', commonName: 'X' }] });
  doc.save = async () => doc;
  try {
    Petition.findOne = async () => doc;
    const badKey = await withLabUser(LAB_HEAD, undefined, (headers) => invoke('/:id/reassign', 'patch', {
      params: { id: 'P-2609-0014' }, body: { employeeId: 'EB', name: 'B', groupKeys: ['nope||z'] }, headers,
    }));
    assert.equal(badKey.statusCode, 400);
    const badEmp = await withLabUser(LAB_HEAD, undefined, (headers) => invoke('/:id/reassign', 'patch', {
      params: { id: 'P-2609-0014' }, body: { employeeId: '{"$gt":""}', name: 'B', groupKeys: ['s||x'] }, headers,
    }));
    assert.equal(badEmp.statusCode, 400);
    const ok = await withLabUser(LAB_HEAD, undefined, (headers) => invoke('/:id/reassign', 'patch', {
      params: { id: 'P-2609-0014' }, body: { employeeId: 'EB', name: 'B', groupKeys: ['s||x'], allGroupKeys: ['s||x'] }, headers,
    }));
    assert.equal(ok.statusCode, 200);
  } finally {
    Petition.findOne = originalFindOne;
  }
});

test('Security R3-4: assign คนเดิมด้วย key ใหม่ที่ถูกครอบโดย key เก่าที่เริ่มแล้ว → คง acceptedAt ไม่ให้ entry ใหม่บัง', async () => {
  const originalFindOne = Petition.findOne;
  const legacy = 's||x';
  const k1 = 's||x@@2026-12-03';
  const k2 = 's||x@@2026-12-04';
  const started = new Date('2026-12-03T02:00:00Z');
  const doc = new Petition({
    petitionNo: 'P-2609-0015',
    status: 'inProgress',
    assignedTo: { employeeId: 'EA', name: 'A' },
    substanceAssignments: [{ groupKey: legacy, employeeId: 'EA', name: 'A', acceptedAt: started }, { groupKey: 'other||y', employeeId: 'EB', name: 'B' }],
    items: [{ seq: 1, sendToLab: true, sampleName: 'S', commonName: 'X' }, { seq: 2, sendToLab: true, sampleName: 'other', commonName: 'y' }],
  });
  doc.save = async () => doc;
  try {
    Petition.findOne = async () => doc;
    const res = await withLabUser(LAB_HEAD, undefined, (headers) => invoke('/:id/assign', 'patch', {
      params: { id: 'P-2609-0015' }, body: { employeeId: 'EA', name: 'A', groupKeys: [k1], allGroupKeys: [k1, k2, 'other||y'] }, headers,
    }));
    assert.equal(res.statusCode, 200);
    const e1 = doc.substanceAssignments.find((e) => e.groupKey === k1);
    assert.ok(e1 && e1.acceptedAt, 'entry ใหม่ของ k1 ได้ acceptedAt จาก key เก่า');
    const e2 = doc.substanceAssignments.find((e) => e.groupKey === k2);
    assert.ok(e2 && e2.employeeId === 'EA' && e2.acceptedAt, 'กลุ่มที่ key เก่ายังครอบ (k2) ไม่หาย');
    assert.ok(!doc.substanceAssignments.some((e) => e.groupKey === legacy), 'key เก่าถูกแตกเป็น exact แล้ว');
    // ย้าย k2 ที่เริ่มแล้วให้คนอื่น → 409
    const move = await withLabUser(LAB_HEAD, undefined, (headers) => invoke('/:id/assign', 'patch', {
      params: { id: 'P-2609-0015' }, body: { employeeId: 'EB', name: 'B', groupKeys: [k2], allGroupKeys: [k1, k2, 'other||y'] }, headers,
    }));
    assert.equal(move.statusCode, 409);
  } finally {
    Petition.findOne = originalFindOne;
  }
});

test('Recheck: งาน Re-check ที่เริ่มแล้ว เปลี่ยนผู้รับผ่าน /assign ได้ (200, ผู้รับใหม่ไม่มี acceptedAt); ไม่ใช่ Re-check → 409', async () => {
  const originalFindOne = Petition.findOne;
  const k1 = 's||x@@2026-12-03';
  const k2 = 's||x@@2026-12-03$$1';
  const make = (recheck) => {
    const doc = new Petition({
      petitionNo: 'P-2609-0016',
      status: 'inProgress',
      assignedTo: { employeeId: 'EA', name: 'A', acceptedAt: new Date('2026-12-03T02:00:00Z') },
      substanceAssignments: [
        { groupKey: k1, employeeId: 'EA', name: 'A', acceptedAt: new Date('2026-12-03T02:00:00Z') },
        { groupKey: k2, employeeId: 'EC', name: 'C' },
      ],
      items: [{ seq: 1, sendToLab: true, sampleName: 'S', commonName: 'X' }],
      ...(recheck ? { labRecheckRequestedAt: new Date(), labApprovedAt: new Date(Date.now() - 86400000), labRecheckCount: 1 } : {}),
    });
    doc.save = async () => doc;
    return doc;
  };
  try {
    let doc = make(true);
    Petition.findOne = async () => doc;
    const group = await withLabUser(LAB_HEAD, undefined, (headers) => invoke('/:id/assign', 'patch', {
      params: { id: 'P-2609-0016' }, body: { employeeId: 'EB', name: 'B', groupKeys: [k1], allGroupKeys: [k1, k2] }, headers,
    }));
    assert.equal(group.statusCode, 200, JSON.stringify(group.body));
    const e1 = doc.substanceAssignments.find((e) => e.groupKey === k1);
    assert.equal(e1.employeeId, 'EB');
    assert.equal(e1.acceptedAt, undefined, 'ผู้รับใหม่ต้องกดเริ่มงานเอง');

    doc = make(true);
    const whole = await withLabUser(LAB_HEAD, undefined, (headers) => invoke('/:id/assign', 'patch', {
      params: { id: 'P-2609-0016' }, body: { employeeId: 'EB', name: 'B' }, headers,
    }));
    assert.equal(whole.statusCode, 200, JSON.stringify(whole.body));
    assert.equal(doc.assignedTo.employeeId, 'EB');
    assert.ok(!doc.assignedTo.acceptedAt);

    doc = make(false);
    const blockedGroup = await withLabUser(LAB_HEAD, undefined, (headers) => invoke('/:id/assign', 'patch', {
      params: { id: 'P-2609-0016' }, body: { employeeId: 'EB', name: 'B', groupKeys: [k1], allGroupKeys: [k1, k2] }, headers,
    }));
    assert.equal(blockedGroup.statusCode, 409);
    const blockedWhole = await withLabUser(LAB_HEAD, undefined, (headers) => invoke('/:id/assign', 'patch', {
      params: { id: 'P-2609-0016' }, body: { employeeId: 'EB', name: 'B' }, headers,
    }));
    assert.equal(blockedWhole.statusCode, 409);
  } finally {
    Petition.findOne = originalFindOne;
  }
});

test('Regression QA R3: /assign ทั้งใบให้คนเดิมที่เริ่มกลุ่มแล้ว (ไม่มี assignedTo) → ไม่ล้าง acceptedAt; ย้าย/คืนต่อ → 409', async () => {
  const originalFindOne = Petition.findOne;
  const k = 's||x@@2026-12-02';
  const doc = new Petition({
    petitionNo: 'P-2609-0017',
    status: 'inProgress',
    substanceAssignments: [{ groupKey: k, employeeId: 'QA-E1', name: 'QA', acceptedAt: new Date('2026-12-02T02:00:00Z') }],
    items: [{ seq: 1, sendToLab: true, sampleName: 'S', commonName: 'X' }],
  });
  doc.save = async () => doc;
  try {
    Petition.findOne = async () => doc;
    const same = await withLabUser(LAB_HEAD, undefined, (headers) => invoke('/:id/assign', 'patch', {
      params: { id: 'P-2609-0017' }, body: { employeeId: 'QA-E1', name: 'QA' }, headers,
    }));
    assert.equal(same.statusCode, 200);
    assert.equal(doc.substanceAssignments.length, 1);
    assert.ok(doc.substanceAssignments[0].acceptedAt, 'สถานะเริ่มงานยังอยู่');
    const move = await withLabUser(LAB_HEAD, undefined, (headers) => invoke('/:id/assign', 'patch', {
      params: { id: 'P-2609-0017' }, body: { employeeId: 'QA-E2', name: 'QA2', groupKeys: [k], allGroupKeys: [k] }, headers,
    }));
    assert.equal(move.statusCode, 409);
    const back = await withLabUser(LAB_HEAD, undefined, (headers) => invoke('/:id/assign', 'delete', {
      params: { id: 'P-2609-0017' }, query: {}, headers,
    }));
    // ไม่มี assignedTo → DELETE คืนเอกสารเดิมโดยไม่แตะ (ไม่ถูกคืน pool)
    assert.ok([200, 409].includes(back.statusCode));
    assert.equal(doc.substanceAssignments.length, 1, 'ไม่ถูกคืน pool');
    assert.ok(doc.substanceAssignments[0].acceptedAt);
  } finally {
    Petition.findOne = originalFindOne;
  }
});

test('Security R4-1: status-petition-log ตั้งธง Re-check ไม่ได้ถ้ายังไม่มีผล; ธงที่ไม่มี labRecheckCount ไม่ทำให้ /assign ข้าม guard', async () => {
  const originalFindOne = Petition.findOne;
  const originalUpdate = Petition.updateOne;
  const k = 's||x@@2026-12-03';
  const doc = new Petition({
    petitionNo: 'P-2609-0018',
    status: 'inProgress',
    assignedTo: { employeeId: 'E77', name: 'Analyst A', acceptedAt: new Date() },
    substanceAssignments: [{ groupKey: k, employeeId: 'E77', name: 'Analyst A', acceptedAt: new Date() }],
    items: [{ seq: 1, sendToLab: true, sampleName: 'S', commonName: 'X' }],
  });
  doc.save = async () => doc;
  let updated = false;
  try {
    Petition.findOne = async () => doc;
    Petition.updateOne = async () => { updated = true; return {}; };
    const res = await withLabUser(ANALYST, undefined, (headers) => invoke('/status-petition-log', 'post', {
      body: { petitionId: 'P-2609-0018' }, headers,
    }));
    assert.equal(res.statusCode, 409, JSON.stringify(res.body));
    assert.equal(updated, false);
    assert.ok(!doc.labRecheckRequestedAt);

    // ธงค้าง (เช่นตั้งผ่านเส้นทางเก่า) แต่ไม่มี labRecheckCount → ไม่ถือเป็น Re-check จริง
    doc.labRecheckRequestedAt = new Date();
    const move = await withLabUser(LAB_HEAD, undefined, (headers) => invoke('/:id/assign', 'patch', {
      params: { id: 'P-2609-0018' }, body: { employeeId: 'E2', name: 'B', groupKeys: [k], allGroupKeys: [k] }, headers,
    }));
    assert.equal(move.statusCode, 409);
    assert.ok(doc.substanceAssignments[0].acceptedAt);
  } finally {
    Petition.findOne = originalFindOne;
    Petition.updateOne = originalUpdate;
  }
});

test('Security R4-3: /assign ทั้งใบ ผู้รับหลักเริ่มแล้วไม่มี entries → คนเดิมไม่แตะ acceptedAt, คนอื่น 409', async () => {
  const originalFindOne = Petition.findOne;
  const started = new Date('2026-12-03T02:00:00Z');
  const doc = new Petition({ petitionNo: 'P-2609-0019', status: 'inProgress', assignedTo: { employeeId: 'EA', name: 'A', acceptedAt: started }, items: [{ seq: 1, sendToLab: true, sampleName: 'S', commonName: 'X' }] });
  doc.save = async () => doc;
  try {
    Petition.findOne = async () => doc;
    const same = await withLabUser(LAB_HEAD, undefined, (headers) => invoke('/:id/assign', 'patch', {
      params: { id: 'P-2609-0019' }, body: { employeeId: 'EA', name: 'A' }, headers,
    }));
    assert.equal(same.statusCode, 200);
    assert.equal(doc.assignedTo.acceptedAt.getTime(), started.getTime());
    const other = await withLabUser(LAB_HEAD, undefined, (headers) => invoke('/:id/assign', 'patch', {
      params: { id: 'P-2609-0019' }, body: { employeeId: 'EB', name: 'B' }, headers,
    }));
    assert.equal(other.statusCode, 409);
  } finally {
    Petition.findOne = originalFindOne;
  }
});

test('Security R4-2: /lab-recheck ล้าง substanceAssignments (กลับเข้าคิว) และเก็บค่าเดิมใน audit', async () => {
  const PetitionAuditLog = require('../models/PetitionAuditLog');
  const QCTestResult = require('../models/QCTestResult');
  const originals = { findById: Petition.findById, auditCreate: PetitionAuditLog.create, qcFind: QCTestResult.find, qcDelete: QCTestResult.deleteMany };
  const doc = new Petition({
    petitionNo: 'P-2609-0020',
    status: 'inProgress',
    labCompletedAt: new Date(),
    assignedTo: { employeeId: 'EA', name: 'A', acceptedAt: new Date() },
    substanceAssignments: [{ groupKey: 's||x@@2026-12-03', employeeId: 'EA', name: 'A', acceptedAt: new Date() }],
    items: [{ seq: 1, sendToLab: true, sampleName: 'S', commonName: 'X' }],
  });
  doc.save = async () => doc;
  let audit;
  try {
    Petition.findById = async () => doc;
    PetitionAuditLog.create = async (row) => { audit = row; return row; };
    QCTestResult.find = () => ({ lean: async () => [], sort: () => ({ lean: async () => [] }) });
    QCTestResult.deleteMany = async () => ({});
    const res = await withLabUser(LAB_HEAD, undefined, (headers) => invoke('/:id/lab-recheck', 'post', {
      params: { id: 'x' }, body: { reason: 'ค่าเพี้ยน' }, headers,
    }));
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.equal(doc.substanceAssignments.length, 0);
    assert.equal(doc.assignedTo, undefined);
    assert.equal(doc.labRecheckCount, 1);
    assert.equal(audit.metadata.previousSubstanceAssignments.length, 1);
  } finally {
    Petition.findById = originals.findById;
    PetitionAuditLog.create = originals.auditCreate;
    QCTestResult.find = originals.qcFind;
    QCTestResult.deleteMany = originals.qcDelete;
  }
});

test('Security R5-N5: Re-check ที่ผู้รับรอบใหม่เริ่มแล้ว (แล้วถูก lab-reject จน recheck pending กลับมา) → /assign ย้ายไม่ได้; มอบคนเดิมไม่ล้าง acceptedAt', async () => {
  const originalFindOne = Petition.findOne;
  const k = 's||x@@2026-12-03';
  const requestedAt = new Date('2026-12-03T01:00:00Z');
  const make = (acceptedAt) => {
    const doc = new Petition({
      petitionNo: 'P-2609-0021',
      status: 'inProgress',
      labRecheckCount: 1,
      labRecheckRequestedAt: requestedAt,
      labApprovedAt: null,
      assignedTo: { employeeId: 'EA', name: 'A', ...(acceptedAt ? { acceptedAt } : {}) },
      substanceAssignments: [{ groupKey: k, employeeId: 'EA', name: 'A', ...(acceptedAt ? { acceptedAt } : {}) }, { groupKey: `${k}$$1`, employeeId: 'EC', name: 'C' }],
      items: [{ seq: 1, sendToLab: true, sampleName: 'S', commonName: 'X' }],
    });
    doc.save = async () => doc;
    return doc;
  };
  try {
    // เริ่มหลังสั่ง Re-check แล้ว → รอบนี้ปิดการเปลี่ยนผู้รับ
    let doc = make(new Date('2026-12-03T02:00:00Z'));
    Petition.findOne = async () => doc;
    const move = await withLabUser(LAB_HEAD, undefined, (headers) => invoke('/:id/assign', 'patch', {
      params: { id: 'P-2609-0021' }, body: { employeeId: 'EB', name: 'B', groupKeys: [k], allGroupKeys: [k, `${k}$$1`] }, headers,
    }));
    assert.equal(move.statusCode, 409);
    const same = await withLabUser(LAB_HEAD, undefined, (headers) => invoke('/:id/assign', 'patch', {
      params: { id: 'P-2609-0021' }, body: { employeeId: 'EA', name: 'A', groupKeys: [k], allGroupKeys: [k, `${k}$$1`] }, headers,
    }));
    assert.equal(same.statusCode, 200);
    assert.ok(doc.substanceAssignments.find((e) => e.groupKey === k).acceptedAt, 'มอบคนเดิมไม่ล้าง acceptedAt');

    // acceptedAt ก่อนสั่ง Re-check (ของรอบเก่า) → ยังย้ายได้ตามที่ผู้ใช้ต้องการ และผู้รับใหม่ไม่มี acceptedAt
    doc = make(new Date('2026-12-02T02:00:00Z'));
    const recheckMove = await withLabUser(LAB_HEAD, undefined, (headers) => invoke('/:id/assign', 'patch', {
      params: { id: 'P-2609-0021' }, body: { employeeId: 'EB', name: 'B', groupKeys: [k], allGroupKeys: [k, `${k}$$1`] }, headers,
    }));
    assert.equal(recheckMove.statusCode, 200, JSON.stringify(recheckMove.body));
    const e = doc.substanceAssignments.find((x) => x.groupKey === k);
    assert.equal(e.employeeId, 'EB');
    assert.equal(e.acceptedAt, undefined);
  } finally {
    Petition.findOne = originalFindOne;
  }
});

test('Security R5-N6: complete / lab-slip-complete / lab-approve / lab-reject ต้อง login แม้ไม่มี additionalSampleRequests', async () => {
  const originalFindById = Petition.findById;
  const doc = new Petition({ petitionNo: 'P-2609-0022', status: 'inProgress', labCompletedAt: new Date(), items: [{ seq: 1, sendToLab: true }] });
  doc.save = async () => doc;
  try {
    Petition.findById = async () => doc;
    const calls = [
      ['/:id/complete', { side: 'lab' }],
      ['/:id/lab-slip-complete', { slip: 'L1/69', itemSeqs: [1] }],
      ['/:id/lab-approve', {}],
      ['/:id/lab-reject', { note: 'แก้', actor: 'system' }],
    ];
    for (const [path, body] of calls) {
      const res = await withLabUser(null, undefined, (headers) => invoke(path, 'post', { params: { id: 'x' }, body, headers }));
      assert.equal(res.statusCode, 401, path);
    }
    assert.ok(doc.labCompletedAt, 'lab-reject ไม่ได้ล้างผล');
  } finally {
    Petition.findById = originalFindById;
  }
});

test('Security R5-Low: POST / ตัด field สถานะที่ระบบควบคุมออกจาก body', () => {
  const { withoutSystemManagedFields } = router;
  const out = withoutSystemManagedFields({ items: [1], note: 'x', labRecheckCount: 3, labRecheckRequestedAt: new Date(), assignedTo: { employeeId: 'E' }, labApprovedAt: new Date(), $where: '1', 'a.b': 1 });
  assert.deepEqual(Object.keys(out).sort(), ['items', 'note']);
});

test('Security F2: PATCH /:id ห้ามเขียน substanceAssignments / labCompletedSlips', async () => {
  for (const field of ['substanceAssignments', 'labCompletedSlips']) {
    const res = await withLabUser(LAB_HEAD, undefined, (headers) => invoke('/:id', 'patch', {
      params: { id: '6b0e6b43a8ba76918c8e2743' }, body: { [field]: [] }, headers,
    }));
    assert.equal(res.statusCode, 400, field);
  }
});

test('PATCH /:id/assign is read-only for non-head Lab staff', async () => {
  const res = await withLabUser(ANALYST, undefined, (headers) => invoke('/:id/assign', 'patch', {
    params: { id: 'P-2609-0001' },
    body: { employeeId: 'E1', name: 'Analyst' },
    headers,
  }));
  assert.equal(res.statusCode, 403);
});

test('PUT /lab-free-assign is head-only and rejects past or over-long windows', async () => {
  const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const denied = await withLabUser(ANALYST, undefined, (headers) => invoke('/lab-free-assign', 'put', { body: { until: future }, headers }));
  assert.equal(denied.statusCode, 403);
  const past = await withLabUser(LAB_HEAD, undefined, (headers) => invoke('/lab-free-assign', 'put', { body: { until: new Date(Date.now() - 1000).toISOString() }, headers }));
  assert.equal(past.statusCode, 400);
  const tooLong = await withLabUser(LAB_HEAD, undefined, (headers) => invoke('/lab-free-assign', 'put', { body: { until: new Date(Date.now() + 8 * 24 * 3600 * 1000).toISOString() }, headers }));
  assert.equal(tooLong.statusCode, 400);
});

test('POST /:id/claim needs an open free-assign window', async () => {
  const expired = new Date(Date.now() - 1000);
  const res = await withLabUser(ANALYST, expired, (headers) => invoke('/:id/claim', 'post', { params: { id: 'P-2609-0001' }, headers }));
  assert.equal(res.statusCode, 403);
  assert.match(res.body.error.message, /มอบหมายอิสระ/);
});

test('POST /:id/claim refuses work that already has an assignee', async () => {
  const originalFindOne = Petition.findOne;
  try {
    Petition.findOne = async () => ({ status: 'inProgress', labReceivedAt: new Date(), assignedTo: { employeeId: 'E1', name: 'Someone' } });
    const res = await withLabUser(ANALYST, new Date(Date.now() + 3600 * 1000), (headers) => invoke('/:id/claim', 'post', { params: { id: 'P-2609-0001' }, headers }));
    assert.equal(res.statusCode, 409);
    assert.match(res.body.error.message, /มีผู้รับงานนี้แล้ว/);
  } finally {
    Petition.findOne = originalFindOne;
  }
});

test('POST /:id/claim assigns the work to the logged-in analyst, ignoring body identity', async () => {
  const originalFindOne = Petition.findOne;
  const doc = {
    _id: 'doc-1',
    status: 'pendingReview',
    sampleSentAt: new Date(),
    labReceivedAt: new Date(),
    items: [{ seq: 1, sendToLab: true, sampleId: '3450' }],
    markModified() {},
    async save() { throw new Error('stop-after-assign'); },
  };
  try {
    Petition.findOne = (query) => query?.['items.sampleId'] ? { lean: async () => null } : doc;
    const res = await withLabUser(ANALYST, new Date(Date.now() + 3600 * 1000), (headers) => invoke('/:id/claim', 'post', {
      params: { id: 'P-2609-0001' },
      body: { employeeId: 'HACK', machines: [] },
      headers,
    }));
    assert.match(res.body.error.message, /stop-after-assign/);
    assert.equal(doc.assignedTo.employeeId, 'E77');
    assert.equal(doc.items[0].sampleId, '3450');
    assert.equal(doc.assignedTo.name, 'Analyst A');
    assert.equal(doc.assignedTo.assignedBy, 'Analyst A');
    assert.equal(doc.assignedTo.acceptedAt, undefined);
    assert.equal(doc.status, 'inProgress');
  } finally {
    Petition.findOne = originalFindOne;
  }
});


test('PATCH /:id cannot bypass Lab receipt through a general update', async () => {
  const res = await invoke('/:id', 'patch', {
    params: { id: 'P-2609-0001' },
    body: { assignedTo: { employeeId: 'E1', name: 'Analyst' } },
  });
  assert.equal(res.statusCode, 400);
});

test('POST / rejects non-production sendToLab override without item note before creating petition', async () => {
  const originals = {
    configFindOne: DocumentNumberConfig.findOne,
    petitionFindOne: Petition.findOne,
    petitionCreate: Petition.create,
  };
  let createCalled = false;
  try {
    DocumentNumberConfig.findOne = () => ({ lean: async () => null });
    Petition.findOne = () => ({ sort: () => ({ lean: async () => null }) });
    Petition.create = async () => {
      createCalled = true;
      throw new Error('create should not be called');
    };

    const res = await invoke('/', 'post', {
      body: {
        dept: 'fg',
        submittedBy: { name: 'FG User', department: 'FG' },
        deliveredBy: { name: 'Runner' },
        items: [{ seq: 2, sampleName: 'Sample B', batchNo: 'B-002', sendToLab: true, note: '' }],
      },
    });

    assert.equal(res.statusCode, 400);
    assert.match(res.body.error.message, /เหตุผล/);
    assert.equal(createCalled, false);
  } finally {
    DocumentNumberConfig.findOne = originals.configFindOne;
    Petition.findOne = originals.petitionFindOne;
    Petition.create = originals.petitionCreate;
  }
});

test('PATCH /:id rejects non-production sendToLab override without item note before updating petition', async () => {
  const originals = {
    petitionFindById: Petition.findById,
    petitionFindByIdAndUpdate: Petition.findByIdAndUpdate,
  };
  let updateCalled = false;
  try {
    Petition.findById = async () => ({
      _id: 'petition-1',
      petitionNo: 'P-2609-0001',
      dept: 'fg',
      status: 'deliveringQC',
      submittedBy: { name: 'FG User', department: 'FG' },
      deliveredBy: { name: 'Runner' },
      items: [{ seq: 1, sampleName: 'Sample A', batchNo: 'B-001' }],
      toObject() {
        return { ...this };
      },
    });
    Petition.findByIdAndUpdate = async () => {
      updateCalled = true;
      throw new Error('update should not be called');
    };

    const res = await invoke('/:id', 'patch', {
      params: { id: 'petition-1' },
      body: {
        dept: 'fg',
        submittedBy: { name: 'FG User', department: 'FG' },
        deliveredBy: { name: 'Runner' },
        items: [{ seq: 1, sampleName: 'Sample A', batchNo: 'B-001', sendToLab: false, note: '' }],
      },
    });

    assert.equal(res.statusCode, 400);
    assert.match(res.body.error.message, /เหตุผล/);
    assert.equal(updateCalled, false);
  } finally {
    Petition.findById = originals.petitionFindById;
    Petition.findByIdAndUpdate = originals.petitionFindByIdAndUpdate;
  }
});

test('latestDeliverableRevision follows repeated rejected resubmissions', async () => {
  const originalFindOne = Petition.findOne;
  const rejectedChild = { _id: 'petition-2', status: 'rejected' };
  const activeChild = { _id: 'petition-3', status: 'deliveringQC' };
  try {
    Petition.findOne = (query) => ({
      sort: () => ({
        lean: async () => query.revisionOf === 'petition-1' ? rejectedChild : activeChild,
      }),
    });

    const result = await router.latestDeliverableRevision({ _id: 'petition-1', status: 'rejected' });

    assert.equal(result._id, 'petition-3');
  } finally {
    Petition.findOne = originalFindOne;
  }
});


// Production แก้คำขอที่อยู่ใน LIS แล้วแบบเพิ่ม/ลดรายการ → บันทึกทับใบเดิม ไม่สร้างใบใหม่
test('POST / refuses a second petition for a production request that is already in LIS', async () => {
  const originals = { findOne: Petition.findOne, create: Petition.create };
  let query;
  let created = false;
  try {
    Petition.findOne = (q) => {
      query = q;
      return { select: () => ({ lean: async () => ({ _id: 'p179', petitionNo: 'P-2611-0179' }) }) };
    };
    Petition.create = async () => { created = true; };
    const res = await invoke('/', 'post', {
      body: {
        dept: 'production',
        submittedBy: { name: 'Prod', department: 'ผลิต 05' },
        items: [{ seq: 1, sampleName: 'A', commonName: 'A', batchNo: 'B-1', productionDate: '2026-11-27', sendToQc: true, sendToLab: true }],
        productionWorkflow: { requestNo: 'SA26112607033519' },
      },
    });
    assert.equal(res.statusCode, 409);
    assert.equal(res.body.existingPetitionNo, 'P-2611-0179');
    assert.equal(created, false);
    assert.equal(query['productionWorkflow.requestNo'], 'SA26112607033519');
    assert.equal(query.deletedAt, null);
  } finally {
    Petition.findOne = originals.findOne;
    Petition.create = originals.create;
  }
});

test('POST / with replacePetitionNo overwrites the existing production petition instead of creating one', async () => {
  const LabRequest = require('../models/LabRequest');
  const originals = { findOne: Petition.findOne, findOneAndUpdate: Petition.findOneAndUpdate, create: Petition.create, labFindOne: LabRequest.findOne };
  const existing = {
    _id: 'p1', petitionNo: 'P-2611-0001', status: 'deliveringQC', __v: 3,
    submittedBy: { name: 'Prod', department: 'ผลิต 01' },
    productionWorkflow: { requestNo: 'SA1' },
    items: [{ seq: 1, sampleName: 'A', batchNo: 'B-1', sampleId: 'S-1' }],
  };
  existing.toObject = () => existing;
  let update;
  let created = false;
  try {
    Petition.findOne = async () => existing;
    Petition.findOneAndUpdate = async (query, change) => {
      assert.deepEqual(query, { _id: 'p1', status: 'deliveringQC', __v: 3 });
      update = change.$set;
      const saved = { ...existing, ...change.$set };
      return { ...saved, toObject: () => saved };
    };
    Petition.create = async () => { created = true; };
    LabRequest.findOne = () => ({ sort: () => ({ lean: async () => null }) });
    const items = [
      { seq: 1, sampleName: 'A', commonName: 'A', batchNo: 'B-1', productionDate: '2026-11-03', sendToQc: true, sendToLab: false },
      { seq: 2, sampleName: 'A', commonName: 'A', batchNo: 'B-2', productionDate: '2026-11-03', sendToQc: true, sendToLab: false },
    ];
    const body = { dept: 'production', submittedBy: { name: 'Prod', department: 'ผลิต 01' }, items, replacePetitionNo: 'P-2611-0001', productionWorkflow: { requestNo: 'SA1' } };
    const res = await invoke('/', 'post', { body });
    assert.equal(res.statusCode, 200);
    assert.equal(created, false);
    assert.equal(res.body.petitionNo, 'P-2611-0001');
    assert.deepEqual(update.items.map((it) => it.batchNo), ['B-1', 'B-2']);
    assert.equal(update.items[0].sampleId, 'S-1');
    assert.equal(res.body.existingLabRequestId, null);

    const mismatch = await invoke('/', 'post', { body: { ...body, productionWorkflow: { requestNo: 'OTHER' } } });
    assert.equal(mismatch.statusCode, 403);
  } finally {
    Petition.findOne = originals.findOne;
    Petition.findOneAndUpdate = originals.findOneAndUpdate;
    Petition.create = originals.create;
    LabRequest.findOne = originals.labFindOne;
  }
});


test('POST /:id/lab-slip-approve ออกผลเฉพาะใบนำส่งที่บันทึกแล้ว (L153 ก่อน L154)', async () => {
  const PetitionAuditLog = require('../models/PetitionAuditLog');
  const originals = { findById: Petition.findById, auditCreate: PetitionAuditLog.create };
  const doc = {
    _id: 'p1', petitionNo: 'P-1', status: 'inProgress', reviewHistory: [],
    labCompletedSlips: [{ slip: 'L153/69', itemSeqs: [1], completedAt: new Date(), completedBy: 'Analyst A' }],
    markModified() {}, async save() { return this; },
  };
  PetitionAuditLog.create = async () => ({});
  Petition.findById = async () => doc;
  try {
    await withLabUser(ANALYST, undefined, async (headers) => {
      const res = await invoke('/:id/lab-slip-approve', 'post', { params: { id: 'p1' }, body: { slip: 'L153/69' }, headers });
      assert.equal(res.statusCode, 403);
    });
    await withLabUser(LAB_HEAD, undefined, async (headers) => {
      const missing = await invoke('/:id/lab-slip-approve', 'post', { params: { id: 'p1' }, body: { slip: 'L154/69' }, headers });
      assert.equal(missing.statusCode, 400);
      const ok = await invoke('/:id/lab-slip-approve', 'post', { params: { id: 'p1' }, body: { slip: 'L153/69' }, headers });
      assert.equal(ok.statusCode, 200);
      assert.equal(doc.labCompletedSlips[0].approvedBy, 'Lab Head');
      assert.ok(doc.labCompletedSlips[0].approvedAt);
      const again = await invoke('/:id/lab-slip-approve', 'post', { params: { id: 'p1' }, body: { slip: 'L153/69' }, headers });
      assert.equal(again.statusCode, 400);
    });
    const own = { ...doc, labCompletedSlips: [{ slip: 'L153/69', itemSeqs: [1], completedAt: new Date(), completedBy: 'Lab Head' }] };
    Petition.findById = async () => own;
    await withLabUser(LAB_HEAD, undefined, async (headers) => {
      const res = await invoke('/:id/lab-slip-approve', 'post', { params: { id: 'p1' }, body: { slip: 'L153/69' }, headers });
      assert.equal(res.statusCode, 409);
    });
  } finally {
    Petition.findById = originals.findById;
    PetitionAuditLog.create = originals.auditCreate;
  }
});

test('lab-slip-complete/approve: เลข L เดียวกันแต่คนละชุด (บน/ล่าง) เป็นคนละใบ ไม่กระทบกัน', async () => {
  const PetitionAuditLog = require('../models/PetitionAuditLog');
  const originals = { findById: Petition.findById, auditCreate: PetitionAuditLog.create };
  const top = 'L179/69 (ตัวอย่างบน)';
  const bottom = 'L179/69 (ตัวอย่างล่าง)';
  const labSlipAbnormal = require('../lib/labSlipAbnormal');
  const origAbnormal = labSlipAbnormal.isLabSlipAbnormal;
  labSlipAbnormal.isLabSlipAbnormal = async () => false;
  test.after(() => { labSlipAbnormal.isLabSlipAbnormal = origAbnormal; });
  const doc = {
    _id: 'p1', petitionNo: 'P-1', status: 'inProgress', reviewHistory: [],
    assignedTo: { employeeId: 'E77', name: 'Analyst A' },
    items: [{ seq: 1, sendToLab: true, labReportNo: 'R1' }, { seq: 2, sendToLab: true, labReportNo: 'R2' }],
    labCompletedSlips: [{ slip: top, itemSeqs: [1], completedAt: new Date(), completedBy: 'Analyst A' }],
    markModified() {}, async save() { return this; },
  };
  PetitionAuditLog.create = async () => ({});
  Petition.findById = async () => doc;
  try {
    await withLabUser(ANALYST, undefined, async (headers) => {
      const res = await invoke('/:id/lab-slip-complete', 'post', { params: { id: 'p1' }, body: { slip: bottom, itemSeqs: [2] }, headers });
      assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    });
    assert.deepEqual(doc.labCompletedSlips.map((s) => [s.slip, s.itemSeqs]), [[top, [1]], [bottom, [2]]]);
    await withLabUser(LAB_HEAD, undefined, async (headers) => {
      const ok = await invoke('/:id/lab-slip-approve', 'post', { params: { id: 'p1' }, body: { slip: top }, headers });
      assert.equal(ok.statusCode, 200, JSON.stringify(ok.body));
    });
    assert.ok(doc.labCompletedSlips.find((s) => s.slip === top).approvedAt);
    assert.equal(doc.labCompletedSlips.find((s) => s.slip === bottom).approvedAt, undefined);
  } finally {
    Petition.findById = originals.findById;
    PetitionAuditLog.create = originals.auditCreate;
  }
});

test('POST /:id/lab-slip-approve งานที่หัวหน้า Lab ทดสอบ ต้องให้ Lab Approver ออกผล', async () => {
  const PetitionAuditLog = require('../models/PetitionAuditLog');
  const originals = { findById: Petition.findById, auditCreate: PetitionAuditLog.create };
  const APPROVER = { _id: 'u-ap', email: 'ap@lab.test', name: 'Approver', roles: ['lab-analyze', 'lab-approver'], status: 'active' };
  const mk = (completedBy) => ({
    _id: 'p1', petitionNo: 'P-1', status: 'inProgress', reviewHistory: [],
    labCompletedSlips: [{ slip: 'L153/69', itemSeqs: [1], completedAt: new Date(), completedBy }],
    markModified() {}, async save() { return this; },
  });
  PetitionAuditLog.create = async () => ({});
  try {
    // ผู้ทดสอบเป็นหัวหน้า Lab (dev synthetic email ระบุ role ได้โดยไม่ต้องใช้ DB)
    const headDoc = mk('lab-head.dev@icpladda.com');
    Petition.findById = async () => headDoc;
    await withLabUser(LAB_HEAD, undefined, async (headers) => {
      const res = await invoke('/:id/lab-slip-approve', 'post', { params: { id: 'p1' }, body: { slip: 'L153/69' }, headers });
      assert.equal(res.statusCode, 403);
    });
    await withLabUser(APPROVER, undefined, async (headers) => {
      const res = await invoke('/:id/lab-slip-approve', 'post', { params: { id: 'p1' }, body: { slip: 'L153/69' }, headers });
      assert.equal(res.statusCode, 200);
      assert.equal(headDoc.labCompletedSlips[0].approvedBy, 'Approver');
    });
    // งานของ analyst ทั่วไป: Lab Approver ออกผลไม่ได้
    Petition.findById = async () => mk('Analyst A');
    await withLabUser(APPROVER, undefined, async (headers) => {
      const res = await invoke('/:id/lab-slip-approve', 'post', { params: { id: 'p1' }, body: { slip: 'L153/69' }, headers });
      assert.equal(res.statusCode, 403);
    });
  } finally {
    Petition.findById = originals.findById;
    PetitionAuditLog.create = originals.auditCreate;
  }
});


// ===== ส่งตัวอย่างทีละใบนำส่ง =====
function slipPetition(extra = {}) {
  return {
    _id: 'ps1', petitionNo: 'P-2612-0003', status: 'deliveringQC', __v: 1, dept: 'production',
    routeTargets: ['qc', 'lab'],
    items: [
      { seq: 1, sampleName: 'A', commonName: 'A', batchNo: 'B1', sendToQc: false, sendToLab: true },
      { seq: 2, sampleName: 'A', commonName: 'A', batchNo: 'B2', sendToQc: false, sendToLab: true },
    ],
    sampleLabelNumbers: { year: 2569, lab: 'L174', groups: [{ key: 'B1|', lab: 'L174' }, { key: 'B2|', lab: 'L175' }] },
    ...extra,
  };
}

async function withDeliverStubs(before, run) {
  const PetitionAuditLog = require('../models/PetitionAuditLog');
  const originals = { findOne: Petition.findOne, fou: Petition.findOneAndUpdate, audit: PetitionAuditLog.create };
  const calls = { updates: [], audits: [] };
  Petition.findOne = () => ({ lean: async () => before });
  Petition.findOneAndUpdate = async (query, change) => {
    calls.updates.push({ query, change });
    const doc = { ...before, ...(change.$set || {}) };
    if (change.$push?.labelDeliveries) doc.labelDeliveries = [...(before.labelDeliveries || []), ...change.$push.labelDeliveries.$each];
    return doc;
  };
  PetitionAuditLog.create = async (entry) => { calls.audits.push(entry); return entry; };
  try { return await run(calls); } finally {
    Petition.findOne = originals.findOne;
    Petition.findOneAndUpdate = originals.fou;
    PetitionAuditLog.create = originals.audit;
  }
}

test('PATCH /:id/deliver ส่งทีละใบนำส่ง: ใบแรกยังไม่ตั้ง sampleSentAt และบันทึก audit ต่อใบ', async () => {
  await withDeliverStubs(slipPetition(), async (calls) => {
    const res = await invoke('/:id/deliver', 'patch', { params: { id: 'ps1' }, body: { label: 'L174/69', actor: 'Runner' } });
    assert.equal(res.statusCode, 200);
    const change = calls.updates[0].change;
    assert.deepEqual(change.$push.labelDeliveries.$each.map((e) => e.key), ['B1|']);
    assert.equal(change.$set, undefined);
    assert.equal(res.body.status, 'deliveringQC');
    assert.match(calls.audits[0].note, /L174\/69 \(1\/2\)/);
    assert.equal(calls.audits[0].metadata.partial, true);
  });
});

test('PATCH /:id/deliver ส่งใบสุดท้ายแล้วคำร้องเป็น sampleSent', async () => {
  const before = slipPetition({ labelDeliveries: [{ key: 'B1|', sentAt: new Date() }] });
  await withDeliverStubs(before, async (calls) => {
    const res = await invoke('/:id/deliver', 'patch', { params: { id: 'ps1' }, body: { labelKeys: ['B2|'] } });
    assert.equal(res.statusCode, 200);
    assert.equal(calls.updates[0].change.$set.status, 'sampleSent');
    assert.ok(calls.updates[0].change.$set.sampleSentAt);
    assert.equal(calls.audits[0].event, 'statusChanged');
  });
});

test('PATCH /:id/deliver ส่งป้ายใหม่ได้แม้ป้ายก่อนหน้ารับแล้ว โดยไม่ถอยสถานะงาน', async () => {
  const before = slipPetition({
    status: 'inProgress',
    labelDeliveries: [{ key: 'B1|', sentAt: new Date() }],
    labelReceipts: [{ key: 'B1|', side: 'lab', receivedAt: new Date() }],
  });
  await withDeliverStubs(before, async (calls) => {
    const res = await invoke('/:id/deliver', 'patch', { params: { id: 'ps1' }, body: { labelKeys: ['B2|'] } });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.deepEqual(calls.updates[0].change.$push.labelDeliveries.$each.map((e) => e.key), ['B2|']);
    assert.equal(calls.updates[0].change.$set?.status, undefined);
    assert.equal(res.body.status, 'inProgress');
  });
});

test('PATCH /:id/deliver ป้ายที่รับแล้วตอบ ALREADY_RECEIVED แต่ไม่ปนป้ายอื่น', async () => {
  const before = slipPetition({ status: 'inProgress', labelReceipts: [{ key: 'B1|', side: 'lab', receivedAt: new Date() }] });
  await withDeliverStubs(before, async (calls) => {
    const received = await invoke('/:id/deliver', 'patch', { params: { id: 'ps1' }, body: { labelKeys: ['B1|'] } });
    assert.equal(received.statusCode, 409);
    assert.equal(received.body.error.code, 'ALREADY_RECEIVED');
    const other = await invoke('/:id/deliver', 'patch', { params: { id: 'ps1' }, body: { labelKeys: ['B2|'] } });
    assert.equal(other.statusCode, 200, JSON.stringify(other.body));
    assert.equal(calls.updates.length, 1);
  });
});

test('PATCH /:id/deliver ส่งใบนำส่งเดิมซ้ำ → 409 ไม่บันทึกซ้ำ', async () => {
  const before = slipPetition({ labelDeliveries: [{ key: 'B1|', sentAt: new Date() }] });
  await withDeliverStubs(before, async (calls) => {
    const res = await invoke('/:id/deliver', 'patch', { params: { id: 'ps1' }, body: { label: 'L174' } });
    assert.equal(res.statusCode, 409);
    assert.equal(res.body.error.code, 'ALREADY_SENT');
    assert.equal(calls.updates.length, 0);
  });
});

test('PATCH /:id/deliver คำร้องเก่าไม่มีเลขใบนำส่ง ส่งทั้งคำร้องแบบเดิม', async () => {
  const before = slipPetition({ sampleLabelNumbers: undefined });
  await withDeliverStubs(before, async (calls) => {
    const res = await invoke('/:id/deliver', 'patch', { params: { id: 'ps1' }, body: {} });
    assert.equal(res.statusCode, 200);
    assert.equal(calls.updates[0].change.$set.status, 'sampleSent');
    assert.equal(calls.updates[0].change.$push, undefined);
  });
});

test('PATCH /:id/receive รับป้ายที่ยังไม่ได้สแกนส่ง → 409', async () => {
  const before = slipPetition({
    items: [
      { seq: 1, sampleName: 'A', commonName: 'A', batchNo: 'B1', sendToQc: true, sendToLab: false },
      { seq: 2, sampleName: 'A', commonName: 'A', batchNo: 'B2', sendToQc: true, sendToLab: false },
    ],
    routeTargets: ['qc'],
    sampleLabelNumbers: { year: 2569, qc: 'P358', groups: [{ key: 'B1|', qc: 'P358' }, { key: 'B2|', qc: 'P359' }] },
    labelDeliveries: [{ key: 'B1|', sentAt: new Date() }],
  });
  await withDeliverStubs(before, async (calls) => {
    const res = await invoke('/:id/receive', 'patch', { params: { id: 'ps1' }, body: { side: 'qc', labelKeys: ['B2|'] } });
    assert.equal(res.statusCode, 409, JSON.stringify(res.body));
    assert.match(res.body.error.message, /P359\/69 ยังไม่ได้สแกนส่ง/);
    assert.equal(calls.updates.length, 0);
    const ok = await invoke('/:id/receive', 'patch', { params: { id: 'ps1' }, body: { side: 'qc', labelKeys: ['B1|'] } });
    assert.equal(ok.statusCode, 200, JSON.stringify(ok.body));
  });
});

test('POST /receive-batch รับหลายคำร้องแบบ partial success, trusted actor, retry idempotent และเรียงตาม input', async () => {
  const PetitionAuditLog = require('../models/PetitionAuditLog');
  const originals = { findOne: Petition.findOne, findOneAndUpdate: Petition.findOneAndUpdate, userFindById: User.findById, audit: PetitionAuditLog.create, secret: process.env.LIS_SESSION_SECRET };
  const rows = new Map([
    ['P-B1', slipPetition({ _id: 'b1', petitionNo: 'P-B1', status: 'sampleSent', routeTargets: ['qc'], sampleLabelNumbers: undefined, sampleSentAt: new Date(), items: [{ seq: 1, sendToQc: true }] })],
    ['P-B2', slipPetition({ _id: 'b2', petitionNo: 'P-B2', status: 'success', routeTargets: ['qc'], sampleLabelNumbers: undefined, items: [{ seq: 1, sendToQc: true }] })],
  ]);
  const audits = [];
  try {
    process.env.LIS_SESSION_SECRET = 'receive-batch-test-secret';
    User.findById = () => ({ lean: async () => ({ email: 'qc@test', name: 'Trusted QC', roles: ['qc-staff'], status: 'active' }) });
    Petition.findOne = (query) => ({ lean: async () => rows.get(query.petitionNo) });
    Petition.findOneAndUpdate = async (query, change) => {
      const before = rows.get(query.petitionNo);
      if (!before || before.__v !== query.__v) return null;
      const doc = { ...before, ...change.$set, __v: before.__v + 1 };
      rows.set(query.petitionNo, doc);
      return doc;
    };
    PetitionAuditLog.create = async (entry) => { audits.push(entry); return entry; };
    const request = { authenticatedUser: { email: 'qc@test', name: 'Trusted QC', roles: ['qc-staff'], status: 'active' }, body: { side: 'qc', actor: 'Forged', entries: [{ petitionId: 'P-B1' }, { petitionId: 'P-B2' }] }, headers: { cookie: `lis_session=${createLisSessionCookieValue('507f1f77bcf86cd799439014')}` } };
    const first = await invoke('/receive-batch', 'post', request);
    assert.equal(first.statusCode, 200);
    assert.deepEqual(first.body.results.map((r) => [r.petitionId, r.ok]), [['P-B1', true], ['P-B2', false]]);
    assert.equal(first.body.results[1].error, 'ไม่สามารถรับได้: สถานะปัจจุบันคือ success');
    assert.equal(rows.get('P-B1').qcReceivedBy, 'Trusted QC');
    assert.equal(audits.length, 1);
    assert.equal(audits[0].actor, 'Trusted QC');

    const retry = await invoke('/receive-batch', 'post', { ...request, body: { side: 'qc', entries: [{ petitionId: 'P-B1' }] } });
    assert.equal(retry.body.results[0].ok, true);
    assert.equal(audits.length, 1, 'retry must not duplicate audit');
  } finally {
    Petition.findOne = originals.findOne;
    Petition.findOneAndUpdate = originals.findOneAndUpdate;
    User.findById = originals.userFindById;
    if (originals.secret === undefined) delete process.env.LIS_SESSION_SECRET; else process.env.LIS_SESSION_SECRET = originals.secret;
    PetitionAuditLog.create = originals.audit;
  }
});

test('POST /receive-batch validates auth, cap, malformed and duplicate group entries', async () => {
  const original = User.findOne;
  try {
    User.findOne = () => ({ lean: async () => null });
    assert.equal((await invoke('/receive-batch', 'post', { body: { side: 'qc', entries: [{ petitionId: 'P1' }] } })).statusCode, 401);
    assert.equal((await invoke('/receive-batch', 'post', { body: { side: 'qc', entries: [] } })).statusCode, 400);
    assert.equal((await invoke('/receive-batch', 'post', { body: { side: 'qc', entries: Array.from({ length: 51 }, (_, i) => ({ petitionId: `P${i}` })) } })).statusCode, 400);
    assert.equal((await invoke('/receive-batch', 'post', { body: { side: 'qc', entries: [{ petitionId: 'P1', labelKeys: ['B1|'] }, { petitionId: 'P1', labelKeys: ['B1|'] }] } })).statusCode, 400);
    assert.equal((await invoke('/receive-batch', 'post', { body: { side: 'wrong', entries: [{ petitionId: 'P1' }] } })).statusCode, 400);
    assert.equal((await invoke('/receive-batch', 'post', { body: { side: 'lab', entries: [{ petitionId: 'P1', sampleNumbers: [{ itemSeq: 'x', sampleId: '' }] }] } })).statusCode, 400);
  } finally { User.findOne = original; }
});

test('POST /receive-batch rejects a forged X-LIS-User without a signed session', async () => {
  const original = User.findOne;
  try {
    User.findOne = () => ({ lean: async () => ({ email: 'qc@test', roles: ['qc-staff'], status: 'active' }) });
    const res = await invoke('/receive-batch', 'post', { headers: { 'X-LIS-User': 'qc@test' }, body: { side: 'qc', entries: [{ petitionId: 'P1' }] } });
    assert.equal(res.statusCode, 401);
  } finally { User.findOne = original; }
});

test('POST /receive-batch enforces side role and keeps per-petition version race as an entry failure', async () => {
  const originals = { findOne: Petition.findOne, findOneAndUpdate: Petition.findOneAndUpdate, userFindOne: User.findOne };
  const before = slipPetition({ petitionNo: 'P-RACE', status: 'sampleSent', routeTargets: ['qc'], sampleLabelNumbers: undefined, sampleSentAt: new Date(), items: [{ seq: 1, sendToQc: true }] });
  try {
    Petition.findOne = () => ({ lean: async () => before });
    Petition.findOneAndUpdate = async () => null;
    User.findOne = () => ({ lean: async () => ({ email: 'lab@test', name: 'Lab only', roles: ['lab-analyze'], status: 'active' }) });
    const denied = await invoke('/receive-batch', 'post', { authenticatedUser: { email: 'lab@test', name: 'Lab only', roles: ['lab-analyze'], status: 'active' }, body: { side: 'qc', entries: [{ petitionId: 'P-RACE' }] } });
    assert.equal(denied.statusCode, 200);
    assert.equal(denied.body.results[0].ok, false);
    assert.equal(denied.body.results[0].error, 'ไม่พบคำร้อง');

    User.findOne = () => ({ lean: async () => ({ email: 'qc@test', name: 'QC', roles: ['qc-staff'], status: 'active' }) });
    const raced = await invoke('/receive-batch', 'post', { authenticatedUser: { email: 'qc@test', name: 'QC', roles: ['qc-staff'], status: 'active' }, body: { side: 'qc', entries: [{ petitionId: 'P-RACE' }] } });
    assert.equal(raced.body.results[0].ok, false);
    assert.match(raced.body.results[0].error, /เปลี่ยนแปลงแล้ว/);
  } finally {
    Petition.findOne = originals.findOne;
    Petition.findOneAndUpdate = originals.findOneAndUpdate;
    User.findOne = originals.userFindOne;
  }
});

test('POST /receive-batch unauthorized cannot distinguish missing, active or closed petitions in mixed input', async () => {
  const originals = { findOne: Petition.findOne, userFindOne: User.findOne };
  const rows = new Map([
    ['P-ACTIVE', slipPetition({ petitionNo: 'P-ACTIVE', status: 'sampleSent', routeTargets: ['qc'] })],
    ['P-CLOSED', slipPetition({ petitionNo: 'P-CLOSED', status: 'success', routeTargets: ['qc'] })],
  ]);
  try {
    Petition.findOne = (query) => ({ lean: async () => rows.get(query.petitionNo) });
    User.findOne = () => ({ lean: async () => ({ email: 'lab@test', name: 'Lab only', roles: ['lab-analyze'], status: 'active' }) });
    const denied = await invoke('/receive-batch', 'post', {
      authenticatedUser: { email: 'lab@test', name: 'Lab only', roles: ['lab-analyze'], status: 'active' },
      body: { side: 'qc', entries: [{ petitionId: 'P-MISSING' }, { petitionId: 'P-CLOSED' }, { petitionId: 'P-ACTIVE' }] },
    });
    assert.equal(denied.statusCode, 200);
    assert.deepEqual(denied.body.results, [
      { petitionId: 'P-MISSING', ok: false, error: 'ไม่พบคำร้อง' },
      { petitionId: 'P-CLOSED', ok: false, error: 'ไม่พบคำร้อง' },
      { petitionId: 'P-ACTIVE', ok: false, error: 'ไม่พบคำร้อง' },
    ]);

    User.findOne = () => ({ lean: async () => ({ email: 'qc@test', name: 'QC', roles: ['qc-staff'], status: 'active' }) });
    const authorized = await invoke('/receive-batch', 'post', {
      authenticatedUser: { email: 'qc@test', name: 'QC', roles: ['qc-staff'], status: 'active' }, body: { side: 'qc', entries: [{ petitionId: 'P-CLOSED' }] },
    });
    assert.equal(authorized.body.results[0].error, 'ไม่สามารถรับได้: สถานะปัจจุบันคือ success');
  } finally {
    Petition.findOne = originals.findOne;
    User.findOne = originals.userFindOne;
  }
});


// ===== QC ยังไม่ยืนยันค่า ถพ. → Lab ส่งบันทึกผลไม่ได้ =====
function sgDoc(extra = {}) {
  const doc = {
    _id: 'sg1', petitionNo: 'P-2612-0100', status: 'inProgress', submittedBy: { department: 'LDI' },
    labReceivedAt: new Date(), qcReceivedAt: new Date(),
    items: [
      { seq: 1, sampleName: 'A', commonName: 'CYPERMETHRIN 25% W/V EC', batchNo: 'W1', sendToLab: true, sendToQc: true },
      { seq: 2, sampleName: 'B', commonName: 'CARBOFURAN 3% GR', batchNo: 'G1', sendToLab: true, sendToQc: true },
    ],
    markModified() {}, async save() { this.saved = true; return this; },
    ...extra,
  };
  return doc;
}

async function withSgDoc(doc, run) {
  const PetitionAuditLog = require('../models/PetitionAuditLog');
  const orig = { findById: Petition.findById, audit: PetitionAuditLog.create };
  Petition.findById = async () => doc;
  PetitionAuditLog.create = async (e) => e;
  try { return await withLabUser(LAB_HEAD, undefined, run); } finally {
    Petition.findById = orig.findById;
    PetitionAuditLog.create = orig.audit;
  }
}

test('POST /:id/complete side=lab ปฏิเสธเมื่อยังรอยืนยันค่า ถพ.', async () => {
  const doc = sgDoc();
  await withSgDoc(doc, async (headers) => {
    const res = await invoke('/:id/complete', 'post', { params: { id: 'sg1' }, body: { side: 'lab' }, headers });
    assert.equal(res.statusCode, 409, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'SG_PENDING');
    assert.match(res.body.error.message, /รอยืนยันค่า ถพ\.: CYPERMETHRIN 25% W\/V EC \(W1\)/);
    assert.equal(doc.labCompletedAt, undefined);
  });
});

test('POST /:id/lab-slip-complete ปฏิเสธเฉพาะใบที่มีตัวอย่างรอยืนยัน ถพ.', async () => {
  const doc = sgDoc();
  await withSgDoc(doc, async (headers) => {
    const blocked = await invoke('/:id/lab-slip-complete', 'post', { params: { id: 'sg1' }, body: { slip: 'L1/69', itemSeqs: [1] }, headers });
    assert.equal(blocked.statusCode, 409);
    assert.equal(blocked.body.error.code, 'SG_PENDING');
    const ok = await invoke('/:id/lab-slip-complete', 'post', { params: { id: 'sg1' }, body: { slip: 'L2/69', itemSeqs: [2] }, headers });
    assert.equal(ok.statusCode, 200, JSON.stringify(ok.body));
  });
});

test('AC4: lab-slip-complete สารผสมคนละ method คนละคน — ใบส่งอนุมัติเมื่อทุกงานของใบบันทึกครบ', async () => {
  const PetitionAuditLog = require('../models/PetitionAuditLog');
  const originals = { findById: Petition.findById, audit: PetitionAuditLog.create };
  const doc = {
    _id: 'slipmix', status: 'inProgress', submittedBy: { department: 'LDI' }, labReceivedAt: new Date(), additionalSampleRequests: [],
    items: [{ seq: 1, sampleName: 'S', commonName: 'Mix', sendToLab: true, sendToQc: false }],
    substanceAssignments: [
      { groupKey: 's||mix$$0', employeeId: 'E77', name: 'Analyst A' },
      { groupKey: 's||mix$$1', employeeId: 'E88', name: 'Analyst B' },
      { groupKey: 'other||x', employeeId: 'E99', name: 'Other' },
    ],
    markModified() {}, async save() { return this; },
  };
  Petition.findById = async () => doc;
  PetitionAuditLog.create = async (entry) => entry;
  const body = { slip: 'L1/69', itemSeqs: [1] };
  try {
    await withLabUser(ANALYST, undefined, async (headers) => {
      const first = await invoke('/:id/lab-slip-complete', 'post', { params: { id: 'slipmix' }, body, headers });
      assert.equal(first.statusCode, 200, JSON.stringify(first.body));
      assert.ok(doc.substanceAssignments[0].completedAt);
      assert.equal((doc.labCompletedSlips || []).length, 0, 'ยังไม่ส่งอนุมัติจนอีกคนบันทึก');
    });
    await withLabUser(LAB_HEAD, undefined, async (headers) => {
      const head = await invoke('/:id/lab-slip-complete', 'post', { params: { id: 'slipmix' }, body, headers });
      assert.equal(head.statusCode, 200, JSON.stringify(head.body));
      assert.equal(doc.substanceAssignments[1].completedBy, 'Lab Head');
      assert.deepEqual(doc.labCompletedSlips.map((s) => s.slip), ['L1/69']);
      assert.equal(doc.substanceAssignments[2].completedAt, undefined, 'งานของรายการอื่นไม่เกี่ยว');
    });
  } finally {
    Petition.findById = originals.findById;
    PetitionAuditLog.create = originals.audit;
  }
});

test('AC5: หัวหน้า Lab ออกผลแล้ว ส่งกลับ (lab-reject) ไม่ได้', async () => {
  const doc = sgDoc({ labCompletedAt: new Date(), labCompletedBy: 'A', labApprovedAt: new Date(), labApprovedBy: 'H', reviewHistory: [] });
  await withSgDoc(doc, async (headers) => {
    const res = await invoke('/:id/lab-reject', 'post', { params: { id: 'sg1' }, body: { note: 'แก้' }, headers });
    assert.equal(res.statusCode, 409, JSON.stringify(res.body));
    assert.ok(doc.labApprovedAt);
  });
});

test('POST /:id/complete side=lab ผ่านเมื่อ QC ยืนยันค่า ถพ. แล้ว', async () => {
  const doc = sgDoc();
  doc.items[0].sgConfirmedAt = new Date();
  await withSgDoc(doc, async (headers) => {
    const res = await invoke('/:id/complete', 'post', { params: { id: 'sg1' }, body: { side: 'lab' }, headers });
    assert.notEqual(res.body?.error?.code, 'SG_PENDING', JSON.stringify(res.body));
  });
});

test('POST /:id/complete แยกส่งรายสารและปิด Lab เมื่อครบทุกสาร', async () => {
  const PetitionAuditLog = require('../models/PetitionAuditLog');
  const originals = { findById: Petition.findById, audit: PetitionAuditLog.create };
  const doc = {
    _id: 'split1', status: 'inProgress', items: [], additionalSampleRequests: [],
    substanceAssignments: [
      { groupKey: 'sample||mix$$0', employeeId: 'E77', name: 'Analyst A' },
      { groupKey: 'sample||mix$$1', employeeId: 'E88', name: 'Analyst B' },
    ],
    markModified() {}, async save() { return this; },
  };
  Petition.findById = async () => doc;
  PetitionAuditLog.create = async (entry) => entry;
  try {
    await withLabUser(ANALYST, undefined, async (headers) => {
      const first = await invoke('/:id/complete', 'post', { params: { id: 'split1' }, body: { side: 'lab', groupKeys: ['sample||mix$$0'] }, headers });
      assert.equal(first.statusCode, 200, JSON.stringify(first.body));
      assert.ok(doc.substanceAssignments[0].completedAt);
      assert.equal(doc.substanceAssignments[1].completedAt, undefined);
      assert.equal(doc.labCompletedAt, undefined);

      const forbidden = await invoke('/:id/complete', 'post', { params: { id: 'split1' }, body: { side: 'lab', groupKeys: ['sample||mix$$1'] }, headers });
      assert.equal(forbidden.statusCode, 403);
    });
    await withLabUser({ ...ANALYST, email: 'b@lab.test', name: 'Analyst B', employeeId: 'E88' }, undefined, async (headers) => {
      const last = await invoke('/:id/complete', 'post', { params: { id: 'split1' }, body: { side: 'lab', groupKeys: ['sample||mix$$1'] }, headers });
      assert.equal(last.statusCode, 200, JSON.stringify(last.body));
      assert.ok(doc.labCompletedAt);
      assert.ok(doc.substanceAssignments.every((entry) => entry.completedAt));
    });
  } finally {
    Petition.findById = originals.findById;
    PetitionAuditLog.create = originals.audit;
  }
});

test('หัวหน้า Lab บันทึกผลทั้งใบแทนผู้รับได้และบันทึกชื่อผู้ทำจริง', async () => {
  const PetitionAuditLog = require('../models/PetitionAuditLog');
  const originals = { findById: Petition.findById, audit: PetitionAuditLog.create };
  const audits = [];
  const doc = {
    _id: 'head-complete', status: 'inProgress', items: [], additionalSampleRequests: [],
    substanceAssignments: [{ groupKey: 'sample||mix$$0', employeeId: 'E77', name: 'Analyst A' }],
    markModified() {}, async save() { return this; },
  };
  Petition.findById = async () => doc;
  PetitionAuditLog.create = async (entry) => { audits.push(entry); return entry; };
  try {
    const denied = await withLabUser({ ...ANALYST, employeeId: 'E88', name: 'Other Analyst', email: 'other@lab.test' }, undefined, (headers) =>
      invoke('/:id/complete', 'post', { params: { id: 'head-complete' }, body: { side: 'lab', groupKeys: ['sample||mix$$0'] }, headers }));
    assert.equal(denied.statusCode, 403);

    const completed = await withLabUser(LAB_HEAD, undefined, (headers) =>
      invoke('/:id/complete', 'post', { params: { id: 'head-complete' }, body: { side: 'lab', groupKeys: ['sample||mix$$0'] }, headers }));
    assert.equal(completed.statusCode, 200, JSON.stringify(completed.body));
    assert.ok(doc.substanceAssignments[0].completedAt);
    assert.equal(doc.substanceAssignments[0].completedBy, 'Lab Head');
    assert.match(audits.at(-1).note, /หัวหน้า Lab บันทึกผลแทน Analyst A/);

    doc.substanceAssignments = [];
    doc.assignedTo = { employeeId: 'E77', name: 'Analyst A' };
    doc.labCompletedAt = undefined;
    doc.labCompletedBy = undefined;
    const assignedToCompleted = await withLabUser(LAB_HEAD, undefined, (headers) =>
      invoke('/:id/complete', 'post', { params: { id: 'head-complete' }, body: { side: 'lab' }, headers }));
    assert.equal(assignedToCompleted.statusCode, 200, JSON.stringify(assignedToCompleted.body));
    assert.equal(doc.labCompletedBy, 'Lab Head');
    assert.match(audits.at(-1).note, /หัวหน้า Lab บันทึกผลแทน Analyst A/);
  } finally {
    Petition.findById = originals.findById;
    PetitionAuditLog.create = originals.audit;
  }
});

// P-2612-0018: ใบ L188 บันทึกรายใบก่อนมีการปิดงาน assign รายใบ → งานวันที่ 3 ค้าง; อีกคนปิดงานของตัวเองแล้วคำร้องต้องเดินต่อ
test('POST /:id/complete นับงานของใบนำส่งที่บันทึกผลรายใบแล้วว่าเสร็จ', async () => {
  const PetitionAuditLog = require('../models/PetitionAuditLog');
  const originals = { findById: Petition.findById, audit: PetitionAuditLog.create };
  const base = 's||mix';
  const doc = {
    _id: 'slipold', status: 'inProgress', additionalSampleRequests: [],
    items: [
      { seq: 1, sampleName: 'S', commonName: 'Mix', sendToLab: true, sendToQc: false, labelSampledDate: '2026-12-03' },
      { seq: 3, sampleName: 'S', commonName: 'Mix', sendToLab: true, sendToQc: false, labelSampledDate: '2026-12-04' },
    ],
    substanceAssignments: [
      { groupKey: `${base}@@2026-12-03$$0`, employeeId: 'E99', name: 'Other' },
      { groupKey: `${base}@@2026-12-03$$1`, employeeId: 'E99', name: 'Other' },
      { groupKey: `${base}@@2026-12-04$$0`, employeeId: 'E77', name: 'Analyst A' },
    ],
    labCompletedSlips: [{ slip: 'L188/69', itemSeqs: [1], completedAt: new Date('2026-12-04'), completedBy: 'Other', approvedAt: new Date('2026-12-04') }],
    markModified() {}, async save() { return this; },
  };
  Petition.findById = async () => doc;
  PetitionAuditLog.create = async (entry) => entry;
  try {
    await withLabUser(ANALYST, undefined, async (headers) => {
      const res = await invoke('/:id/complete', 'post', { params: { id: 'slipold' }, body: { side: 'lab', groupKeys: [`${base}@@2026-12-04$$0`] }, headers });
      assert.equal(res.statusCode, 200, JSON.stringify(res.body));
      assert.ok(doc.labCompletedAt, 'Lab ต้องปิด track');
      assert.equal(doc.substanceAssignments[0].completedBy, 'Other');
    });
  } finally {
    Petition.findById = originals.findById;
    PetitionAuditLog.create = originals.audit;
  }
});

test('PATCH /:id and POST /:id/review ignore sgConfirmed* sent in items and keep the DB values', async () => {
  const SampleLabelCounter = require('../models/SampleLabelCounter');
  const originals = { findById: Petition.findById, findOneAndUpdate: Petition.findOneAndUpdate, findOne: Petition.findOne };
  const counterOriginal = SampleLabelCounter.findOneAndUpdate;
  SampleLabelCounter.findOneAndUpdate = () => ({ lean: async () => ({ seq: 1 }) });
  const kept = { sgConfirmedAt: new Date('2026-12-01T00:00:00Z'), sgConfirmedBy: 'QC A', sgConfirmedValue: '1.050', sgConfirmedTemperature: '30' };
  const forged = { sgConfirmedAt: '2026-12-07T00:00:00Z', sgConfirmedBy: 'Hacker', sgConfirmedValue: '9.999', sgConfirmedTemperature: '99' };
  const base = () => ({
    _id: 'petition-1', petitionNo: 'P-2609-0001', dept: 'production', status: 'deliveringQC', __v: 1,
    submittedBy: { name: 'Prod', department: 'Production' }, deliveredBy: { name: 'Runner' }, reviewHistory: [],
    items: [
      { seq: 1, sampleName: 'A', commonName: 'CYPERMETHRIN 25% W/V EC', batchNo: 'B-1', sendToQc: true, sendToLab: false, ...kept },
      { seq: 2, sampleName: 'A', commonName: 'CYPERMETHRIN 25% W/V EC', batchNo: 'B-1', sendToQc: false, sendToLab: true },
    ],
    toObject() { return { ...this, items: this.items.map((it) => ({ ...it })) }; },
    async save() { return this; },
  });
  try {
    let set = null;
    Petition.findById = async () => base();
    Petition.findOne = () => ({ sort: () => ({ lean: async () => null }), lean: async () => null });
    Petition.findOneAndUpdate = async (_filter, update) => { set = update.$set; return { ...base(), ...update.$set }; };
    const patch = await invoke('/:id', 'patch', {
      params: { id: 'petition-1' },
      body: { items: [{ seq: 1, sampleName: 'A', commonName: 'CYPERMETHRIN 25% W/V EC', batchNo: 'B-1', sendToQc: true, sendToLab: false, ...forged }, { seq: 2, sampleName: 'A', commonName: 'CYPERMETHRIN 25% W/V EC', batchNo: 'B-1', sendToQc: false, sendToLab: true, ...forged }] },
    });
    assert.equal(patch.statusCode, 200, JSON.stringify(patch.body));
    assert.equal(set.items[0].sgConfirmedValue, '1.050');
    assert.equal(set.items[0].sgConfirmedBy, 'QC A');
    assert.equal(set.items[1].sgConfirmedAt, undefined);
    assert.equal(set.items[1].sgConfirmedValue, undefined);

    const doc = base();
    Petition.findById = async () => doc;
    const review = await invoke('/:id/review', 'post', {
      params: { id: 'petition-1' },
      body: { action: 'note', reviewedBy: 'Someone', items: [{ seq: 1, note: 'x', ...forged }, { seq: 2, ...forged }] },
    });
    assert.equal(review.statusCode, 200, JSON.stringify(review.body));
    assert.equal(doc.items[0].sgConfirmedValue, '1.050');
    assert.equal(doc.items[0].note, 'x');
    assert.equal(doc.items[1].sgConfirmedAt, undefined);
  } finally {
    Object.assign(Petition, originals);
    SampleLabelCounter.findOneAndUpdate = counterOriginal;
  }
});
