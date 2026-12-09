// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { updateProject, type Project } from "@/lib/api/projects";
import { ErrorLimitsForm } from "./ErrorLimitsForm";

vi.mock("@/lib/api/projects", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/projects")>()),
  updateProject: vi.fn(),
}));

const project: Project = {
  id: "project",
  organizationId: "org",
  name: "Demo",
  slug: "demo",
  sdkPlatform: "javascript",
  allowedOrigins: [],
  environment: "production",
  environments: ["production"],
  retentionDays: 14,
  eventSampleRate: 1,
  apiSampleRate: 0.2,
  errorSampleRate: 1,
  ingestRateLimit: null,
  defaultIngestRateLimit: 5000,
  errorDedupeWindowMs: 5000,
  maxErrorsPerMinute: null,
  overLimitBehavior: "reject",
  status: "active",
  role: "owner",
  createdAt: "2026-09-01T00:00:00Z",
  updatedAt: "2026-09-01T00:00:00Z",
};

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

function renderForm(input: Project = project) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ErrorLimitsForm project={input} />
    </QueryClientProvider>,
  );
  return client;
}

it("clearing a field sends null so the SDK default applies again", async () => {
  const saved = { ...project, errorDedupeWindowMs: null, maxErrorsPerMinute: 120 };
  vi.mocked(updateProject).mockResolvedValueOnce(saved);
  const client = renderForm();
  const save = screen.getByRole("button", { name: "保存错误限额" }) as HTMLButtonElement;
  expect(save.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText(/重复错误合并窗口/), { target: { value: "" } });
  fireEvent.change(screen.getByLabelText(/每分钟错误上限/), { target: { value: "120" } });
  fireEvent.click(save);
  await waitFor(() => expect(client.getQueryData(["project", project.id])).toEqual(saved));
  expect(updateProject).toHaveBeenCalledWith(project.id, {
    errorDedupeWindowMs: null,
    maxErrorsPerMinute: 120,
  });
});

it("does not submit a value outside the SDK's bounds", () => {
  renderForm();
  fireEvent.change(screen.getByLabelText(/每分钟错误上限/), { target: { value: "0" } });
  const save = screen.getByRole("button", { name: "保存错误限额" }) as HTMLButtonElement;
  expect(save.disabled).toBe(true);
  expect(screen.getByText(/请输入 1–10,000 之间的整数/)).toBeTruthy();
});

it("is read-only for members, and an older server without the fields reads as defaults", () => {
  const older: Project = { ...project, role: "member" };
  delete older.errorDedupeWindowMs;
  delete older.maxErrorsPerMinute;
  renderForm(older);
  const input = screen.getByLabelText(/重复错误合并窗口/) as HTMLInputElement;
  expect(input.value).toBe("");
  expect(input.disabled).toBe(true);
  expect(screen.getByText("使用 SDK 默认值")).toBeTruthy();
});
