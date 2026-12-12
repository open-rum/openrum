// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { getFilterStats, updateInboundFilters } from "@/lib/api/filters";
import { FiltersForm } from "./ProjectFiltersPage";

vi.mock("@/lib/api/filters", async (original) => ({
  ...(await original<typeof import("@/lib/api/filters")>()),
  getFilterStats: vi.fn(),
  updateInboundFilters: vi.fn(),
}));

afterEach(cleanup);

it("keeps pending edits during a range change and permits saving valid networks when statistics fail", async () => {
  const get = vi.mocked(getFilterStats);
  const save = vi.mocked(updateInboundFilters);
  get
    .mockResolvedValueOnce({ totals: { enforced: 1024, dry_run: 3 }, builtin: {}, rules: {} })
    .mockRejectedValueOnce(new Error("offline"));
  save.mockImplementation(async (_project, input) => input);
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <FiltersForm
        projectId="shop"
        canManage
        initial={{
          builtin: {},
          rules: [{ id: "network", kind: "ip", mode: "dry_run", pattern: "192.0.2.1" }],
        }}
      />
    </QueryClientProvider>,
  );
  await screen.findByText("1,024");
  const change = (name: string, value: string) =>
    fireEvent.change(screen.getByLabelText(name), { target: { value } });
  change("旧版浏览器 的处理方式", "enforced");
  change("规则 1 的匹配模式", "2001:db8::/129");
  change("过滤统计时间范围", "7d");
  await screen.findByText("无法加载过滤统计");
  expect(get).toHaveBeenLastCalledWith("shop", "7d", expect.any(AbortSignal));
  expect(screen.queryByText("1,024")).toBeNull();
  const submit = screen.getByRole("button", { name: "保存" });
  fireEvent.click(submit);
  expect(save).not.toHaveBeenCalled();
  change("规则 1 的匹配模式", "2001:db8::/32");
  fireEvent.click(submit);
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  expect(save.mock.calls[0][1]).toMatchObject({
    builtin: { legacy_browsers: "enforced" },
    rules: [{ id: "network", pattern: "2001:db8::/32" }],
  });
});
