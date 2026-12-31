// @vitest-environment jsdom
import { useState } from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { Organization, Project } from "@/lib/api/projects";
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

const organizationButton = () => screen.getByRole("button", { name: "切换组织，当前组织 Acme" });
const triggerName = "切换组织和项目，当前组织 Acme";

function renderMenu(
  role: Organization["role"],
  system = false,
  projects: Pick<Project, "id" | "name" | "sdkPlatform">[] = [],
  collapsed = false,
) {
  const active = { ...organization(role), system };
  const other = { ...organization("owner"), id: "org-2", name: "Another" };
  function Switcher() {
    const [current, setCurrent] = useState(active.id);
    return (
      <ProjectSwitcher
        collapsedMark={collapsed ? <svg aria-hidden="true" /> : undefined}
        organization={current === active.id ? active : other}
        organizations={[active, other]}
        organizationsLoading={false}
        organizationsError={false}
        retryOrganizations={vi.fn()}
        switchOrganization={setCurrent}
        openCreateOrganization={vi.fn()}
        projects={projects}
        project={projects[0]}
        projectsLoading={false}
        projectsError={false}
        retryProjects={vi.fn()}
      />
    );
  }
  render(
    <TooltipProvider>
      <Switcher />
    </TooltipProvider>,
  );
}

describe("project switcher", () => {
  it("replaces the collapsed project tooltip with the menu and restores focus on Escape", async () => {
    const user = userEvent.setup();
    renderMenu("owner", false, [{ id: "1", name: "Acme Shop", sdkPlatform: "react" }], true);
    const trigger = screen.getByRole("button", { name: triggerName });
    await user.hover(trigger);
    expect((await screen.findByRole("tooltip")).textContent).toBe("Acme Shop");
    await user.click(trigger);
    expect(screen.queryByRole("tooltip")).toBeNull();
    expect(document.activeElement).toBe(organizationButton());
    await user.keyboard("{Escape}");
    expect(document.activeElement).toBe(trigger);
  });

  it("updates the role and project permissions together when switching organizations", async () => {
    const user = userEvent.setup();
    renderMenu("viewer");
    const trigger = screen.getByRole("button", { name: triggerName });
    expect(within(trigger).getByText("查看者")).toBeTruthy();
    await user.click(trigger);
    await user.click(organizationButton());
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
    expect(document.activeElement).toBe(organizationButton());
    await user.keyboard("{Enter}");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "返回项目列表" }));
    await user.tab();
    await user.keyboard("{Escape}");
    expect(document.activeElement).toBe(organizationButton());
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: triggerName }));
  });

  it("filters by platform or name, navigates to the matching project and clears stale search", async () => {
    const user = userEvent.setup();
    const projects = Array.from({ length: 9 }, (_, i) => ({
      id: String(i),
      name: "Shop " + i,
      sdkPlatform: i === 4 ? ("react-native" as const) : ("ios" as const),
    }));
    renderMenu("owner", false, projects);
    const trigger = screen.getByRole("button", { name: triggerName });
    await user.click(trigger);
    const search = screen.getByRole("searchbox");
    await user.type(search, "NATIVE");
    const options = within(screen.getByRole("navigation", { name: "切换项目" }));
    expect(options.getAllByRole("button")).toHaveLength(1);
    await user.click(options.getByRole("button", { name: /Shop 4/ }));
    expect(navigate).toHaveBeenCalledWith(expect.objectContaining({ to: "/projects/4/overview" }));
    await user.click(trigger);
    const reopened = screen.getByRole("searchbox");
    expect((reopened as HTMLInputElement).value).toBe("");
    await user.type(reopened, "shop 1");
    await user.click(screen.getByRole("button", { name: /Shop 1/ }));
    expect(navigate).toHaveBeenCalledWith(expect.objectContaining({ to: "/projects/1/overview" }));
  });

  it.each(["member", "viewer"] as const)("hides restricted actions from a %s", async (role) => {
    const user = userEvent.setup();
    renderMenu(role);
    await user.click(screen.getByRole("button", { name: triggerName }));
    expect(screen.queryByRole("button", { name: "创建项目" })).toBeNull();
    await user.click(organizationButton());
    expect(screen.queryByRole("button", { name: "邀请成员" })).toBeNull();
  });

  it("opens invitations for system organization managers while forbidding project creation", async () => {
    const user = userEvent.setup();
    renderMenu("admin", true);
    await user.click(screen.getByRole("button", { name: triggerName }));
    expect(screen.queryByRole("button", { name: "创建项目" })).toBeNull();
    await user.click(organizationButton());
    await user.click(screen.getByRole("button", { name: "邀请成员" }));
    expect((await screen.findByText("邀请弹窗 Acme")).textContent).toContain("Acme");
  });
});
