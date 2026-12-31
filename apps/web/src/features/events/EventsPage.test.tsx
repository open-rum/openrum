// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { getBehaviorAnalytics } from "@/lib/api/analytics";
import { getProject, listOrganizations, listProjects, type Project } from "@/lib/api/projects";
import { HTTPError, RequestNotSentError } from "@/lib/auth/session";
import { CurrentOrganizationContext } from "@/lib/projects/currentOrganization";
import { EventsPage } from "./EventsPage";

const route = vi.hoisted(() => ({ projectId: undefined as string | undefined }));
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  useParams: () => route,
}));
vi.mock("@/lib/api/projects", () => ({
  getProject: vi.fn(),
  listOrganizations: vi.fn(),
  listProjects: vi.fn(),
}));
vi.mock("@/lib/api/analytics", async (original) => ({
  ...(await original<typeof import("@/lib/api/analytics")>()),
  getBehaviorAnalytics: vi.fn(),
}));

const firstProject = { id: "console", organizationId: "system" } as Project;
const secondProject = { id: "user-project", organizationId: "default" } as Project;

function renderEvents(projectId?: string, emptyOrganization = false) {
  route.projectId = projectId;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(["organizations"], {
    organizations: [{ id: firstProject.organizationId }, { id: secondProject.organizationId }],
  });
  client.setQueryData(["projects", firstProject.organizationId], { projects: [firstProject] });
  client.setQueryData(["projects", secondProject.organizationId], { projects: [] });
  return render(
    <QueryClientProvider client={client}>
      {emptyOrganization ? (
        <CurrentOrganizationContext.Provider
          value={{
            organization: {
              id: secondProject.organizationId,
              name: "Empty org",
              slug: "empty-org",
              role: "owner",
              createdAt: "",
              updatedAt: "",
            },
            selectOrganization: vi.fn(),
            openCreateOrganization: vi.fn(),
          }}
        >
          <EventsPage />
        </CurrentOrganizationContext.Provider>
      ) : (
        <EventsPage />
      )}
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  window.history.replaceState({}, "", "/");
  vi.resetAllMocks();
});

function mockEmptyEventResponse() {
  vi.mocked(getBehaviorAnalytics).mockImplementation(async (filters) => ({
    from: filters.from.toISOString(),
    to: filters.to.toISOString(),
    dimension: filters.dimension,
    interval: "1 HOUR",
    totals: { events: 0, estimated: 0, uniqueUsers: 0, uniqueSessions: 0, approximate: true },
    trend: [],
    breakdown: [],
    catalog: [],
    properties: [],
    measurements: [],
    freshness: { latestReceivedAt: null, ageSeconds: null, stale: false },
    sampleCount: 0,
    rowLimit: 250,
  }));
}

it("loads events for the project named in the route even when its organization comes second", async () => {
  vi.mocked(getProject).mockResolvedValue(secondProject);
  mockEmptyEventResponse();
  renderEvents(secondProject.id);

  expect(await screen.findByText("当前范围没有事件")).toBeTruthy();
  expect(vi.mocked(getBehaviorAnalytics).mock.calls.map(([filters]) => filters.projectId)).toEqual([
    secondProject.id,
  ]);
  expect(listOrganizations).not.toHaveBeenCalled();
  expect(listProjects).not.toHaveBeenCalled();
});

it("shows the project request error without querying another project's events", async () => {
  vi.mocked(getProject).mockRejectedValue(new HTTPError(404, "NOT_FOUND", "project-request", ""));
  renderEvents("unavailable");

  expect(await screen.findByText("Request ID: project-request")).toBeTruthy();
  expect(getBehaviorAnalytics).not.toHaveBeenCalled();
});

it.each([
  [new HTTPError(502, "INVALID_API_RESPONSE", "schema-request", ""), "事件数据响应无法识别"],
  [new HTTPError(503, "QUERY_UNAVAILABLE", "service-request", ""), "事件查询暂不可用"],
  [new HTTPError(400, "VALIDATION_ERROR", "filter-request", ""), "事件筛选条件无效"],
  [new HTTPError(422, "QUERY_TOO_EXPENSIVE", "budget-request", ""), "事件查询超出处理限制"],
])("shows the query error category with its request ID (%s)", async (error, title) => {
  vi.mocked(getProject).mockResolvedValue(firstProject);
  vi.mocked(getBehaviorAnalytics).mockRejectedValue(error);
  renderEvents(firstProject.id);

  expect(await screen.findByText(title)).toBeTruthy();
  expect(screen.getByText(`Request ID: ${error.requestId}`)).toBeTruthy();
});

it("retries a request the browser did not send using the same five-minute filter", async () => {
  window.history.replaceState({}, "", "/events?timePreset=5m");
  vi.mocked(getProject).mockResolvedValue(firstProject);
  mockEmptyEventResponse();
  vi.mocked(getBehaviorAnalytics).mockRejectedValueOnce(
    new RequestNotSentError("GET", "/api/v1/projects/console/behavior/events", "Failed to fetch"),
  );
  renderEvents(firstProject.id);

  expect(await screen.findByText("事件请求未送达")).toBeTruthy();
  expect(screen.queryByText(/Request ID:/)).toBeNull();
  expect(screen.getByText(/请检查网络连接或浏览器扩展/)).toBeTruthy();
  expect(screen.queryByText(/Failed to fetch|\/api\/v1/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "重新加载" }));

  expect(await screen.findByText("当前范围没有事件")).toBeTruthy();
  const requests = vi.mocked(getBehaviorAnalytics).mock.calls.map(([filters]) => filters);
  expect(requests).toHaveLength(2);
  for (const { projectId, from, to } of requests) {
    expect(projectId).toBe(firstProject.id);
    expect(to.getTime() - from.getTime()).toBe(5 * 60 * 1000);
  }
  expect(window.location.search).toBe("?timePreset=5m");
});

it("says the Console failed locally when the query throws before any request", async () => {
  vi.mocked(getProject).mockResolvedValue(firstProject);
  vi.mocked(getBehaviorAnalytics).mockRejectedValue(new RangeError("Invalid time value"));
  renderEvents(firstProject.id);

  expect(await screen.findByText("事件页面出错")).toBeTruthy();
  expect(screen.getByText(/控制台暂时无法完成此操作/)).toBeTruthy();
  expect(screen.queryByText(/RangeError|Invalid time value/)).toBeNull();
  expect(screen.queryByText(/Request ID:/)).toBeNull();
});

it("shows the empty state on a legacy event link when the selected organization has no projects", async () => {
  vi.mocked(listProjects).mockResolvedValue({ projects: [] });
  renderEvents(undefined, true);

  expect(await screen.findByText("尚未接入项目")).toBeTruthy();
  expect(listProjects).toHaveBeenCalledWith(secondProject.organizationId);
  expect(listProjects).not.toHaveBeenCalledWith(firstProject.organizationId);
  expect(getBehaviorAnalytics).not.toHaveBeenCalled();
});

it("shows an inherited metric filter without a second search input and lets the user clear it", async () => {
  window.history.replaceState({}, "", "/events?q=country%3AUS");
  vi.mocked(getProject).mockResolvedValue(firstProject);
  mockEmptyEventResponse();
  renderEvents(firstProject.id);
  expect(await screen.findByText("country:US")).toBeTruthy();
  expect(screen.queryByLabelText("搜索事件")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "清除" }));
  expect(new URLSearchParams(window.location.search).has("q")).toBe(false);
  expect(screen.queryByText("country:US")).toBeNull();
});

it("opens legacy configured links on All events and clears the filter without another query", async () => {
  window.history.replaceState({}, "", "/events?timePreset=7d&view=configured");
  vi.mocked(getProject).mockResolvedValue(firstProject);
  mockEmptyEventResponse();
  const empty = vi.mocked(getBehaviorAnalytics).getMockImplementation()!;
  vi.mocked(getBehaviorAnalytics).mockImplementation(async (filters) => {
    const metric = {
      events: 12,
      estimated: 12,
      uniqueUsers: 7,
      uniqueSessions: 9,
      approximate: false,
    };
    return {
      ...(await empty(filters)),
      totals: metric,
      catalog: [{ kind: "custom", name: "purchase", metric }],
    };
  });
  renderEvents(firstProject.id);
  fireEvent.click(await screen.findByRole("button", { name: "事件筛选" }));
  const only = await screen.findByRole("checkbox", { name: "仅看已有报表的事件" });
  expect(screen.getAllByRole("tab")).toHaveLength(2);
  expect(screen.getByRole("tab", { name: /全部事件/ }).getAttribute("aria-selected")).toBe("true");
  expect((only as HTMLInputElement).checked).toBe(true);
  expect(screen.getByText("当前范围内的事件均未保存报表")).toBeTruthy();
  fireEvent.click(only);
  expect(screen.getByRole("row", { name: /purchase/ })).toBeTruthy();
  expect(window.location.search).toBe("?timePreset=7d");
  expect(getBehaviorAnalytics).toHaveBeenCalledTimes(1);
});
