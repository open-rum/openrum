// @vitest-environment jsdom

import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { RenderErrorBoundary } from "@/components/ui/RenderErrorBoundary";
import { HTTPError } from "@/lib/auth/session";
import { RouteErrorPage } from "./ConsoleErrorPage";

it("keeps route navigation and retries the current address without exposing a system error", async () => {
  let error: Error | undefined = new HTTPError(502, "FAILED", "trace-42", "/srv/private/config");
  const root = createRootRoute({
    component: () => (
      <>
        <nav aria-label="测试导航" />
        <Outlet />
      </>
    ),
  });
  const detail = createRoute({
    getParentRoute: () => root,
    path: "/detail",
    loader: () => {
      if (error) throw error;
    },
    component: () => <h1>详情已恢复</h1>,
  });
  const history = createMemoryHistory({ initialEntries: ["/detail?timePreset=24h"] });
  const router = createRouter({
    routeTree: root.addChildren([detail]),
    history,
    defaultErrorComponent: RouteErrorPage,
  });
  const view = render(<RouterProvider router={router} />, { onCaughtError: () => {} });
  await view.findByText("此页面暂时无法显示");
  expect(view.getByRole("navigation", { name: "测试导航" })).toBeTruthy();
  expect(view.queryByText(/private\/config/)).toBeNull();
  expect(view.getByText("Request ID: trace-42")).toBeTruthy();
  expect(view.queryByRole("link", { name: "返回仪表盘" })).toBeNull();
  expect(view.getAllByRole("button").map((button) => button.textContent)).toEqual([
    "重试",
    "提交反馈",
  ]);
  error = undefined;
  fireEvent.click(view.getByRole("button", { name: "重试" }));
  await view.findByText("详情已恢复");
  expect(history.location.href).toBe("/detail?timePreset=24h");
});

it("remounts a failed panel without losing surrounding controls", () => {
  let fail = true;
  function Panel() {
    if (fail) throw new Error("private chart stack");
    return <p>图表已恢复</p>;
  }
  render(
    <>
      <button>保留的操作</button>
      <RenderErrorBoundary fallback={(reset) => <button onClick={reset}>重试概览</button>}>
        <Panel />
      </RenderErrorBoundary>
    </>,
    { onCaughtError: () => {} },
  );
  expect(screen.getByRole("button", { name: "保留的操作" })).toBeTruthy();
  expect(screen.queryByText(/private chart/)).toBeNull();
  fail = false;
  fireEvent.click(screen.getByRole("button", { name: "重试概览" }));
  expect(screen.getByText("图表已恢复")).toBeTruthy();
});
