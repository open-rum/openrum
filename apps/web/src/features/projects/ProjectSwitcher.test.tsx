// @vitest-environment jsdom
import { useState } from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Organization } from "@/lib/api/projects";
import { ProjectSwitcher } from "./ProjectSwitcher";

const navigate = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => navigate }));
vi.mock("@/features/invitations/InviteDialog", () => ({
  InviteDialog: ({ open, organization }: { open: boolean; organization: { name: string } }) =>
    open ? <div role="dialog">邀请弹窗 {organization.name}</div> : null,
}));

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});
afterEach(cleanup);

function organization(role: Organization["role"]): Organization {
  return {
    id: "org-1",
    name: "Acme",
    slug: "acme",
    role,
    createdAt: "2026-09-01T00:00:00Z",
    updatedAt: "2026-09-01T00:00:00Z",
  };
}

const triggerName = "切换组织和项目，当前组织 Acme";

function renderMenu(role: Organization["role"], system = false) {
  const active = { ...organization(role), system };
  const other = { ...organization("owner"), id: "org-2", name: "Another" };
  function Switcher() {
    const [current, setCurrent] = useState(active.id);
    return (
      <ProjectSwitcher
        organization={current === active.id ? active : other}
        organizations={[active, other]}
        organizationsLoading={false}
        organizationsError={false}
        retryOrganizations={vi.fn()}
        switchOrganization={setCurrent}
        openCreateOrganization={vi.fn()}
        projects={[]}
        projectsLoading={false}
        projectsError={false}
        retryProjects={vi.fn()}
      />
    );
  }
  render(<Switcher />);
}

describe("project switcher", () => {
  it("updates the role and project permissions together when switching organizations", async () => {
    const user = userEvent.setup();
    renderMenu("viewer");
    const trigger = screen.getByRole("button", { name: triggerName });
    expect(within(trigger).getByText("查看者")).toBeTruthy();
    await user.click(trigger);
    const other = screen.getByRole("button", { name: /Another/ });
    expect(within(other).getByText("所有者")).toBeTruthy();
    await user.click(other);
    expect(within(trigger).getByText("所有者")).toBeTruthy();
    await user.click(trigger);
    expect(screen.getByRole("button", { name: "创建项目" })).toBeTruthy();
  });

  it("opens with the keyboard, closes on Escape and returns focus to the trigger", async () => {
    const user = userEvent.setup();
    renderMenu("owner");
    await user.tab();
    await user.keyboard("{Enter}");
    await screen.findByText("当前组织");
    await user.keyboard("{Escape}");
    expect(screen.queryByText("当前组织")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: triggerName }));
  });

  it.each(["member", "viewer"] as const)("hides restricted actions from a %s", async (role) => {
    const user = userEvent.setup();
    renderMenu(role);
    await user.click(screen.getByRole("button", { name: triggerName }));
    expect(screen.queryByRole("button", { name: "邀请成员" })).toBeNull();
    expect(screen.queryByRole("button", { name: "创建项目" })).toBeNull();
  });

  it("opens invitations for system organization managers while forbidding project creation", async () => {
    const user = userEvent.setup();
    renderMenu("admin", true);
    await user.click(screen.getByRole("button", { name: triggerName }));
    expect(screen.queryByRole("button", { name: "创建项目" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "邀请成员" }));
    expect((await screen.findByText("邀请弹窗 Acme")).textContent).toContain("Acme");
  });
});
