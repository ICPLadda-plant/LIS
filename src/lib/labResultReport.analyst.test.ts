import { expect, it } from 'vitest';
import { buildLabResultReportPages } from './labResultReport';

it('ผู้วิเคราะห์ = คนบันทึกผล Lab ไม่ใช่คนที่ assign ทีหลัง', () => {
  const petition = { _id: 'p', status: 'lab_testing', items: [{ seq: 1, commonName: 'A 1% GR' }], assignedTo: { name: 'นางสาวเกศกนก' } } as never;
  const parameters = [{ _id: 'ai', name: '%AI', scope: 'lab' }] as never;
  const qcResults = [{ petitionId: 'p', itemSeq: 1, parameterId: 'ai', values: {}, enteredBy: { name: 'นางสาวนุชจรินทร์', email: '' } }] as never;
  const [page] = buildLabResultReportPages({ petition, labRequests: [], parameters, qcResults, groupMembership: new Map() });
  expect(page.analystName).toContain('นุชจรินทร์');
});
