import { describe, expect, it } from "vitest";
import {
  defaultIssueFilters,
  eventDetailSchema,
  issueDetailResponseSchema,
  issueEventsResponseSchema,
  issueOverviewResponseSchema,
  issuesResponseSchema,
  sessionTimelineSchema,
} from "@/lib/api/issues";
import {
  mockEventDetail,
  mockIssueDetail,
  mockIssueEvents,
  mockIssueOverview,
  mockIssues,
  mockSessionTimeline,
} from "./mockIssues";

const projectId = "018f4d9c-83a1-76c9-81c2-3020ab660000";
const fixedNow = new Date("2026-12-03T10:00:00Z");

describe("mockIssues", () => {
  it("produces responses that strictly satisfy the real API schemas", () => {
    const filters = defaultIssueFilters(projectId, fixedNow);
    const list = issuesResponseSchema.parse(mockIssues(filters));
    expect(list.issues.length).toBeGreaterThanOrEqual(8);

    const overview = issueOverviewResponseSchema.parse(mockIssueOverview(filters));
    expect(overview.trend.length).toBeGreaterThan(0);
    expect(overview.trend.length).toBeLessThanOrEqual(30);
    expect(overview.errorTypes.length).toBeGreaterThan(0);

    const first = list.issues[0];
    const detail = issueDetailResponseSchema.parse(mockIssueDetail(filters, first.fingerprint));
    expect(detail.issue.fingerprint).toBe(first.fingerprint);
    expect(detail.trend.length).toBeLessThanOrEqual(30);

    const events = issueEventsResponseSchema.parse(mockIssueEvents(filters, first.fingerprint));
    expect(events.events.length).toBeGreaterThan(0);

    const event = eventDetailSchema.parse(
      mockEventDetail(filters, first.fingerprint, events.events[0].eventId),
    );
    expect(event.mappedStack?.status).toBe("mapped");
    expect(event.mappedStack?.frames[0]?.original?.sourceContent).toBeTruthy();

    const timeline = sessionTimelineSchema.parse(mockSessionTimeline(event));
    expect(timeline.events.some((item) => item.eventId === event.eventId)).toBe(true);
  });

  it("applies status, sort, search filters and local overrides deterministically", () => {
    const base = defaultIssueFilters(projectId, fixedNow);
    const first = mockIssues(base).issues[0];

    const resolvedOnly = mockIssues({ ...base, status: "resolved" }, undefined, {
      [first.fingerprint]: { status: "resolved" },
    });
    expect(resolvedOnly.issues.some((item) => item.fingerprint === first.fingerprint)).toBe(true);
    expect(resolvedOnly.issues.every((item) => item.status === "resolved")).toBe(true);

    const byUsers = mockIssues({ ...base, sort: "users" }).issues;
    for (let index = 1; index < byUsers.length; index += 1) {
      expect(byUsers[index - 1].users).toBeGreaterThanOrEqual(byUsers[index].users);
    }

    const searched = mockIssues({ ...base, q: "discountAmount" }).issues;
    expect(searched.length).toBe(1);
    expect(searched[0].fingerprint).toBe(first.fingerprint);
  });
});
