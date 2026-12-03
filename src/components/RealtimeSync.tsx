import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { isUserEditing, useDataChanged, useRealtimeConnection } from "@/lib/realtime";
import { useRef } from "react";

/**
 * ระดับ App: เปิด realtime (SSE) และโหลดข้อมูลของ useQuery ใหม่เมื่อมีคนแก้ข้อมูล
 * - invalidate แบบ active เท่านั้น (query ของหน้าที่เปิดอยู่) — ข้อมูลที่ไม่ได้แสดงจะโหลดใหม่ตอนเปิดหน้า
 * - ผู้ใช้กำลังพิมพ์/มี dialog เปิด → เลื่อนไปทำหลังเลิกพิมพ์ (ไม่ทับค่าในฟอร์ม)
 * - polling 10 วิ เดิมยังทำงานเป็น fallback
 */
export default function RealtimeSync() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const deferred = useRef<number | null>(null);
  useRealtimeConnection(user?.email ?? null);
  useDataChanged(() => {
    const run = () => {
      if (isUserEditing()) {
        if (deferred.current == null) deferred.current = window.setTimeout(() => { deferred.current = null; run(); }, 1500);
        return;
      }
      void queryClient.invalidateQueries({ refetchType: "active" });
    };
    run();
  });
  return null;
}
