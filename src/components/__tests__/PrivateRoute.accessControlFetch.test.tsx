import { render, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import PrivateRoute from "@/components/PrivateRoute";

const state = vi.hoisted(() => ({
  auth: {} as Record<string, unknown>,
  isAuthenticated: false,
  load: vi.fn(),
}));

vi.mock("@azure/msal-react", () => ({
  useIsAuthenticated: () => state.isAuthenticated,
  useMsal: () => ({ inProgress: "none" }),
}));
vi.mock("@/config/dev", () => ({ DEV_MODE: false }));
vi.mock("@/context/AuthContext", () => ({ useAuth: () => state.auth }));
vi.mock("@/lib/accessControlSource", () => ({
  loadAccessControl: (...args: unknown[]) => state.load(...args),
  invalidateAccessControl: () => undefined,
}));

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/login" element={<p>login</p>} />
        <Route path="*" element={<PrivateRoute><p>หน้าหลัก</p></PrivateRoute>} />
      </Routes>
    </MemoryRouter>,
  );

describe("PrivateRoute access-control fetch", () => {
  beforeEach(() => {
    state.load = vi.fn(() => Promise.resolve({ groups: [], permissions: {}, roles: [] }));
    state.auth = { accessError: null, user: null };
    state.isAuthenticated = false;
  });

  it("does not call GET /access-control while logged out (would 401 and alert admin)", async () => {
    const { findByText } = renderAt("/home");
    await findByText("login");
    expect(state.load).not.toHaveBeenCalled();
  });

  it("does not call GET /access-control before the Microsoft account is synced", async () => {
    state.isAuthenticated = true;
    state.auth = { accessError: null, user: { email: "new@icpladda.com" } };
    renderAt("/home");
    await new Promise((r) => setTimeout(r, 20));
    expect(state.load).not.toHaveBeenCalled();
  });

  it("loads the matrix once the user is synced", async () => {
    state.isAuthenticated = true;
    state.auth = { accessError: null, user: { email: "a@icpladda.com", roles: ["admin"], status: "active", approvalStatus: "approved" } };
    const { findByText } = renderAt("/home");
    await waitFor(() => expect(state.load).toHaveBeenCalled());
    await findByText("หน้าหลัก");
  });
});
