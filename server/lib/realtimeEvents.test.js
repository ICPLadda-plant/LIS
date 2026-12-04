const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const rt = require('./realtimeEvents');
const { resourceOf, realtimeBroadcastMiddleware, createEventsHandler, createTokenHandler, consumeToken, _clients } = rt;

function fakeRes() {
  const res = new EventEmitter();
  Object.assign(res, {
    statusCode: 200, headers: {}, chunks: [], body: undefined,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    setHeader(k, v) { this.headers[k] = v; },
    flushHeaders() {},
    write(chunk) { this.chunks.push(chunk); return true; },
  });
  return res;
}
const dataEvents = (res, from = 0) => res.chunks.slice(from).flatMap((c) => c.split('\n\n')).filter((c) => c.startsWith('data: ')).map((c) => JSON.parse(c.slice(6)));
const fire = (method, url, status, client = '') => {
  const res = fakeRes();
  realtimeBroadcastMiddleware({ method, originalUrl: url, get: (h) => (h === 'X-LIS-Client' ? client : undefined) }, res, () => {});
  res.statusCode = status;
  res.emit('finish');
};
async function openStream(clientId, opts = {}) {
  const handler = createEventsHandler({ resolveSessionUser: async () => ({ _id: 'u1' }), ...opts });
  const req = new EventEmitter();
  req.query = { c: clientId };
  const res = fakeRes();
  await handler(req, res);
  return { req, res };
}

test('resourceOf แยก resource และ id จาก path (รองรับ /LIS)', () => {
  assert.deepEqual(resourceOf('/api/petitions/6b0e6b43a8ba76918c8e2743/receive'), { resource: 'petitions', id: '6b0e6b43a8ba76918c8e2743' });
  assert.deepEqual(resourceOf('/LIS/api/qc-results?x=1'), { resource: 'qc-results', id: null });
  assert.equal(resourceOf('/uploads/a.png'), null);
});

test('SSE ไม่รับ client ที่ไม่มี session และไม่มี token (ไม่รับอีเมลใน URL)', async () => {
  const handler = createEventsHandler({ resolveSessionUser: async () => null });
  const req = new EventEmitter();
  req.query = { u: 'a@icpladda.com' };
  const res = fakeRes();
  await handler(req, res);
  assert.equal(res.statusCode, 401);
  assert.equal(_clients.size, 0);
});

test('token: ออกได้เฉพาะผู้ที่ login, ใช้ได้ครั้งเดียว, หมดอายุ 60 วิ', async () => {
  const deny = fakeRes();
  await createTokenHandler({ resolveUser: async () => null })({}, deny);
  assert.equal(deny.statusCode, 401);
  let t = 1_000_000;
  const res = fakeRes();
  await createTokenHandler({ resolveUser: async () => ({ _id: 'u1', email: 'a@x' }), now: () => t })({}, res);
  const { token } = res.body;
  assert.ok(token && token.length >= 32);
  assert.equal(consumeToken(token, t + 1000)?.userId, 'u1');
  assert.equal(consumeToken(token, t + 1000), null, 'ใช้ซ้ำไม่ได้');
  const res2 = fakeRes();
  await createTokenHandler({ resolveUser: async () => ({ _id: 'u1' }), now: () => t })({}, res2);
  assert.equal(consumeToken(res2.body.token, t + 61_000), null, 'หมดอายุ');

  const res3 = fakeRes();
  await createTokenHandler({ resolveUser: async () => ({ _id: 'u1' }) })({}, res3);
  const handler = createEventsHandler({ resolveSessionUser: async () => null });
  const req = new EventEmitter();
  req.query = { t: res3.body.token };
  const stream = fakeRes();
  await handler(req, stream);
  assert.equal(stream.statusCode, 200);
  req.emit('close');
});

test('heartbeat เป็น event จริง (event: ping)', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const { req, res } = await openStream('h1', { heartbeatMs: 1000 });
  t.mock.timers.tick(1000);
  assert.ok(res.chunks.some((c) => c.startsWith('event: ping\n')));
  assert.equal(dataEvents(res)[0].heartbeatMs, 1000);
  req.emit('close');
});

test('รวม event ซ้ำใน 500ms เป็นครั้งเดียว และไม่ส่งกลับ tab ต้นทาง', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const a = await openStream('tabA');
  const b = await openStream('tabB');
  const ia = a.res.chunks.length; const ib = b.res.chunks.length;
  for (let i = 0; i < 11; i += 1) fire('POST', '/api/qc-results/6b0e6b43a8ba76918c8e2743', 200, 'tabA');
  fire('POST', '/api/qc-results', 409, 'tabA');
  fire('GET', '/api/petitions', 200);
  fire('POST', '/api/ai/chat', 200);
  assert.equal(dataEvents(b.res, ib).length, 0, 'ยังไม่ส่งก่อนครบ 500ms');
  t.mock.timers.tick(500);
  const eb = dataEvents(b.res, ib);
  assert.equal(eb.length, 1);
  assert.equal(eb[0].resource, 'qc-results');
  assert.equal(dataEvents(a.res, ia).length, 0, 'tab ต้นทางไม่ได้ event ของตัวเอง');
  // เขียนจากหลาย tab ในรอบเดียว → ทุก tab ได้
  fire('PATCH', '/api/petitions/6b0e6b43a8ba76918c8e2743', 200, 'tabA');
  fire('PATCH', '/api/petitions/6b0e6b43a8ba76918c8e2743', 200, 'tabB');
  t.mock.timers.tick(500);
  assert.equal(dataEvents(a.res, ia).length, 1);
  assert.equal(dataEvents(b.res, ib).length, 2);
  a.req.emit('close'); b.req.emit('close');
  assert.equal(_clients.size, 0);
});
