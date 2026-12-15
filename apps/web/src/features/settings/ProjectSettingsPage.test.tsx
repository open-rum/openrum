// @vitest-environment jsdom
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { getProject, updateProject, type Project } from "@/lib/api/projects";
import { ProjectSettingsRoute } from "./ProjectSettingsPage";

vi.mock("@tanstack/react-router", () => ({
  useParams: () => ({ projectId: "shop" }),
  useNavigate: () => vi.fn(),
  Link: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("./SettingsShell", () => ({
  SettingsShell: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/lib/api/projects", async (original) => ({
  ...(await original<typeof import("@/lib/api/projects")>()),
  getProject: vi.fn(),
  updateProject: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it("saves ordinary project edits without resubmitting instance-managed retention", async () => {
  const project = {
    id: "shop",
    role: "admin",
    name: "Storefront",
    sdkPlatform: "react",
    allowedOrigins: ["https://shop.example.org"],
    retentionDays: 21,
  } as Project;
  vi.mocked(getProject).mockResolvedValue(project);
  vi.mocked(updateProject).mockResolvedValue(project);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ProjectSettingsRoute />
    </QueryClientProvider>,
  );
  const name = await screen.findByRole("textbox", { name: "项目名称" });
  fireEvent.change(name, { target: { value: "Shop" } });
  fireEvent.click(screen.getByRole("button", { name: "保存设置" }));
  await waitFor(() => expect(updateProject).toHaveBeenCalledTimes(1));
  const input = vi.mocked(updateProject).mock.calls[0][1];
  expect(input.name).toBe("Shop");
  expect(input).not.toHaveProperty("retentionDays");
});

it("blocks even a direct form submit for the system project owner", async () => {
  vi.mocked(getProject).mockResolvedValue({
    id: "shop",
    role: "owner",
    name: "OpenRUM Console",
    system: true,
    sdkPlatform: "react",
    allowedOrigins: ["https://console.example.org"],
    retentionDays: 14,
  } as Project);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ProjectSettingsRoute />
    </QueryClientProvider>,
  );
  const name = await screen.findByRole("textbox", { name: "项目名称" });
  const form = name.closest("form")!;
  for (const field of form.querySelectorAll("input, textarea, select")) {
    expect(field.matches(":disabled")).toBe(true);
  }
  fireEvent.submit(form);
  await Promise.resolve();
  expect(updateProject).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: /停用项目|长按删除项目/ })).toBeNull();
});
