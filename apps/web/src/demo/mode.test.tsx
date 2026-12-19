// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { DemoBanner } from "./DemoBanner";

vi.mock("@/components/theme/ThemeController", () => ({ ThemeController: () => null }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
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

it("dismisses the banner across remounts until a new tab session", () => {
  const first = render(<DemoBanner />);
  fireEvent.click(screen.getByRole("button", { name: /隐藏说明/ }));
  expect(first.container.childElementCount).toBe(0);
  first.unmount();
  const second = render(<DemoBanner />);
  expect(second.container.childElementCount).toBe(0);
  second.unmount();
  sessionStorage.clear();
  render(<DemoBanner />);
  expect(screen.getByRole("button", { name: /隐藏说明/ })).toBeTruthy();
});

it("can still dismiss the banner when browser storage is blocked", () => {
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("blocked");
  });
  const view = render(<DemoBanner />);
  fireEvent.click(screen.getByRole("button", { name: /隐藏说明/ }));
  expect(view.container.childElementCount).toBe(0);
});

it("keeps demo controls and help links in the chosen language across a reload", async () => {
  localStorage.setItem("openrum-language", "en");
  localStorage.setItem("openrum.devMockMode", "true");
  vi.resetModules();
  const { AppStatusBar } = await import("@/app/AppStatusBar");
  const { DemoBanner: Banner } = await import("./DemoBanner");
  const view = render(
    <>
      <AppStatusBar navigationToggle={null} />
      <Banner />
    </>,
  );
  expect(screen.getByRole("switch", { name: "Mock data", checked: true })).toBeTruthy();
  expect(screen.getByRole("note").textContent).toContain("Your changes reset when you reload.");
  expect(screen.getByRole("link", { name: "Self-hosting guide" }).getAttribute("href")).toBe(
    "https://openrum.dev/docs/",
  );
  fireEvent.click(screen.getByRole("button", { name: /Hide banner/ }));
  view.unmount();

  localStorage.setItem("openrum-language", "zh");
  vi.resetModules();
  const { DemoBanner: ChineseBanner } = await import("./DemoBanner");
  const hidden = render(<ChineseBanner />);
  expect(hidden.container.childElementCount).toBe(0);
  hidden.unmount();
  sessionStorage.clear();
  render(<ChineseBanner />);
  expect(screen.getByRole("note").textContent).toContain("刷新后会重置你的修改。");
  expect(screen.getByRole("link", { name: "自托管指南" }).getAttribute("href")).toBe(
    "https://openrum.dev/zh/docs/",
  );
});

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
  rememberOrganization(user.userId, project.organizationId);
  rememberProject({ id: "stale-project", organizationId: project.organizationId });
  expect(playgroundProjectId()).toBe(project.id);
});
