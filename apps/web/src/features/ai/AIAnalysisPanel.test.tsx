// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { afterEach, expect, it, vi } from "vitest";
import { AIAnalysisPanel } from "./AIAnalysisPanel";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderPanel() {
  const rootRoute = createRootRoute({
    component: () => (
      <AIAnalysisPanel
        projectId="p1"
        pathname="/projects/p1/resources"
        projectName="Shop"
        range="最近 1 小时"
      />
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

it("copies a question with feedback and links to the MCP setup", async () => {
  const writeText = vi.fn(() => Promise.resolve());
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
  renderPanel();
  const copy = (await screen.findAllByRole("button", { name: /^复制提问/ }))[0]!;
  fireEvent.click(copy);
  await waitFor(() => expect(screen.getByText("已复制")).toBeTruthy());
  expect(writeText).toHaveBeenCalledWith(
    expect.stringContaining("OpenRUM 项目「Shop」最近 1 小时"),
  );
  expect(screen.getByRole("link", { name: "接入 MCP" }).getAttribute("href")).toBe(
    "/projects/p1/integrations",
  );
  expect(screen.getByRole("link", { name: /MCP 文档/ }).getAttribute("href")).toContain(
    "product/mcp/",
  );
});
