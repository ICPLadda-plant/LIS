import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CCS_CONC_LABEL, CORRELATION_LABEL, MID_LEVEL_STANDARD_LABEL } from "@/lib/aiCalculation";

const server = vi.hoisted(() => ({ data: {} as Record<string, unknown> }));
vi.mock("@/lib/api", () => ({ api: { getDailyCalibration: vi.fn(() => Promise.resolve(server.data)), clearDailyCalibration: vi.fn(() => Promise.resolve({ cleared: 1 })) } }));

const R = CORRELATION_LABEL;
const keysFor = (subs: string[]) => subs.flatMap((s) => [R, MID_LEVEL_STANDARD_LABEL, CCS_CONC_LABEL].map((l) => `${l}::${s}`));

async function freshModule() {
  vi.resetModules();
  return (await import("./DailyCalibrationPrefill")).DailyCalibrationPrefill;
}

function Harness({ Comp, initial, storageKey }: { Comp: Awaited<ReturnType<typeof freshModule>>; initial: Record<string, unknown>; storageKey: string }) {
  const [values, setValues] = useState(initial);
  (Harness as unknown as { set: typeof setValues }).set = setValues;
  return (
    <div>
      <Comp keys={keysFor(["clomazone", "propanil"])} values={values} commonName="CLOMAZONE 18% + PROPANIL 36% EC" storageKey={storageKey}
        onChange={(k, v) => setValues((p) => ({ ...p, [k]: v }))} />
      <pre data-testid="values">{JSON.stringify(values)}</pre>
    </div>
  );
}
const shown = () => JSON.parse(screen.getByTestId("values").textContent || "{}");

describe("DailyCalibrationPrefill — mixed product (clomazone + propanil)", () => {
  beforeEach(() => { localStorage.clear(); server.data = {}; });

  it("does not copy clomazone r / Mid / CCS into propanil", async () => {
    const Comp = await freshModule();
    render(<Harness Comp={Comp} initial={{}} storageKey="p1:1__ai" />);
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    act(() => (Harness as unknown as { set: (f: (p: Record<string, unknown>) => Record<string, unknown>) => void }).set((p) => ({ ...p, [`${R}::clomazone`]: "0.99993", [`${MID_LEVEL_STANDARD_LABEL}::clomazone`]: "100.222" })));
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(shown()[`${R}::propanil`] ?? "").toBe("");
    expect(shown()[`${MID_LEVEL_STANDARD_LABEL}::propanil`] ?? "").toBe("");
  });

  it("fills propanil r only from today's propanil value, not another substance", async () => {
    server.data = { [R]: { any: "0.11111", bySubstance: { clomazone: "0.11111" } } };
    const Comp = await freshModule();
    render(<Harness Comp={Comp} initial={{}} storageKey="p2:1__ai" />);
    await waitFor(() => expect(shown()[`${R}::clomazone`]).toBe("0.11111"));
    expect(shown()[`${R}::propanil`] ?? "").toBe("");
  });

  it("stays empty after ล้างค่า", async () => {
    server.data = { [R]: { any: "0.5", bySubstance: { clomazone: "0.5", propanil: "0.6" } } };
    const Comp = await freshModule();
    render(<Harness Comp={Comp} initial={{ [`${R}::clomazone`]: "0.5", [`${R}::propanil`]: "0.6" }} storageKey="p3:1__ai" />);
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    fireEvent.click(screen.getByRole("button", { name: /ล้างค่า/ }));
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(shown()[`${R}::clomazone`]).toBe("");
    expect(shown()[`${R}::propanil`]).toBe("");
  });
});

describe("DailyCalibrationPrefill — different drug names", () => {
  beforeEach(() => { localStorage.clear(); server.data = {}; });

  it("does not copy CCS values to a different drug when keys have no substance suffix", async () => {
    const Comp = await freshModule();
    const keys = [MID_LEVEL_STANDARD_LABEL, CCS_CONC_LABEL];
    const other = vi.fn();
    render(<Comp keys={keys} values={{ [MID_LEVEL_STANDARD_LABEL]: "0.5", [CCS_CONC_LABEL]: "0.49" }} commonName="CLOMAZONE 48% EC" onChange={vi.fn()} />);
    render(<Comp keys={keys} values={{}} commonName="PROPANIL 36% EC" onChange={other} />);
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(other).not.toHaveBeenCalledWith(MID_LEVEL_STANDARD_LABEL, "0.5", expect.anything());
    expect(other).not.toHaveBeenCalledWith(CCS_CONC_LABEL, "0.49", expect.anything());
  });
});

describe("DailyCalibrationPrefill — page-level ล้างค่าผล Lab", () => {
  it("does not refill fields that were emptied from outside", async () => {
    server.data = { [R]: { any: "0.9", bySubstance: { clomazone: "0.9" } } };
    const Comp = await freshModule();
    const onChange = vi.fn();
    const keys = [`${R}::clomazone`];
    const a = render(<Comp keys={keys} values={{ [keys[0]]: "0.9" }} onChange={onChange} storageKey="px:1__ai" />);
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    a.rerender(<Comp keys={keys} values={{}} onChange={onChange} storageKey="px:1__ai" />);
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    expect(onChange).not.toHaveBeenCalled();
  });
});
