import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { __resetRealtimeForTests, ALL_RESOURCES, DATA_CHANGED_EVENT, isUserEditing, useDataChanged, useRealtimeConnection } from "./realtime";

vi.mock("@/lib/api", () => ({ identityHeaders: () => ({ "X-LIS-User": "a@icpladda.com" }), REALTIME_CLIENT_ID: "tab-1" }));

type Listener = (e?: unknown) => void;
class FakeEventSource {
  static instances: FakeEventSource[] = [];
  url: string;
  onopen: Listener | null = null;
  onmessage: ((m: { data: string }) => void) | null = null;
  onerror: Listener | null = null;
  listeners: Record<string, Listener[]> = {};
  closed = false;
  constructor(url: string) { this.url = url; FakeEventSource.instances.push(this); }
  addEventListener(type: string, fn: Listener) { (this.listeners[type] ??= []).push(fn); }
  close() { this.closed = true; }
  hello() { this.onmessage?.({ data: JSON.stringify({ resource: "hello", heartbeatMs: 1000 }) }); }
}

const flush = async () => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); };

describe("realtime", () => {
  const seen: string[] = [];
  const onEvent = (e: Event) => seen.push((e as CustomEvent).detail.resource);
  beforeEach(() => {
    vi.useFakeTimers();
    __resetRealtimeForTests();
    seen.length = 0;
    FakeEventSource.instances = [];
    vi.stubGlobal("EventSource", FakeEventSource);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ token: "tok123" }), { status: 200 })));
    window.addEventListener(DATA_CHANGED_EVENT, onEvent);
  });
  afterEach(() => {
    window.removeEventListener(DATA_CHANGED_EVENT, onEvent);
    vi.useRealTimers(); vi.unstubAllGlobals(); document.body.innerHTML = "";
  });

  it("ขอ token แล้วเชื่อม ?t= (ไม่มีอีเมลใน URL) และส่งต่อ event", async () => {
    function Conn() { useRealtimeConnection("a@icpladda.com"); return null; }
    const view = render(<Conn />);
    await act(flush);
    const es = FakeEventSource.instances[0];
    expect(es.url).toContain("t=tok123");
    expect(es.url).toContain("c=tab-1");
    expect(es.url).not.toContain("icpladda");
    es.hello();
    es.onmessage?.({ data: JSON.stringify({ resource: "petitions", id: "p1" }) });
    expect(seen).toEqual(["petitions"]);
    view.unmount();
  });

  it("watchdog: เงียบเกิน 2.5×heartbeat → ต่อใหม่ แล้วโหลดทุกอย่างใหม่ 1 ครั้ง", async () => {
    function Conn() { useRealtimeConnection("a@icpladda.com"); return null; }
    const view = render(<Conn />);
    await act(flush);
    const first = FakeEventSource.instances[0];
    first.hello();
    // ping ช่วยให้ไม่ถูกตัด
    await act(async () => { vi.advanceTimersByTime(2000); first.listeners.ping?.forEach((fn) => fn()); vi.advanceTimersByTime(2000); });
    expect(first.closed).toBe(false);
    // เงียบ (proxy ค้าง ไม่มี onerror) เกิน 2.5 วิ
    await act(async () => { vi.advanceTimersByTime(3500); await flush(); });
    expect(first.closed).toBe(true);
    const second = FakeEventSource.instances[1];
    expect(second).toBeDefined();
    second.hello();
    expect(seen).toEqual([ALL_RESOURCES]);
    view.unmount();
    expect(second.closed).toBe(true);
  });

  it("onerror → ต่อใหม่เองด้วย token ใหม่", async () => {
    function Conn() { useRealtimeConnection("a@icpladda.com"); return null; }
    const view = render(<Conn />);
    await act(flush);
    FakeEventSource.instances[0].onerror?.();
    await act(async () => { vi.advanceTimersByTime(3000); await flush(); });
    expect(FakeEventSource.instances).toHaveLength(2);
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(2);
    view.unmount();
  });

  it("useDataChanged รวม event ใน 400ms, กรองตาม resource และรับ * เสมอ", () => {
    const onChange = vi.fn();
    function Listener() { useDataChanged(onChange, ["petitions"]); return null; }
    render(<Listener />);
    const emit = (resource: string) => window.dispatchEvent(new CustomEvent(DATA_CHANGED_EVENT, { detail: { resource } }));
    act(() => { emit("stock"); emit("petitions"); emit("petitions"); vi.advanceTimersByTime(400); });
    expect(onChange).toHaveBeenCalledTimes(1);
    act(() => { emit(ALL_RESOURCES); vi.advanceTimersByTime(400); });
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("isUserEditing จับช่องที่กำลังพิมพ์และ dialog ที่เปิด", () => {
    expect(isUserEditing()).toBe(false);
    const input = document.createElement("input");
    document.body.appendChild(input);
    input.focus();
    expect(isUserEditing()).toBe(true);
    input.blur();
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("data-state", "open");
    document.body.appendChild(dialog);
    expect(isUserEditing()).toBe(true);
  });
});
