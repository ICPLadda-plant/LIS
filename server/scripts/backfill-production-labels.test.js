const test = require('node:test');
const assert = require('node:assert/strict');
const { buildQuery, run } = require('./backfill-production-labels');

const docs = [{ _id: 'a', petitionNo: 'P-1', productionWorkflow: { requestNo: 'SA1' } }, { _id: 'b', petitionNo: 'P-2', productionWorkflow: { requestNo: 'SA2' } }];
const Petition = { find: (q) => ({ lean: async () => (q.petitionNo ? docs.filter((d) => q.petitionNo.$in.includes(d.petitionNo)) : docs) }) };
const body = () => ({ labels: [{ label_no: 'P410/69', status: 'not_received' }] });

test('query: open only, optional petitionNo filter', () => {
  const q = buildQuery(['P-1']);
  assert.deepEqual(q.status, { $nin: ['approved', 'rejected'] });
  assert.equal(q.deletedAt, null);
  assert.deepEqual(q.petitionNo, { $in: ['P-1'] });
  assert.equal(buildQuery().petitionNo, undefined);
});

test('dry-run never sends', async () => {
  let calls = 0;
  const lines = [];
  const c = await run({ argv: [], Petition, syncPetition: async () => { calls++; }, buildCallbackBody: body, log: (l) => lines.push(l) });
  assert.equal(calls, 0);
  assert.equal(c.total, 2);
  assert.match(lines[0], /\[dry-run\] P-1 SA1 P410\/69:not_received/);
});

test('--send counts sent/unchanged/failed and does not force', async () => {
  const opts = [];
  const results = { a: { ok: true }, b: { skipped: true, unchanged: true } };
  const c = await run({ argv: ['--send'], Petition, syncPetition: async (id, o) => { opts.push(o); return results[id]; }, buildCallbackBody: body, log: () => {} });
  assert.deepEqual(c, { total: 2, sent: 1, unchanged: 1, skipped: 0, failed: 0 });
  assert.deepEqual(opts, [undefined, undefined]);
  const f = await run({ argv: ['--send', 'P-1'], Petition, syncPetition: async () => { throw new Error('502'); }, buildCallbackBody: body, log: () => {} });
  assert.equal(f.failed, 1);
  assert.equal(f.total, 1);
});
