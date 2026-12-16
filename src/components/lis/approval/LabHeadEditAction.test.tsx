import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { vi } from "vitest";
import LabHeadEditAction from "./LabHeadEditAction";

const labResultAction = vi.fn();
const navigate = vi.fn();
vi.mock("@/lib/api", () => ({ api: { labResultAction: (...args: unknown[]) => labResultAction(...args) } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { roles: ["lab-head"] } }) }));
vi.mock("react-router-dom", async () => ({ ...(await vi.importActual("react-router-dom")), useNavigate: () => navigate }));
vi.mock("@/components/lis/approval/ItemDecisionDialog", () => ({ default: ({ open, onConfirm }: { open: boolean; onConfirm: (reason: string) => void }) => open ? <button onClick={() => onConfirm("แก้ค่า")}>ยืนยันเหตุผล</button> : null }));

it("เปิดแก้ไขเฉพาะใบนำส่งที่เลือกและส่ง slip กับ itemSeqs", async () => {
  labResultAction.mockResolvedValue({});
  render(<MemoryRouter><LabHeadEditAction petition={{ _id: "p1", status: "inProgress", labCompletedSlips: [
    { slip: "L510/69", itemSeqs: [1], completedAt: "x" },
    { slip: "L511/69", itemSeqs: [2], completedAt: "x" },
  ] } as never} /></MemoryRouter>);

  fireEvent.click(screen.getByRole("button", { name: "แก้ไขผล L511/69" }));
  fireEvent.click(screen.getByRole("button", { name: "ยืนยันเหตุผล" }));

  await waitFor(() => expect(labResultAction).toHaveBeenCalledWith("p1", "edit-start", "แก้ค่า", { slip: "L511/69", itemSeqs: [2] }));
  expect(navigate).toHaveBeenCalledWith("/lab-testing/p1?slip=L511%2F69");
  expect(labResultAction).toHaveBeenCalledTimes(1);
});
