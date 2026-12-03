// Realtime: Server-Sent Events แจ้งหน้าเว็บที่เปิดค้างไว้ว่ามีข้อมูลเปลี่ยน (หลัง POST/PUT/PATCH/DELETE สำเร็จ)
// payload = { resource, id, method, at } — ไม่ส่งข้อมูลจริง หน้าเว็บโหลดใหม่ผ่าน API เดิม (สิทธิ์เดิม)
'use strict';

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const HEARTBEAT_MS = 25000;
const MAX_CLIENTS = 500;
// path ที่ไม่ใช่การเปลี่ยนข้อมูลธุรกิจ (log/preview/คำนวณ) ไม่ต้องแจ้ง
const SKIP_RESOURCES = new Set(['events', 'ai', 'validation-ai', 'line', 'print', 'auth', 'profile', 'user-favorites', 'dashboard-layout']);

const clients = new Set();

// /api/petitions/abc/receive → { resource: 'petitions', id: 'abc' }
function resourceOf(originalUrl) {
  const path = String(originalUrl || '').split('?')[0];
  const parts = path.replace(/^\/LIS/, '').split('/').filter(Boolean);
  if (parts[0] !== 'api' || !parts[1]) return null;
  const resource = parts[1];
  const id = parts[2] && /^[0-9a-fA-F]{24}$|^[A-Z]{1,3}-\d{4}-\d{3,5}$/.test(parts[2]) ? parts[2] : null;
  return { resource, id };
}

function send(res, event) {
  try {
    res.write(`data: ${JSON.stringify(event)}\n\n`);
    return true;
  } catch {
    return false;
  }
}

function broadcast(event) {
  for (const client of clients) {
    if (!send(client, event)) clients.delete(client);
  }
}

// middleware กลาง: แจ้งทุก client หลัง request เขียนข้อมูลสำเร็จ (2xx)
function realtimeBroadcastMiddleware(req, res, next) {
  if (!WRITE_METHODS.has(req.method)) return next();
  const target = resourceOf(req.originalUrl || req.url);
  if (!target || SKIP_RESOURCES.has(target.resource)) return next();
  res.on('finish', () => {
    if (res.statusCode < 200 || res.statusCode >= 300) return;
    broadcast({ ...target, method: req.method, at: Date.now() });
  });
  next();
}

// GET /api/events — ต้องเป็นผู้ใช้ที่ login (resolveUser คืน user ที่ active)
function createEventsHandler({ resolveUser }) {
  return async function eventsHandler(req, res) {
    let user = null;
    try { user = await resolveUser(req); } catch { user = null; }
    if (!user) return res.status(401).json({ error: { message: 'ต้องเข้าสู่ระบบ' } });
    if (clients.size >= MAX_CLIENTS) return res.status(503).json({ error: { message: 'realtime เต็ม' } });
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    // ปิด buffering ของ proxy (Apache/nginx) ให้ event ถึงทันที
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    res.write('retry: 3000\n\n');
    send(res, { resource: 'hello', at: Date.now() });
    clients.add(res);
    const heartbeat = setInterval(() => { try { res.write(': ping\n\n'); } catch { /* closed */ } }, HEARTBEAT_MS);
    req.on('close', () => {
      clearInterval(heartbeat);
      clients.delete(res);
    });
  };
}

module.exports = { resourceOf, broadcast, realtimeBroadcastMiddleware, createEventsHandler, _clients: clients };
