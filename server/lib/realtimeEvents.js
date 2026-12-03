// Realtime: Server-Sent Events แจ้งหน้าเว็บที่เปิดค้างไว้ว่ามีข้อมูลเปลี่ยน (หลัง POST/PUT/PATCH/DELETE สำเร็จ)
// payload = { resource, id, method, at } — ไม่ส่งข้อมูลจริง หน้าเว็บโหลดใหม่ผ่าน API เดิม (สิทธิ์เดิม)
// - heartbeat เป็น event จริง (event: ping) ทุก 15 วิ ให้ client จับได้ว่าการเชื่อมต่อตาย (proxy บางตัวไม่แจ้ง error)
// - รวม event ซ้ำ (resource+id เดียวกัน) ภายใน 500ms เป็นครั้งเดียว (autosave ยิงถี่)
// - ไม่ส่ง event กลับไป tab ที่เป็นคนเขียน (header X-LIS-Client = clientId ของ tab)
// - เชื่อมต่อด้วย session cookie หรือ token ใช้ครั้งเดียว อายุ 60 วิ (POST /api/events/token) — ไม่รับอีเมลใน URL
'use strict';

const crypto = require('crypto');

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const HEARTBEAT_MS = Number(process.env.REALTIME_HEARTBEAT_MS) > 0 ? Number(process.env.REALTIME_HEARTBEAT_MS) : 15000;
const COALESCE_MS = 500;
const TOKEN_TTL_MS = 60 * 1000;
const MAX_CLIENTS = 500;
// path ที่ไม่ใช่การเปลี่ยนข้อมูลธุรกิจ (log/preview/คำนวณ) ไม่ต้องแจ้ง
const SKIP_RESOURCES = new Set(['events', 'ai', 'validation-ai', 'line', 'print', 'auth', 'profile', 'user-favorites', 'dashboard-layout']);

const clients = new Map(); // res → { clientId }
const pending = new Map(); // `${resource}|${id}` → { event, origins:Set, timer }
const tokens = new Map(); // token → { userId, email, expires }

// /api/petitions/abc/receive → { resource: 'petitions', id: 'abc' }
function resourceOf(originalUrl) {
  const path = String(originalUrl || '').split('?')[0];
  const parts = path.replace(/^\/LIS/, '').split('/').filter(Boolean);
  if (parts[0] !== 'api' || !parts[1]) return null;
  const resource = parts[1];
  const id = parts[2] && /^[0-9a-fA-F]{24}$|^[A-Z]{1,3}-\d{4}-\d{3,5}$/.test(parts[2]) ? parts[2] : null;
  return { resource, id };
}

function write(res, text) {
  try {
    res.write(text);
    return true;
  } catch {
    return false;
  }
}

// ส่งทันที — skip = clientId ที่ไม่ต้องได้ event นี้
function broadcastNow(event, skip = new Set()) {
  const text = `data: ${JSON.stringify(event)}\n\n`;
  for (const [res, info] of clients) {
    if (info.clientId && skip.has(info.clientId)) continue;
    if (!write(res, text)) clients.delete(res);
  }
}

// รวม event ของ resource+id เดียวกันภายใน COALESCE_MS เป็นครั้งเดียว
// ไม่ส่งกลับ tab ต้นทางเมื่อทุกการเขียนในรอบนั้นมาจาก tab เดียว (หลาย tab เขียน → ทุก tab ได้ event)
function broadcast(event, originClientId = '') {
  const key = `${event.resource}|${event.id ?? ''}`;
  const entry = pending.get(key);
  if (entry) {
    entry.event = event;
    entry.origins.add(originClientId || '');
    return;
  }
  const next = { event, origins: new Set([originClientId || '']), timer: null };
  next.timer = setTimeout(() => {
    pending.delete(key);
    const skip = next.origins.size === 1 && !next.origins.has('') ? next.origins : new Set();
    broadcastNow(next.event, skip);
  }, COALESCE_MS);
  next.timer.unref?.();
  pending.set(key, next);
}

// middleware กลาง: แจ้งทุก client หลัง request เขียนข้อมูลสำเร็จ (2xx)
function realtimeBroadcastMiddleware(req, res, next) {
  if (!WRITE_METHODS.has(req.method)) return next();
  const target = resourceOf(req.originalUrl || req.url);
  if (!target || SKIP_RESOURCES.has(target.resource)) return next();
  const origin = String(req.get?.('X-LIS-Client') || '').slice(0, 64);
  res.on('finish', () => {
    if (res.statusCode < 200 || res.statusCode >= 300) return;
    broadcast({ ...target, method: req.method, at: Date.now() }, origin);
  });
  next();
}

// POST /api/events/token — ผ่าน auth เดิม (session cookie / X-LIS-User) ได้ token ใช้ครั้งเดียว อายุ 60 วิ
function createTokenHandler({ resolveUser, now = Date.now }) {
  return async function tokenHandler(req, res) {
    let user = null;
    try { user = await resolveUser(req); } catch { user = null; }
    if (!user) return res.status(401).json({ error: { message: 'ต้องเข้าสู่ระบบ' } });
    const t = now();
    for (const [key, value] of tokens) if (value.expires <= t) tokens.delete(key);
    const token = crypto.randomBytes(24).toString('base64url');
    tokens.set(token, { userId: String(user._id || ''), email: user.email || '', expires: t + TOKEN_TTL_MS });
    res.json({ token, expiresIn: TOKEN_TTL_MS / 1000 });
  };
}

function consumeToken(token, now = Date.now()) {
  const entry = token ? tokens.get(token) : null;
  if (!entry) return null;
  tokens.delete(token); // ใช้ครั้งเดียว
  return entry.expires > now ? entry : null;
}

// GET /api/events?t=<token>&c=<clientId> หรือ session cookie (ไม่รับอีเมลใน URL)
function createEventsHandler({ resolveSessionUser, heartbeatMs = HEARTBEAT_MS }) {
  return async function eventsHandler(req, res) {
    let user = null;
    try { user = await resolveSessionUser(req); } catch { user = null; }
    if (!user) user = consumeToken(String(req.query?.t || ''));
    if (!user) return res.status(401).json({ error: { message: 'ต้องเข้าสู่ระบบ' } });
    if (clients.size >= MAX_CLIENTS) return res.status(503).json({ error: { message: 'realtime เต็ม' } });
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    // ปิด buffering ของ proxy (Apache/nginx) ให้ event ถึงทันที
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    write(res, `retry: 3000\n\ndata: ${JSON.stringify({ resource: 'hello', at: Date.now(), heartbeatMs })}\n\n`);
    clients.set(res, { clientId: String(req.query?.c || '').slice(0, 64) });
    if (process.env.REALTIME_DEBUG === '1') console.log('[realtime] connect', Date.now(), clients.size);
    const heartbeat = setInterval(() => {
      if (!write(res, `event: ping\ndata: ${Date.now()}\n\n`)) clients.delete(res);
    }, heartbeatMs);
    heartbeat.unref?.();
    req.on('close', () => {
      clearInterval(heartbeat);
      clients.delete(res);
    });
  };
}

module.exports = {
  resourceOf, broadcast, broadcastNow, realtimeBroadcastMiddleware, createEventsHandler, createTokenHandler, consumeToken,
  HEARTBEAT_MS, COALESCE_MS, _clients: clients, _tokens: tokens, _pending: pending,
};
