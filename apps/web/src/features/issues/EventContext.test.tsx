// @vitest-environment jsdom
import { act, cleanup, render, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getSessionTimeline, type EventDetail } from "@/lib/api/issues";
import { EventBreadcrumbs } from "./EventContext";

vi.mock("@/lib/api/issues", async (original) => ({
  ...(await original<typeof import("@/lib/api/issues")>()),
  getSessionTimeline: vi.fn(),
}));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const event = {
  projectId: "11111111-1111-4111-8111-111111111111",
  eventId: "22222222-2222-4222-8222-222222222222",
  sessionId: "33333333-3333-4333-8333-333333333333",
  timestamp: "2026-10-02T03:35:38Z",
  breadcrumbs: [],
} as unknown as EventDetail;

const item = (eventId: string, kind: string, title: string) => ({
  eventId,
  kind,
  title,
  timestamp: "2026-10-02T03:35:00Z",
  attributes: {},
  measurements: {},
});

describe("EventBreadcrumbs", () => {
  it("loads near the viewport and links only to other issues", async () => {
    let intersect!: (entries: { isIntersecting: boolean }[]) => void;
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(callback: typeof intersect) {
          intersect = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
    vi.mocked(getSessionTimeline)
      .mockClear()
      .mockResolvedValue({
        events: [
          { ...item(event.eventId, "error", "TypeError"), fingerprint: "same" },
          { ...item("other", "error", "RangeError"), fingerprint: "other" },
        ],
        truncated: false,
      } as never);
    const view = render(
      <QueryClientProvider client={new QueryClient()}>
        <EventBreadcrumbs event={{ ...event, fingerprint: "same" }} />
      </QueryClientProvider>,
    );
    act(() => intersect([{ isIntersecting: false }]));
    expect(getSessionTimeline).not.toHaveBeenCalled();
    act(() => intersect([{ isIntersecting: true }]));
    const link = await view.findByRole("link", { name: /查看 Issue 与源码/ });
    expect(link.getAttribute("href")).toContain("/issues/other");
    expect(getSessionTimeline).toHaveBeenCalledTimes(1);
  });

  it("opens on the error and leaves web vitals out of what led to it", async () => {
    vi.mocked(getSessionTimeline).mockResolvedValue({
      events: [
        item("44444444-4444-4444-8444-444444444441", "page_view", "/checkout"),
        item("44444444-4444-4444-8444-444444444442", "web_vital", "LCP"),
        item("44444444-4444-4444-8444-444444444443", "click", "button#pay"),
      ],
      truncated: false,
    } as never);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = render(
      <QueryClientProvider client={client}>
        <EventBreadcrumbs event={event} />
      </QueryClientProvider>,
    );
    const list = await waitFor(() => view.getByRole("list", { name: "会话行为时间线" }));
    // The error itself comes first, rebuilt from the event when the timeline does not reach it,
    // then what happened before it, latest first.
    const rows = within(list).getAllByRole("listitem");
    expect(rows.map((row) => row.getAttribute("data-kind"))).toEqual([
      "error",
      "click",
      "page_view",
    ]);
    expect(list.querySelector('[data-kind="web_vital"]')).toBeNull();
  });

  it("shows short sessions in full inline without hiding trailing events behind a drawer", async () => {
    vi.mocked(getSessionTimeline).mockResolvedValue({
      events: [
        { ...item("e-1", "page_view", "/checkout"), timestamp: "2026-10-02T03:35:00Z" },
        { ...item("e-2", "click", "button#pay"), timestamp: "2026-10-02T03:35:30Z" },
        { ...item(event.eventId, "error", "TypeError"), timestamp: event.timestamp },
        { ...item("e-4", "click", "button#retry"), timestamp: "2026-10-02T03:35:45Z" },
      ],
      truncated: false,
    } as never);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = render(
      <QueryClientProvider client={client}>
        <EventBreadcrumbs event={event} />
      </QueryClientProvider>,
    );
    const list = await waitFor(() => view.getByRole("list", { name: "会话行为时间线" }));
    expect(within(list).getAllByRole("listitem")).toHaveLength(4);
    expect(view.queryByRole("button", { name: /查看完整时间线/ })).toBeNull();
  });

  it("keeps attached breadcrumbs and the error anchor when no session activity survives filtering", async () => {
    vi.mocked(getSessionTimeline).mockResolvedValue({
      events: [
        item("vital", "web_vital", "LCP"),
        item("mvital", "mobile_vital", "SLOW_FRAME_RATE"),
      ],
      truncated: false,
    } as never);
    const client = new QueryClient();
    const view = render(
      <QueryClientProvider client={client}>
        <EventBreadcrumbs
          event={{
            ...event,
            breadcrumbs: [
              "click:button#pay",
              JSON.stringify({ timestamp: "bad timestamp", message: "retry" }),
              JSON.stringify({ timestamp: "2026-10-02T03:35:30Z", message: "submitted" }),
            ],
          }}
        />
      </QueryClientProvider>,
    );
    const list = await view.findByRole("list", { name: "会话行为时间线" });
    expect(within(list).getByText("click:button#pay")).toBeTruthy();
    expect(
      within(list).getByRole("listitem", { current: true }).querySelector("time")?.dateTime,
    ).toBe(event.timestamp);
    expect(
      within(list)
        .getAllByText(/停顿/)
        .map((el) => el.textContent),
    ).toEqual(["停顿 8 秒"]);
  });

  it("folds sessions longer than 10 events and offers the full timeline drawer", async () => {
    const many = Array.from({ length: 12 }, (_, index) => ({
      ...item(`e-${index}`, "click", `step-${index}`),
      timestamp: new Date(Date.parse(event.timestamp) - (12 - index) * 1000).toISOString(),
    }));
    many.push({ ...item(event.eventId, "error", "TypeError"), timestamp: event.timestamp });
    vi.mocked(getSessionTimeline).mockResolvedValue({
      events: many,
      truncated: false,
    } as never);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = render(
      <QueryClientProvider client={client}>
        <EventBreadcrumbs event={event} />
      </QueryClientProvider>,
    );
    const list = await waitFor(() => view.getByRole("list", { name: "会话行为时间线" }));
    expect(within(list).getAllByRole("listitem")).toHaveLength(10);
    expect(view.getByRole("button", { name: "查看完整时间线（共 13 条）" })).toBeTruthy();
  });
});
