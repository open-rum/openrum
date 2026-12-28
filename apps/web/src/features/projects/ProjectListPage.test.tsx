// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { App } from "@/app/App";
import { ThemeProvider } from "@/components/theme/ThemeProvider";
import type { ProjectListSummaries } from "@/lib/api/projects";
import { ProjectCreatePage } from "./ProjectCreatePage";
import { ProjectListPage } from "./ProjectListPage";

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => {
  cleanup();
  server.resetHandlers();
  localStorage.clear();
});
afterAll(() => server.close());

function renderPage(
  client = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } }),
) {
  const router = createRouter({
    routeTree: createRootRoute({ component: ProjectListPage }),
    history: createMemoryHistory(),
  });
  return render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

function projectHandlers(extra = 0) {
  server.use(
    http.get("/api/v1/organizations", () =>
      HttpResponse.json({ organizations: [{ id: "org", name: "团队", role: "owner" }] }),
    ),
    http.get("/api/v1/organizations/org/projects", () =>
      HttpResponse.json({
        projects: [
          {
            id: "project",
            name: "商城",
            slug: "shop",
            sdkPlatform: "vue",
            environment: "production",
            environments: ["production", "test"],
            status: "active",
            retentionDays: 14,
            eventSampleRate: 1,
          },
          ...Array.from({ length: extra }, (_, i) => ({
            id: "extra-" + i,
            sdkPlatform: "react",
            name: "项目 " + i,
            slug: "extra-" + i,
            status: "active",
          })),
        ],
      }),
    ),
  );
}

function summaryHandler(
  requests: string[],
  organizationId = "org",
  projectId = "project",
  latestReceivedAt: string | null = "2026-09-20T23:00:00Z",
) {
  return http.get(`/api/v1/organizations/${organizationId}/projects/summary`, () => {
    requests.push(organizationId);
    return HttpResponse.json({
      from: "2026-09-20T00:00:00Z",
      to: "2026-09-21T00:00:00Z",
      intervalSeconds: 3600,
      receptionAvailable: true,
      summaries: {
        [projectId]: {
          hasData: true,
          pageViews: 0,
          uniqueUsers: 0,
          errorEvents: 0,
          latestReceivedAt,
          series: [],
        },
      },
    });
  });
}

describe("project list", () => {
  it("offers one create action when the organization has no projects", async () => {
    server.use(
      http.get("/api/v1/organizations", () =>
        HttpResponse.json({ organizations: [{ id: "org", name: "团队", role: "owner" }] }),
      ),
      http.get("/api/v1/organizations/org/projects", () => HttpResponse.json({ projects: [] })),
    );
    const view = renderPage();
    await view.findByRole("heading", { name: "创建你的第一个项目" });
    const links = view.getAllByRole("link", { name: "创建项目" });
    expect(links).toHaveLength(1);
    expect(links[0].getAttribute("href")).toBe("/projects/new");
  });

  it("keeps the permission explanation without an actionable create link for members", async () => {
    server.use(
      http.get("/api/v1/organizations", () =>
        HttpResponse.json({ organizations: [{ id: "org", name: "团队", role: "member" }] }),
      ),
      http.get("/api/v1/organizations/org/projects", () => HttpResponse.json({ projects: [] })),
    );
    const view = renderPage();
    await view.findByText("当前角色不能创建项目，请联系组织 Owner 或 Admin。");
    expect(view.queryByRole("link", { name: "创建项目" })).toBeNull();
  });

  it("shows every project in the 24-hour table", async () => {
    projectHandlers(4);
    const requests: string[] = [];
    server.use(summaryHandler(requests));
    const view = renderPage();
    expect(await view.findByRole("table")).toBeTruthy();
    expect(view.getByRole("img", { name: "Vue" })).toBeTruthy();
    expect(await view.findByText("≈0")).toBeTruthy();
    expect(view.getByRole("columnheader", { name: "24h 错误事件" })).toBeTruthy();
    expect(view.queryByRole("rowheader")).toBeNull();
    expect(view.queryByRole("searchbox")).toBeNull();
    expect(view.queryByRole("combobox")).toBeNull();
    expect(view.queryByRole("button", { name: /切换到组织/ })).toBeNull();
    expect(view.queryByText(/^截至/)).toBeNull();
    expect(requests).toEqual(["org"]);
  });

  it("keeps organization scope and distinguishes search results from an empty organization", async () => {
    projectHandlers(4);
    const requests: string[] = [];
    server.use(
      http.get("/api/v1/organizations", () =>
        HttpResponse.json({
          organizations: [
            { id: "org", name: "团队", role: "owner" },
            { id: "other", name: "另一组织", role: "viewer" },
          ],
        }),
      ),
      http.get("/api/v1/organizations/other/projects", () =>
        HttpResponse.json({
          projects: [
            {
              id: "other-project",
              name: "商城",
              slug: "shop",
              sdkPlatform: "unknown-from-older-installation",
              status: "active",
            },
          ],
        }),
      ),
      summaryHandler(requests),
      summaryHandler(requests, "other", "other-project"),
    );
    const view = renderPage();
    const table = await view.findByRole("table");
    expect(await within(table).findByRole("link", { name: "商城 · 另一组织" })).toBeTruthy();
    expect(within(table).getByRole("img", { name: "未知平台" })).toBeTruthy();
    expect(within(table).getByRole("link", { name: "商城 · 团队" })).toBeTruthy();
    expect(within(table).getAllByRole("rowheader")).toHaveLength(2);
    expect(table.querySelector("[aria-expanded]")).toBeNull();
    const search = view.getByRole("searchbox", { name: "搜索项目或组织" });
    fireEvent.change(search, { target: { value: "另一组织" } });
    expect(await view.findByRole("link", { name: "商城 · 另一组织" })).toBeTruthy();
    expect(view.queryByRole("link", { name: "商城 · 团队" })).toBeNull();
    expect(within(table).queryByRole("rowheader")).toBeNull();
    fireEvent.change(search, { target: { value: "missing" } });
    await view.findByText("没有符合条件的项目");
    expect(view.queryByText("创建你的第一个项目")).toBeNull();
    expect(requests.sort()).toEqual(["org", "other"]);
  });

  it("links every project to its settings", async () => {
    projectHandlers();
    server.use(summaryHandler([]));
    const view = renderPage();
    const link = await view.findByRole("link", { name: "项目设置：商城" });
    expect(link.getAttribute("href")).toBe("/settings/project/project/general");
  });

  it("does not disguise failed summaries as zero metrics and keeps entry available", async () => {
    projectHandlers();
    server.use(
      http.get("/api/v1/organizations/org/projects/summary", () =>
        HttpResponse.json({ error: { message: "unavailable" } }, { status: 503 }),
      ),
    );
    const view = renderPage();
    expect(await view.findByText("摘要暂不可用")).toBeTruthy();
    expect(view.queryByText("≈0")).toBeNull();
    expect(view.getByRole("link", { name: /进入项目/ }).getAttribute("href")).toContain(
      "/projects/project/overview",
    );
  });

  it("evicts a revoked organization's cached project and summary even if an older list request finishes later", async () => {
    projectHandlers();
    const client = new QueryClient();
    const otherProject = { id: "other-project", name: "另一个项目", status: "active" };
    server.use(
      http.get("/api/v1/organizations", () =>
        HttpResponse.json({
          organizations: [
            { id: "org", name: "团队", role: "owner" },
            { id: "other", name: "另一组织", role: "viewer" },
          ],
        }),
      ),
      http.get("/api/v1/organizations/other/projects", () =>
        HttpResponse.json({ projects: [otherProject] }),
      ),
      summaryHandler([]),
      summaryHandler([], "other", otherProject.id),
    );
    const view = renderPage(client);
    await view.findByRole("link", { name: "另一个项目 · 另一组织" });
    await waitFor(() =>
      expect(client.getQueryData(["project-list-summaries", "other"])).toBeTruthy(),
    );

    let finishOldRequest: () => void = () => undefined;
    const oldRequest = new Promise<void>((resolve) => {
      finishOldRequest = resolve;
    });
    let started = false;
    let aborted = false;
    server.use(
      http.get("/api/v1/organizations", () =>
        HttpResponse.json({ organizations: [{ id: "org", name: "团队", role: "owner" }] }),
      ),
      http.get("/api/v1/organizations/other/projects", async ({ request }) => {
        started = true;
        request.signal.addEventListener("abort", () => {
          aborted = true;
        });
        await oldRequest;
        return HttpResponse.json({ projects: [otherProject] });
      }),
      http.get("/api/v1/organizations/other/projects/summary", () =>
        HttpResponse.json({ error: { code: "NOT_FOUND" } }, { status: 404 }),
      ),
    );
    void client.refetchQueries({ queryKey: ["projects", "other"] });
    await waitFor(() => expect(started).toBe(true));
    await act(() => client.refetchQueries({ queryKey: ["project-list-summaries", "other"] }));
    await waitFor(() =>
      expect(view.queryByRole("link", { name: "另一个项目 · 另一组织" })).toBeNull(),
    );
    expect(view.queryByRole("button", { name: /另一组织/ })).toBeNull();
    expect(view.getByRole("link", { name: "商城 · 团队" })).toBeTruthy();
    expect(aborted).toBe(true);
    await act(async () => {
      finishOldRequest();
      await oldRequest;
    });
    expect(client.getQueryData(["projects", "other"])).toBeUndefined();
    expect(client.getQueryData(["project-list-summaries", "other"])).toBeUndefined();
  });

  it("keeps the shell, project list and creation target aligned after a selected organization is revoked during an outage", async () => {
    projectHandlers();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const user = "project-list-user";
    localStorage.setItem(`openrum:organization:${user}`, "org");
    const primary = { id: "org", name: "原团队", role: "viewer" };
    const backup = { id: "backup", name: "备用团队", role: "owner" };
    const system = { id: "system", name: "System", role: "viewer", system: true };
    const all = [system, primary, backup];
    let organizationResponse = "normal";
    let oldOrganizationRequestStarted = false;
    let oldOrganizationRequestAborted = false;
    let oldSummaryStarted = false;
    let oldSummaryAborted = false;
    let finishOldOrganizations: () => void = () => undefined;
    const oldOrganizations = new Promise<void>((resolve) => {
      finishOldOrganizations = resolve;
    });
    const requests: string[] = [];
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ userId: user, displayName: "QA" })),
      http.get("/api/v1/console-monitoring", () => new HttpResponse(null, { status: 204 })),
      http.get("/api/v1/storage-pressure", () =>
        HttpResponse.json({
          mode: "normal",
          level: "normal",
          usedPercent: null,
          automaticSamplingActive: false,
          automaticSamplingRate: null,
          ingestBlocked: false,
          observedAt: null,
        }),
      ),
      http.get("/api/v1/system/version", () =>
        HttpResponse.json({ currentVersion: "0.1", checkEnabled: false }),
      ),
      http.get("/api/v1/organizations", async ({ request }) => {
        if (organizationResponse === "outage") return new HttpResponse(null, { status: 503 });
        if (organizationResponse === "pending") {
          oldOrganizationRequestStarted = true;
          request.signal.addEventListener("abort", () => {
            oldOrganizationRequestAborted = true;
          });
          await oldOrganizations;
          return HttpResponse.json({ organizations: all });
        }
        return HttpResponse.json({
          organizations: organizationResponse === "recovered" ? [system, backup] : all,
        });
      }),
      http.get("/api/v1/organizations/system/projects", () => HttpResponse.json({ projects: [] })),
      http.get("/api/v1/organizations/backup/projects", () =>
        HttpResponse.json({
          projects: [{ id: "backup-project", name: "备用商城", status: "active" }],
        }),
      ),
      http.post("/api/v1/organizations/:id/projects", ({ params }) => {
        requests.push(String(params.id));
        return HttpResponse.json(
          { id: "created", name: "新项目", organizationId: params.id },
          { status: 201 },
        );
      }),
      http.get("/api/v1/projects/created", () =>
        HttpResponse.json({ id: "created", name: "新项目", organizationId: backup.id }),
      ),
      summaryHandler([]),
      summaryHandler([], "backup", "backup-project"),
    );
    const root = createRootRoute({ component: App });
    const router = createRouter({
      routeTree: root.addChildren([
        createRoute({ getParentRoute: () => root, path: "/projects", component: ProjectListPage }),
        createRoute({
          getParentRoute: () => root,
          path: "/projects/new",
          component: ProjectCreatePage,
        }),
        createRoute({
          getParentRoute: () => root,
          path: "/projects/$projectId/onboarding",
          component: () => <p>开始接入</p>,
        }),
      ]),
      history: createMemoryHistory({ initialEntries: ["/projects"] }),
    });
    const view = render(
      <ThemeProvider>
        <QueryClientProvider client={client}>
          <RouterProvider router={router} />
        </QueryClientProvider>
      </ThemeProvider>,
    );
    await view.findByRole("link", { name: "商城 · 原团队" }, { timeout: 5000 });
    await waitFor(
      () => expect(client.getQueryData(["project-list-summaries", "org"])).toBeTruthy(),
      { timeout: 5000 },
    );
    organizationResponse = "outage";
    await act(() => client.refetchQueries({ queryKey: ["organizations"] }));
    expect(view.getByRole("link", { name: "商城 · 原团队" })).toBeTruthy();
    expect(view.getByRole("button", { name: /当前组织 原团队/ })).toBeTruthy();

    const oldSummary = client.getQueryData<ProjectListSummaries>(["project-list-summaries", "org"]);
    server.use(
      http.get("/api/v1/organizations/org/projects/summary", async ({ request }) => {
        oldSummaryStarted = true;
        request.signal.addEventListener("abort", () => {
          oldSummaryAborted = true;
        });
        await oldOrganizations;
        return HttpResponse.json(oldSummary);
      }),
    );
    organizationResponse = "pending";
    void client.refetchQueries({ queryKey: ["organizations"] });
    void client.refetchQueries({ queryKey: ["project-list-summaries", "org"] });
    await waitFor(() => expect(oldOrganizationRequestStarted && oldSummaryStarted).toBe(true), {
      timeout: 5000,
    });
    organizationResponse = "outage";
    server.use(
      http.get("/api/v1/organizations/org/projects", () =>
        HttpResponse.json({ error: { code: "FORBIDDEN" } }, { status: 403 }),
      ),
    );
    await act(() => client.refetchQueries({ queryKey: ["projects", "org"] }));
    await view.findByRole("button", { name: /当前组织 备用团队/ }, { timeout: 5000 });
    await waitFor(() => expect(client.getQueryState(["organizations"])?.status).toBe("error"), {
      timeout: 5000,
    });
    expect(oldOrganizationRequestAborted).toBe(true);
    expect(oldSummaryAborted).toBe(true);
    await act(async () => {
      finishOldOrganizations();
      await oldOrganizations;
    });
    expect(view.queryByRole("link", { name: "商城 · 原团队" })).toBeNull();
    expect(view.getByRole("combobox", { name: "组织" }).textContent).toContain("备用团队");
    expect(client.getQueryData(["projects", "org"])).toBeUndefined();
    expect(client.getQueryData(["project-list-summaries", "org"])).toBeUndefined();
    fireEvent.click(view.getByRole("link", { name: "创建项目" }));
    const form = await view.findByRole("textbox", { name: "项目名称" }, { timeout: 5000 });
    expect(form.matches(":disabled")).toBe(false);
    expect(view.getByRole("region", { name: "所属组织" }).textContent).toContain("备用团队");
    fireEvent.change(form, { target: { value: "新项目" } });
    fireEvent.click(view.getByRole("button", { name: "创建并接入" }));
    await view.findByText("开始接入", undefined, { timeout: 5000 });
    expect(requests).toEqual(["backup"]);
    organizationResponse = "recovered";
    await act(() => client.refetchQueries({ queryKey: ["organizations"] }));
    expect(client.getQueryData(["organizations"])).toEqual({ organizations: [system, backup] });
  }, 15000);

  it("refreshes an inactive summary invalidated during project creation when the list remounts", async () => {
    projectHandlers();
    const client = new QueryClient();
    const requests: string[] = [];
    server.use(summaryHandler(requests, "org", "project", null));
    const key = ["project-list-summaries", "org"];
    client.setQueryData(key, {
      from: "2026-09-20T00:00:00Z",
      to: "2026-09-21T00:00:00Z",
      intervalSeconds: 3600,
      receptionAvailable: true,
      summaries: {},
    });
    await client.invalidateQueries({ queryKey: key });
    const view = renderPage(client);
    expect(await view.findByRole("link", { name: "接入指引" })).toBeTruthy();
    expect(view.queryByText("摘要暂不可用")).toBeNull();
    expect(requests).toEqual(["org"]);
  });
});
