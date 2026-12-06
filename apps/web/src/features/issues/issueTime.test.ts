import { describe, expect, it } from "vitest";
import type { IssueFilters } from "@/lib/api/issues";
import { coverLastSeen, formatRelativeTime, isNewInRange } from "./issueTime";

const now = new Date("2026-10-02T12:00:00Z").getTime();

describe("formatRelativeTime", () => {
  it("uses minutes, hours and days before falling back to a date", () => {
    expect(formatRelativeTime("2026-10-02T11:59:30Z", now)).toBe("刚刚");
    expect(formatRelativeTime("2026-10-02T11:45:00Z", now)).toBe("15分钟前");
    expect(formatRelativeTime("2026-10-02T09:00:00Z", now)).toBe("3小时前");
    expect(formatRelativeTime("2026-10-01T09:00:00Z", now)).toBe("昨天");
    expect(formatRelativeTime("2026-09-20T09:00:00Z", now)).toMatch(/09\/20/);
  });
});

describe("isNewInRange", () => {
  it("treats a first sighting inside the range as new", () => {
    const from = new Date("2026-10-01T12:00:00Z");
    expect(isNewInRange("2026-10-01T13:00:00Z", from)).toBe(true);
    expect(isNewInRange("2026-09-28T13:00:00Z", from)).toBe(false);
  });
});

describe("coverLastSeen", () => {
  const filters: IssueFilters = {
    projectId: "project",
    from: new Date("2026-12-05T09:12:00.000Z"),
    to: new Date("2026-12-06T09:12:00.000Z"),
    sort: "events",
  };
  const now = Date.parse("2026-12-06T09:12:30.000Z");

  it("ends a range that reaches now after the Issue's latest event", () => {
    const covered = coverLastSeen(filters, "2026-12-06T09:12:09.000Z", now);
    expect(covered.from).toEqual(filters.from);
    expect(covered.to.toISOString()).toBe("2026-12-06T09:13:00.000Z");
  });

  it("keeps ranges that already include the event, or that the user set in the past", () => {
    expect(coverLastSeen(filters, "2026-12-06T09:11:59.000Z", now)).toBe(filters);
    expect(coverLastSeen(filters, undefined, now)).toBe(filters);
    expect(coverLastSeen(filters, "not a date", now)).toBe(filters);
    const past = Date.parse("2026-12-08T00:00:00.000Z");
    expect(coverLastSeen(filters, "2026-12-07T23:00:00.000Z", past)).toBe(filters);
  });

  it("moves the start forward rather than exceed 30 days", () => {
    const month = { ...filters, from: new Date("2026-11-06T09:12:00.000Z") };
    const covered = coverLastSeen(month, "2026-12-06T09:12:09.000Z", now);
    expect(covered.to.getTime() - covered.from.getTime()).toBe(30 * 24 * 60 * 60 * 1000);
  });
});
