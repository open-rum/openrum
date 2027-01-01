// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { getMobilePerformance, getNativeOverview } from "@/lib/api/mobilePerformance";
import { getWeChatExperience } from "@/lib/api/wechatExperience";
import type { SDKPlatform } from "@/lib/api/projects";
import { MobileExperience } from "./MobileExperience";

vi.mock("@/lib/api/mobilePerformance", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/mobilePerformance")>()),
  getMobilePerformance: vi.fn(() => new Promise(() => {})),
  getNativeOverview: vi.fn(() => new Promise(() => {})),
}));
vi.mock("@/lib/api/wechatExperience", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/wechatExperience")>()),
  getWeChatExperience: vi.fn(() => new Promise(() => {})),
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const filters = {
  projectId: "store",
  environment: "production",
  release: "v2",
  from: new Date("2026-01-01T00:00:00Z"),
  to: new Date("2026-01-02T00:00:00Z"),
};
function show(platform: SDKPlatform, route?: string) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MobileExperience filters={{ ...filters, route }} platform={platform} />
    </QueryClientProvider>,
  );
}
it.each(["ios", "android", "react-native"] as const)(
  "scopes %s stability queries to monitored RN cohorts",
  (platform) => {
    show(platform);
    expect(vi.mocked(getMobilePerformance).mock.calls[0][0]).toMatchObject({
      ...filters,
      view: "comparison",
    });
    expect(getNativeOverview).toHaveBeenCalledTimes(platform === "react-native" ? 1 : 0);
    expect(getWeChatExperience).not.toHaveBeenCalled();
  },
);
it("never mixes a project-wide native cohort into a screen drilldown", () => {
  show("react-native", "/cart");
  expect(vi.mocked(getMobilePerformance).mock.calls[0][0]).toMatchObject({
    ...filters,
    route: "/cart",
  });
  expect(getNativeOverview).not.toHaveBeenCalled();
});
it("queries only scene and runtime data for Mini Programs", () => {
  show("wechat-miniprogram", "/index");
  expect(vi.mocked(getWeChatExperience).mock.calls[0][0]).toMatchObject({
    ...filters,
    route: "/index",
  });
  expect(getMobilePerformance).not.toHaveBeenCalled();
  expect(getNativeOverview).not.toHaveBeenCalled();
});
