import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Cpu } from "lucide-react";
import { Card } from "@/components/ui/card";
import { api, type VirtualLabInstrument, type VirtualLabStatus } from "@/lib/api";
import { cn } from "@/lib/utils";

const STATUS: Record<VirtualLabStatus, { label: string; dot: string; text: string }> = {
  running: { label: "กำลังวิเคราะห์", dot: "bg-lis-stat-green-icon", text: "text-lis-stat-green-icon" },
  idle: { label: "พร้อมใช้งาน", dot: "bg-primary", text: "text-primary" },
  maintenance: { label: "ซ่อมบำรุง", dot: "bg-lis-stat-amber-icon", text: "text-lis-stat-amber-icon" },
  error: { label: "ขัดข้อง", dot: "bg-lis-stat-red-icon", text: "text-lis-stat-red-icon" },
  offline: { label: "ออฟไลน์", dot: "bg-muted-foreground", text: "text-muted-foreground" },
};

const SUMMARY_KEYS: VirtualLabStatus[] = ["running", "idle", "maintenance", "error"];

export function summarizeInstruments(items: VirtualLabInstrument[]) {
  const counts = { running: 0, idle: 0, maintenance: 0, error: 0, offline: 0 } as Record<VirtualLabStatus, number>;
  for (const item of items) counts[item.status] = (counts[item.status] ?? 0) + 1;
  const xs = items.map((i) => i.x);
  const ys = items.map((i) => i.y);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  // วางเครื่องในช่วง 12–88% ของพื้นห้อง เพื่อไม่ให้ชิดขอบ
  const place = (v: number, min: number, max: number) => (max === min ? 50 : 12 + ((v - min) / (max - min)) * 76);
  const positions = items.map((i) => ({ left: place(i.x, minX, maxX), top: place(i.y, minY, maxY) }));
  return { counts, positions };
}

export default function InstrumentUsageCard() {
  const navigate = useNavigate();
  const [roomIndex, setRoomIndex] = useState(0);
  const { data: rooms = [], isLoading, isError } = useQuery({
    queryKey: ["virtual-lab", "rooms"],
    queryFn: api.getVirtualLabRooms,
    refetchInterval: 30_000,
  });
  const room = rooms[roomIndex] ?? rooms[0];
  const items = room?.instruments ?? [];
  const { counts, positions } = summarizeInstruments(items);

  return (
    <Card
      onOpen={() => navigate("/virtual-lab")}
      aria-label={`ภาพรวมการใช้เครื่องมือ ${room?.name ?? ""}`}
      className="mb-4 overflow-hidden rounded-xl p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-lis-stat-blue">
            <Cpu className="h-4 w-4 text-lis-stat-blue-icon" />
          </div>
          <div>
            <p className="text-base font-semibold text-foreground">ภาพรวมการใช้เครื่องมือ</p>
            <p className="text-sm text-muted-foreground">
              {room ? `${room.name} · ${items.length} เครื่อง` : "สถานะเครื่องวิเคราะห์แบบเรียลไทม์"}
            </p>
          </div>
        </div>
        {rooms.length > 1 ? (
          <div className="flex flex-wrap gap-1 rounded-lg bg-muted p-1">
            {rooms.map((r, index) => (
              <button
                key={r._id}
                type="button"
                onClick={() => setRoomIndex(index)}
                className={cn(
                  "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                  r._id === room?._id ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {r.name}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {isLoading || isError || items.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">
          {isLoading ? "กำลังโหลด…" : isError ? "โหลดข้อมูลเครื่องมือไม่สำเร็จ" : "ยังไม่มีเครื่องใน Virtual Lab"}
        </p>
      ) : (
        <div className="mt-4 grid gap-4 md:grid-cols-[minmax(0,1fr)_17rem]">
          {/* ผังห้องมุมมอง isometric ด้วย CSS 3D */}
          {/* ponytail: CSS 3D แทน three.js; เปลี่ยนเป็น three.js เมื่อต้องหมุน/ซูมกล้องหรือโมเดลเครื่องจริง */}
          <div className="relative h-56 overflow-hidden rounded-lg border bg-muted/50 [perspective:900px]">
            <div
              className="absolute left-1/2 top-1/2 h-48 w-48 rounded-lg border-2 border-border bg-card shadow-sm sm:h-56 sm:w-56 [transform-style:preserve-3d]"
              style={{ transform: "translate(-50%, -50%) rotateX(58deg) rotateZ(-45deg)" }}
            >
              <div className="absolute inset-0 rounded-lg bg-[linear-gradient(hsl(var(--border))_1px,transparent_1px),linear-gradient(90deg,hsl(var(--border))_1px,transparent_1px)] bg-[size:1.5rem_1.5rem] opacity-60" />
              {items.map((item, index) => {
                const cfg = STATUS[item.status] ?? STATUS.offline;
                return (
                  <div
                    key={item._id}
                    className="absolute [transform-style:preserve-3d]"
                    style={{ left: `${positions[index].left}%`, top: `${positions[index].top}%` }}
                    title={`${item.machine.code} · ${cfg.label}`}
                  >
                    <span className={cn("absolute -left-5 -top-5 h-10 w-10 rounded-full opacity-25", cfg.dot)} />
                    <span
                      className="absolute -left-3.5 -top-3.5 h-7 w-7 rounded border border-border bg-card shadow-lg"
                      style={{ transform: "translateZ(14px)" }}
                    >
                      <span className={cn("absolute inset-1 rounded-sm", cfg.dot, item.status === "running" && "animate-pulse")} />
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              {SUMMARY_KEYS.map((key) => (
                <div key={key} className="rounded-lg border bg-card px-3 py-2">
                  <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <span className={cn("h-2 w-2 rounded-full", STATUS[key].dot)} />
                    {STATUS[key].label}
                  </div>
                  <p className={cn("mt-1 text-lg font-bold leading-none tabular-nums", STATUS[key].text)}>{counts[key]}</p>
                </div>
              ))}
            </div>
            <ul className="max-h-28 space-y-1 overflow-y-auto pr-1">
              {items.map((item) => {
                const cfg = STATUS[item.status] ?? STATUS.offline;
                return (
                  <li key={item._id} className="flex items-center justify-between gap-2 rounded-md px-2 py-1 text-xs hover:bg-accent">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className={cn("h-2 w-2 shrink-0 rounded-full", cfg.dot)} />
                      <span className="truncate font-medium text-foreground">
                        {[item.machine.code, item.machine.name].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                    <span className={cn("shrink-0", cfg.text)}>{cfg.label}</span>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      )}
    </Card>
  );
}
