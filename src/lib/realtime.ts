import { useEffect, useRef, useState } from "react";
import { identityHeaders } from "@/lib/api";

/**
 * Realtime: ฟัง Server-Sent Events จาก GET /api/events (server/lib/realtimeEvents.js)
 * เมื่อมีคนแก้ข้อมูล (POST/PUT/PATCH/DELETE สำเร็จ) ทุกหน้าที่เปิดค้างได้รับ { resource, id } แล้วโหลดใหม่เอง
 * - เปิดการเชื่อมต่อเดียวต่อแท็บ, reconnect อัตโนมัติ (backoff สูงสุด 30 วิ)
 * - หน้าเว็บยังมี polling เดิมเป็น fallback เมื่อ SSE ใช้ไม่ได้
 */
export type DataChangedEvent = { resource: string; id?: string | null; method?: string; at?: number };
export const DATA_CHANGED_EVENT = "lis:data-changed";

const BASE = `${String(import.meta.env.BASE_URL || "/").replace(/\/$/, "")}/api/events`;

let source: EventSource | null = null;
let users = 0;
let retryTimer: number | null = null;
let retryMs = 3000;
let currentUser = "";

function dispatch(event: DataChangedEvent) {
  window.dispatchEvent(new CustomEvent<DataChangedEvent>(DATA_CHANGED_EVENT, { detail: event }));
}

function connect() {
  if (typeof window === "undefined" || typeof EventSource === "undefined") return;
  const user = identityHeaders()["X-LIS-User"] || "";
  // ไม่มีอีเมล → ลองด้วย session cookie (httpOnly อ่านจาก JS ไม่ได้) server ตอบ 401 ถ้าไม่ได้ login แล้วจะต่อใหม่แบบ backoff
  currentUser = user;
  const url = user ? `${BASE}?u=${encodeURIComponent(user)}` : BASE;
  const es = new EventSource(url, { withCredentials: true });
  source = es;
  es.onopen = () => { retryMs = 3000; };
  es.onmessage = (message) => {
    try {
      const event = JSON.parse(message.data) as DataChangedEvent;
      if (event?.resource && event.resource !== "hello") dispatch(event);
    } catch { /* ignore malformed */ }
  };
  es.onerror = () => {
    // 401 / server ล่ม → ปิดแล้วต่อใหม่เอง (EventSource ต่อใหม่ไม่ได้เมื่อ status ไม่ใช่ 200)
    es.close();
    if (source === es) source = null;
    scheduleReconnect();
  };
}

function scheduleReconnect() {
  if (retryTimer != null || users === 0) return;
  retryTimer = window.setTimeout(() => {
    retryTimer = null;
    if (users > 0 && !source) connect();
  }, retryMs);
  retryMs = Math.min(retryMs * 2, 30_000);
}

function release() {
  users -= 1;
  if (users > 0) return;
  source?.close();
  source = null;
  if (retryTimer != null) { window.clearTimeout(retryTimer); retryTimer = null; }
}

/** เปิดการเชื่อมต่อ realtime (เรียกครั้งเดียวที่ระดับ App); identityKey เปลี่ยน = ต่อใหม่ด้วยผู้ใช้ใหม่ */
export function useRealtimeConnection(identityKey: string | null | undefined) {
  useEffect(() => {
    if (typeof window === "undefined") return;
    users += 1;
    if (source && currentUser !== (identityHeaders()["X-LIS-User"] || "")) { source.close(); source = null; }
    if (!source) connect();
    return release;
  }, [identityKey]);
}

/**
 * เรียก onChange เมื่อมีข้อมูลเปลี่ยน (รวมหลาย event ใน 400ms เป็นครั้งเดียว)
 * resources = ฟังเฉพาะ resource เหล่านี้ (ไม่ระบุ = ทุก resource)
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
      if (wanted && !wanted.has(detail?.resource)) return;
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
