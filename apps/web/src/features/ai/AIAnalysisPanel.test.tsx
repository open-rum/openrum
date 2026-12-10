// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { afterEach, expect, it } from "vitest";
import { AIAnalysisPanel } from "./AIAnalysisPanel";

afterEach(cleanup);

function renderPanel(pathname: string) {
  const rootRoute = createRootRoute({
    component: () => (
      <AIAnalysisPanel projectId="p1" pathname={pathname} projectName="Shop" range="最近 1 小时" />
    ),
  });
  const integrations = createRoute({
    getParentRoute: () => rootRoute,
    path: "/projects/$projectId/integrations",
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([integrations]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  render(<RouterProvider router={router} />);
}

it("lists the page's questions as plain text and points to the MCP setup", async () => {
  renderPanel("/projects/p1/apis");
  expect(await screen.findByText("你可以这样问")).toBeTruthy();
  expect(screen.getByText("哪些接口失败率最高、P95 最慢？")).toBeTruthy();
  expect(screen.getByText("Shop · 最近 1 小时 · 全部环境")).toBeTruthy();
  // Inspiration only: no copy buttons, and the questions are not buttons.
  expect(screen.queryByRole("button")).toBeNull();
  expect(screen.queryByText(/复制/)).toBeNull();
  expect(screen.getByRole("link", { name: /前往接入 MCP/ }).getAttribute("href")).toBe(
    "/projects/p1/integrations",
  );
  expect(screen.getByRole("link", { name: "配置文档" }).getAttribute("href")).toContain(
    "product/mcp/",
  );
});
