// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { StrictMode } from "react";

vi.mock("@/components/theme/ThemeController", () => ({ ThemeController: () => null }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.useRealTimers();
  localStorage.clear();
  sessionStorage.clear();
  vi.resetModules();
});

it("switches the entire request layer on the next document without mixing live and demo sessions", async () => {
  const replace = vi.fn();
  const fetch = vi.fn(async () => Response.json({ userId: "live" }));
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("window", { location: { replace, origin: "http://localhost" } });
  const live = await import("./mode");
  expect(live.devMockMode).toBe(false);
  live.switchDevMockMode();
  expect(replace).toHaveBeenCalledWith("/");
  expect(localStorage.getItem("openrum.devMockMode")).toBe("true");
  vi.resetModules();
  const mock = await import("./mode");
  expect(mock.devMockMode).toBe(true);
  const { sendRequest } = await import("@/lib/auth/session");
  expect(await (await sendRequest("/api/v1/auth/me", {})).json()).toMatchObject({
    displayName: "Alex Chen",
  });
  mock.switchDevMockMode();
  expect(replace).toHaveBeenNthCalledWith(2, "/login");
  expect(localStorage.getItem("openrum.devMockMode")).toBeNull();
  expect(await (await sendRequest("/api/v1/projects", {})).json()).toMatchObject({
    projects: expect.arrayContaining([expect.objectContaining({ name: "Acme Shop" })]),
  });
  expect(fetch).not.toHaveBeenCalled();
  vi.resetModules();
  const real = await import("@/lib/auth/session");
  expect(await (await real.sendRequest("/api/v1/auth/me", {})).json()).toEqual({ userId: "live" });
  expect(fetch).toHaveBeenCalledOnce();
});

it("keeps the toolbar switch off when the browser rejects persistence", async () => {
  const { AppStatusBar } = await import("@/app/AppStatusBar");
  render(<AppStatusBar navigationToggle={null} />);
  const toggle = screen.getByRole("switch", { name: "模拟数据", checked: false });
  const write = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("blocked");
  });
  fireEvent.click(toggle);
  expect(write).toHaveBeenCalledWith("openrum.devMockMode", "true");
  expect(screen.getByRole("switch", { name: "模拟数据", checked: false })).toBe(toggle);
});

it("keeps the Playground on fixtures with no toggle even when served by Vite", async () => {
  vi.stubEnv("VITE_DEMO_MODE", "true");
  const { AppStatusBar } = await import("@/app/AppStatusBar");
  render(<AppStatusBar navigationToggle={null} />);
  expect(screen.queryByRole("switch", { name: "模拟数据" })).toBeNull();
  expect(screen.getByRole("link", { name: "返回官网" }).getAttribute("href")).toBe("/zh/");
  const { sendRequest } = await import("@/lib/auth/session");
  expect(await (await sendRequest("/api/v1/auth/me", {})).json()).toMatchObject({
    displayName: "Alex Chen",
  });
});

it("hides the marketing home link in the regular Console", async () => {
  const { AppStatusBar } = await import("@/app/AppStatusBar");
  render(<AppStatusBar navigationToggle={null} />);
  expect(screen.queryByRole("link", { name: "返回官网" })).toBeNull();
});

async function renderNotice() {
  const { DemoNotice } = await import("./DemoNotice");
  const { toast } = await import("sonner");
  const info = vi.spyOn(toast, "info").mockReturnValue("demo-notice");
  vi.useFakeTimers();
  const view = render(
    <StrictMode>
      <DemoNotice mobile={false} />
    </StrictMode>,
  );
  vi.advanceTimersByTime(0);
  return { ...view, info };
}

it("announces the demo once per tab, including StrictMode remounts and reloads", async () => {
  const first = await renderNotice();
  expect(first.info).toHaveBeenCalledOnce();
  expect(first.info).toHaveBeenCalledWith(
    "演示环境",
    expect.objectContaining({
      duration: 5000,
      closeButton: true,
    }),
  );
  first.unmount();
  first.info.mockRestore();
  vi.resetModules();
  const reload = await renderNotice();
  expect(reload.info).not.toHaveBeenCalled();
  reload.unmount();
  reload.info.mockRestore();
  sessionStorage.clear();
  vi.resetModules();
  const fresh = await renderNotice();
  expect(fresh.info).toHaveBeenCalledOnce();
});

it("avoids repeated notices when browser storage is blocked", async () => {
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new Error("blocked");
  });
  const first = await renderNotice();
  expect(first.info).toHaveBeenCalledOnce();
  first.unmount();
  const { DemoNotice } = await import("./DemoNotice");
  render(<DemoNotice mobile />);
  vi.advanceTimersByTime(0);
  expect(first.info).toHaveBeenCalledOnce();
});

it.each([
  ["en", "Mock data", "Self-hosting guide", "https://openrum.dev/docs/"],
  ["zh", "模拟数据", "自托管指南", "https://openrum.dev/zh/docs/"],
])(
  "keeps the demo help link in the chosen language (%s)",
  async (language, toggle, guide, href) => {
    localStorage.setItem("openrum-language", language);
    localStorage.setItem("openrum.devMockMode", "true");
    const { AppStatusBar } = await import("@/app/AppStatusBar");
    render(<AppStatusBar navigationToggle={null} />);
    expect(screen.getByRole("switch", { name: toggle, checked: true })).toBeTruthy();
    const { info } = await renderNotice();
    const description = info.mock.calls[0]?.[1]?.description;
    render(<>{typeof description === "function" ? description() : description}</>);
    expect(screen.getByRole("link", { name: guide }).getAttribute("href")).toBe(href);
  },
);

it("isolates the local Playground route without persisting mock mode in the Console", async () => {
  vi.stubGlobal("window", {
    location: { pathname: "/playground/projects", origin: "http://localhost" },
  });
  expect((await import("@/lib/appBase")).appBase).toBe("/playground/");
  expect((await import("./mode")).devMockMode).toBe(true);
  expect(localStorage.getItem("openrum.devMockMode")).toBeNull();
  vi.resetModules();
  vi.stubGlobal("window", { location: { pathname: "/projects", origin: "http://localhost" } });
  expect((await import("@/lib/appBase")).appBase).toBe("/");
  expect((await import("./mode")).devMockMode).toBe(false);
});

it("resumes the same module in each source's own project, including through login", async () => {
  const replace = vi.fn();
  const location = {
    origin: "http://localhost",
    replace,
    pathname: "/projects/live/sessions/secret-session",
    search: "?timePreset=7d&environment=staging&q=private&cursor=next",
  };
  vi.stubGlobal("window", { location });
  const live = await import("./mode");
  live.switchDevMockMode();
  const entry = new URL(replace.mock.calls[0][0], location.origin);
  expect(entry.href).not.toMatch(/secret-session|live|private|cursor/);
  vi.resetModules();
  const mock = await import("./mode");
  expect(mock.switchedProjectDestination("demo", entry.search)).toEqual({
    to: "/projects/demo/sessions",
    search: { timePreset: "7d", environment: "staging" },
  });
  location.pathname = "/projects/demo/resources";
  location.search = "?from=start&to=end&url=private";
  mock.switchDevMockMode();
  const login = new URL(replace.mock.calls[1][0], location.origin);
  expect(login.pathname).toBe("/login");
  const next = new URL(login.searchParams.get("returnTo")!, location.origin);
  expect(live.switchedProjectDestination("live", next.search)).toEqual({
    to: "/projects/live/resources",
    search: { from: "start", to: "end" },
  });
  expect(next.href).not.toMatch(/demo|private/);
  expect(live.switchedProjectDestination("live", "?mockPage=//external.example")?.to).toBe(
    "/projects/live/overview",
  );
});

it("resolves a valid Playground dashboard before entry, honoring recent projects", async () => {
  const { playgroundProjectId } = await import("./api");
  const { project, user, uuid } = await import("./storefront");
  const { rememberProject } = await import("@/lib/projects/currentProject");
  const { rememberOrganization } = await import("@/lib/projects/currentOrganization");
  expect(playgroundProjectId()).toBe(project.id);
  rememberProject({ id: uuid(8), organizationId: uuid(3) });
  expect(playgroundProjectId()).toBe(uuid(8));
  const { demoPlatformKind } = await import("./storefront");
  expect(demoPlatformKind(playgroundProjectId("flutter"))).toBe("flutter");
  expect(playgroundProjectId("unknown")).toBe(uuid(8));
  rememberOrganization(user.userId, project.organizationId);
  rememberProject({ id: "stale-project", organizationId: project.organizationId });
  expect(playgroundProjectId()).toBe(project.id);
});
