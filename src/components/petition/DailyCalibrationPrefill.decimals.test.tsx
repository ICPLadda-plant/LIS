import { act, render, screen } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CCS_CONC_LABEL, CONTROL_SAMPLE_LABEL, CORRELATION_LABEL, MID_LEVEL_STANDARD_LABEL } from "@/lib/aiCalculation";

const server = vi.hoisted(() => ({ data: {} as Record<string, unknown> }));
vi.mock("@/lib/api", () => ({ api: { getDailyCalibration: vi.fn(() => Promise.resolve(server.data)), clearDailyCalibration: vi.fn(() => Promise.resolve({ cleared: 1 })) } }));

const KEYS = ["Area Inj.1", MID_LEVEL_STANDARD_LABEL, CCS_CONC_LABEL, CONTROL_SAMPLE_LABEL, CORRELATION_LABEL];
type Setter = (f: (p: Record<string, unknown>) => Record<string, unknown>) => void;
const setters: Record<string, Setter> = {};

async function freshModule() {
  vi.resetModules();
  return (await import("./DailyCalibrationPrefill")).DailyCalibrationPrefill;
}

function Block({ Comp, id, commonName }: { Comp: Awaited<ReturnType<typeof freshModule>>; id: string; commonName: string }) {
  const [values, setValues] = useState<Record<string, unknown>>({});
  setters[id] = setValues;
  return (
    <div>
      <Comp keys={KEYS} values={values} commonName={commonName} storageKey={`${id}:1__ai`} onChange={(k, v) => setValues((p) => ({ ...p, [k]: v }))} />
      <pre data-testid={id}>{JSON.stringify(values)}</pre>
    </div>
  );
}
const shown = (id: string) => JSON.parse(screen.getByTestId(id).textContent || "{}");
const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 10)); });
// พิมพ์แบบมีช่วงหยุด: BufferedInput commit ทุกครั้งที่หยุดพิมพ์ 250ms → ค่าที่ยังพิมพ์ไม่จบถูกส่งออกไปก่อน
async function typeSlowly(id: string, key: string, text: string) {
  for (let i = 1; i <= text.length; i += 1) {
    act(() => setters[id]((p) => ({ ...p, [key]: text.slice(0, i) })));
    await tick();
  }
}

describe("DailyCalibrationPrefill — ทศนิยมครบตามที่กรอก", () => {
  beforeEach(() => { localStorage.clear(); server.data = {}; });

  it("ก้อนอื่นสารเดียวกันได้ค่าตรงตัวอักษร รวมเลขศูนย์ท้าย แม้กรอกแบบหยุดพิมพ์กลางค่า", async () => {
    const Comp = await freshModule();
    render(<><Block Comp={Comp} id="a" commonName="ANILOFOS 30% EC" /><Block Comp={Comp} id="b" commonName="ANILOFOS 30% EC" /></>);
    await tick();
    const expected = { "Area Inj.1": "12345.678", [MID_LEVEL_STANDARD_LABEL]: "0.5020", [CCS_CONC_LABEL]: "0.5010", [CONTROL_SAMPLE_LABEL]: "98.50" };
    for (const [key, text] of Object.entries(expected)) await typeSlowly("a", key, text);
    await tick();
    for (const [key, text] of Object.entries(expected)) expect(shown("b")[key]).toBe(text);
  });

  it("ก้อนที่แก้ค่าเองแล้วไม่ถูกทับเมื่อก้อนต้นทางแก้ต่อ", async () => {
    const Comp = await freshModule();
    render(<><Block Comp={Comp} id="a" commonName="ANILOFOS 30% EC" /><Block Comp={Comp} id="b" commonName="ANILOFOS 30% EC" /></>);
    await tick();
    await typeSlowly("a", "Area Inj.1", "100");
    act(() => setters.b((p) => ({ ...p, "Area Inj.1": "999" })));
    await tick();
    await typeSlowly("a", "Area Inj.1", "1001");
    expect(shown("b")["Area Inj.1"]).toBe("999");
  });

  it("r ตามสาร: สาร A เติมให้ก้อนสาร A อื่น แต่ไม่เติมให้สาร B", async () => {
    server.data = { [CORRELATION_LABEL]: { any: "0.99990", bySubstance: { anilofos: "0.99990" } } };
    const Comp = await freshModule();
    render(<><Block Comp={Comp} id="a" commonName="ANILOFOS 30% EC" /><Block Comp={Comp} id="b" commonName="CLOMAZONE 48% EC" /></>);
    await tick();
    expect(shown("a")[CORRELATION_LABEL]).toBe("0.99990");
    expect(shown("b")[CORRELATION_LABEL] ?? "").toBe("");
  });
});
