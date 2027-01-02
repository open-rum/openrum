import { appBase, localPlayground } from "@/lib/appBase";
import { tr } from "@/i18n";
import { devMockMode } from "@/demo/mode";
import { PlayCircle, WarningCircle } from "@phosphor-icons/react";
import { type QueryClient } from "@tanstack/react-query";
import {
  Outlet,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  lazyRouteComponent,
  redirect,
} from "@tanstack/react-router";
import {
  HTTPError,
  safeReturnTo,
  sessionQueryOptions,
  setupStatusQueryOptions,
} from "@/lib/auth/session";
import { listOrganizations, listProjects } from "@/lib/api/projects";
import { readOrganizationPreference } from "@/lib/projects/currentOrganization";
import { selectProject } from "@/lib/projects/currentProject";
import { invitationReturnToken } from "@/lib/api/invitations";
import { AwaitingAccessPage } from "@/features/auth/AwaitingAccessPage";
import { AuthFrame } from "@/features/auth/AuthFrame";
import type { OptionalSetupStep } from "@/features/auth/SetupOptionalPage";
import { Button } from "@/components/ui/button";

const optionalStepIds = new Set<string>(["email", "storage", "auth", "retention"]);
import { App } from "./App";
import { RouteErrorPage } from "./ConsoleErrorPage";
import { PlannedPage } from "./PlannedPage";
import { RouteLoading } from "./RouteLoading";
import { queryClient } from "./queryClient";

const LoginRoutePage = lazyRouteComponent(
  () => import("@/features/auth/LoginPage"),
  "LoginRoutePage",
);
const SetupPage = lazyRouteComponent(() => import("@/features/auth/SetupPage"), "SetupPage");
const SetupOptionalPage = lazyRouteComponent(
  () => import("@/features/auth/SetupOptionalPage"),
  "SetupOptionalPage",
);
const RegisterPage = lazyRouteComponent(
  () => import("@/features/auth/RegisterPage"),
  "RegisterPage",
);
const VerifyEmailPage = lazyRouteComponent(
  () => import("@/features/auth/VerifyEmailPage"),
  "VerifyEmailPage",
);
const ForgotPasswordPage = lazyRouteComponent(
  () => import("@/features/auth/ForgotPasswordPage"),
  "ForgotPasswordPage",
);
const ResetPasswordRoutePage = lazyRouteComponent(
  () => import("@/features/auth/ResetPasswordPage"),
  "ResetPasswordRoutePage",
);
const CompleteRegistrationPage = lazyRouteComponent(
  () => import("@/features/auth/CompleteRegistrationPage"),
  "CompleteRegistrationPage",
);
const InvitePage = lazyRouteComponent(
  () => import("@/features/invitations/InvitePage"),
  "InvitePage",
);
const OverviewPage = lazyRouteComponent(
  () => import("@/features/overview/OverviewPage"),
  "OverviewPage",
);
const RealtimePage = lazyRouteComponent(
  () => import("@/features/realtime/RealtimePage"),
  "RealtimePage",
);
const AnalysisPage = lazyRouteComponent(
  () => import("@/features/analytics/AnalysisPage"),
  "AnalysisPage",
);
const BehaviorOverviewPage = lazyRouteComponent(
  () => import("@/features/analytics/overview/BehaviorOverviewPage"),
  "BehaviorOverviewPage",
);
const FunnelsPage = lazyRouteComponent(
  () => import("@/features/analytics/FunnelsPage"),
  "FunnelsPage",
);
const PathsPage = lazyRouteComponent(() => import("@/features/analytics/PathsPage"), "PathsPage");
const RetentionPage = lazyRouteComponent(
  () => import("@/features/analytics/RetentionPage"),
  "RetentionPage",
);
const SessionsPage = lazyRouteComponent(
  () => import("@/features/sessions/SessionsPage"),
  "SessionsPage",
);
const SessionDetailPage = lazyRouteComponent(
  () => import("@/features/sessions/SessionDetailPage"),
  "SessionDetailPage",
);
const EventsPage = lazyRouteComponent(() => import("@/features/events/EventsPage"), "EventsPage");
const LogsPage = lazyRouteComponent(() => import("@/features/logs/LogsPage"), "LogsPage");
const OnboardingPage = lazyRouteComponent(
  () => import("@/features/onboarding/OnboardingPage"),
  "OnboardingPage",
);
const ProjectEntryPage = lazyRouteComponent(
  () => import("@/features/projects/ProjectEntryPage"),
  "ProjectEntryPage",
);
const ProjectListPage = lazyRouteComponent(
  () => import("@/features/projects/ProjectListPage"),
  "ProjectListPage",
);
const ProjectCreatePage = lazyRouteComponent(
  () => import("@/features/projects/ProjectCreatePage"),
  "ProjectCreatePage",
);
const IssuesPage = lazyRouteComponent(() => import("@/features/issues/IssuesPage"), "IssuesPage");
const IssueDetailPage = lazyRouteComponent(
  () => import("@/features/issues/IssueDetailPage"),
  "IssueDetailPage",
);
const SourceMapPage = lazyRouteComponent(
  () => import("@/features/releases/ReleasesPage"),
  "SourceMapPage",
);
const PerformancePage = lazyRouteComponent(
  () => import("@/features/performance/PerformancePage"),
  "PerformancePage",
);
const ApisPage = lazyRouteComponent(() => import("@/features/apis/ApisPage"), "ApisPage");
const ResourcesPage = lazyRouteComponent(
  () => import("@/features/resources/ResourcesPage"),
  "ResourcesPage",
);
const UsagePage = lazyRouteComponent(() => import("@/features/usage/UsagePage"), "UsagePage");
const OrganizationUsagePage = lazyRouteComponent(
  () => import("@/features/usage/OrganizationUsagePage"),
  "OrganizationUsagePage",
);
const AlertsPage = lazyRouteComponent(() => import("@/features/alerts/AlertsPage"), "AlertsPage");
const IntegrationsPage = lazyRouteComponent(
  () => import("@/features/integrations/IntegrationsPage"),
  "IntegrationsPage",
);
const AccessTokensPage = lazyRouteComponent(
  () => import("@/features/settings/AccessTokensPage"),
  "AccessTokensPage",
);
const ChannelsPage = lazyRouteComponent(
  () => import("@/features/settings/ChannelsPage"),
  "ChannelsPage",
);
const AccountPage = lazyRouteComponent(
  () => import("@/features/settings/AccountPage"),
  "AccountPage",
);
const MembersPage = lazyRouteComponent(
  () => import("@/features/settings/MembersPage"),
  "MembersPage",
);
const ProjectKeysRoute = lazyRouteComponent(
  () => import("@/features/settings/ProjectKeys"),
  "ProjectKeysRoute",
);
const ProjectSettingsRoute = lazyRouteComponent(
  () => import("@/features/settings/ProjectSettingsPage"),
  "ProjectSettingsRoute",
);
const ProjectFiltersRoute = lazyRouteComponent(
  () => import("@/features/settings/ProjectFiltersPage"),
  "ProjectFiltersRoute",
);
const ProjectAPICaptureRoute = lazyRouteComponent(
  () => import("@/features/settings/ProjectAPICapturePage"),
  "ProjectAPICaptureRoute",
);
const ProjectReplaySettingsRoute = lazyRouteComponent(
  () => import("@/features/settings/ProjectReplaySettingsPage"),
  "ProjectReplaySettingsRoute",
);
const ProjectURLRulesRoute = lazyRouteComponent(
  () => import("@/features/settings/ProjectURLRulesPage"),
  "ProjectURLRulesRoute",
);
const ProjectScrubbingRoute = lazyRouteComponent(
  () => import("@/features/settings/ProjectScrubbingPage"),
  "ProjectScrubbingRoute",
);
const ProjectQuotaRoute = lazyRouteComponent(
  () => import("@/features/settings/ProjectQuotaPage"),
  "ProjectQuotaRoute",
);
const ProjectSamplingRoute = lazyRouteComponent(
  () => import("@/features/settings/ProjectSamplingPage"),
  "ProjectSamplingRoute",
);
const AdminOverviewPage = lazyRouteComponent(
  () => import("@/features/admin/AdminOverviewPage"),
  "AdminOverviewPage",
);
const AccountApprovalsPage = lazyRouteComponent(
  () => import("@/features/admin/AccountApprovalsPage"),
  "AccountApprovalsPage",
);
const DirectoryPage = lazyRouteComponent(
  () => import("@/features/admin/DirectoryPage"),
  "DirectoryPage",
);
const EmailServicePage = lazyRouteComponent(
  () => import("@/features/admin/EmailServicePage"),
  "EmailServicePage",
);
const ObjectStoragePage = lazyRouteComponent(
  () => import("@/features/admin/ObjectStoragePage"),
  "ObjectStoragePage",
);
const DataRetentionPage = lazyRouteComponent(
  () => import("@/features/admin/DataRetentionPage"),
  "DataRetentionPage",
);
const AuditPage = lazyRouteComponent(() => import("@/features/admin/AuditPage"), "AuditPage");
const AuthenticationPage = lazyRouteComponent(
  () => import("@/features/admin/AuthenticationPage"),
  "AuthenticationPage",
);

type RouterContext = {
  queryClient: QueryClient;
};

const rootRoute = createRootRouteWithContext<RouterContext>()({
  component: Outlet,
  notFoundComponent: () => (
    <PlannedPage
      title={tr("页面不存在")}
      description={tr("当前地址没有对应页面，请返回仪表盘继续浏览。")}
      icon={WarningCircle}
    />
  ),
});

const setupRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/setup",
  beforeLoad: async ({ context }) => {
    const status = await context.queryClient.fetchQuery(setupStatusQueryOptions());
    if (!status.initialized) return;
    try {
      const user = await context.queryClient.fetchQuery(sessionQueryOptions());
      if (user.accessStatus === "pending") throw redirect({ to: "/awaiting-access" });
      throw redirect({ to: "/" });
    } catch (error) {
      if (error instanceof HTTPError && error.status === 401) {
        throw redirect({ to: "/login", search: { returnTo: undefined, expired: undefined } });
      }
      throw error;
    }
  },
  component: SetupPage,
  errorComponent: () => (
    <AuthFrame>
      <div className="auth-heading">
        <h1>{tr("无法读取实例状态")}</h1>
        <p>{tr("控制台暂时无法连接到后端服务。请确认 API 与数据库已就绪后重试。")}</p>
      </div>
      <Button
        type="button"
        size="lg"
        className="h-11 w-full"
        onClick={() => void router.invalidate()}
      >
        {tr("重新检查")}
      </Button>
    </AuthFrame>
  ),
});

const setupOptionalRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/setup/optional",
  validateSearch: (search: Record<string, unknown>): { step?: OptionalSetupStep } => ({
    step:
      typeof search.step === "string" && optionalStepIds.has(search.step)
        ? (search.step as OptionalSetupStep)
        : undefined,
  }),
  beforeLoad: async ({ context }) => {
    const status = await context.queryClient.fetchQuery(setupStatusQueryOptions());
    if (!status.initialized) throw redirect({ to: "/setup" });
    try {
      const user = await context.queryClient.ensureQueryData(sessionQueryOptions());
      if (user.accessStatus === "pending") throw redirect({ to: "/awaiting-access" });
      if (user.instanceRole !== "instance_owner") throw redirect({ to: "/" });
    } catch (error) {
      if (error instanceof HTTPError && error.status === 401) {
        throw redirect({ to: "/login", search: { returnTo: undefined, expired: undefined } });
      }
      throw error;
    }
  },
  component: SetupOptionalPage,
});

type ExternalLoginError = "external" | "cancelled" | "expired";

function externalLoginError(value: unknown): ExternalLoginError | undefined {
  return value === "external" || value === "cancelled" || value === "expired" ? value : undefined;
}

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/login",
  validateSearch: (
    search: Record<string, unknown>,
  ): { returnTo?: string; expired?: boolean; reset?: boolean; error?: ExternalLoginError } => ({
    returnTo: typeof search.returnTo === "string" ? search.returnTo : undefined,
    expired: search.expired === true || search.expired === "1" ? true : undefined,
    reset: search.reset === true || search.reset === "1" ? true : undefined,
    error: externalLoginError(search.error),
  }),
  beforeLoad: async ({ context, search }) => {
    const status = await context.queryClient.fetchQuery(setupStatusQueryOptions());
    if (!status.initialized) throw redirect({ to: "/setup" });
    const token = invitationReturnToken(search.returnTo);
    if (token) {
      throw redirect({ to: "/invite/$token", params: { token }, search: { error: search.error } });
    }
    try {
      const user = await context.queryClient.fetchQuery(sessionQueryOptions());
      if (user.accessStatus === "pending")
        throw redirect({ to: "/awaiting-access", search: { returnTo: search.returnTo } });
      throw redirect({ href: safeReturnTo(search.returnTo) });
    } catch (error) {
      if (error instanceof HTTPError && error.status === 401) return;
      throw error;
    }
  },
  component: LoginRoutePage,
});

// Registration pages are for people with no session. Someone already signed in has nothing to
// register, so they go to the Console; a person with no session stays.
async function leaveWhenSignedIn(context: { queryClient: QueryClient }) {
  try {
    const user = await context.queryClient.fetchQuery(sessionQueryOptions());
    if (user.accessStatus === "pending") throw redirect({ to: "/awaiting-access", search: {} });
    throw redirect({ to: "/" });
  } catch (error) {
    if (error instanceof HTTPError && error.status === 401) return;
    throw error;
  }
}

const registerRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/register",
  beforeLoad: async ({ context }) => {
    const status = await context.queryClient.fetchQuery(setupStatusQueryOptions());
    if (!status.initialized) throw redirect({ to: "/setup" });
    await leaveWhenSignedIn(context);
  },
  component: RegisterPage,
});

const completeRegistrationRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/register/complete",
  beforeLoad: ({ context }) => leaveWhenSignedIn(context),
  component: CompleteRegistrationPage,
});

const verifyEmailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/verify-email/$token",
  component: VerifyEmailPage,
});

const forgotPasswordRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/forgot-password",
  beforeLoad: async ({ context }) => {
    const status = await context.queryClient.fetchQuery(setupStatusQueryOptions());
    if (!status.initialized) throw redirect({ to: "/setup" });
    await leaveWhenSignedIn(context);
  },
  component: ForgotPasswordPage,
});

const resetPasswordRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/reset-password/$token",
  component: ResetPasswordRoutePage,
});

const inviteRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/invite/$token",
  validateSearch: (search: Record<string, unknown>): { error?: ExternalLoginError } => ({
    error: externalLoginError(search.error),
  }),
  component: InvitePage,
});

const awaitingAccessRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/awaiting-access",
  validateSearch: (search: Record<string, unknown>): { returnTo?: string } => ({
    returnTo: typeof search.returnTo === "string" ? search.returnTo : undefined,
  }),
  beforeLoad: async ({ context, search }) => {
    try {
      const user = await context.queryClient.fetchQuery(sessionQueryOptions());
      if (user.accessStatus !== "pending") throw redirect({ href: safeReturnTo(search.returnTo) });
    } catch (error) {
      if (error instanceof HTTPError && error.status === 401) throw redirect({ to: "/login" });
      throw error;
    }
  },
  component: AwaitingAccessPage,
});

const protectedRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "protected",
  beforeLoad: async ({ context, location }) => {
    try {
      const user = await context.queryClient.ensureQueryData(sessionQueryOptions());
      if (user.accessStatus === "pending")
        throw redirect({ to: "/awaiting-access", search: { returnTo: location.href } });
    } catch (error) {
      if (error instanceof HTTPError && error.status === 401) {
        const status = await context.queryClient
          .fetchQuery(setupStatusQueryOptions())
          .catch(() => null);
        if (status && !status.initialized) {
          throw redirect({ to: "/setup" });
        }
        throw redirect({
          to: "/login",
          search: { returnTo: location.href, expired: true },
        });
      }
      throw error;
    }
  },
  component: App,
});

const indexRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/",
  // Resolve the standalone demo before mounting the entry skeleton. A second
  // navigation from its effect can race the initial lazy route transition.
  beforeLoad: async ({ location }) => {
    if (import.meta.env.VITE_DEMO_MODE !== "true" && !localPlayground) return;
    const { playgroundProjectId } = await import("@/demo/api");
    throw redirect({
      to: "/projects/$projectId/overview",
      params: {
        projectId: playgroundProjectId(new URLSearchParams(location.searchStr).get("sdk")),
      },
      replace: true,
    });
  },
  component: ProjectEntryPage,
});

const projectsRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/projects",
  validateSearch: (search: Record<string, unknown>): { newOrganization?: boolean } => ({
    newOrganization: search.newOrganization === true ? true : undefined,
  }),
  component: ProjectListPage,
});

const projectCreateRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/projects/new",
  validateSearch: (search: Record<string, unknown>): { newOrganization?: boolean } => ({
    newOrganization: search.newOrganization === true ? true : undefined,
  }),
  beforeLoad: ({ search }) => {
    if (search.newOrganization) {
      throw redirect({ to: "/projects", search: { newOrganization: true }, replace: true });
    }
  },
  component: ProjectCreatePage,
});

const projectAnalysisRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/projects/$projectId/analytics",
  component: BehaviorOverviewPage,
});

const eventAnalysisRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/projects/$projectId/events/analysis",
  component: AnalysisPage,
});
const projectAnalysisEventsRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/projects/$projectId/analytics/events",
  component: AnalysisPage,
});

const funnelsRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/funnels",
  component: FunnelsPage,
});

const projectFunnelsRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/projects/$projectId/analytics/funnels",
  component: FunnelsPage,
});

const pathsRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/paths",
  component: PathsPage,
});

const projectPathsRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/projects/$projectId/analytics/paths",
  component: PathsPage,
});

const retentionRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/retention",
  component: RetentionPage,
});

const projectRetentionRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/projects/$projectId/analytics/retention",
  component: RetentionPage,
});

const sessionsRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/sessions",
  component: SessionsPage,
});

const projectSessionsRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/projects/$projectId/sessions",
  component: SessionsPage,
});

const projectSessionDetailRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/projects/$projectId/sessions/$sessionId",
  component: SessionDetailPage,
});

const legacyInsightsRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/insights",
  beforeLoad: () => {
    throw redirect({ to: "/sessions" });
  },
});

const legacyProjectInsightsRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/projects/$projectId/insights",
  beforeLoad: ({ params }) => {
    throw redirect({
      to: "/projects/$projectId/sessions",
      params: { projectId: params.projectId },
    });
  },
});

const eventsRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/events",
  component: EventsPage,
});

const projectEventsRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/projects/$projectId/events",
  component: EventsPage,
});
const projectLogsRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/projects/$projectId/logs",
  component: LogsPage,
});

const onboardingRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/onboarding",
  component: OnboardingPage,
});

const projectOnboardingRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/projects/$projectId/onboarding",
  component: OnboardingPage,
});

const projectOverviewRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/projects/$projectId/overview",
  component: OverviewPage,
});

const projectRealtimeRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/projects/$projectId/realtime",
  component: RealtimePage,
});

// A named dashboard. The bare overview address above keeps working and opens the one this
// device last used, so the sidebar link and existing bookmarks never break.
const projectDashboardRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/projects/$projectId/overview/$dashboardId",
  component: OverviewPage,
});

const issuesRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/issues",
  component: IssuesPage,
});

const projectIssuesRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/projects/$projectId/issues",
  component: IssuesPage,
});

const issueDetailRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/projects/$projectId/issues/$fingerprint",
  component: IssueDetailPage,
});

// Source Map management used to be a main-navigation page called 发布. It is project setup, so it
// now lives in project settings; these addresses stay so bookmarks, docs and the Issue stack
// guidance keep working. The query string (`?release=&dist=`) must survive the move.
const releasesRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/releases",
  beforeLoad: async ({ context, location }) => {
    const user = await context.queryClient.ensureQueryData(sessionQueryOptions());
    const { organizations } = await context.queryClient.fetchQuery({
      queryKey: ["organizations"],
      queryFn: listOrganizations,
    });
    const preferredId = readOrganizationPreference(user.userId);
    const organization = organizations.find(({ id }) => id === preferredId) ?? organizations[0];
    const project = organization
      ? selectProject(
          (
            await context.queryClient.fetchQuery({
              queryKey: ["projects", organization.id],
              queryFn: () => listProjects(organization.id),
            })
          ).projects,
          organization.id,
        )
      : undefined;
    if (!project) throw redirect({ to: "/projects" });
    throw redirect({ href: sourceMapSettingsHref(project.id, location.searchStr) });
  },
});

const projectReleasesRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/projects/$projectId/releases",
  beforeLoad: ({ params, location }) => {
    throw redirect({ href: sourceMapSettingsHref(params.projectId, location.searchStr) });
  },
});

const settingsProjectSourceMapRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/settings/project/$projectId/sourcemaps",
  component: SourceMapPage,
});

function sourceMapSettingsHref(projectId: string, searchStr: string) {
  return `/settings/project/${encodeURIComponent(projectId)}/sourcemaps${searchStr}`;
}

const performanceRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/performance",
  component: PerformancePage,
});

const projectPerformanceRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/projects/$projectId/performance",
  component: PerformancePage,
});

const apisRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/apis",
  component: ApisPage,
});

const projectApisRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/projects/$projectId/apis",
  component: ApisPage,
});

const resourcesRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/resources",
  component: ResourcesPage,
});

const projectResourcesRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/projects/$projectId/resources",
  component: ResourcesPage,
});

const usageRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/usage",
  component: OrganizationUsagePage,
});

const legacyProjectUsageRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/projects/$projectId/usage",
  beforeLoad: ({ params, location }) => {
    throw redirect({
      href: `/settings/project/${encodeURIComponent(params.projectId)}/usage${location.searchStr}`,
    });
  },
});

const alertsRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/alerts",
  component: AlertsPage,
});
const projectAlertsRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/projects/$projectId/alerts",
  component: AlertsPage,
});

const projectIntegrationsRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/projects/$projectId/integrations",
  component: IntegrationsPage,
});

// Settings addresses carry their scope as a path segment — account, org, project or
// instance — so a settings link is unambiguous about which of the four it belongs to and
// survives being shared. The three separate navigations these replace had no such marker.

const requireInstanceRole = async ({ context }: { context: { queryClient: QueryClient } }) => {
  const user = await context.queryClient.ensureQueryData(sessionQueryOptions());
  if (!user.instanceRole) throw redirect({ to: "/projects" });
};

const requireInstanceOwner = async ({ context }: { context: { queryClient: QueryClient } }) => {
  const user = await context.queryClient.ensureQueryData(sessionQueryOptions());
  if (user.instanceRole !== "instance_owner") throw redirect({ to: "/projects" });
};

const settingsAccountRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/settings/account",
  component: AccountPage,
});

const settingsAccessTokensRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/settings/account/access-tokens",
  component: AccessTokensPage,
});

const settingsMembersRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/settings/org/members",
  component: MembersPage,
});

const settingsChannelsRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/settings/org/channels",
  component: ChannelsPage,
});

const settingsProjectGeneralRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/settings/project/$projectId/general",
  component: ProjectSettingsRoute,
});

const settingsProjectKeysRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/settings/project/$projectId/keys",
  component: ProjectKeysRoute,
});

const settingsProjectFiltersRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/settings/project/$projectId/filters",
  component: ProjectFiltersRoute,
});

const settingsProjectAPICaptureRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/settings/project/$projectId/api-capture",
  // The API monitoring page links here with the endpoint it was looking at, so a rule can
  // start from that address instead of being typed out.
  validateSearch: (search: Record<string, unknown>): { method?: string; url?: string } => ({
    method: typeof search.method === "string" ? search.method : undefined,
    url: typeof search.url === "string" ? search.url : undefined,
  }),
  component: ProjectAPICaptureRoute,
});

const settingsProjectURLRulesRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/settings/project/$projectId/url-rules",
  component: ProjectURLRulesRoute,
});

const settingsProjectScrubbingRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/settings/project/$projectId/scrubbing",
  component: ProjectScrubbingRoute,
});

const settingsProjectReplayRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/settings/project/$projectId/replay",
  component: ProjectReplaySettingsRoute,
});

const settingsProjectQuotaRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/settings/project/$projectId/quota",
  component: ProjectQuotaRoute,
});

const settingsProjectSamplingRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/settings/project/$projectId/sampling",
  component: ProjectSamplingRoute,
});

const settingsProjectUsageRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/settings/project/$projectId/usage",
  component: UsagePage,
});

const settingsInstanceRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/settings/instance",
  beforeLoad: requireInstanceRole,
  component: AdminOverviewPage,
});

const settingsInstanceRetentionRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/settings/instance/retention",
  beforeLoad: requireInstanceRole,
  component: DataRetentionPage,
});

const settingsInstanceObjectStorageRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/settings/instance/object-storage",
  beforeLoad: requireInstanceRole,
  component: ObjectStoragePage,
});

const settingsInstanceEmailRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/settings/instance/email",
  beforeLoad: requireInstanceRole,
  component: EmailServicePage,
});

const settingsInstanceAuthenticationRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/settings/instance/authentication",
  beforeLoad: requireInstanceOwner,
  component: AuthenticationPage,
});

const settingsInstanceAccountApprovalsRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/settings/instance/account-approvals",
  beforeLoad: requireInstanceRole,
  component: AccountApprovalsPage,
});

const settingsInstanceDirectoryRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/settings/instance/directory",
  beforeLoad: requireInstanceRole,
  component: DirectoryPage,
});

const settingsInstanceAuditRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/settings/instance/audit",
  beforeLoad: requireInstanceRole,
  component: AuditPage,
});

// The old addresses are in the documentation, in bookmarks and in links people have sent
// each other, so every one of them keeps resolving. They redirect rather than render, so
// there is exactly one canonical address per setting and the rail never highlights two.
const legacySettingsRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/settings",
  beforeLoad: () => {
    throw redirect({ to: "/settings/org/members" });
  },
});

const legacyChannelsRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/settings/channels",
  beforeLoad: () => {
    throw redirect({ to: "/settings/org/channels" });
  },
});

const legacyAccountRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/account",
  beforeLoad: () => {
    throw redirect({ to: "/settings/account" });
  },
});

const legacyAdminRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/admin",
  beforeLoad: () => {
    throw redirect({ to: "/settings/instance" });
  },
});

const legacyAdminObjectStorageRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/admin/object-storage",
  beforeLoad: () => {
    throw redirect({ to: "/settings/instance/object-storage" });
  },
});

const legacyAdminDataRetentionRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/admin/data-retention",
  beforeLoad: () => {
    throw redirect({ to: "/settings/instance/retention" });
  },
});

const legacyAdminAuditRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/admin/audit",
  beforeLoad: () => {
    throw redirect({ to: "/settings/instance/audit" });
  },
});

const legacyProjectSettingsRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/projects/$projectId/settings",
  beforeLoad: ({ params }) => {
    throw redirect({
      to: "/settings/project/$projectId/general",
      params: { projectId: params.projectId },
    });
  },
});

const legacyProjectKeysRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/projects/$projectId/settings/keys",
  beforeLoad: ({ params }) => {
    throw redirect({
      to: "/settings/project/$projectId/keys",
      params: { projectId: params.projectId },
    });
  },
});

const legacyProjectFiltersRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/projects/$projectId/settings/filters",
  beforeLoad: ({ params }) => {
    throw redirect({
      to: "/settings/project/$projectId/filters",
      params: { projectId: params.projectId },
    });
  },
});

const legacyProjectURLRulesRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/projects/$projectId/settings/url-rules",
  beforeLoad: ({ params }) => {
    throw redirect({
      to: "/settings/project/$projectId/url-rules",
      params: { projectId: params.projectId },
    });
  },
});

const legacyProjectScrubbingRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/projects/$projectId/settings/scrubbing",
  beforeLoad: ({ params }) => {
    throw redirect({
      to: "/settings/project/$projectId/scrubbing",
      params: { projectId: params.projectId },
    });
  },
});

const legacyProjectQuotaRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: "/projects/$projectId/settings/quota",
  beforeLoad: ({ params }) => {
    throw redirect({
      to: "/settings/project/$projectId/quota",
      params: { projectId: params.projectId },
    });
  },
});

const plannedRoutes = [
  {
    path: "/replays",
    title: tr("回放列表"),
    description: tr("按用户、页面、异常和自定义属性筛选并重放真实会话。"),
    icon: PlayCircle,
  },
] as const;

// The generator is a development affordance, not a product surface. Declaring
// the lazy import inside the branch means a production bundle contains no
// reference to it at all, rather than shipping a chunk that is never loaded.
const previewRoutes =
  import.meta.env.VITE_DEMO_MODE === "true" || (import.meta.env.DEV && devMockMode)
    ? [
        createRoute({
          getParentRoute: () => protectedRoute,
          path: "/projects/$projectId/analytics/breakdown",
          component: AnalysisPage,
        }),
        createRoute({
          getParentRoute: () => protectedRoute,
          path: "/issues/$id",
          beforeLoad: async ({ params }) => {
            const { demoIssueParams } = await import("@/demo/api");
            throw redirect({
              to: "/projects/$projectId/issues/$fingerprint",
              params: demoIssueParams(params.id),
              replace: true,
            });
          },
        }),
      ]
    : import.meta.env.DEV
      ? (() => {
          const DevDataPage = lazyRouteComponent(
            () => import("@/features/devdata/DevDataPage"),
            "DevDataPage",
          );
          return [
            createRoute({
              getParentRoute: () => protectedRoute,
              path: "/dev-data",
              component: DevDataPage,
            }),
            createRoute({
              getParentRoute: () => protectedRoute,
              path: "/projects/$projectId/dev-data",
              component: DevDataPage,
            }),
          ];
        })()
      : [];

const protectedChildren = plannedRoutes.map(({ path, title, description, icon }) =>
  createRoute({
    getParentRoute: () => protectedRoute,
    path,
    component: () => <PlannedPage title={title} description={description} icon={icon} />,
  }),
);

const routeTree = rootRoute.addChildren([
  setupRoute,
  setupOptionalRoute,
  loginRoute,
  registerRoute,
  completeRegistrationRoute,
  verifyEmailRoute,
  forgotPasswordRoute,
  resetPasswordRoute,
  inviteRoute,
  awaitingAccessRoute,
  protectedRoute.addChildren([
    indexRoute,
    projectsRoute,
    projectCreateRoute,
    projectAnalysisRoute,
    eventAnalysisRoute,
    projectAnalysisEventsRoute,
    funnelsRoute,
    projectFunnelsRoute,
    pathsRoute,
    projectPathsRoute,
    retentionRoute,
    projectRetentionRoute,
    sessionsRoute,
    projectSessionsRoute,
    projectSessionDetailRoute,
    legacyInsightsRoute,
    legacyProjectInsightsRoute,
    eventsRoute,
    projectEventsRoute,
    projectLogsRoute,
    onboardingRoute,
    projectOnboardingRoute,
    projectOverviewRoute,
    projectRealtimeRoute,
    projectDashboardRoute,
    issuesRoute,
    projectIssuesRoute,
    issueDetailRoute,
    releasesRoute,
    projectReleasesRoute,
    settingsProjectSourceMapRoute,
    performanceRoute,
    projectPerformanceRoute,
    apisRoute,
    projectApisRoute,
    resourcesRoute,
    projectResourcesRoute,
    usageRoute,
    legacyProjectUsageRoute,
    alertsRoute,
    projectAlertsRoute,
    projectIntegrationsRoute,
    settingsAccountRoute,
    settingsAccessTokensRoute,
    settingsMembersRoute,
    settingsChannelsRoute,
    settingsProjectGeneralRoute,
    settingsProjectKeysRoute,
    settingsProjectFiltersRoute,
    settingsProjectAPICaptureRoute,
    settingsProjectURLRulesRoute,
    settingsProjectScrubbingRoute,
    settingsProjectReplayRoute,
    settingsProjectQuotaRoute,
    settingsProjectSamplingRoute,
    settingsProjectUsageRoute,
    settingsInstanceRoute,
    settingsInstanceRetentionRoute,
    settingsInstanceObjectStorageRoute,
    settingsInstanceEmailRoute,
    settingsInstanceAuthenticationRoute,
    settingsInstanceAccountApprovalsRoute,
    settingsInstanceDirectoryRoute,
    settingsInstanceAuditRoute,
    legacySettingsRoute,
    legacyChannelsRoute,
    legacyAccountRoute,
    legacyAdminRoute,
    legacyAdminObjectStorageRoute,
    legacyAdminDataRetentionRoute,
    legacyAdminAuditRoute,
    legacyProjectSettingsRoute,
    legacyProjectKeysRoute,
    legacyProjectFiltersRoute,
    legacyProjectURLRulesRoute,
    legacyProjectScrubbingRoute,
    legacyProjectQuotaRoute,
    ...previewRoutes,
    ...protectedChildren,
  ]),
]);

// Analysis pages keep their filters in the query string and commit them with
// history.pushState. The router reads every history entry as a navigation and
// answers by scrolling to the top, so opening an API or Route detail drawer
// threw the page back to the header first. Scrolling to the top belongs to a
// change of route; staying put belongs to a change of filter. Returning false
// skips restoration too, which is what we want because the rendered route is
// the one already on screen.
let scrolledPathname = typeof window === "undefined" ? "" : window.location.pathname;

export const router = createRouter({
  ...(appBase !== "/" && { basepath: appBase }),
  routeTree,
  context: { queryClient },
  defaultPreload: "intent",
  defaultErrorComponent: RouteErrorPage,
  // The app's outer boundary owns failures outside a route match.
  disableGlobalCatchBoundary: true,
  defaultPendingComponent: RouteLoading,
  defaultPendingMs: 350,
  defaultPendingMinMs: 0,
  scrollRestoration: ({ location }) => {
    const routeChanged = location.pathname !== scrolledPathname;
    scrolledPathname = location.pathname;
    return routeChanged;
  },
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
