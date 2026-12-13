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

    const event = eventDetailSchema.parse(mockIssueEvents(filters, first.fingerprint).events[0]);
    expect(event.mappedStack?.status).toBe("mapped");
    expect(event.mappedStack?.frames[0]?.original?.sourceContent).toBeTruthy();

    const timeline = sessionTimelineSchema.parse(mockSessionTimeline(event));
    expect(timeline.events.some((item) => item.eventId === event.eventId)).toBe(true);
  });

  it("shows a custom payment error in the default list and keeps its source through filtering and drill-down", () => {
    const base = { ...defaultIssueFilters(projectId, fixedNow), q: "is:unresolved" };
    const list = mockIssues(base).issues;
    const payment = list.find((issue) => issue.errorType === "PaymentDeclinedError")!;
    expect(payment.errorSource).toBe("custom");
    expect(list.some((issue) => !issue.errorSource)).toBe(true);
    const filtered = { ...base, q: "is:unresolved AND error.source:custom" };
    expect(mockIssues(filtered).issues.map((issue) => issue.fingerprint)).toEqual([
      payment.fingerprint,
    ]);
    expect(mockIssueOverview(filtered).errorTypes.map((item) => item.value)).toContain(
      payment.errorType,
    );
    expect(mockIssueDetail(filtered, payment.fingerprint).issue.errorSource).toBe("custom");
    expect(mockIssueEvents(filtered, payment.fingerprint).events[0]).toMatchObject({
      errorMechanism: "custom",
      handled: true,
    });
  });

  it("applies status, sort and search filters deterministically", () => {
    const base = defaultIssueFilters(projectId, fixedNow);
    const first = mockIssues(base).issues[0];

    const resolvedOnly = mockIssues({ ...base, status: "resolved" });
    expect(resolvedOnly.issues.length).toBeGreaterThan(0);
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
