// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listMembers } from "@/lib/api/projects";
import { IssueDetailPage } from "./IssueDetailPage";
import {
  getEvent,
  getIssueDetail,
  getIssueEvents,
  getIssueTags,
  updateIssue,
} from "@/lib/api/issues";

vi.mock("@tanstack/react-router", () => ({
  useParams: () => ({ projectId: "project-1", fingerprint: "v1:checkout" }),
}));
vi.mock("./IssueTrend", () => ({
  IssueTrend: ({ totals, tags }: { totals: { events: number }; tags?: React.ReactNode }) => (
    <div>
      <span>{totals.events}</span>
      {tags}
    </div>
  ),
}));
vi.mock("@/lib/api/projects", async (original) => ({
  ...(await original<typeof import("@/lib/api/projects")>()),
  getProject: async () => ({ id: "project-1", organizationId: "org-1", role: "owner" }),
  listMembers: vi.fn(async () => ({
    members: [{ userId: "user-1", displayName: "Alice", email: "alice@example.test" }],
  })),
}));
vi.mock("@/lib/api/issues", async (original) => ({
  ...(await original<typeof import("@/lib/api/issues")>()),
  getIssueDetail: vi.fn(),
  getIssueTags: vi.fn(),
  getIssueEvents: vi.fn(),
  getEvent: vi.fn(),
  updateIssue: vi.fn(),
}));
vi.mock("./EventContext", async (original) => ({
  ...(await original<typeof import("./EventContext")>()),
  EventBreadcrumbs: () => <div>Breadcrumbs</div>,
}));
const detail = {
  issue: {
    fingerprint: "v1:checkout",
    fingerprintVersion: 1,
    title: "Checkout failed",
    errorType: "TypeError",
    events: 42,
    users: 18,
    sessions: 20,
    firstSeenAt: "2026-09-11T10:00:00Z",
    lastSeenAt: "2026-09-11T11:00:00Z",
    status: "unresolved" as const,
    assigneeUserId: null,
    resolvedInReleaseId: null,
  },
  trend: [],
  facets: { environments: [], releases: [], browsers: [], deviceTypes: [], countries: [] },
};
beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState(
    {},
    "",
    "/projects/project-1/issues/v1%3Acheckout?environment=production&browser=Safari&cursor=second&from=2026-09-11T00:00:00Z&to=2026-09-12T00:00:00Z",
  );
  vi.mocked(getIssueDetail).mockResolvedValue(detail);
  vi.mocked(getIssueEvents).mockResolvedValue({ events: [] });
});
afterEach(cleanup);
function renderDetail() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <IssueDetailPage />
    </QueryClientProvider>,
  );
}

describe("issue investigation context", () => {
  it("defers member lookup until the assignment submenu opens", async () => {
    const view = renderDetail();
    const more = await view.findByRole("button", { name: "更多操作" });
    expect(view.queryByText("负责人")).toBeNull();
    fireEvent.keyDown(more, { key: "Enter" });
    const assign = await view.findByRole("menuitem", { name: "分配负责人" });
    expect(listMembers).not.toHaveBeenCalled();
    fireEvent.keyDown(assign, { key: "ArrowRight" });
    const member = await view.findByRole("menuitemradio", { name: /Alice/ });
    expect(listMembers).toHaveBeenCalledTimes(1);
    vi.mocked(updateIssue).mockRejectedValueOnce(new Error("unavailable"));
    fireEvent.click(member);
    await waitFor(() =>
      expect(vi.mocked(updateIssue).mock.lastCall?.[2]).toEqual({ assigneeUserId: "user-1" }),
    );
    await waitFor(() => expect(view.queryByText("负责人")).toBeNull());
  });

  it("shows an assigned member in the sidebar and allows removing the assignment", async () => {
    vi.mocked(getIssueDetail).mockResolvedValue({
      ...detail,
      issue: { ...detail.issue, assigneeUserId: "user-1" },
    });
    const view = renderDetail();
    const trigger = await view.findByRole("button", { name: /Alice，更换负责人/ });
    fireEvent.keyDown(trigger, { key: "Enter" });
    fireEvent.click(await view.findByRole("menuitemradio", { name: "未分配" }));
    await waitFor(() =>
      expect(vi.mocked(updateIssue).mock.lastCall?.[2]).toEqual({ assigneeUserId: "" }),
    );
  });

  it("remembers the issue sidebar preference across page mounts", async () => {
    const view = renderDetail();
    const toggle = await view.findByRole("button", { name: "收起问题信息" });
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(toggle);
    expect(
      view.container.querySelector(".issue-layout")?.hasAttribute("data-sidebar-collapsed"),
    ).toBe(true);
    view.unmount();
    const reopened = renderDetail();
    const expand = await reopened.findByRole("button", { name: "展开问题信息" });
    expect(expand.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(expand);
    expect(expand.getAttribute("aria-expanded")).toBe("true");
  });

  it("explains unavailable raw evidence separately from retained aggregate counts", async () => {
    const view = renderDetail();
    await waitFor(() => expect(view.getByText("历史统计仍可用，原始事件现场不可用")).toBeTruthy());
    expect(view.getByText(/历史聚合记录了 42 次错误/)).toBeTruthy();
    expect(view.queryByRole("link", { name: "堆栈追踪" })).toBeNull();
    expect((view.getByRole("button", { name: "全部事件" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });
  it("retains project and filters in the return link", async () => {
    const view = renderDetail();
    await waitFor(() => expect(view.getByText("Checkout failed")).toBeTruthy());
    const href = view.getByRole("link", { name: "错误问题" }).getAttribute("href")!;
    expect(href).toContain("/projects/project-1/issues?");
    expect(href).toContain("cursor=second");
    expect(href).toContain("browser=Safari");
  });

  it("extends a rolling range past the Issue's latest event so its samples load", async () => {
    window.history.replaceState({}, "", "/projects/project-1/issues/v1%3Acheckout?timePreset=24h");
    // The list counted an event the range, which ends after this minute, would still miss.
    const lastSeenAt = new Date(Math.ceil(Date.now() / 60_000) * 60_000 + 90_000).toISOString();
    vi.mocked(getIssueDetail).mockResolvedValue({
      ...detail,
      issue: { ...detail.issue, lastSeenAt },
    });
    const view = renderDetail();
    await waitFor(() => expect(view.getByText("Checkout failed")).toBeTruthy());
    await waitFor(() =>
      expect(vi.mocked(getIssueEvents).mock.lastCall?.[0].to.getTime()).toBeGreaterThan(
        Date.parse(lastSeenAt),
      ),
    );
    expect(view.getByRole("link", { name: "错误问题" }).getAttribute("href")).toContain(
      "timePreset=24h",
    );
  });

  it("refetches detail and event samples when the shared environment changes", async () => {
    const view = renderDetail();
    await waitFor(() => expect(view.getByText("Checkout failed")).toBeTruthy());
    act(() => {
      const url = new URL(window.location.href);
      url.searchParams.set("environment", "canary");
      window.history.pushState({}, "", url);
      window.dispatchEvent(new Event("openrum:urlchange"));
    });
    await waitFor(() =>
      expect(vi.mocked(getIssueDetail).mock.lastCall?.[0].environment).toBe("canary"),
    );
    await waitFor(() =>
      expect(vi.mocked(getIssueEvents).mock.lastCall?.[0].environment).toBe("canary"),
    );
    expect(view.getByRole("link", { name: "错误问题" }).getAttribute("href")).toContain(
      "environment=canary",
    );
  });

  it("rolls back a failed status mutation and allows retry", async () => {
    vi.mocked(updateIssue).mockRejectedValue(new Error("unavailable"));
    const view = renderDetail();
    await waitFor(() => expect(view.getByText("标记解决")).toBeTruthy());
    fireEvent.click(view.getByText("标记解决"));
    await waitFor(() => expect(view.getByText("更新失败，已恢复原状态")).toBeTruthy());
    expect(view.getByText("待处理")).toBeTruthy();
    expect((view.getByText("标记解决") as HTMLButtonElement).disabled).toBe(false);
  });

  it("loads SDK tags on demand and preserves unrelated search terms", async () => {
    const url = new URL(location.href);
    url.searchParams.set("q", "error.source:custom");
    history.replaceState({}, "", url);
    vi.mocked(getIssueTags).mockResolvedValue([
      { field: "attributes.tag.plan", values: [{ value: "pro tier", events: 21 }] },
    ]);
    const view = renderDetail();
    const open = await view.findByText("查看全部标签");
    expect(getIssueTags).not.toHaveBeenCalled();
    fireEvent.click(open);
    fireEvent.click(await view.findByRole("button", { name: "plan：pro tier 50%" }));
    expect(getIssueTags).toHaveBeenCalledTimes(1);
    const list = await view.findByRole("list", { name: "plan取值" });
    fireEvent.click(within(list).getByRole("button", { name: /pro tier/ }));
    await waitFor(() =>
      expect(vi.mocked(getIssueEvents).mock.lastCall?.[0].q).toBe(
        'error.source:custom attributes.tag.plan:"pro tier"',
      ),
    );
    fireEvent.click(await view.findByLabelText("移除筛选：plan"));
    await waitFor(() =>
      expect(vi.mocked(getIssueDetail).mock.lastCall?.[0].q).toBe("error.source:custom"),
    );
  });

  it("filters the investigation from a tag value and shows it as a removable token", async () => {
    vi.mocked(getIssueDetail).mockResolvedValue({
      ...detail,
      facets: {
        ...detail.facets,
        releases: [{ value: "web@1.2.0", events: 30, users: 12 }],
      },
    });
    window.history.replaceState(
      {},
      "",
      `${window.location.pathname}${window.location.search}&timePreset=7d`,
    );
    const view = renderDetail();
    const tag = await waitFor(() => view.getByRole("button", { name: "版本：web@1.2.0 71%" }));
    fireEvent.click(tag);
    const values = await waitFor(() => view.getByRole("list", { name: "版本取值" }));
    fireEvent.click(within(values).getByRole("button", { name: /web@1\.2\.0/ }));
    await waitFor(() =>
      expect(vi.mocked(getIssueDetail).mock.lastCall?.[0].release).toBe("web@1.2.0"),
    );
    const url = new URL(window.location.href);
    expect(url.searchParams.get("release")).toBe("web@1.2.0");
    expect(url.searchParams.get("timePreset")).toBe("7d");
    // A relative range travels by name; the page resolves it against the clock.
    expect(url.searchParams.has("from")).toBe(false);
    expect(url.searchParams.has("to")).toBe(false);
    fireEvent.click(await waitFor(() => view.getByLabelText("移除筛选：版本")));
    await waitFor(() =>
      expect(vi.mocked(getIssueDetail).mock.lastCall?.[0].release).toBeUndefined(),
    );
  });

  it("steps through events from the event navigation bar", async () => {
    const sample = (eventId: string, timestamp: string) => ({
      projectId: "project-1",
      eventId,
      timestamp,
      receivedAt: timestamp,
      environment: "production",
      release: "web@1.2.0",
      sessionId: "s1",
      pageId: "p1",
      pageUrl: "https://shop.example/checkout",
      route: "/checkout",
      browser: "Chrome",
      errorType: "TypeError",
      errorMessage: "Checkout failed",
      fingerprint: "v1:checkout",
      fingerprintVersion: 1,
      handled: false,
      breadcrumbs: [],
      ingestFlags: [],
      availability: { stack: false, breadcrumbs: false, visitor: false, release: true },
      relatedApis: [],
    });
    const events = [
      {
        ...sample("newest", "2026-09-11T11:00:00Z"),
        tags: {
          "tag.channel": "social",
          "tag.tier": "guest",
          "tag.cart": "2",
          "tag.shipping": "express",
          "tag.payment": "card",
          "tag.checkout": "one page",
        },
      },
      sample("older", "2026-09-11T10:00:00Z"),
    ];
    vi.mocked(getIssueEvents).mockResolvedValue({ events });
    vi.mocked(getEvent).mockImplementation(async (id) =>
      events.find((item) => item.eventId === id)!,
    );
    const view = renderDetail();
    await waitFor(() => expect(view.getByText(/本页第 1 \/ 2 个/)).toBeTruthy());
    const expandTags = await view.findByRole("button", { name: "查看全部 6 个标签" });
    expect(view.queryByText("one page")).toBeNull();
    fireEvent.click(expandTags);
    expect(view.getByText("one page")).toBeTruthy();
    fireEvent.click(expandTags);
    expect(view.queryByText("one page")).toBeNull();
    expect(getIssueTags).not.toHaveBeenCalled();
    const requests = () => view.container.querySelector('[aria-controls="event-requests-body"]');
    await waitFor(() => expect(requests()?.getAttribute("aria-expanded")).toBe("false"));
    fireEvent.click(requests()!);
    expect(requests()?.getAttribute("aria-expanded")).toBe("true");
    expect(view.getByText("1 / 2")).toBeTruthy();
    expect((view.getByLabelText("较新的事件") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(view.getByLabelText("较早的事件"));
    await waitFor(() => expect(view.getByText(/本页第 2 \/ 2 个/)).toBeTruthy());
    await waitFor(() => expect(requests()?.getAttribute("aria-expanded")).toBe("false"));
    expect(view.queryByText("当前样本标签")).toBeNull();
    expect(vi.mocked(getEvent).mock.lastCall?.[0]).toBe("older");
    expect(new URL(window.location.href).searchParams.get("event")).toBe("older");

    // Keyboard K returns to the newer sample; J moves back to the older sample.
    fireEvent.keyDown(window, { key: "k" });
    await waitFor(() => expect(view.getByText(/本页第 1 \/ 2 个/)).toBeTruthy());
    expect(new URL(window.location.href).searchParams.get("event")).toBe("newest");
    fireEvent.keyDown(window, { key: "j" });
    await waitFor(() => expect(view.getByText(/本页第 2 \/ 2 个/)).toBeTruthy());

    // Jumping to a collapsed section automatically expands it.
    expect(view.queryByLabelText("事件标签与上下文")).toBeNull();
    fireEvent.click(await view.findByRole("button", { name: "跳转到" }));
    fireEvent.click(await view.findByRole("link", { name: /标签与上下文/ }));
    await waitFor(() => expect(view.getByLabelText("事件标签与上下文")).toBeTruthy());

    fireEvent.click(view.getByRole("button", { name: "最新" }));
    await waitFor(() => expect(view.getByText(/本页第 1 \/ 2 个/)).toBeTruthy());
    expect(view.getByRole("heading", { name: "堆栈追踪" })).toBeTruthy();
    fireEvent.click(await view.findByRole("button", { name: "查看全部 6 个标签" }));
    fireEvent.click(view.getByRole("button", { name: "筛选 checkout：one page" }));
    await waitFor(() =>
      expect(vi.mocked(getIssueDetail).mock.lastCall?.[0].q).toBe(
        'attributes.tag.checkout:"one page"',
      ),
    );
    expect(vi.mocked(getIssueDetail).mock.lastCall?.[0].browser).toBe("Safari");
  });

  it("reports sample failure separately from aggregate data", async () => {
    vi.mocked(getIssueEvents).mockRejectedValue(new Error("unavailable"));
    const view = renderDetail();
    await waitFor(() => expect(view.getByText("无法加载事件样本")).toBeTruthy());
    expect(view.getByText("Checkout failed")).toBeTruthy();
    expect(view.getByText("42")).toBeTruthy();
  });
});
