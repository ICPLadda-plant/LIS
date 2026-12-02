// คำขอ Production ที่แก้วันส่งตัวอย่าง Lab หลัง assign แล้ว ต้องกลับไปรอมอบหมาย
const express = require('express');
const http = require('http');

jest.mock('../models/Petition', () => ({ findOne: jest.fn(), findOneAndUpdate: jest.fn() }));
jest.mock('../models/PetitionAuditLog', () => ({ create: jest.fn() }));
jest.mock('../models/LabRequest', () => ({ updateMany: jest.fn() }));
jest.mock('../lib/lineNotify', () => ({ notifyPetitionEvent: jest.fn() }));
jest.mock('../lib/employeeResolver', () => ({ resolveEmployeeActor: jest.fn() }));
jest.mock('../lib/petitionSoftDelete', () => ({ softDeletePetitionTree: jest.fn() }));
jest.mock('../lib/sampleLabelNumber', () => ({ assignMissingSampleLabelNumbers: jest.fn(async () => null) }));

const Petition = require('../models/Petition');
const router = require('./productionIntegration');

function put(body) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.apiKey = { scopes: ['integration:write'] }; next(); });
  app.use('/', router);
  return new Promise((resolve, reject) => {
    const server = app.listen(0, () => {
      const data = JSON.stringify(body);
      const req = http.request({ port: server.address().port, path: '/petitions/P-1', method: 'PUT', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } }, (res) => {
        let text = '';
        res.on('data', (c) => { text += c; });
        res.on('end', () => { server.close(); resolve({ status: res.statusCode, body: JSON.parse(text || '{}') }); });
      });
      req.on('error', (e) => { server.close(); reject(e); });
      req.end(data);
    });
  });
}

const item = (requestDate) => ({ sampleName: 'A', commonName: 'A', batchNo: 'B1', qty: '1', unit: 'kg', sendToQc: false, sendToLab: true, labQtys: ['1'], requestDate });

function existing(day) {
  const doc = {
    _id: 'id1', petitionNo: 'P-1', status: 'sampleSent', __v: 0,
    productionWorkflow: { requestNo: 'R-1' },
    submittedBy: { department: 'ผลิต' },
    assignedTo: { employeeId: 'E1', name: 'คนเดิม' },
    substanceAssignments: [{ groupKey: 'a||a$$0', employeeId: 'E1', name: 'คนเดิม' }],
    items: [{ seq: 1, sampleName: 'A', commonName: 'A', batchNo: 'B1', sendToQc: false, sendToLab: true, labelSampledDate: day }],
  };
  return { ...doc, toObject: () => doc };
}

describe('PUT /petitions/:no (Production แก้วันส่ง)', () => {
  beforeEach(() => {
    Petition.findOneAndUpdate.mockReset().mockResolvedValue({ _id: 'id1', petitionNo: 'P-1', status: 'sampleSent', items: [] });
  });

  test('เปลี่ยนวันส่ง Lab หลัง assign = ล้างผู้รับงาน', async () => {
    Petition.findOne.mockResolvedValue(existing('2026-12-02'));
    const res = await put({ requestNo: 'R-1', mode: 'full', items: [item('2026-12-03')] });
    expect(res.status).toBe(200);
    const update = Petition.findOneAndUpdate.mock.calls[0][1];
    expect(update.$unset).toEqual({ assignedTo: 1 });
    expect(update.$set.substanceAssignments).toEqual([]);
    expect(update.$set.assignedMachines).toEqual([]);
  });

  test('วันส่งเดิม = คงผู้รับงานไว้', async () => {
    Petition.findOne.mockResolvedValue(existing('2026-12-02'));
    const res = await put({ requestNo: 'R-1', mode: 'full', items: [item('2026-12-02')] });
    expect(res.status).toBe(200);
    const update = Petition.findOneAndUpdate.mock.calls[0][1];
    expect(update.$unset).toBeUndefined();
    expect(update.$set.substanceAssignments).toBeUndefined();
  });
});
