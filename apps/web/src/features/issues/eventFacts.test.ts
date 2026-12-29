import { describe, expect, it } from "vitest";
import type { EventDetail } from "@/lib/api/issues";
import { eventFacts, formatRelativeOffset, repeatLabel } from "./eventFacts";

describe("formatRelativeOffset", () => {
  const errorAt = "2026-12-03T10:00:00.000Z";

  it("formats sub-second, second, and minute deltas before and after the error", () => {
    expect(formatRelativeOffset("2026-12-03T10:00:00.200Z", errorAt)).toBe("报错同时");
    expect(formatRelativeOffset("2026-12-03T09:59:59.600Z", errorAt)).toBe("报错同时");
    expect(formatRelativeOffset("2026-12-03T09:59:57.600Z", errorAt)).toBe("报错前 2.4s");
    expect(formatRelativeOffset("2026-12-03T09:59:45.000Z", errorAt)).toBe("报错前 15s");
    expect(formatRelativeOffset("2026-12-03T09:57:40.000Z", errorAt)).toBe("报错前 2m 20s");
    expect(formatRelativeOffset("2026-12-03T10:00:01.500Z", errorAt)).toBe("报错后 1.5s");
    expect(formatRelativeOffset("2026-12-03T10:02:00.000Z", errorAt)).toBe("报错后 2m");
  });

  it("returns empty string for invalid timestamps", () => {
    expect(formatRelativeOffset("not-a-date", errorAt)).toBe("");
  });
});

describe("eventFacts", () => {
  it("formats deviceType and country into localized labels", () => {
    const facts = Object.fromEntries(
      eventFacts({
        eventId: "e1",
        projectId: "p1",
        sessionId: "s1",
        pageId: "pg1",
        timestamp: "2026-12-03T10:00:00Z",
        receivedAt: "2026-12-03T10:00:01Z",
        environment: "production",
        pageUrl: "https://shop.example/checkout",
        route: "/checkout",
        deviceType: "mobile",
        country: "CN",
        browser: "Chrome",
        browserVersion: "131",
        errorType: "TypeError",
        errorMessage: "boom",
        fingerprint: "v1:a",
        fingerprintVersion: 1,
        handled: false,
        breadcrumbs: [],
        ingestFlags: [],
        availability: { stack: true, breadcrumbs: true, visitor: false, release: false },
        relatedApis: [],
      } as EventDetail),
    );
    expect(facts["设备"]).toBe("手机 / Mobile");
    expect(facts["国家 / 地区"]).toContain("中国");
    expect(facts["浏览器"]).toBe("Chrome 131");
  });

  it("formats mobile device and app context with screen labels", () => {
    const facts = Object.fromEntries(
      eventFacts(
        {
          eventId: "e2",
          projectId: "p1",
          sessionId: "s1",
          pageId: "pg1",
          timestamp: "2026-12-03T10:00:00Z",
          receivedAt: "2026-12-03T10:00:01Z",
          environment: "production",
          pageUrl: "app://com.acme.shop/Checkout",
          route: "/Checkout",
          os: "Android",
          osVersion: "15",
          deviceType: "mobile",
          dist: "android-240",
          device: {
            manufacturer: "Google",
            model: "Pixel 9 Pro",
            screen: "1280x2856",
            network_type: "5g",
            api_level: "35",
          },
          app: {
            package_name: "com.acme.shop",
            version_name: "2.4.0",
            version_code: "240",
            in_foreground: "true",
          },
          errorType: "TypeError",
          errorMessage: "boom",
          fingerprint: "v1:a",
          fingerprintVersion: 1,
          handled: false,
          breadcrumbs: [],
          ingestFlags: [],
          availability: { stack: true, breadcrumbs: true, visitor: false, release: false },
          relatedApis: [],
        } as EventDetail,
        { mobile: true },
      ),
    );
    expect(facts["页面地址"]).toBe("app://com.acme.shop/Checkout");
    expect(facts["页面 / Screen"]).toBe("/Checkout");
    expect(facts["机型"]).toBe("Google Pixel 9 Pro");
    expect(facts["屏幕分辨率"]).toBe("1280x2856");
    expect(facts["网络类型"]).toBe("5g");
    expect(facts["Android API"]).toBe("35");
    expect(facts["应用包名"]).toBe("com.acme.shop");
    expect(facts["应用版本"]).toBe("2.4.0 (240)");
    expect(facts["前后台状态"]).toBe("前台");
  });
});

describe("repeatLabel", () => {
  it("labels only events that stand for more than one occurrence", () => {
    expect(repeatLabel(undefined)).toBeUndefined();
    expect(repeatLabel(1)).toBeUndefined();
    expect(repeatLabel(1200)).toBe("重复 1,200 次");
  });
});
