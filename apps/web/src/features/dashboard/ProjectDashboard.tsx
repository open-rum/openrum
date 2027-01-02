import { WeChatExperience } from "@/features/performance/WeChatExperience";
import "./experience.css";
import { EXPERIENCE_ID, experienceTabLabels } from "./experience";
import { MobileExperience } from "./MobileExperience";
import { isNativeSDKPlatform } from "@/lib/api/projects";
import { NativeHealth } from "./NativeHealth";
import { tr } from "@/i18n/dashboard";
import { toast } from "sonner";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useBlocker, useNavigate } from "@tanstack/react-router";
import {
  CheckIcon,
  CircleXIcon,
  InfoIcon,
  LayoutGridIcon,
  PlusIcon,
  RotateCcwIcon,
  PencilIcon,
  SettingsIcon,
  TriangleAlertIcon,
} from "lucide-react";
import {
  ConsolePage,
  ConsolePageContent,
  ConsolePageHeader,
} from "@/components/layout/ConsolePage";
import {
  ChartCardSkeleton,
  KpiGridSkeleton,
  PageHeaderSkeleton,
  SkeletonGroup,
} from "@/components/ui/skeleton";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { AsyncError } from "@/components/ui/AsyncState";
import { DaisyModal } from "@/components/daisy/DaisyModal";
import {
  createDashboard,
  getNamedDashboard,
  listDashboards,
  MAX_DASHBOARDS,
  readLastDashboard,
  rememberLastDashboard,
  saveDashboardConfig,
  type DashboardSummary,
  type NamedDashboard,
} from "@/lib/api/dashboards";
import { HTTPError, sessionQueryOptions } from "@/lib/auth/session";
import type { Project } from "@/lib/api/projects";
import { useFilters } from "@/lib/filters/useFilters";
import { useAnalysisContext } from "@/features/filters/AnalysisContextBar";
import { recordProductEvent } from "@/lib/telemetry/productEvents";
import { MAX_WIDGETS, type DashboardConfig, type StoredWidget, type Widget } from "./model";
import {
  BUILT_IN_DASHBOARD_ID,
  defaultDashboard,
  getBuiltInDashboard,
  isBuiltInDashboard,
  uniqueDashboardName,
} from "./builtIn";
import { DashboardSwitcher } from "./DashboardSwitcher";
import { BuiltInOverviewContext } from "./builtInOverview";
import { DashboardGrid } from "./DashboardGrid";
import { normalizeGroups } from "./groups";
import { DashboardDensity } from "./DashboardDensity";

const PinnedReports = lazy(() => import("../analytics/reports/PinnedReports"));
const ModuleEditor = lazy(() => import("./ModuleEditor"));

export default function ProjectDashboard({
  project,
  dashboardId,
}: {
  project: Project;
  dashboardId?: string;
}) {
  const session = useQuery(sessionQueryOptions());
  if (session.isPending) return <div className="skeleton h-80" />;
  if (!session.data)
    return (
      <AsyncError
        error={session.error}
        title={tr("无法读取登录状态")}
        remediation={tr("请重新登录后再加载仪表盘。")}
        onRetry={() => void session.refetch()}
      />
    );
  return (
    <DashboardDensity>
      <DashboardResolver
        key={`${session.data.userId}:${project.id}`}
        project={project}
        userId={session.data.userId}
        dashboardId={dashboardId}
      />
    </DashboardDensity>
  );
}

function DashboardSkeleton() {
  return (
    <ConsolePage width="fluid" aria-label={tr("正在加载仪表盘")}>
      <SkeletonGroup className="flex flex-col gap-5">
        <PageHeaderSkeleton />
        <KpiGridSkeleton count={4} />
        <div className="grid gap-4 lg:grid-cols-2">
          <ChartCardSkeleton heightClass="h-48" />
          <ChartCardSkeleton heightClass="h-48" />
        </div>
      </SkeletonGroup>
    </ConsolePage>
  );
}

/**
 * Picks the dashboard to show: the one in the address, else the one this device last
 * opened, else the first personal one, else the built-in default. The default is always
 * available and never stored; saving a change to it creates a personal dashboard. The
 * bare overview address therefore keeps working, and never redirects.
 */
function DashboardResolver({
  project,
  userId,
  dashboardId,
}: {
  project: Project;
  userId: string;
  dashboardId?: string;
}) {
  const navigate = useNavigate();
  const list = useQuery({
    queryKey: ["dashboards", userId, project.id],
    queryFn: ({ signal }) => listDashboards(project.id, signal),
    staleTime: 30_000,
    retry: false,
  });
  if (list.isPending) return <DashboardSkeleton />;
  if (list.isError && !list.data)
    return (
      <ConsolePage width="fluid">
        <AsyncError
          error={list.error}
          title={tr("无法加载仪表盘列表")}
          remediation={tr("请确认 API 已更新、数据库迁移已完成，然后重新加载。")}
          onRetry={() => void list.refetch()}
        />
      </ConsolePage>
    );
  const dashboards = list.data;
  const lastUsed = readLastDashboard(userId, project.id);
  const known = (id: string | undefined) =>
    isBuiltInDashboard(id) || dashboards.some((dashboard) => dashboard.id === id);
  const activeId =
    dashboardId ??
    (lastUsed && known(lastUsed) ? lastUsed : undefined) ??
    dashboards[0]?.id ??
    BUILT_IN_DASHBOARD_ID;
  const onNavigate = (id: string | undefined, replace = false, options?: { afterSave: true }) =>
    void navigate(
      id
        ? {
            to: "/projects/$projectId/overview/$dashboardId",
            params: { projectId: project.id, dashboardId: id },
            ignoreBlocker: options?.afterSave,
            search: (previous) => previous,
            replace,
          }
        : {
            to: "/projects/$projectId/overview",
            params: { projectId: project.id },
            search: (previous) => previous,
            replace,
          },
    );
  return (
    <PersonalDashboard
      key={activeId}
      project={project}
      userId={userId}
      activeId={activeId}
      dashboards={dashboards}
      onNavigate={onNavigate}
    />
  );
}

function PersonalDashboard({
  project,
  userId,
  activeId,
  dashboards,
  onNavigate,
}: {
  project: Project;
  userId: string;
  activeId: string;
  dashboards: DashboardSummary[];
  onNavigate: (
    dashboardId: string | undefined,
    replace?: boolean,
    options?: { afterSave: true },
  ) => void;
}) {
  const client = useQueryClient();
  const builtInDashboard = getBuiltInDashboard(activeId);
  const builtIn = builtInDashboard !== undefined;
  const context = useAnalysisContext();
  const { filters: pageFilters, updateFilters } = useFilters(project.id, 5);
  const filters =
    context?.projectId === project.id
      ? { ...pageFilters, from: context.from, to: context.to, environment: context.environment }
      : pageFilters;
  const dashboardKey = ["dashboard", userId, project.id, activeId] as const;
  const named = useQuery({
    queryKey: dashboardKey,
    queryFn: ({ signal }) => getNamedDashboard(project.id, activeId, signal),
    enabled: !builtIn,
    staleTime: 30_000,
    retry: false,
  });
  // Built-in dashboards have no stored copy: they are code-defined layouts at revision zero.
  const saved = !builtIn
    ? {
        data: named.data ? { config: named.data.config, revision: named.data.revision } : undefined,
        isPending: named.isPending,
        isError: named.isError,
        error: named.error,
        refetch: named.refetch,
      }
    : {
        data: { config: null, revision: 0 },
        isPending: false,
        isError: false,
        error: null,
        refetch: async () => ({ data: { config: null, revision: 0 }, isError: false }),
      };
  const activeName = builtInDashboard ? builtInDashboard.name : (named.data?.name ?? "");
  useEffect(() => {
    if (builtIn || named.data) rememberLastDashboard(userId, project.id, activeId);
  }, [activeId, builtIn, named.data, project.id, userId]);
  const full = dashboards.length >= MAX_DASHBOARDS;
  const wxmp = activeId === BUILT_IN_DASHBOARD_ID && project.sdkPlatform === "wechat-miniprogram";
  const [defaults] = useState(
    () => builtInDashboard?.build(project.sdkPlatform) ?? defaultDashboard(project.sdkPlatform),
  );
  const [draft, setDraft] = useState<{
    config: DashboardConfig;
    baseline: DashboardConfig;
    revision: number;
  } | null>(null);
  const [editor, setEditor] = useState<{ initial?: Widget } | null>(null);
  const [confirmation, setConfirmation] = useState<"cancel" | "reset" | "reload" | null>(null);
  const [reloading, setReloading] = useState(false);
  const config = draft?.config ?? saved.data?.config ?? defaults;
  const editing = draft !== null;
  const viewingExperience = activeId === EXPERIENCE_ID && !editing;
  const dirty = draft !== null && JSON.stringify(draft.config) !== JSON.stringify(draft.baseline);
  const compatible =
    config.schemaVersion === 1 &&
    config.widgets.length <= MAX_WIDGETS &&
    new Set(config.widgets.map((w) => w.id)).size === config.widgets.length;
  // Tabbed cards load only the tab on screen; another tab loads when it is opened.
  const [activeTabs, setActiveTabs] = useState<Record<string, string>>({});
  const blocker = useBlocker({
    shouldBlockFn: ({ current, next }) => dirty && current.pathname !== next.pathname,
    enableBeforeUnload: dirty,
    withResolver: true,
  });
  // Saving a built-in dashboard never changes it: the edits become a new personal dashboard.
  const save = useMutation({
    mutationFn: ({ config, revision }: { config: DashboardConfig; revision: number }) =>
      builtInDashboard
        ? createDashboard(
            project.id,
            uniqueDashboardName(builtInDashboard.saveAsBaseName, dashboards),
            config,
          )
        : saveDashboardConfig(project.id, activeId, config, revision),
    onSuccess: (response: NamedDashboard) => {
      client.setQueryData(["dashboard", userId, project.id, response.id], response);
      void client.invalidateQueries({ queryKey: ["dashboards", userId, project.id] });
      setDraft(null);
      if (builtInDashboard) {
        toast.success(tr("已保存为「{0}」，{1}保持不变。", response.name, builtInDashboard.name));
        // The route blocker still sees the previous render’s dirty draft in this callback.
        onNavigate(response.id, true, { afterSave: true });
      } else {
        toast.success(tr("仪表盘已保存"));
      }
    },
  });
  const busy = save.isPending || reloading;
  useEffect(() => {
    recordProductEvent("overview_viewed", project.id);
  }, [project.id]);

  function changeWidgets(widgets: StoredWidget[]) {
    if (busy || !saved.data || !compatible || widgets.length > MAX_WIDGETS) return;
    if (!draft) {
      save.reset();
    }
    const baseline = saved.data.config ?? defaults;
    const revision = saved.data.revision;
    setDraft((current) => ({
      baseline: current?.baseline ?? baseline,
      revision: current?.revision ?? revision,
      config: { ...(current?.config ?? baseline), widgets: normalizeGroups(widgets) },
    }));
  }
  const lastAdded = useRef<string | null>(null);
  useEffect(() => {
    if (editor || !lastAdded.current) return;
    const id = lastAdded.current;
    const frame = requestAnimationFrame(() => {
      lastAdded.current = null;
      const card = document.querySelector<HTMLElement>(
        `.dashboard-grid [data-widget-id="${CSS.escape(id)}"]`,
      );
      if (!card) return;
      const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
      card.scrollIntoView({ block: "center", behavior: reduce ? "instant" : "smooth" });
      if (!reduce)
        card.animate(
          [{ outline: "2px solid var(--ds-ring)" }, { outline: "2px solid transparent" }],
          { duration: 1800, easing: "ease-in" },
        );
    });
    return () => cancelAnimationFrame(frame);
  }, [editor]);
  function addModule() {
    setEditor({});
  }
  function startEditing() {
    if (!saved.data || !compatible) return;
    save.reset();
    const baseline = saved.data.config ?? defaults;
    setDraft({ config: baseline, baseline, revision: saved.data.revision });
  }
  function cancelEditing() {
    setDraft(null);
    setEditor(null);
    save.reset();
    setConfirmation(null);
  }
  async function confirmAction() {
    if (confirmation === "cancel") cancelEditing();
    if (confirmation === "reset") {
      changeWidgets(defaultDashboard(project.sdkPlatform).widgets);
      setConfirmation(null);
    }
    if (confirmation === "reload") {
      setReloading(true);
      const result = await saved.refetch();
      setReloading(false);
      if (result.data && !result.isError) {
        cancelEditing();
        toast.success(tr("已加载最新仪表盘，可重新进入编辑模式。"));
      }
    }
  }
  if (saved.isPending) return <DashboardSkeleton />;
  if (saved.isError && !saved.data) {
    const gone = saved.error instanceof HTTPError && saved.error.status === 404;
    return (
      <ConsolePage width="fluid">
        {gone ? (
          <div className="card card-dash min-h-80 bg-base-100">
            <div className="card-body items-center justify-center text-center">
              <h2 className="card-title">{tr("这个仪表盘已不存在")}</h2>
              <p className="text-base-content/70">
                {tr("它可能已在其他设备上删除。你的其他仪表盘不受影响。")}
              </p>
              <div className="card-actions mt-2">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => onNavigate(undefined, true)}
                >
                  {tr("打开其他仪表盘")}
                </button>
              </div>
            </div>
          </div>
        ) : (
          <AsyncError
            error={saved.error}
            title={tr("无法加载仪表盘配置")}
            remediation={tr("请确认 API 已更新、数据库迁移已完成，然后重新加载。")}
            onRetry={() => void saved.refetch()}
          />
        )}
      </ConsolePage>
    );
  }

  return (
    <ConsolePage width="fluid" className="dashboard-page">
      <ConsolePageHeader
        documentTitle={tr("仪表盘")}
        title={
          <DashboardSwitcher
            projectId={project.id}
            userId={userId}
            dashboards={dashboards}
            activeId={activeId}
            activeName={activeName}
            dirty={dirty}
            currentConfig={config}
            onNavigate={onNavigate}
          />
        }
        description={builtInDashboard ? builtInDashboard.description : tr("定制你的专属仪表盘")}
        actions={
          !editing ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  className="btn btn-ghost btn-square"
                  aria-label={tr("仪表盘操作")}
                  title={tr("仪表盘操作")}
                  disabled={!compatible || busy}
                >
                  <SettingsIcon className="size-5" aria-hidden="true" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-44">
                <DropdownMenuItem
                  disabled={config.widgets.length >= MAX_WIDGETS}
                  onSelect={addModule}
                >
                  <PlusIcon aria-hidden="true" />
                  {tr("添加模块")}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={startEditing}>
                  <PencilIcon aria-hidden="true" />
                  {tr("编辑布局")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <>
              <button
                type="button"
                className="btn"
                disabled={busy || config.widgets.length >= MAX_WIDGETS}
                onClick={addModule}
                aria-label={tr("添加模块")}
                title={tr("添加模块")}
              >
                <PlusIcon className="size-4" aria-hidden="true" />
                <span className="hidden xl:inline">{tr("添加模块")}</span>
              </button>
              {!builtIn ? (
                <button
                  type="button"
                  className="btn btn-ghost btn-square"
                  title={tr("恢复默认")}
                  aria-label={tr("恢复默认")}
                  disabled={busy}
                  onClick={() => setConfirmation("reset")}
                >
                  <RotateCcwIcon className="size-4" aria-hidden="true" />
                </button>
              ) : null}
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => (dirty ? setConfirmation("cancel") : cancelEditing())}
              >
                {tr("取消")}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                aria-label={builtIn ? tr("另存为我的仪表盘") : tr("保存")}
                disabled={!dirty || busy || editor !== null || (builtIn && full)}
                onClick={() => {
                  if (draft) save.mutate({ config: draft.config, revision: draft.revision });
                }}
              >
                {save.isPending ? (
                  <span className="loading loading-spinner loading-sm" aria-hidden="true" />
                ) : dirty ? (
                  <span
                    role="img"
                    aria-label={tr("未保存")}
                    title={tr("未保存")}
                    className="size-2 rounded-full bg-current"
                  />
                ) : (
                  <CheckIcon className="size-4" aria-hidden="true" />
                )}
                {builtIn ? (
                  <>
                    <span className="hidden xl:inline">{tr("另存为我的仪表盘")}</span>
                    <span className="xl:hidden">{tr("另存为")}</span>
                  </>
                ) : (
                  tr("保存")
                )}
              </button>
            </>
          )
        }
      />
      <ConsolePageContent className="grid gap-6">
        {filters.release || filters.route ? (
          <div role="alert" className="alert alert-info alert-soft sm:alert-horizontal">
            <InfoIcon className="size-5" aria-hidden="true" />
            <div>
              <h3 className="font-bold">{tr("链接筛选正在生效")}</h3>
              <p className="text-sm">
                {tr("版本 ")}
                {filters.release || tr("全部")}
                {tr(" · 路由")} {filters.route || tr("全部")}
                {tr("。作用于经典概览与指标目录模块；事件模块和业务数值模块使用自己的配置。")}
              </p>
            </div>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => updateFilters({ release: undefined, route: undefined }, "replace")}
            >
              {tr("清除链接筛选")}
            </button>
          </div>
        ) : null}
        {!compatible ? (
          <div role="alert" className="alert alert-warning alert-soft">
            <TriangleAlertIcon className="size-5" aria-hidden="true" />
            <div>
              <h3 className="font-bold">{tr("此仪表盘使用了暂不支持的配置版本")}</h3>
              <p className="text-sm">{tr("请更新控制台后再编辑，已保存的配置不会被覆盖。")}</p>
            </div>
          </div>
        ) : null}
        {save.isError ? (
          <div role="alert" className="alert alert-error alert-soft sm:alert-horizontal">
            <CircleXIcon className="size-5" aria-hidden="true" />
            <div>
              <h3 className="font-bold">
                {save.error instanceof HTTPError && save.error.status === 409
                  ? tr("仪表盘已在其他设备更新")
                  : tr("仪表盘保存失败")}
              </h3>
              <p className="text-sm">
                {save.error instanceof HTTPError && save.error.status === 409
                  ? tr("当前草稿已保留。重新加载最新仪表盘后，再进行编辑。")
                  : tr("当前草稿已保留，请检查连接后重新保存。")}
              </p>
            </div>
            {save.error instanceof HTTPError && save.error.status === 409 ? (
              <button
                type="button"
                className="btn btn-sm"
                disabled={busy}
                onClick={() => setConfirmation("reload")}
              >
                {tr("重新加载最新仪表盘")}
              </button>
            ) : null}
          </div>
        ) : null}
        {editing && builtIn && full ? (
          <p role="status" className="text-sm text-warning">
            {tr("你已有 {0} 个仪表盘，删除一个后才能另存。", MAX_DASHBOARDS)}
          </p>
        ) : null}
        {wxmp && !editing && <WeChatExperience compact filters={filters} />}
        {activeId === BUILT_IN_DASHBOARD_ID &&
          !editing &&
          (project.sdkPlatform === "flutter" || project.sdkPlatform === "harmonyos") && (
            <MobileExperience filters={filters} platform={project.sdkPlatform} />
          )}
        {activeId === BUILT_IN_DASHBOARD_ID &&
          !editing &&
          project.sdkPlatform === "react-native" &&
          !filters.route && <NativeHealth filters={filters} />}
        {activeId === BUILT_IN_DASHBOARD_ID && !editing && (
          <Suspense fallback={null}>
            <PinnedReports project={project.id} user={userId} />
          </Suspense>
        )}
        {compatible ? (
          <BuiltInOverviewContext value={builtIn}>
            <DashboardGrid
              className={viewingExperience ? "experience-grid" : undefined}
              tabLabels={viewingExperience ? experienceTabLabels : undefined}
              afterStats={
                viewingExperience &&
                isNativeSDKPlatform(project.sdkPlatform) && (
                  <MobileExperience filters={filters} platform={project.sdkPlatform} />
                )
              }
              widgets={config.widgets}
              userId={userId}
              timePreset={context?.timePreset}
              filters={filters}
              editing={editing}
              disabled={busy}
              activeTabs={activeTabs}
              onActiveTabChange={(blockKey, moduleId) =>
                setActiveTabs((current) => ({ ...current, [blockKey]: moduleId }))
              }
              onChange={changeWidgets}
              onConfigure={(initial) => setEditor({ initial })}
            />
          </BuiltInOverviewContext>
        ) : null}
        {compatible && !config.widgets.length ? (
          <div className="card card-dash min-h-80 bg-base-100">
            <div className="card-body items-center justify-center text-center">
              <LayoutGridIcon className="size-8 opacity-50" aria-hidden="true" />
              <h2 className="card-title">{tr("从一个模块开始")}</h2>
              <p className="text-base-content/70">
                {tr("添加指标卡、趋势或事件分布，组合你的仪表盘。")}
              </p>
              <div className="card-actions mt-2">
                <button type="button" className="btn btn-primary" onClick={addModule}>
                  <PlusIcon className="size-4" aria-hidden="true" />
                  {tr("添加模块")}
                </button>
              </div>
            </div>
          </div>
        ) : null}
        {editor ? (
          <Suspense
            fallback={
              <p role="status" className="flex items-center gap-2 text-sm text-base-content/70">
                <span className="loading loading-spinner loading-xs" aria-hidden="true" />
                {tr("正在打开模块配置…")}
              </p>
            }
          >
            <ModuleEditor
              key={editor.initial?.id ?? "new"}
              initial={editor.initial}
              filters={filters}
              userId={userId}
              onClose={() => setEditor(null)}
              widgets={config.widgets}
              onApply={(widget, keepOpen) => {
                if (!editor.initial) lastAdded.current = widget.id;
                changeWidgets(
                  editor.initial
                    ? config.widgets.map((current) => (current.id === widget.id ? widget : current))
                    : [...config.widgets, widget],
                );
                if (!keepOpen) setEditor(null);
              }}
            />
          </Suspense>
        ) : null}
        <DaisyModal
          open={confirmation !== null}
          dismissible={!reloading}
          onClose={() => setConfirmation(null)}
          title={
            confirmation === "reset"
              ? tr("恢复默认模块布局？")
              : confirmation === "reload"
                ? tr("放弃草稿并加载最新仪表盘？")
                : tr("放弃本次修改？")
          }
          description={
            confirmation === "reset"
              ? tr("草稿将替换为默认仪表盘的模块。点击保存后才会更新这个仪表盘。")
              : tr("尚未保存的布局和模块配置将被丢弃。")
          }
          actions={
            <>
              <button
                type="button"
                className="btn"
                disabled={reloading}
                onClick={() => setConfirmation(null)}
              >
                {tr("继续编辑")}
              </button>
              <button
                type="button"
                className={confirmation === "reset" ? "btn btn-primary" : "btn btn-error"}
                disabled={reloading}
                onClick={() => void confirmAction()}
              >
                {confirmation === "reset"
                  ? tr("恢复默认")
                  : confirmation === "reload"
                    ? tr("加载最新仪表盘")
                    : tr("放弃修改")}
              </button>
            </>
          }
        >
          {reloading ? (
            <p role="status" className="flex items-center gap-2">
              <span className="loading loading-spinner loading-sm" aria-hidden="true" />
              {tr("正在加载…")}
            </p>
          ) : null}
          {saved.isError && confirmation === "reload" ? (
            <p role="alert" className="text-sm text-error">
              {tr("加载失败，草稿仍保留，请重试。")}
            </p>
          ) : null}
        </DaisyModal>
        <DaisyModal
          open={blocker.status === "blocked"}
          onClose={() => blocker.reset?.()}
          title={tr("离开并放弃未保存的修改？")}
          description={tr("当前仪表盘草稿尚未保存。")}
          actions={
            <>
              <button type="button" className="btn" onClick={() => blocker.reset?.()}>
                {tr("继续编辑")}
              </button>
              <button type="button" className="btn btn-error" onClick={() => blocker.proceed?.()}>
                {tr("离开页面")}
              </button>
            </>
          }
        />
      </ConsolePageContent>
    </ConsolePage>
  );
}
