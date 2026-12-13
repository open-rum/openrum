// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import {
  createAlert,
  getAlerts,
  getChannels,
  updateAlert,
  type AlertRule,
  type AlertNotification,
  type NotificationChannel,
} from "@/lib/api/alerts";
import { HTTPError } from "@/lib/auth/session";
import type { Project } from "@/lib/api/projects";
import { blankRule } from "./alertRules";
import { ProjectAlerts } from "./AlertsPage";
vi.mock("@/lib/api/alerts", async (original) => ({
  ...(await original<typeof import("@/lib/api/alerts")>()),
  createAlert: vi.fn(),
  getAlerts: vi.fn(),
  getChannels: vi.fn(),
  updateAlert: vi.fn(),
}));
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => (
    <a href={to}>{children}</a>
  ),
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
beforeEach(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  window.history.replaceState(null, "", "/projects/p1/alerts");
  vi.mocked(getChannels).mockResolvedValue({ channels: [], canManage: false });
});
const project = { id: "p1", name: "Store", organizationId: "o1" } as Project;
const channel: NotificationChannel = {
  id: "c1",
  organizationId: "o1",
  name: "值班群",
  kind: "feishu",
  enabled: true,
  ruleCount: 0,
  createdAt: "2026-11-05T00:00:00Z",
};
const rule: AlertRule = {
  ...blankRule("production"),
  id: "r1",
  projectId: "p1",
  name: "Checkout LCP",
  metric: "lcp_p75",
  threshold: 2500,
  lastStatus: "breached",
  lastEvaluatedAt: "2026-11-05T00:00:00Z",
  recentStatuses: ["ok", "breached"],
};
const notification: AlertNotification = {
  id: "n1",
  ruleId: "r1",
  title: "Checkout LCP",
  metric: "lcp_p75",
  comparator: "gte",
  resourceType: "",
  resourceHost: "",
  value: 4500,
  threshold: 2500,
  environment: "production",
  occurredAt: "2026-11-05T00:00:00Z",
  deepLink: "/projects/p1/performance?route=checkout",
  status: "breached",
  delivery: "failed",
  deliveries: [
    {
      channelId: "c1",
      channelName: "值班群",
      channelKind: "feishu",
      status: "failed",
      attempts: 3,
      errorCode: "feishu_sign_invalid",
      at: "2026-11-05T00:00:00Z",
    },
  ],
};
function show() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <ProjectAlerts project={project} />
    </QueryClientProvider>,
  );
  return client;
}
describe("alerts workflow", () => {
  it("lets a viewer inspect a rule and continue to its delivery failure and diagnosis", async () => {
    vi.mocked(getAlerts).mockResolvedValue({
      rules: [rule],
      notifications: [notification],
      canManage: false,
    });
    const client = show();
    fireEvent.click(await screen.findByRole("button", { name: "Checkout LCP" }));
    const detail = screen.getByRole("dialog", { name: "Checkout LCP" });
    expect(within(detail).queryByRole("button", { name: "编辑规则" })).toBeNull();
    fireEvent.click(within(detail).getByRole("button", { name: "查看该规则的记录" }));
    expect((screen.getByLabelText("记录所属规则") as HTMLSelectElement).value).toBe("r1");
    fireEvent.click(screen.getByText("查看 1 个渠道结果"));
    expect(screen.getByText(/签名校验失败/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "诊断" }).getAttribute("href")).toContain(
      "performance",
    );
    expect(screen.getByText(/最多加载 100 条/)).toBeTruthy();
    client.clear();
  });
  it("filters rules and clears an empty result without losing the rule list", async () => {
    vi.mocked(getAlerts).mockResolvedValue({ rules: [rule], notifications: [], canManage: false });
    const client = show();
    const search = await screen.findByRole("textbox", { name: "搜索规则" });
    fireEvent.change(search, { target: { value: "missing" } });
    expect(screen.getByText("没有符合条件的规则")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "清除筛选" }));
    expect(screen.getByRole("button", { name: "Checkout LCP" })).toBeTruthy();
    client.clear();
  });
  it("filters pending deliveries and clears combined filters after an empty result", async () => {
    vi.mocked(getAlerts).mockResolvedValue({
      rules: [rule],
      notifications: [
        notification,
        { ...notification, id: "n2", delivery: "pending", deliveries: [] },
      ],
      canManage: false,
    });
    const client = show();
    await screen.findByRole("button", { name: "Checkout LCP" });
    await userEvent.setup().click(screen.getByRole("tab", { name: /触发记录/ }));
    fireEvent.change(screen.getByLabelText("送达状态"), { target: { value: "pending" } });
    expect(screen.getAllByRole("link", { name: "诊断" })).toHaveLength(1);
    expect(screen.getByText(/等待投递结果/)).toBeTruthy();
    expect(screen.queryByText("查看 1 个渠道结果")).toBeNull();
    fireEvent.change(screen.getByLabelText("记录所属规则"), { target: { value: "r1" } });
    fireEvent.change(screen.getByLabelText("送达状态"), { target: { value: "cooldown" } });
    expect(screen.getByText("没有符合条件的触发记录")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "清除筛选" }));
    expect((screen.getByLabelText("记录所属规则") as HTMLSelectElement).value).toBe("all");
    expect((screen.getByLabelText("送达状态") as HTMLSelectElement).value).toBe("all");
    expect(screen.getAllByRole("link", { name: "诊断" })).toHaveLength(2);
    client.clear();
  });
  it("shows a failed read as unavailable instead of onboarding or a zero total", async () => {
    vi.mocked(getAlerts).mockRejectedValue(new Error("offline"));
    const client = show();
    expect(await screen.findByText("告警数据加载失败")).toBeTruthy();
    expect(screen.queryByText("先选一个你想监控的问题")).toBeNull();
    client.clear();
  });
  it("does not permit editing before notification destinations have loaded", async () => {
    vi.mocked(getAlerts).mockResolvedValue({
      rules: [{ ...rule, channelIds: ["c1"] }],
      notifications: [],
      canManage: true,
    });
    vi.mocked(getChannels).mockRejectedValue(new Error("offline"));
    const client = show();
    expect(await screen.findByText("通知渠道读取失败")).toBeTruthy();
    expect(screen.getByText("渠道信息暂不可用")).toBeTruthy();
    expect((screen.getByRole("button", { name: "新建规则" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect((screen.getByRole("button", { name: "告警模板" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    client.clear();
  });
  it("persists an inline pause and reloads the server result", async () => {
    vi.mocked(getAlerts).mockResolvedValue({ rules: [rule], notifications: [], canManage: true });
    vi.mocked(updateAlert).mockImplementation(async () => {
      const paused = { ...rule, enabled: false };
      vi.mocked(getAlerts).mockResolvedValue({
        rules: [paused],
        notifications: [],
        canManage: true,
      });
      return paused;
    });
    const client = show();
    fireEvent.click(await screen.findByRole("switch", { name: "停用规则 Checkout LCP" }));
    await waitFor(() => expect(updateAlert).toHaveBeenCalledWith("p1", "r1", { enabled: false }));
    expect(await screen.findByRole("switch", { name: "启用规则 Checkout LCP" })).toBeTruthy();
    client.clear();
  });
  it("opens a searchable gallery and prefills a distinct name and the only enabled channel", async () => {
    const existing = { ...rule, metric: "error_rate" as const, name: "生产错误率飙升" };
    vi.mocked(getAlerts).mockResolvedValue({
      rules: [existing],
      notifications: [],
      canManage: true,
    });
    vi.mocked(getChannels).mockResolvedValue({ channels: [channel], canManage: true });
    const user = userEvent.setup();
    const client = show();
    await user.click(await screen.findByRole("button", { name: "告警模板" }));
    const gallery = await screen.findByRole("dialog", { name: "告警模板" });
    expect(within(gallery).getByText("已有同类规则")).toBeTruthy();
    const search = within(gallery).getByRole("searchbox");
    await user.type(search, "cls");
    expect(within(gallery).getByText("搜索结果（1 条）")).toBeTruthy();
    // Groups without a match disappear and the matching group cannot be collapsed.
    expect(within(gallery).queryByRole("button", { name: /错误与稳定性/ })).toBeNull();
    expect(within(gallery).getByText("1 条匹配")).toBeTruthy();
    expect(within(gallery).getByRole("button", { name: /CLS 布局偏移/ })).toBeTruthy();
    expect(within(gallery).queryByRole("button", { name: /生产错误率飙升/ })).toBeNull();
    await user.clear(search);
    await user.click(within(gallery).getByRole("button", { name: /生产错误率飙升/ }));
    expect(await screen.findByDisplayValue("生产错误率飙升 2")).toBeTruthy();
    expect((screen.getByRole("checkbox", { name: "值班群" }) as HTMLInputElement).checked).toBe(
      true,
    );
    client.clear();
  });

  it("resolves a concurrent collision on a generated template name", async () => {
    vi.mocked(getAlerts).mockResolvedValue({ rules: [rule], notifications: [], canManage: true });
    vi.mocked(createAlert)
      .mockRejectedValueOnce(new HTTPError(409, "CONFLICT", "", ""))
      .mockImplementationOnce(async (_, input) => ({ ...rule, ...input, id: "new-rule" }));
    const user = userEvent.setup();
    const client = show();
    await user.click(await screen.findByRole("button", { name: "告警模板" }));
    const gallery = await screen.findByRole("dialog", { name: "告警模板" });
    await user.click(within(gallery).getByRole("button", { name: /LCP 体验退化/ }));
    expect(await screen.findByDisplayValue("LCP 体验退化")).toBeTruthy();
    vi.mocked(getAlerts).mockResolvedValue({
      rules: [rule, { ...rule, id: "concurrent", name: "LCP 体验退化" }],
      notifications: [],
      canManage: true,
    });
    await user.click(screen.getByRole("button", { name: "创建规则" }));
    expect(await screen.findByText("已创建规则「LCP 体验退化 2」。")).toBeTruthy();
    expect(vi.mocked(createAlert).mock.calls.map(([, input]) => input.name)).toEqual([
      "LCP 体验退化",
      "LCP 体验退化 2",
    ]);
    client.clear();
  });

  it("retries only the failed starter-pack rules after partial success", async () => {
    const stored: AlertRule[] = [];
    vi.mocked(getAlerts).mockImplementation(async () => ({
      rules: [...stored],
      notifications: [],
      canManage: true,
    }));
    vi.mocked(getChannels).mockResolvedValue({ channels: [channel], canManage: true });
    let rejectAPI = true;
    vi.mocked(createAlert).mockImplementation(async (_, input) => {
      if (input.metric === "api_failure_rate" && rejectAPI)
        throw new HTTPError(400, "INVALID_CONFIG", "", "");
      const created = { ...rule, ...input, id: String(stored.length + 1), lastStatus: "" as const };
      stored.push(created);
      return created;
    });

    const client = show();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "套用推荐基线" }));
    const gallery = await screen.findByRole("dialog", { name: "告警模板" });
    await user.selectOptions(within(gallery).getByLabelText("环境"), "staging");
    await user.click(within(gallery).getByRole("button", { name: "创建 4 条规则" }));
    expect(await within(gallery).findByText("已创建 3 条，1 条需要处理")).toBeTruthy();
    expect(stored).toHaveLength(3);
    expect(
      stored.every((item) => item.environment === "staging" && item.channelIds[0] === "c1"),
    ).toBe(true);
    rejectAPI = false;
    await user.click(within(gallery).getByRole("button", { name: "创建 1 条规则" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "告警模板" })).toBeNull());
    expect(vi.mocked(createAlert).mock.calls.map(([, item]) => item.metric)).toEqual([
      "error_rate",
      "api_failure_rate",
      "lcp_p75",
      "resource_failure_rate",
      "api_failure_rate",
    ]);
    expect(await screen.findByRole("button", { name: "告警模板" })).toBeTruthy();
    client.clear();
  });

  it("preserves each template's environment by default in a mixed batch", async () => {
    vi.mocked(getAlerts).mockResolvedValue({ rules: [rule], notifications: [], canManage: true });
    vi.mocked(createAlert).mockImplementation(async (_, input) => ({
      ...rule,
      ...input,
      id: input.name,
    }));
    const user = userEvent.setup();
    const client = show();
    await user.click(await screen.findByRole("button", { name: "告警模板" }));
    const gallery = await screen.findByRole("dialog", { name: "告警模板" });
    await user.click(within(gallery).getByRole("button", { name: "批量套用" }));
    await user.click(within(gallery).getByRole("checkbox", { name: "生产错误率飙升" }));
    await user.click(within(gallery).getByRole("checkbox", { name: "灰度环境错误门禁" }));
    await user.click(within(gallery).getByRole("button", { name: "创建 2 条规则" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "告警模板" })).toBeNull());
    expect(
      vi.mocked(createAlert).mock.calls.map(([, input]) => [input.name, input.environment]),
    ).toEqual([
      ["生产错误率飙升", "production"],
      ["灰度环境错误门禁", "staging"],
    ]);
    client.clear();
  });

  it("stacks the editor on the gallery, returns to it on cancel and closes both on save", async () => {
    vi.mocked(getAlerts).mockResolvedValue({ rules: [rule], notifications: [], canManage: true });
    vi.mocked(createAlert).mockImplementation(async (_, input) => ({
      ...rule,
      ...input,
      id: "new-rule",
    }));
    const user = userEvent.setup();
    const client = show();
    await user.click(await screen.findByRole("button", { name: "告警模板" }));
    const gallery = await screen.findByRole("dialog", { name: "告警模板" });
    await user.type(within(gallery).getByRole("searchbox"), "lcp");
    await user.click(within(gallery).getByRole("button", { name: /LCP 体验退化/ }));
    const editor = await screen.findByRole("dialog", { name: "新建告警规则" });
    // The gallery stays mounted beneath, hidden from assistive technology meanwhile.
    expect(gallery.isConnected).toBe(true);
    expect(gallery.closest("[aria-hidden=true]")).toBeTruthy();

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "新建告警规则" })).toBeNull());
    await new Promise((resolve) => setTimeout(resolve, 600));
    // The gallery is where it was left, search included.
    expect(screen.getByRole("dialog", { name: "告警模板" })).toBe(gallery);
    expect((within(gallery).getByRole("searchbox") as HTMLInputElement).value).toBe("lcp");

    await user.click(within(gallery).getByRole("button", { name: /LCP 体验退化/ }));
    const again = await screen.findByRole("dialog", { name: "新建告警规则" });
    expect(again).not.toBe(editor);
    await user.click(within(again).getByRole("button", { name: "换个模板" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "新建告警规则" })).toBeNull());
    expect(screen.getByRole("dialog", { name: "告警模板" })).toBe(gallery);

    await user.click(within(gallery).getByRole("button", { name: /LCP 体验退化/ }));
    await user.click(
      within(await screen.findByRole("dialog", { name: "新建告警规则" })).getByRole("button", {
        name: "创建规则",
      }),
    );
    expect(await screen.findByText("已创建规则「LCP 体验退化」。")).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    client.clear();
  });

  it.each([
    ["编辑", "编辑告警规则"],
    ["复制", "复制告警规则"],
    ["删除", "删除规则「Checkout LCP」？"],
  ])("opens only the requested dialog for the rule menu action %s", async (action, title) => {
    vi.mocked(getAlerts).mockResolvedValue({ rules: [rule], notifications: [], canManage: true });
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole("button", { name: "Checkout LCP 的操作" }));
    await user.click(await screen.findByRole("menuitem", { name: action }));
    expect(await screen.findByText(title)).toBeTruthy();
    // A second drawer can hide the first from the accessibility tree.
    expect(document.querySelectorAll('[role="dialog"], [role="alertdialog"]')).toHaveLength(1);
  });

  it("stacks the editor on rule details and returns to the updated details", async () => {
    let stored = rule;
    vi.mocked(getAlerts).mockImplementation(async () => ({
      rules: [stored],
      notifications: [],
      canManage: true,
    }));
    vi.mocked(updateAlert).mockImplementation(async (_, __, input) => {
      stored = { ...stored, ...input };
      return stored;
    });
    const user = userEvent.setup();
    const client = show();
    await user.click(await screen.findByRole("button", { name: "Checkout LCP" }));
    const details = screen.getByRole("dialog", { name: "Checkout LCP" });
    await user.click(within(details).getByRole("button", { name: "编辑规则" }));
    let editor = await screen.findByRole("dialog", { name: "编辑告警规则" });
    await user.click(within(editor).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "编辑告警规则" })).toBeNull());
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(screen.getByRole("dialog", { name: "Checkout LCP" })).toBe(details);

    await user.click(within(details).getByRole("button", { name: "编辑规则" }));
    editor = await screen.findByRole("dialog", { name: "编辑告警规则" });
    const name = within(editor).getByLabelText("规则名称");
    await user.clear(name);
    await user.type(name, "Checkout LCP slow");
    await user.click(within(editor).getByRole("button", { name: "保存修改" }));
    expect(await screen.findByText("已保存规则「Checkout LCP slow」。")).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "编辑告警规则" })).toBeNull());
    expect(await screen.findByRole("dialog", { name: "Checkout LCP slow" })).toBeTruthy();
    client.clear();
  });

  it("lists every template once in collapsible domain groups", async () => {
    vi.mocked(getAlerts).mockResolvedValue({ rules: [rule], notifications: [], canManage: true });
    const user = userEvent.setup();
    const client = show();
    await user.click(await screen.findByRole("button", { name: "告警模板" }));
    const gallery = await screen.findByRole("dialog", { name: "告警模板" });
    const cards = within(gallery)
      .getAllByRole("button")
      .filter((button) => button.classList.contains("card"));
    expect(cards).toHaveLength(17);
    expect(within(gallery).getAllByText("推荐")).toHaveLength(4);
    const errors = within(gallery).getByRole("button", { name: /错误与稳定性/ });
    expect(errors.getAttribute("aria-expanded")).toBe("true");
    await user.click(errors);
    expect(errors.getAttribute("aria-expanded")).toBe("false");
    expect(within(gallery).queryByRole("button", { name: /生产错误率飙升/ })).toBeNull();
    expect(within(gallery).getByRole("button", { name: /LCP 体验退化/ })).toBeTruthy();
    await user.click(errors);
    expect(within(gallery).getByRole("button", { name: /生产错误率飙升/ })).toBeTruthy();

    await user.click(within(gallery).getByRole("button", { name: "推荐基线（4）" }));
    expect(within(gallery).getByText("已选 4 条")).toBeTruthy();
    expect(
      (within(gallery).getByRole("checkbox", { name: "LCP 体验退化" }) as HTMLInputElement).checked,
    ).toBe(true);
    expect(within(gallery).queryByRole("button", { name: "推荐基线（4）" })).toBeNull();
    client.clear();
  });

  it("groups the ranked table while preserving search and collapse", async () => {
    const api = {
      ...rule,
      id: "r2",
      name: "API baseline",
      environment: "staging",
      metric: "api_4xx_rate" as const,
    };
    vi.mocked(getAlerts).mockResolvedValue({
      rules: [rule, api],
      notifications: [],
      canManage: false,
    });
    const client = show();
    const user = userEvent.setup();
    await user.selectOptions(await screen.findByLabelText("规则分组"), "domain");
    const group = screen.getByRole("button", { name: /API 可用性/ });
    await user.click(group);
    expect(group.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("button", { name: api.name })).toBeNull();
    expect(screen.getByRole("button", { name: rule.name })).toBeTruthy();
    await user.selectOptions(screen.getByLabelText("规则分组"), "environment");
    await user.type(screen.getByRole("textbox", { name: "搜索规则" }), "API");
    expect(screen.getByRole("button", { name: /灰度/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: rule.name })).toBeNull();
    client.clear();
  });
  it("summarises what needs attention and opens the matching rules", async () => {
    const now = new Date().toISOString();
    const quiet: AlertRule = {
      ...rule,
      id: "r2",
      name: "Healthy API",
      lastStatus: "ok",
      recentStatuses: ["ok", "ok"],
    };
    const paused: AlertRule = { ...quiet, id: "r3", name: "Paused", enabled: false };
    const orphan: AlertRule = {
      ...quiet,
      id: "r4",
      name: "Orphan",
      channelIds: ["gone"],
    };
    vi.mocked(getAlerts).mockResolvedValue({
      rules: [paused, quiet, orphan, { ...rule, recentStatuses: ["ok", "breached", "failed"] }],
      notifications: [{ ...notification, occurredAt: now }],
      canManage: true,
    });
    vi.mocked(getChannels).mockResolvedValue({
      channels: [
        {
          id: "gone",
          organizationId: "o1",
          name: "旧渠道",
          kind: "feishu",
          enabled: false,
          ruleCount: 1,
          createdAt: now,
        },
      ],
      canManage: true,
    });
    const user = userEvent.setup();
    const client = show();
    const overview = await screen.findByRole("region", { name: "告警总览" });
    expect(within(overview).getByRole("button", { name: /正在超阈值1/ })).toBeTruthy();
    expect(within(overview).getByRole("button", { name: /近 24 小时触发1/ })).toBeTruthy();
    expect(within(overview).getByRole("button", { name: /送达失败1.*Checkout LCP/ })).toBeTruthy();
    expect(within(overview).getByText("1 条没有可用渠道")).toBeTruthy();
    // Problems first, healthy next, paused last.
    const names = screen
      .getAllByRole("row")
      .slice(1)
      .map((row) => row.querySelector("button.link")?.textContent);
    expect(names).toEqual(["Checkout LCP", "Orphan", "Healthy API", "Paused"]);
    expect(
      screen.getByRole("img", { name: "最近 3 次评估：1 次命中阈值，1 次评估失败" }),
    ).toBeTruthy();
    expect(screen.getByText("值班群 发送失败")).toBeTruthy();
    await user.click(within(overview).getByRole("button", { name: /需要处理的规则/ }));
    expect(screen.getByRole("button", { name: "需处理1" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(screen.queryByRole("button", { name: "Healthy API" })).toBeNull();
    expect(screen.getByRole("button", { name: "Orphan" })).toBeTruthy();
    await user.click(within(overview).getByRole("button", { name: /送达失败/ }));
    expect((screen.getByLabelText("送达状态") as HTMLSelectElement).value).toBe("failed");
    client.clear();
  });
  it("shows the setup progress from the real channel state when there are no rules", async () => {
    vi.mocked(getAlerts).mockResolvedValue({ rules: [], notifications: [], canManage: true });
    vi.mocked(getChannels).mockResolvedValue({ channels: [], canManage: true });
    const client = show();
    expect(await screen.findByText("已完成 0 / 3")).toBeTruthy();
    // The header button and the first step both flag the missing channel.
    expect(screen.getAllByText("未配置")).toHaveLength(2);
    expect(screen.getByRole("link", { name: "去配置渠道" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "告警总览" })).toBeNull();
    client.clear();
  });
  it("marks the channel step done once a channel is enabled", async () => {
    vi.mocked(getAlerts).mockResolvedValue({ rules: [], notifications: [], canManage: true });
    vi.mocked(getChannels).mockResolvedValue({
      channels: [
        {
          id: "c1",
          organizationId: "o1",
          name: "值班群",
          kind: "feishu",
          enabled: true,
          ruleCount: 0,
          createdAt: "2026-11-05T00:00:00Z",
        },
      ],
      canManage: true,
    });
    const client = show();
    expect(await screen.findByText("已完成 1 / 3")).toBeTruthy();
    expect(screen.getByText("已连接 1 个")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "去配置渠道" })).toBeNull();
    client.clear();
  });
});
