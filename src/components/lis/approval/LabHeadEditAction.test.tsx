import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, vi } from "vitest";
import LabHeadEditAction from "./LabHeadEditAction";

const labResultAction = vi.fn();
const navigate = vi.fn();
let roles = ["lab-head"];
vi.mock("@/lib/api", () => ({ api: { labResultAction: (...args: unknown[]) => labResultAction(...args) } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { roles } }) }));
vi.mock("react-router-dom", async () => ({ ...(await vi.importActual("react-router-dom")), useNavigate: () => navigate }));
vi.mock("@/components/lis/approval/ItemDecisionDialog", () => ({ default: ({ open, onConfirm }: { open: boolean; onConfirm: (reason: string) => void }) => open ? <button onClick={() => onConfirm("แก้ค่า")}>ยืนยันเหตุผล</button> : null }));

beforeEach(() => {
  labResultAction.mockReset();
  navigate.mockReset();
});

it.each([
  ["lab-head", [{ slip: "L510/69", itemSeqs: [1], completedAt: "x" }], "L510/69", [1]],
  ["admin", [
    { slip: "L510/69", itemSeqs: [1], completedAt: "x" },
    { slip: "L511/69", itemSeqs: [2], completedAt: "x" },
  ], "L511/69", [2]],
])("role %s เปิดแก้ไขเฉพาะใบที่ยืนยัน %s", async (role, slips, selected, itemSeqs) => {
  roles = [role];
  labResultAction.mockResolvedValue({});
  render(<MemoryRouter><LabHeadEditAction petition={{ _id: "p1", status: "inProgress", labCompletedSlips: slips } as never} /></MemoryRouter>);

  expect(screen.getAllByRole("button", { name: /^แก้ไขผล L/ })).toHaveLength(slips.length);
  fireEvent.click(screen.getByRole("button", { name: `แก้ไขผล ${selected}` }));
  fireEvent.click(screen.getByRole("button", { name: "ยืนยันเหตุผล" }));

  await waitFor(() => expect(labResultAction).toHaveBeenCalledWith("p1", "edit-start", "แก้ค่า", { slip: selected, itemSeqs }));
  expect(navigate).toHaveBeenCalledWith(`/lab-testing/p1?slip=${encodeURIComponent(selected)}`);
  expect(labResultAction).toHaveBeenCalledTimes(1);
});
