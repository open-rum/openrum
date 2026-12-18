// @vitest-environment jsdom
import { label, display } from "./reportLabels";
import { expect, it } from "vitest";
import { analysisLink, directoryLink, forEvent } from "./links";
import { load, storageKey, type Saved } from "./storage";
import { newReport } from "./eventReport";
const item: Saved = { id: "one", favorite: false, report: newReport("custom", "purchase") };
it("links to one event and restores the reports-only filter without carrying sample predicates", () => {
  history.replaceState(
    {},
    "",
    "/?timePreset=7d&environment=test&q=old&detail=samples&view=configured",
  );
  const url = new URL(analysisLink("project", "custom", "order & payment", "two"), location.origin);
  expect(url.searchParams.get("eventName")).toBe("order & payment");
  expect(url.searchParams.get("timePreset")).toBe("7d");
  expect(url.searchParams.get("environment")).toBe("test");
  expect(url.searchParams.has("q")).toBe(false);
  history.replaceState({}, "", url);
  const back = new URL(directoryLink("project"), location.origin);
  expect(back.searchParams.get("view")).toBe("configured");
  expect(back.searchParams.has("report")).toBe(false);
  expect(back.searchParams.has("eventName")).toBe(false);
});
it("keeps favorites first only within the requested event identity", () => {
  const rows = [
    item,
    { ...item, id: "two", favorite: true },
    { ...item, id: "three", report: { ...item.report, kind: "click" } },
    { ...item, id: "four", report: newReport("custom", "payment_failed") },
  ];
  expect(forEvent(rows, "custom", "purchase").map((s) => s.id)).toEqual(["two", "one"]);
});
it("respects saved and deleted reports, with separate project and user scopes", () => {
  const key = storageKey("demo", "user");
  expect(load(key)).toEqual([]);
  localStorage.setItem(key, JSON.stringify([item]));
  expect(load(key)).toEqual([item]);
  expect(load(storageKey("demo", "other"))).toEqual([]);
  expect(load(storageKey("another", "user"))).toEqual([]);
  localStorage.setItem(key, "[]");
  expect(load(key)).toEqual([]);
});

it("starts every custom event without business-specific groups, labels or values", () => {
  for (const event of ["purchase", "payment_failed", "任意业务事件"]) {
    expect(newReport("custom", event)).toMatchObject({
      event,
      fields: [{ id: "country" }, { id: "count" }, { id: "users" }, { id: "sessions" }],
      rank: "country",
      filters: {},
    });
  }
  expect(label("reason")).toBe("reason");
  expect(label("payment_method")).toBe("payment_method");
  expect(display("Timeout")).toBe("Timeout");
  expect(display("Card")).toBe("Card");
});
