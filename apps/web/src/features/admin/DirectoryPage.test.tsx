// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { directoryPagePath } from "@/lib/api/admin";
import { DirectoryPage } from "./DirectoryPage";
import {
  pageRange,
  projectStateBadge,
  userStateBadge,
  USERS_PAGE_SIZE,
} from "./directoryPresentation";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const createdAt = "2026-12-01T08:00:00Z";

function user(index: number, overrides: Record<string, unknown> = {}) {
  return {
    id: `user-${index}`,
    email: `user${index}@example.com`,
    name: `User ${index}`,
    status: "active",
    accessStatus: "approved",
    instanceRole: "",
    organizationCount: 1,
    createdAt,
    ...overrides,
  };
}

function stubDirectory(respond: (url: URL) => unknown) {
  const fetchMock = vi.fn((input: RequestInfo | URL) => {
    const url = new URL(String(input), "http://openrum.test");
    return Promise.resolve(
      new Response(JSON.stringify(respond(url)), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function requestedURLs(fetchMock: ReturnType<typeof stubDirectory>, path: string) {
  return fetchMock.mock.calls
    .map(([input]) => new URL(String(input), "http://openrum.test"))
    .filter((url) => url.pathname === path);
}

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <DirectoryPage />
    </QueryClientProvider>,
  );
}

describe("directory helpers", () => {
  it("builds the page query and leaves out an empty search and the first offset", () => {
    expect(directoryPagePath("/api/v1/admin/users", { search: "  ", limit: 50, offset: 0 })).toBe(
      "/api/v1/admin/users?limit=50",
    );
    expect(
      directoryPagePath("/api/v1/admin/organizations", { search: " a&b ", limit: 20, offset: 40 }),
    ).toBe("/api/v1/admin/organizations?q=a%26b&limit=20&offset=40");
  });

  it("ranks a disabled account above its approval state", () => {
    expect(userStateBadge({ status: "disabled", accessStatus: "pending" }).label).toBe("已停用");
    expect(userStateBadge({ status: "active", accessStatus: "pending" }).variant).toBe("warning");
    expect(userStateBadge({ status: "active", accessStatus: "unverified" }).label).toBe(
      "邮箱未验证",
    );
    expect(userStateBadge({ status: "active", accessStatus: "approved" }).variant).toBe("success");
    expect(projectStateBadge("deleting").variant).toBe("destructive");
    expect(projectStateBadge("archived").label).toBe("archived");
  });

  it("describes the rows on screen", () => {
    expect(pageRange(0, 0, 0)).toBe("共 0 条");
    expect(pageRange(50, 7, 57)).toBe("第 51–57 条，共 57 条");
  });
});

describe("DirectoryPage", () => {
  it("lists users with roles, searches from the first page and pages through results", async () => {
    const fetchMock = stubDirectory((url) => {
      if (url.pathname === "/api/v1/admin/organizations") return { total: 0, items: [] };
      if (url.searchParams.get("q") === "ada") {
        return { total: 1, items: [user(1, { name: "Ada", instanceRole: "instance_owner" })] };
      }
      const offset = Number(url.searchParams.get("offset") ?? 0);
      return {
        total: USERS_PAGE_SIZE + 2,
        items:
          offset === 0
            ? [
                user(1, { instanceRole: "instance_owner" }),
                user(2, { instanceRole: "instance_admin", accessStatus: "pending" }),
                ...Array.from({ length: USERS_PAGE_SIZE - 2 }, (_, index) => user(index + 3)),
              ]
            : [user(51), user(52)],
      };
    });
    renderPage();

    expect(await screen.findByText("User 1")).toBeTruthy();
    expect(screen.getAllByText("实例 Owner").length).toBe(1);
    expect(screen.getByText("实例管理员")).toBeTruthy();
    expect(screen.getByText("待审批")).toBeTruthy();
    expect(
      screen.getByText(`第 1–${USERS_PAGE_SIZE} 条，共 ${USERS_PAGE_SIZE + 2} 条`),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "下一页" }));
    expect(await screen.findByText("User 52")).toBeTruthy();
    expect(requestedURLs(fetchMock, "/api/v1/admin/users").at(-1)?.searchParams.get("offset")).toBe(
      String(USERS_PAGE_SIZE),
    );

    fireEvent.change(screen.getByRole("searchbox", { name: "搜索用户" }), {
      target: { value: "ada" },
    });
    expect(await screen.findByText("Ada")).toBeTruthy();
    const searched = requestedURLs(fetchMock, "/api/v1/admin/users").at(-1);
    expect(searched?.searchParams.get("q")).toBe("ada");
    expect(searched?.searchParams.has("offset")).toBe(false);
  });

  it("shows each organization with its projects", async () => {
    stubDirectory((url) => {
      if (url.pathname === "/api/v1/admin/users") return { total: 0, items: [] };
      return {
        total: 2,
        items: [
          {
            id: "org-default",
            name: "OpenRUM",
            slug: "openrum",
            isDefault: true,
            memberCount: 4,
            projectCount: 1,
            createdAt,
            projects: [
              {
                id: "project-console",
                name: "Console",
                slug: "console",
                status: "disabled",
                description: "Built-in Console Project",
                createdAt,
              },
            ],
          },
          {
            id: "org-empty",
            name: "Empty Org",
            slug: "empty-org",
            isDefault: false,
            memberCount: 1,
            projectCount: 0,
            createdAt,
            projects: [],
          },
        ],
      };
    });
    renderPage();
    fireEvent.mouseDown(screen.getByRole("tab", { name: /组织与项目/ }));

    const organization = await screen.findByRole("region", { name: "OpenRUM" });
    expect(organization.textContent).toContain("默认组织");
    expect(organization.textContent).toContain("Console");
    expect(organization.textContent).toContain("已停用");
    expect(screen.getByRole("region", { name: "Empty Org" }).textContent).toContain(
      "该组织暂无项目。",
    );
    await waitFor(() =>
      expect(screen.getByRole("tab", { name: /组织与项目/ }).textContent).toContain("2"),
    );
  });
});
