import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DATA_CHANGED_EVENT, isUserEditing, useDataChanged, useRealtimeConnection } from "./realtime";

vi.mock("@/lib/api", () => ({ identityHeaders: () => ({ "X-LIS-User": "a@icpladda.com" }) }));

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  url: string;
  onopen: (() => void) | null = null;
  onmessage: ((m: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  closed = false;
  constructor(url: string) { this.url = url; FakeEventSource.instances.push(this); }
  close() { this.closed = true; }
}

function emit(resource: string) {
  window.dispatchEvent(new CustomEvent(DATA_CHANGED_EVENT, { detail: { resource } }));
}

describe("realtime", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeEventSource.instances = [];
    vi.stubGlobal("EventSource", FakeEventSource);
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); document.body.innerHTML = ""; });

  it("เชื่อม /api/events พร้อมอีเมลผู้ใช้ ส่ง event ต่อ และต่อใหม่เองเมื่อหลุด", () => {
    const seen: string[] = [];
    const onEvent = (e: Event) => seen.push((e as CustomEvent).detail.resource);
    window.addEventListener(DATA_CHANGED_EVENT, onEvent);
    function Conn() { useRealtimeConnection("a@icpladda.com"); return null; }
    const view = render(<Conn />);
    const es = FakeEventSource.instances[0];
    expect(es.url).toContain("/api/events?u=a%40icpladda.com");
    es.onmessage?.({ data: JSON.stringify({ resource: "hello" }) });
    es.onmessage?.({ data: JSON.stringify({ resource: "petitions", id: "p1" }) });
    expect(seen).toEqual(["petitions"]);
    es.onerror?.();
    expect(es.closed).toBe(true);
    act(() => { vi.advanceTimersByTime(3000); });
    expect(FakeEventSource.instances).toHaveLength(2);
    view.unmount();
    expect(FakeEventSource.instances[1].closed).toBe(true);
    window.removeEventListener(DATA_CHANGED_EVENT, onEvent);
  });

  it("useDataChanged รวม event ใน 400ms เป็นครั้งเดียว และกรองตาม resource", () => {
    const onChange = vi.fn();
    function Listener() { useDataChanged(onChange, ["petitions"]); return null; }
    render(<Listener />);
    act(() => { emit("stock"); emit("petitions"); emit("petitions"); vi.advanceTimersByTime(400); });
    expect(onChange).toHaveBeenCalledTimes(1);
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
