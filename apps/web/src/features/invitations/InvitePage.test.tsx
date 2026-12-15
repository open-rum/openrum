// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getInvitationPreview,
  joinWithInvitation,
  registerWithInvitation,
  type InvitationPreview,
} from "@/lib/api/invitations";
import { HTTPError, type SessionUser } from "@/lib/auth/session";
import { getAuthMethods } from "@/lib/auth/providers";
import { InvitePage } from "./InvitePage";

vi.mock("@/lib/auth/providers", async (original) => ({
  ...(await original<typeof import("@/lib/auth/providers")>()),
  getAuthMethods: vi.fn(),
}));
vi.mock("@/lib/api/invitations", async (original) => ({
  ...(await original<typeof import("@/lib/api/invitations")>()),
  getInvitationPreview: vi.fn(),
  registerWithInvitation: vi.fn(),
  joinWithInvitation: vi.fn(),
}));
const signedIn = vi.hoisted(() => ({ user: undefined as unknown }));
vi.mock("@/lib/auth/session", async (original) => {
  const real = await original<typeof import("@/lib/auth/session")>();
  return {
    ...real,
    logout: vi.fn(),
    sessionQueryOptions: () => ({
      queryKey: ["auth", "session"],
      queryFn: async () => {
        if (!signedIn.user) throw new real.HTTPError(401, "UNAUTHENTICATED", "", "signed out");
        return signedIn.user as SessionUser;
      },
      retry: false,
    }),
  };
});
vi.mock("@/components/theme/ThemeController", () => ({ ThemeController: () => null }));

function preview(overrides: Partial<InvitationPreview> = {}): InvitationPreview {
  return {
    organizationName: "Acme",
    inviterName: "Olivia",
    role: "member",
    state: "valid",
    ...overrides,
  };
}

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const root = createRootRoute();
  const invite = createRoute({
    getParentRoute: () => root,
    path: "/invite/$token",
    component: InvitePage,
  });
  const router = createRouter({
    routeTree: root.addChildren([invite]),
    history: createMemoryHistory({ initialEntries: ["/invite/ori_secret"] }),
  });
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

async function checkExit(router: ReturnType<typeof renderPage>, destination: string) {
  expect(document.head.querySelector<HTMLMetaElement>('meta[name="referrer"]')?.content).toBe(
    "strict-origin",
  );
  // jsdom cannot load the new document. Check the navigation at the router boundary.
  const navigate = vi.spyOn(router, "navigate").mockResolvedValue(undefined);
  await userEvent.click(screen.getByRole("link"));
  expect(navigate).toHaveBeenCalledWith(
    expect.objectContaining({ to: destination, replace: true, reloadDocument: true }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  signedIn.user = undefined;
  vi.mocked(getInvitationPreview).mockResolvedValue(preview());
  vi.mocked(getAuthMethods).mockResolvedValue({
    local: true,
    providers: [
      { id: "ldap", kind: "ldap", label: "Directory" },
      { id: "company", kind: "oidc", label: "Company SSO" },
    ],
  });
});
afterEach(cleanup);

describe("invitation page", () => {
  it("says a link that does not exist is invalid", async () => {
    vi.mocked(getInvitationPreview).mockRejectedValue(
      new HTTPError(404, "NOT_FOUND", "", "Resource not found."),
    );
    const router = renderPage();
    expect(await screen.findByText("这个邀请链接无效")).toBeTruthy();
    expect(screen.queryByRole("form")).toBeNull();
    await checkExit(router, "/login");
  });

  it.each([
    ["expired", "这个邀请已过期"],
    ["revoked", "这个邀请已被撤销"],
  ] as const)("refuses a %s link and names who to ask", async (state, title) => {
    vi.mocked(getInvitationPreview).mockResolvedValue(preview({ state }));
    renderPage();
    expect(await screen.findByText(title)).toBeTruthy();
    expect(screen.getByText(/联系「Acme」的管理员/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /申请加入/ })).toBeNull();
  });

  it("lets a visitor register, and makes clear that approval is still needed", async () => {
    vi.mocked(registerWithInvitation).mockResolvedValue({ userId: "u1", organizationName: "Acme" });
    renderPage();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "使用邮箱注册并申请" }));
    await screen.findByRole("form", { name: "注册并申请加入" });
    expect(screen.getByText(/Olivia 邀请你以 Member 身份加入/)).toBeTruthy();
    expect(screen.getByText(/需要管理员通过才会生效/)).toBeTruthy();

    await user.type(screen.getByLabelText("姓名"), "Nina");
    await user.type(screen.getByLabelText("邮箱"), "nina@example.test");
    await user.type(screen.getByLabelText("密码"), "A-production-password");
    await user.click(screen.getByRole("button", { name: "注册并申请加入" }));

    expect(registerWithInvitation).toHaveBeenCalledWith("ori_secret", {
      displayName: "Nina",
      email: "nina@example.test",
      password: "A-production-password",
    });
  });

  it("offers the instance's enabled login methods from the invitation", async () => {
    renderPage();
    expect(await screen.findByRole("button", { name: "使用 Company SSO 登录" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "邮箱密码" })).toBeTruthy();
    await userEvent.setup().click(screen.getByRole("button", { name: "Directory" }));
    expect(screen.getByRole("form", { name: "Directory表单" })).toBeTruthy();
  });

  it("tells a taken email to sign in instead", async () => {
    vi.mocked(registerWithInvitation).mockRejectedValue(
      new HTTPError(409, "EMAIL_TAKEN", "", "taken"),
    );
    renderPage();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "使用邮箱注册并申请" }));
    await user.type(await screen.findByLabelText("姓名"), "Nina");
    await user.type(screen.getByLabelText("邮箱"), "nina@example.test");
    await user.type(screen.getByLabelText("密码"), "A-production-password");
    await user.click(screen.getByRole("button", { name: "注册并申请加入" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("这个邮箱已经注册过了");
    await user.click(screen.getAllByRole("button", { name: "返回登录" })[0]!);
    expect(screen.getByRole("form", { name: "登录 OpenRUM" })).toBeTruthy();
  });

  it("lets a signed-in user ask to join with the account they are using", async () => {
    signedIn.user = {
      userId: "u2",
      email: "ada@example.test",
      displayName: "Ada",
      accessStatus: "approved",
    };
    vi.mocked(joinWithInvitation).mockResolvedValue({
      outcome: "requested",
      organizationName: "Acme",
    });
    const router = renderPage();
    expect(await screen.findByText(/Ada（ada@example.test）/)).toBeTruthy();
    await userEvent.setup().click(screen.getByRole("button", { name: "申请加入" }));

    expect(joinWithInvitation).toHaveBeenCalledWith("ori_secret");
    expect(await screen.findByText("申请已提交，等待管理员通过")).toBeTruthy();
    expect(screen.getByText(/通过时不会另行通知/)).toBeTruthy();
    await checkExit(router, "/");
  });

  it("does not promise a notification to someone who is already a member", async () => {
    signedIn.user = {
      userId: "u3",
      email: "owner@example.test",
      displayName: "Owner",
      accessStatus: "approved",
    };
    vi.mocked(joinWithInvitation).mockResolvedValue({
      outcome: "already_member",
      organizationName: "Acme",
    });
    renderPage();
    await userEvent.setup().click(await screen.findByRole("button", { name: "申请加入" }));

    expect(await screen.findByText("你已经是这个组织的成员")).toBeTruthy();
    expect(screen.queryByText(/通过时不会另行通知/)).toBeNull();
  });

  it("explains a request that is refused because the link has lapsed", async () => {
    signedIn.user = {
      userId: "u4",
      email: "ada@example.test",
      displayName: "Ada",
      accessStatus: "approved",
    };
    vi.mocked(joinWithInvitation).mockRejectedValue(
      new HTTPError(410, "INVITATION_INVALID", "", "gone"),
    );
    renderPage();
    await userEvent.setup().click(await screen.findByRole("button", { name: "申请加入" }));
    expect((await screen.findByRole("alert")).textContent).toContain("这个邀请已经失效");
  });

  it("allows a pending account to file a request only on explicit submission", async () => {
    signedIn.user = {
      userId: "u5",
      email: "wait@example.test",
      displayName: "Wait",
      accessStatus: "pending",
    };
    vi.mocked(joinWithInvitation).mockResolvedValue({
      outcome: "already_requested",
      organizationName: "Acme",
    });
    renderPage();
    const submit = await screen.findByRole("button", { name: "申请加入" });
    expect(joinWithInvitation).not.toHaveBeenCalled();
    await userEvent.setup().click(submit);
    expect(joinWithInvitation).toHaveBeenCalledWith("ori_secret");
    expect(await screen.findByText(/管理员通过后，「Acme」/)).toBeTruthy();
  });
});
