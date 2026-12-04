import { useEffect, useRef, useState } from "react";
import { identityHeaders, REALTIME_CLIENT_ID } from "@/lib/api";

/**
 * Realtime: ฟัง Server-Sent Events จาก GET /api/events (server/lib/realtimeEvents.js)
 * เมื่อมีคนแก้ข้อมูล (POST/PUT/PATCH/DELETE สำเร็จ) ทุกหน้าที่เปิดค้างได้รับ { resource, id } แล้วโหลดใหม่เอง
 * - เปิดการเชื่อมต่อเดียวต่อแท็บ: ขอ token ใช้ครั้งเดียว (POST /api/events/token ผ่าน auth เดิม) แล้วเชื่อม ?t= (ไม่ใส่อีเมลใน URL)
 * - watchdog: ไม่ได้รับอะไร (event/ping) เกิน 2.5 เท่าของ heartbeat → ปิดแล้วต่อใหม่ (proxy บางตัวไม่แจ้ง onerror)
 * - ต่อใหม่สำเร็จ → แจ้ง resource "*" ให้ทุกหน้าโหลดใหม่ 1 ครั้ง (กัน event ที่พลาดช่วงหลุด)
 * - หน้าเว็บยังมี polling เดิมเป็น fallback เมื่อ SSE ใช้ไม่ได้
 */
export type DataChangedEvent = { resource: string; id?: string | null; method?: string; at?: number };
export const DATA_CHANGED_EVENT = "lis:data-changed";
/** resource พิเศษ = โหลดทุกอย่างใหม่ (หลังต่อใหม่) */
export const ALL_RESOURCES = "*";

const API = `${String(import.meta.env.BASE_URL || "/").replace(/\/$/, "")}/api`;
const DEFAULT_HEARTBEAT_MS = 15_000;

let source: EventSource | null = null;
let users = 0;
let retryTimer: number | null = null;
let watchdog: number | null = null;
let retryMs = 3000;
let heartbeatMs = DEFAULT_HEARTBEAT_MS;
let lastSeen = 0;
let connectedBefore = false;
let connecting = false;

function dispatch(event: DataChangedEvent) {
  window.dispatchEvent(new CustomEvent<DataChangedEvent>(DATA_CHANGED_EVENT, { detail: event }));
}

function stopWatchdog() {
  if (watchdog != null) { window.clearInterval(watchdog); watchdog = null; }
}

function drop() {
  source?.close();
  source = null;
  stopWatchdog();
}

async function fetchToken(): Promise<string> {
  const res = await fetch(`${API}/events/token`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json", ...identityHeaders() },
  });
  if (!res.ok) throw new Error(String(res.status));
  const body = await res.json();
  return String(body?.token ?? body?.data?.token ?? "");
}

async function connect() {
  if (typeof window === "undefined" || typeof EventSource === "undefined" || connecting || source) return;
  connecting = true;
  let token = "";
  try {
    token = await fetchToken();
  } catch {
    // ยังไม่ login / server ล่ม — ลองด้วย session cookie อย่างเดียวไม่ได้ผลก็ต่อใหม่แบบ backoff
  }
  connecting = false;
  if (users === 0 || source) return;
  const params = new URLSearchParams({ c: REALTIME_CLIENT_ID });
  if (token) params.set("t", token);
  const es = new EventSource(`${API}/events?${params}`, { withCredentials: true });
  source = es;
  lastSeen = Date.now();
  const seen = () => { lastSeen = Date.now(); };
  es.onopen = () => { seen(); };
  es.addEventListener("ping", seen);
  es.onmessage = (message) => {
    seen();
    try {
      const event = JSON.parse(message.data) as DataChangedEvent & { heartbeatMs?: number };
      if (event?.resource === "hello") {
        retryMs = 3000;
        if (event.heartbeatMs && event.heartbeatMs > 0) heartbeatMs = event.heartbeatMs;
        // ต่อใหม่หลังหลุด → โหลดทุกหน้าใหม่ 1 ครั้ง
        if (connectedBefore) dispatch({ resource: ALL_RESOURCES });
        connectedBefore = true;
        return;
      }
      if (event?.resource) dispatch(event);
    } catch { /* ignore malformed */ }
  };
  es.onerror = () => {
    // 401 / server ล่ม → ปิดแล้วต่อใหม่เอง (token ใช้ได้ครั้งเดียว ต้องขอใหม่ทุกครั้ง)
    if (source !== es) return;
    drop();
    scheduleReconnect();
  };
  stopWatchdog();
  watchdog = window.setInterval(() => {
    if (source !== es) return;
    if (Date.now() - lastSeen > heartbeatMs * 2.5) {
      drop();
      scheduleReconnect(true);
    }
  }, Math.max(1000, Math.min(5000, heartbeatMs / 3)));
}

function scheduleReconnect(immediate = false) {
  if (retryTimer != null || users === 0) return;
  retryTimer = window.setTimeout(() => {
    retryTimer = null;
    if (users > 0 && !source) void connect();
  }, immediate ? 0 : retryMs);
  if (!immediate) retryMs = Math.min(retryMs * 2, 30_000);
}

function release() {
  users -= 1;
  if (users > 0) return;
  drop();
  if (retryTimer != null) { window.clearTimeout(retryTimer); retryTimer = null; }
}

/** สำหรับเทสต์เท่านั้น: ล้างสถานะการเชื่อมต่อระดับโมดูล */
export function __resetRealtimeForTests() {
  drop();
  if (retryTimer != null) { window.clearTimeout(retryTimer); retryTimer = null; }
  users = 0; retryMs = 3000; heartbeatMs = DEFAULT_HEARTBEAT_MS; connectedBefore = false; connecting = false;
}

/** เปิดการเชื่อมต่อ realtime (เรียกครั้งเดียวที่ระดับ App); identityKey เปลี่ยน = ต่อใหม่ด้วยผู้ใช้ใหม่ */
export function useRealtimeConnection(identityKey: string | null | undefined) {
  useEffect(() => {
    if (typeof window === "undefined") return;
    users += 1;
    drop();
    void connect();
    return release;
  }, [identityKey]);
}

/**
 * เรียก onChange เมื่อมีข้อมูลเปลี่ยน (รวมหลาย event ใน 400ms เป็นครั้งเดียว)
 * resources = ฟังเฉพาะ resource เหล่านี้ (ไม่ระบุ = ทุก resource); resource "*" (หลังต่อใหม่) ทุกตัวฟัง
 * ไม่โหลดใหม่ตอนแท็บถูกซ่อน — กลับมาที่แท็บแล้วค่อยโหลด
 */
export function useDataChanged(onChange: () => void, resources?: string[]) {
  const callback = useRef(onChange);
  callback.current = onChange;
  const key = resources?.join(",") ?? "";
  useEffect(() => {
    if (typeof window === "undefined") return;
    const wanted = key ? new Set(key.split(",")) : null;
    let timer: number | null = null;
    let pending = false;
    const fire = () => {
      timer = null;
      if (document.visibilityState !== "visible") { pending = true; return; }
      pending = false;
      callback.current();
    };
    const onEvent = (event: Event) => {
      const detail = (event as CustomEvent<DataChangedEvent>).detail;
      if (wanted && detail?.resource !== ALL_RESOURCES && !wanted.has(detail?.resource)) return;
      if (timer == null) timer = window.setTimeout(fire, 400);
    };
    const onVisible = () => { if (pending && document.visibilityState === "visible") fire(); };
    window.addEventListener(DATA_CHANGED_EVENT, onEvent);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener(DATA_CHANGED_EVENT, onEvent);
      document.removeEventListener("visibilitychange", onVisible);
      if (timer != null) window.clearTimeout(timer);
    };
  }, [key]);
}

/** ตัวนับที่เพิ่มขึ้นเมื่อ resource เปลี่ยน — ใส่ใน deps ของ useEffect ที่โหลดข้อมูล เพื่อโหลดใหม่ตามเวลาจริง */
export function useRealtimeTick(resources?: string[]): number {
  const [tick, setTick] = useState(0);
  useDataChanged(() => setTick((t) => t + 1), resources);
  return tick;
}

/** true เมื่อผู้ใช้กำลังพิมพ์ในช่องกรอกหรือมี dialog เปิดอยู่ — ใช้เลื่อนการโหลดใหม่ที่จะทับค่าในฟอร์ม */
export function isUserEditing(): boolean {
  if (typeof document === "undefined") return false;
  const active = document.activeElement as HTMLElement | null;
  const typing = !!active && (active.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(active.tagName));
  const dialogOpen = !!document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]');
  return typing || dialogOpen;
}
