import { expect, it } from "vitest";
import type { SessionTimelineEvent } from "@/lib/api/sessions";
import { isTimelineAnomaly } from "./timelineAnomaly";

const cases: [Partial<SessionTimelineEvent> & Pick<SessionTimelineEvent, "kind">, boolean][] = [
  [{ kind: "error", handled: true }, true],
  [{ kind: "api", apiStatus: 200 }, false],
  [{ kind: "api" }, false],
  [{ kind: "api", apiStatus: 0 }, true],
  [{ kind: "api", apiStatus: 400 }, true],
  [{ kind: "api", apiFailure: "timeout" }, true],
  [{ kind: "resource", resourceSuccess: false }, true],
  [{ kind: "resource" }, false],
  [{ kind: "web_vital", metricRating: "poor" }, true],
  [{ kind: "web_vital", metricRating: "good" }, false],
  [{ kind: "log", logLevel: "error" }, true],
  [{ kind: "log", logLevel: "warn" }, false],
];
it.each(cases)("classifies timeline event %j as anomaly: %s", (event, expected) => {
  expect(
    isTimelineAnomaly({
      eventId: "sample",
      timestamp: "2026-12-12T00:00:00Z",
      title: "sample",
      attributes: {},
      ...event,
    }),
  ).toBe(expected);
});
