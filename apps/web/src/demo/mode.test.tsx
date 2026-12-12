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
    projects: [{ name: "Acme Shop" }],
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
  const { sendRequest } = await import("@/lib/auth/session");
  expect(await (await sendRequest("/api/v1/auth/me", {})).json()).toMatchObject({
    displayName: "Alex Chen",
  });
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
  expect(screen.getByRole("link", { name: "自托管指南" }).getAttribute("href")).toBe(
    "https://openrum.dev/zh/docs/",
  );
});
