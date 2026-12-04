// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import type { AdminOverview } from "@/lib/api/admin";
import { AdminOverviewPage } from "./AdminOverviewPage";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

function renderOverview(
  workerStatus: "healthy" | "unhealthy",
  kafkaStatus: "healthy" | "unknown" = "unknown",
  update?: AdminOverview["update"],
) {
  const overview: AdminOverview = {
    version: "v0.1.2",
    environment: "test",
    deploymentMode: "standalone",
    startedAt: "2026-09-30T00:00:00Z",
    uptimeSeconds: 3600,
    lastMigrationAt: null,
    dependencies: [
      { id: "api", label: "API", status: "healthy", latencyMs: null, detail: "API 可响应" },
      {
        id: "kafka",
        label: "Kafka",
        status: kafkaStatus,
        latencyMs: null,
        detail: kafkaStatus === "healthy" ? "可连接" : "尚未监测",
      },
      {
        id: "worker",
        label: "Worker",
        status: workerStatus,
        latencyMs: null,
        detail: workerStatus === "healthy" ? "最近收到进程心跳" : "未收到心跳",
      },
    ],
    pipeline: {
      latestEventAt: null,
      kafkaLag: null,
      failedJobs: null,
      capacity: {
        status: "unknown",
        mode: "unknown",
        pressure: "unknown",
        usedBytes: null,
        freeBytes: null,
        capacityBytes: null,
        usedPercent: null,
        automaticSamplingActive: false,
        automaticSamplingRate: null,
        ingestBlocked: false,
        observedAt: null,
        detail: "容量暂不可用",
      },
    },
    update,
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(["admin", "overview"], overview);
  render(
    <QueryClientProvider client={client}>
      <AdminOverviewPage />
    </QueryClientProvider>,
  );
}

it("does not report the instance as fully healthy while a service is unmonitored", () => {
  renderOverview("healthy");
  expect(screen.getByText("部分待确认")).toBeTruthy();
  expect(screen.getByText("1 项待确认")).toBeTruthy();
  expect(screen.getByText("最近收到进程心跳")).toBeTruthy();
  expect(screen.queryByText("运行正常")).toBeNull();
  expect(
    screen.getByText("部分待确认").closest('[data-slot="badge"]')?.getAttribute("data-variant"),
  ).toBe("secondary");
});

it("uses the success state when all monitored services are healthy", () => {
  renderOverview("healthy", "healthy");
  expect(
    screen.getByText("运行正常").closest('[data-slot="badge"]')?.getAttribute("data-variant"),
  ).toBe("success");
  expect(screen.getAllByText("正常")).toHaveLength(3);
  for (const label of screen.getAllByText("正常")) {
    expect(label.closest('[data-slot="badge"]')?.getAttribute("data-variant")).toBe("success");
  }
});

it("surfaces a missing Worker heartbeat as an actionable service problem", () => {
  renderOverview("unhealthy");
  expect(screen.getByText("需要处理")).toBeTruthy();
  expect(screen.getByText("1 项异常")).toBeTruthy();
  expect(screen.getByText("未收到心跳")).toBeTruthy();
});

it("summarizes an available product update and lets admins dismiss it", () => {
  renderOverview("healthy", "healthy", {
    latestVersion: "v0.1.3",
    updateAvailable: true,
    releaseUrl: "https://github.com/open-rum/openrum/releases/tag/v0.1.3",
    publishedAt: "2026-11-01T12:00:00Z",
    checkStatus: "ok",
    checkEnabled: true,
  });
  expect(screen.getByRole("status").textContent).toContain("发现新版本 v0.1.3");
  expect(screen.getByRole("link", { name: "查看 Release Notes" })).toBeTruthy();
  expect(screen.getByRole("link", { name: "升级指南" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "忽略此版本" }));
  expect(screen.queryByRole("button", { name: "忽略此版本" })).toBeNull();
  expect(window.localStorage.getItem("openrum-dismissed-update-version")).toBe("v0.1.3");
});

it("reports when automatic update checks are disabled", () => {
  renderOverview("healthy", "healthy", {
    updateAvailable: false,
    checkStatus: "disabled",
    checkEnabled: false,
  });
  expect(screen.getByText(/已关闭自动检查/)).toBeTruthy();
  expect(screen.queryByText(/发现新版本/)).toBeNull();
});
