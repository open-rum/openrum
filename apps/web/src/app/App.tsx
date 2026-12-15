import { tr } from "@/i18n";
import { DemoBanner } from "@/demo/DemoBanner";
import { devMockMode } from "@/demo/mode";
import { SidebarSimple } from "@phosphor-icons/react";
import {
  Fragment,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactElement,
} from "react";
import { ChartColumnIcon } from "lucide-react";
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { Link, Outlet, useNavigate, useParams, useRouterState } from "@tanstack/react-router";
import { AccountMenu } from "@/components/account/AccountMenu";
import { NavigationBrandMark } from "@/components/brand/NavigationBrandMark";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { ProjectSwitcher } from "@/features/projects/ProjectSwitcher";
import { SettingsNav } from "@/features/settings/SettingsNav";
import {
  AnalysisContextProvider,
  AnalysisTimeFilter,
  AnalysisEnvironmentFilter,
  isAnalysisRoute,
  useAnalysisContextState,
} from "@/features/filters/AnalysisContextBar";
import {
  getProject,
  isOrganizationAccessDenied,
  listOrganizations,
  listProjects,
  retryProjectList,
  type Project,
} from "@/lib/api/projects";
import { ConsolePreparation } from "@/features/auth/ConsolePreparation";
import { consoleMonitoringQueryOptions, type ConsoleMonitoring } from "@/lib/api/consoleMonitoring";
import { useConsoleMonitoring } from "./useConsoleMonitoring";
import { AIAnalysisButton } from "@/features/ai/AIAnalysisButton";
import { ConsolePage } from "@/components/layout/ConsolePage";
import { storagePressureQueryOptions } from "@/lib/api/storagePressure";
import { getConnectionStatus } from "@/lib/api/client";
import { systemVersionQueryOptions } from "@/lib/api/version";
import { setRuntimeDocsUrl } from "@/lib/docs";
import { logout, sessionQueryOptions, type SessionUser } from "@/lib/auth/session";
import { readRecentProjectId, rememberProject, selectProject } from "@/lib/projects/currentProject";
import {
  CurrentOrganizationContext,
  readOrganizationPreference,
  rememberOrganization,
  removeOrganizationAccess,
} from "@/lib/projects/currentOrganization";
import { primaryNavigation } from "./consoleNavigation";
import { AppShell } from "./AppShell";
import { AppStatusBar } from "./AppStatusBar";
import { StoragePressureBanner } from "./StoragePressureBanner";
import { isPipelineDelayed } from "./pipelineStatus";
import { isSdkDataRoute } from "@/features/onboarding/sdkDataRoute";
import { DevDataDialogContext, type DevDataDialogRequest } from "@/features/devdata/devDataDialog";

const MobileNavigation = lazy(() => import("./MobileNavigation"));
const ProjectSdkGate = lazy(() => import("@/features/onboarding/ProjectSdkGate"));
const FeedbackDialog = lazy(() => import("@/components/feedback/FeedbackDialog"));
const OrganizationCreateDialog = lazy(() =>
  import("@/features/projects/OrganizationCreateDialog").then((module) => ({
    default: module.OrganizationCreateDialog,
  })),
);

const SIDEBAR_STORAGE_KEY = "openrum-sidebar-collapsed";
const DevDataQuickEntry =
  import.meta.env.DEV && import.meta.env.VITE_DEMO_MODE !== "true" && !devMockMode
    ? lazy(() =>
        import("@/features/devdata/DevDataPage").then((module) => ({
          default: module.DevDataQuickEntry,
        })),
      )
    : null;

function isSecondaryNavigationPath(pathname: string) {
  return (
    pathname.startsWith("/settings") ||
    pathname.includes("/onboarding") ||
    pathname.includes("/dev-data")
  );
}

function screenSize() {
  return window.innerWidth < 768 ? "phone" : window.innerWidth < 1024 ? "tablet" : "desktop";
}

function subscribeSize(notify: () => void) {
  window.addEventListener("resize", notify);
  return () => window.removeEventListener("resize", notify);
}

export function App() {
  const preparing = useRouterState({
    select: (state) => state.matches.some((match) => match.routeId === "/protected/setup/prepare"),
  });
  const { data: user } = useSuspenseQuery(sessionQueryOptions());
  const monitoring = useQuery(consoleMonitoringQueryOptions());
  const startup = useConsoleMonitoring(monitoring.data, user.userId);
  if (preparing) {
    return (
      <ConsolePreparation
        ready={monitoring.data === null || startup === "started"}
        failed={monitoring.isError || startup === "failed"}
      />
    );
  }
  return <ConsoleShell user={user} monitoring={monitoring.data} />;
}

function ConsoleShell({
  user,
  monitoring,
}: {
  user: SessionUser;
  monitoring?: ConsoleMonitoring | null;
}) {
  const size = useSyncExternalStore(subscribeSize, screenSize);
  const mobile = size === "phone";
  const [tabletCollapsed, setTabletCollapsed] = useState(true);
  const [devDataRequest, setDevDataRequest] = useState<DevDataDialogRequest>();
  const [cleanScreenshotMode] = useState(
    () => import.meta.env.DEV && new URLSearchParams(window.location.search).get("clean") === "1",
  );
  const openDevData = useCallback((project: Project) => {
    if (import.meta.env.DEV) {
      setDevDataRequest((current) => ({ project, sequence: (current?.sequence ?? 0) + 1 }));
    }
  }, []);
  const [desktopCollapsed, setDesktopCollapsed] = useState(() => {
    try {
      return (
        (screenSize() !== "desktop" || !isSecondaryNavigationPath(window.location.pathname)) &&
        window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === "true"
      );
    } catch {
      return false;
    }
  });
  const sidebarCollapsed = size === "tablet" ? tabletCollapsed : !mobile && desktopCollapsed;
  const setSidebarCollapsed = size === "tablet" ? setTabletCollapsed : setDesktopCollapsed;
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [creatingOrganization, setCreatingOrganization] = useState(false);
  const organizationDialogTrigger = useRef<HTMLButtonElement | null>(null);
  const openCreateOrganization = useCallback((trigger: HTMLButtonElement | null) => {
    organizationDialogTrigger.current = trigger;
    setCreatingOrganization(true);
  }, []);
  const navigate = useNavigate();
  const { projectId: routeProjectId } = useParams({ strict: false }) as { projectId?: string };
  const pathname = useRouterState({
    select: (state) => state.resolvedLocation?.pathname ?? state.location.pathname,
  });
  const usageOrganizationId = useRouterState({
    select: (state) =>
      pathname === "/usage"
        ? new URLSearchParams(state.location.searchStr).get("organization")
        : null,
  });
  const createOrganizationFromURL = useRouterState({
    select: (state) => pathname === "/projects" && state.location.search.newOrganization === true,
  });
  const organizationDialogOpen = creatingOrganization || createOrganizationFromURL;
  // Load the dialog on first use, then keep it mounted so closing still restores focus.
  const [organizationDialogLoaded, setOrganizationDialogLoaded] = useState(false);
  if (organizationDialogOpen && !organizationDialogLoaded) setOrganizationDialogLoaded(true);
  const queryClient = useQueryClient();
  const [selectedOrganizationId, setSelectedOrganizationId] = useState(() =>
    readOrganizationPreference(user.userId),
  );
  const selectOrganization = useCallback((id: string) => {
    setSelectedOrganizationId(id);
    setDevDataRequest((request) => (request?.project.organizationId === id ? request : undefined));
  }, []);
  useEffect(() => {
    rememberOrganization(user.userId, selectedOrganizationId);
  }, [selectedOrganizationId, user.userId]);
  const isConsoleProject = Boolean(routeProjectId && routeProjectId === monitoring?.projectId);
  const organizationsQuery = useQuery({ queryKey: ["organizations"], queryFn: listOrganizations });
  const activeProject = useQuery({
    queryKey: ["project", routeProjectId],
    queryFn: ({ signal }) => getProject(routeProjectId!, signal),
    enabled: Boolean(routeProjectId),
  });
  const organizations = organizationsQuery.data?.organizations ?? [];
  const selectedOrganization = organizations.find(({ id }) => id === selectedOrganizationId);
  const selectionRemoved =
    organizationsQuery.data && selectedOrganizationId && !selectedOrganization;
  const replacementOrganization = selectionRemoved
    ? (organizations.find((item) => !item.system) ?? organizations[0])
    : undefined;
  if (selectionRemoved) {
    // Resolve membership changes from the shared cache before rendering descendants.
    selectOrganization(replacementOrganization?.id ?? "");
  }
  const projectOrganizationId = !activeProject.isError
    ? activeProject.data?.organizationId
    : undefined;
  const organization = routeProjectId
    ? organizations.find(({ id }) => id === projectOrganizationId)
    : (organizations.find(({ id }) => id === usageOrganizationId) ??
      selectedOrganization ??
      replacementOrganization ??
      organizations.find(({ id }) => readRecentProjectId(id)) ??
      organizations.find(({ id, system }) => system || id === monitoring?.organizationId) ??
      organizations[0]);
  const projectsQuery = useQuery({
    queryKey: ["projects", organization?.id],
    queryFn: ({ signal }) => listProjects(organization!.id, signal),
    enabled: Boolean(organization),
    retry: retryProjectList,
  });
  const denyOrganization = useCallback(
    (id: string) => removeOrganizationAccess(queryClient, id),
    [queryClient],
  );
  const organizationDenied = isOrganizationAccessDenied(projectsQuery.error);
  useLayoutEffect(() => {
    if (organization?.id && organizationDenied) denyOrganization(organization.id);
  }, [denyOrganization, organization?.id, organizationDenied]);
  const projects = organizationDenied ? [] : (projectsQuery.data?.projects ?? []);
  const project = routeProjectId
    ? !activeProject.isError
      ? activeProject.data
      : undefined
    : organization
      ? selectProject(projects, organization.id)
      : undefined;
  const connectionStatusQuery = useQuery({
    queryKey: ["connection-status", routeProjectId],
    queryFn: ({ signal }) => getConnectionStatus(routeProjectId!, signal),
    enabled: Boolean(routeProjectId),
    staleTime: 30_000,
    refetchInterval: (query) =>
      (isConsoleProject && !query.state.data?.lastEventQueryableAt) ||
      query.state.data?.sdkConnected === false
        ? 3_000
        : 30_000,
  });
  const storagePressureQuery = useQuery(storagePressureQueryOptions());
  const systemVersionQuery = useQuery(systemVersionQueryOptions());
  useEffect(() => {
    setRuntimeDocsUrl(systemVersionQuery.data?.docsUrl);
  }, [systemVersionQuery.data?.docsUrl]);
  const analysisContext = useAnalysisContextState(project, isAnalysisRoute(pathname));
  const settingsActive = isSecondaryNavigationPath(pathname);
  const [previousSettingsActive, setPreviousSettingsActive] = useState(settingsActive);
  if (settingsActive !== previousSettingsActive) {
    setPreviousSettingsActive(settingsActive);
    if (settingsActive && sidebarCollapsed) setSidebarCollapsed(false);
  }
  useEffect(() => {
    if (project) rememberProject(project);
  }, [project]);
  const explicitOrganizationId =
    organization &&
    (projectOrganizationId === organization.id || usageOrganizationId === organization.id)
      ? organization.id
      : undefined;
  const [previousExplicitOrganizationId, setPreviousExplicitOrganizationId] = useState<string>();
  // Only a change in the resolved route's scope overrides an explicit switch in progress.
  if (explicitOrganizationId !== previousExplicitOrganizationId) {
    setPreviousExplicitOrganizationId(explicitOrganizationId);
    if (explicitOrganizationId) {
      setSelectedOrganizationId(explicitOrganizationId);
      setDevDataRequest((request) =>
        request?.project.organizationId === explicitOrganizationId ? request : undefined,
      );
    }
  }
  useEffect(() => {
    if (explicitOrganizationId) rememberOrganization(user.userId, explicitOrganizationId);
  }, [explicitOrganizationId, user.userId]);
  useEffect(() => {
    try {
      window.localStorage.setItem(SIDEBAR_STORAGE_KEY, String(desktopCollapsed));
    } catch {
      // Sidebar controls remain usable when browser storage is blocked.
    }
  }, [desktopCollapsed]);
  useEffect(() => {
    if (mobile) return;
    const toggleSidebar = (event: KeyboardEvent) => {
      if (event.key?.toLowerCase() !== "b" || (!event.metaKey && !event.ctrlKey)) return;
      event.preventDefault();
      setSidebarCollapsed((collapsed) => !collapsed);
    };
    window.addEventListener("keydown", toggleSidebar);
    return () => window.removeEventListener("keydown", toggleSidebar);
  }, [mobile, setSidebarCollapsed]);
  const signOut = useMutation({
    mutationFn: logout,
    onSuccess: () => {
      queryClient.clear();
      window.location.replace("/login");
    },
  });

  const demo = import.meta.env.VITE_DEMO_MODE === "true" || (import.meta.env.DEV && devMockMode);
  const aiAction =
    analysisContext && isAnalysisRoute(pathname) && project ? (
      <AIAnalysisButton projectId={project.id} projectName={project.name} pathname={pathname} />
    ) : undefined;
  const settingsNav = (
    <SettingsNav
      organizationName={organization?.name}
      project={project}
      showInstance={Boolean(user.instanceRole)}
      instanceOwner={user.instanceRole === "instance_owner"}
    />
  );
  const analysisSearch = analysisContext
    ? {
        // A relative range travels by name and resolves on arrival.
        ...(analysisContext.timePreset
          ? {}
          : {
              from: analysisContext.from.toISOString(),
              to: analysisContext.to.toISOString(),
            }),
        timePreset: analysisContext.timePreset,
        environment: analysisContext.environment,
      }
    : undefined;
  const shell = (
    <DevDataDialogContext.Provider
      value={
        import.meta.env.DEV && import.meta.env.VITE_DEMO_MODE !== "true" && !devMockMode
          ? openDevData
          : undefined
      }
    >
      <AnalysisContextProvider value={analysisContext}>
        <AppShell
          contentKey={routeProjectId}
          projectList={pathname === "/projects"}
          content={
            routeProjectId && isSdkDataRoute(pathname) ? (
              isConsoleProject ? (
                !connectionStatusQuery.isError &&
                !connectionStatusQuery.data?.lastEventQueryableAt ? (
                  <ConsolePage width="wide">
                    <p className="text-base-content/70" role="status">
                      {tr("正在等待首批控制台监控数据入库…")}
                    </p>
                  </ConsolePage>
                ) : (
                  <Outlet key={routeProjectId} />
                )
              ) : (
                <Suspense fallback={null}>
                  <ProjectSdkGate
                    key={routeProjectId}
                    projectId={routeProjectId}
                    connection={connectionStatusQuery}
                  >
                    <Outlet key={routeProjectId} />
                  </ProjectSdkGate>
                </Suspense>
              )
            ) : undefined
          }
          sidebarCollapsed={sidebarCollapsed}
          bottomNavigation={
            mobile ? (
              <Suspense fallback={null}>
                <MobileNavigation
                  pathname={pathname}
                  projectId={project?.id}
                  search={analysisSearch}
                  settingsActive={settingsActive}
                  settingsNav={settingsNav}
                />
              </Suspense>
            ) : null
          }
          banner={
            demo ? (
              mobile ? null : (
                <DemoBanner />
              )
            ) : (
              <StoragePressureBanner
                pressure={storagePressureQuery.data}
                canRecover={user.instanceRole === "instance_owner"}
              />
            )
          }
          floatingTools={
            DevDataQuickEntry && !cleanScreenshotMode ? (
              <Suspense fallback={null}>
                <DevDataQuickEntry
                  key={organization?.id}
                  projects={projects}
                  project={project}
                  request={
                    devDataRequest?.project.organizationId === organization?.id
                      ? devDataRequest
                      : undefined
                  }
                />
              </Suspense>
            ) : undefined
          }
          statusBar={
            <AppStatusBar
              mobile={mobile}
              dataDelayed={isPipelineDelayed(connectionStatusQuery.data)}
              onOpenFeedback={() => setFeedbackOpen(true)}
              aiAction={mobile ? undefined : aiAction}
              context={
                analysisContext &&
                isAnalysisRoute(pathname) &&
                connectionStatusQuery.data?.sdkConnected !== false ? (
                  <>
                    <AnalysisTimeFilter />
                    <AnalysisEnvironmentFilter />
                  </>
                ) : undefined
              }
              navigationToggle={
                <Button
                  className="app-status-bar__sidebar-toggle"
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-controls="app-sidebar"
                  aria-expanded={!sidebarCollapsed}
                  aria-label={sidebarCollapsed ? tr("展开侧边栏") : tr("收起侧边栏")}
                  title={tr("{0}侧边栏（⌘/Ctrl+B）", sidebarCollapsed ? tr("展开") : tr("收起"))}
                  onClick={() => setSidebarCollapsed((collapsed) => !collapsed)}
                >
                  <SidebarSimple weight="regular" />
                </Button>
              }
            />
          }
          navigation={
            <TooltipProvider>
              <div className="sidebar__brand-row">
                <Link to="/projects" className="shrink-0 pl-3" aria-label={tr("OpenRUM 项目列表")}>
                  <NavigationBrandMark />
                </Link>
                <ProjectSwitcher
                  organization={organization}
                  organizations={organizations}
                  organizationsLoading={organizationsQuery.isLoading}
                  organizationsError={organizationsQuery.isError}
                  retryOrganizations={() => void organizationsQuery.refetch()}
                  switchOrganization={(id) => {
                    selectOrganization(id);
                    void navigate({ to: "/projects" });
                  }}
                  openCreateOrganization={openCreateOrganization}
                  projects={projects}
                  project={routeProjectId ? project : undefined}
                  projectsLoading={activeProject.isLoading || projectsQuery.isLoading}
                  projectsError={projectsQuery.isError}
                  retryProjects={() => void projectsQuery.refetch()}
                />
              </div>

              {mobile ? (
                <>
                  {demo ? <DemoBanner compact /> : null}
                  {aiAction}
                </>
              ) : (
                <div
                  className="sidebar-nav-switcher"
                  data-level={settingsActive ? "settings" : "primary"}
                >
                  <div className="sidebar-nav-switcher__track">
                    <div
                      className="sidebar-nav-switcher__panel"
                      aria-hidden={settingsActive}
                      inert={settingsActive ? true : undefined}
                    >
                      <nav className="sidebar__nav" aria-label={tr("主导航")}>
                        {primaryNavigation.map((group, index) => (
                          <Fragment key={group[0].to}>
                            {index > 0 ? (
                              <div className="sidebar__nav-divider" role="separator" />
                            ) : null}
                            {group.map((item) => {
                              const { label, icon: Icon, to } = item;
                              const sharedAnalysisSearch =
                                "preserveAnalysisContext" in item ? analysisSearch : undefined;
                              return (
                                <SidebarTooltip key={to} label={label} enabled={sidebarCollapsed}>
                                  {project ? (
                                    <Link
                                      className="nav-item"
                                      to={to}
                                      params={{ projectId: project.id }}
                                      search={sharedAnalysisSearch}
                                      activeProps={{ className: "is-active" }}
                                      aria-label={label}
                                    >
                                      <Icon size={17} />
                                      <span>{label}</span>
                                    </Link>
                                  ) : (
                                    <Link className="nav-item" to="/projects" aria-label={label}>
                                      <Icon size={17} />
                                      <span>{label}</span>
                                    </Link>
                                  )}
                                </SidebarTooltip>
                              );
                            })}
                          </Fragment>
                        ))}
                      </nav>
                    </div>

                    <div
                      className="sidebar-nav-switcher__panel sidebar-nav-switcher__panel--settings"
                      aria-hidden={!settingsActive}
                      inert={!settingsActive ? true : undefined}
                    >
                      {settingsNav}
                    </div>
                  </div>
                </div>
              )}

              <div className="sidebar__footer">
                {!mobile && (
                  <nav className="sidebar__utility-nav" aria-label={tr("快捷入口")}>
                    <SidebarTooltip label={tr("组织用量")} enabled={sidebarCollapsed}>
                      <Link
                        className="nav-item"
                        to="/usage"
                        activeProps={{ className: "is-active" }}
                        aria-label={tr("组织用量")}
                      >
                        <ChartColumnIcon size={17} />
                        <span>{tr("组织用量")}</span>
                      </Link>
                    </SidebarTooltip>
                  </nav>
                )}
                <div className="account-panel">
                  <AccountMenu
                    mobile={mobile}
                    userId={user.userId}
                    displayName={user.displayName}
                    avatar={user.avatar}
                    email={user.email}
                    settingsProjectId={project?.id}
                    signingOut={signOut.isPending}
                    onSignOut={() => signOut.mutate()}
                    instanceRole={user.instanceRole}
                    version={systemVersionQuery.data}
                    onOpenFeedback={() => setFeedbackOpen(true)}
                  />
                </div>
                {signOut.error ? (
                  <p className="sidebar__error">{tr("退出失败，请重试。")}</p>
                ) : null}
              </div>
            </TooltipProvider>
          }
        />
        {feedbackOpen ? (
          <Suspense fallback={null}>
            <FeedbackDialog
              open={feedbackOpen}
              onOpenChange={setFeedbackOpen}
              currentVersion={systemVersionQuery.data?.currentVersion}
            />
          </Suspense>
        ) : null}
        {organizationDialogLoaded ? (
          <Suspense fallback={null}>
            <OrganizationCreateDialog
              open={organizationDialogOpen}
              restoreFocus={() => {
                const trigger = organizationDialogTrigger.current;
                if (trigger?.isConnected) trigger.focus();
                else
                  document
                    .querySelector<HTMLButtonElement>("[data-organization-switcher]")
                    ?.focus();
                organizationDialogTrigger.current = null;
              }}
              onClose={() => {
                setCreatingOrganization(false);
                if (createOrganizationFromURL) void navigate({ to: "/projects", replace: true });
              }}
              onCreated={(created) => {
                selectOrganization(created.id);
                setCreatingOrganization(false);
                void navigate({ to: "/projects", replace: createOrganizationFromURL });
              }}
            />
          </Suspense>
        ) : null}
      </AnalysisContextProvider>
    </DevDataDialogContext.Provider>
  );
  return (
    <CurrentOrganizationContext.Provider
      value={{ organization, selectOrganization, openCreateOrganization, denyOrganization }}
    >
      {shell}
    </CurrentOrganizationContext.Provider>
  );
}

function SidebarTooltip({
  label,
  enabled,
  children,
}: {
  label: string;
  enabled: boolean;
  children: ReactElement;
}) {
  if (!enabled) return children;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="right" sideOffset={8}>
        {label}
      </TooltipContent>
    </Tooltip>
  );
}
