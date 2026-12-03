const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { resourceOf, realtimeBroadcastMiddleware, createEventsHandler, _clients } = require('./realtimeEvents');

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

test('resourceOf แยก resource และ id จาก path (รองรับ /LIS)', () => {
  assert.deepEqual(resourceOf('/api/petitions/6b0e6b43a8ba76918c8e2743/receive'), { resource: 'petitions', id: '6b0e6b43a8ba76918c8e2743' });
  assert.deepEqual(resourceOf('/LIS/api/qc-results?x=1'), { resource: 'qc-results', id: null });
  assert.equal(resourceOf('/uploads/a.png'), null);
});

test('SSE ไม่รับ client ที่ไม่ได้ login', async () => {
  const handler = createEventsHandler({ resolveUser: async () => null });
  const req = new EventEmitter();
  const res = fakeRes();
  await handler(req, res);
  assert.equal(res.statusCode, 401);
  assert.equal(_clients.size, 0);
});

test('เขียนสำเร็จ → broadcast {resource,id}; เขียนไม่สำเร็จ/GET → ไม่ส่ง', async () => {
  const handler = createEventsHandler({ resolveUser: async () => ({ email: 'a@x' }) });
  const req = new EventEmitter();
  const stream = fakeRes();
  await handler(req, stream);
  assert.equal(stream.headers['Content-Type'], 'text/event-stream');
  const before = stream.chunks.length;

  const fire = (method, url, status) => {
    const res = fakeRes();
    realtimeBroadcastMiddleware({ method, originalUrl: url }, res, () => {});
    res.statusCode = status;
    res.emit('finish');
  };
  fire('PATCH', '/api/petitions/6b0e6b43a8ba76918c8e2743/receive', 200);
  fire('POST', '/api/qc-results', 409);
  fire('GET', '/api/petitions', 200);
  fire('POST', '/api/ai/chat', 200);
  const events = stream.chunks.slice(before).map((c) => JSON.parse(c.replace(/^data: /, '')));
  assert.equal(events.length, 1);
  assert.equal(events[0].resource, 'petitions');
  assert.equal(events[0].id, '6b0e6b43a8ba76918c8e2743');

  req.emit('close');
  assert.equal(_clients.size, 0);
});
