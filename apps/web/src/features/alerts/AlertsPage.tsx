import { tr } from "@/i18n/alerts";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { BellRingIcon, LayoutTemplateIcon, PlusIcon } from "lucide-react";
import { AsyncError } from "@/components/ui/AsyncState";
import {
  ConsolePage,
  ConsolePageContent,
  ConsolePageHeader,
  ConsolePageTabs,
} from "@/components/layout/ConsolePage";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { PageHeaderSkeleton, Skeleton, SkeletonGroup } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsCount, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  deleteAlert,
  getAlerts,
  getChannels,
  updateAlert,
  type AlertRule,
  type DeliveryState,
} from "@/lib/api/alerts";
import { getProject, type Project } from "@/lib/api/projects";
import { useRouteProject } from "@/lib/projects/useRouteProject";
import { AlertOverview } from "./AlertOverview";
import { alertOverview, ruleAttentions, type RuleFilter } from "./alertPresentation";
import { DeliveryLog } from "./DeliveryLog";
import { RuleEditor, type RuleEditorState } from "./RuleEditor";
import { RulesTable } from "./RulesTable";
import { RuleDetails } from "./RuleDetails";

type AlertsTab = "rules" | "history";
const TemplateGallery = lazy(() => import("./TemplateGallery"));

function readTab(): AlertsTab {
  return new URLSearchParams(window.location.search).get("tab") === "history" ? "history" : "rules";
}

export function AlertsPage() {
  const { projectId } = useParams({ strict: false }) as { projectId?: string };
  const project = useQuery({
    queryKey: ["project", projectId],
    queryFn: ({ signal }) => getProject(projectId!, signal),
    enabled: Boolean(projectId),
  });
  if (!projectId) return <LegacyAlertsRedirect />;
  if (project.isPending) return <AlertsSkeleton />;
  if (project.error || !project.data)
    return (
      <ConsolePage width="wide">
        <AsyncError
          error={project.error}
          title={tr("无法加载项目")}
          remediation={tr("请确认你仍是该项目所在组织的成员。")}
          onRetry={() => void project.refetch()}
        />
      </ConsolePage>
    );
  return <ProjectAlerts key={project.data.id} project={project.data} />;
}

/** The old /alerts address opens the alerts of the most recently used project. */
function LegacyAlertsRedirect() {
  const navigate = useNavigate();
  const { project: target, isLoading, error, retry } = useRouteProject();
  useEffect(() => {
    if (target)
      void navigate({
        to: "/projects/$projectId/alerts",
        params: { projectId: target.id },
        replace: true,
      });
  }, [navigate, target]);
  if (error)
    return (
      <ConsolePage width="wide">
        <AsyncError
          error={error}
          title={tr("无法加载项目")}
          remediation={tr("请检查项目权限后重试。")}
          onRetry={() => void retry()}
        />
      </ConsolePage>
    );
  if (!isLoading && !target)
    return (
      <ConsolePage width="wide">
        <ConsolePageHeader title={tr("告警")} description={tr("请先创建并接入一个项目。")} />
      </ConsolePage>
    );
  return <AlertsSkeleton />;
}

function AlertsSkeleton() {
  return (
    <ConsolePage width="wide" aria-label={tr("正在加载告警")}>
      <SkeletonGroup className="flex flex-col gap-5">
        <PageHeaderSkeleton withDescription />
        <div className="card card-border bg-base-100 divide-y divide-base-200/80">
          {Array.from({ length: 4 }, (_, index) => (
            <div key={index} className="flex items-center justify-between gap-4 px-5 py-4">
              <div className="grid gap-2">
                <Skeleton className="h-4 w-44" />
                <Skeleton className="h-3 w-72 max-w-full" />
              </div>
              <div className="flex items-center gap-3">
                <Skeleton className="h-5 w-14 rounded-full" />
                <Skeleton className="h-6 w-10 rounded-full" />
              </div>
            </div>
          ))}
        </div>
      </SkeletonGroup>
    </ConsolePage>
  );
}

export function ProjectAlerts({ project }: { project: Project }) {
  const queryClient = useQueryClient();
  const alertsKey = ["alerts", project.id] as const;
  const alerts = useQuery({
    queryKey: alertsKey,
    queryFn: ({ signal }) => getAlerts(project.id, signal),
    refetchInterval: 30_000,
  });
  const channels = useQuery({
    queryKey: ["channels", project.organizationId],
    queryFn: ({ signal }) => getChannels(project.organizationId, signal),
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: alertsKey });
  const [tab, setTab] = useState<AlertsTab>(readTab);
  // The editor and gallery are drawers that can stack: `over` names the drawer an editor was
  // opened from, which stays open beneath it. Each opening gets its own id, so a drawer still
  // sliding out never closes the one that replaced it.
  const [editor, setEditor] = useState<{
    state: RuleEditorState;
    over?: "gallery" | "details";
    id: number;
  } | null>(null);
  const [gallery, setGallery] = useState<{
    trigger: HTMLElement;
    starterPack: boolean;
    id: number;
  } | null>(null);
  const drawerCount = useRef(0);
  const galleryHeader = useRef<HTMLButtonElement>(null);
  const [removing, setRemoving] = useState<AlertRule | null>(null);
  const [notice, setNotice] = useState("");
  const [inspectingId, setInspectingId] = useState<string | null>(null);
  const [historyRuleId, setHistoryRuleId] = useState("all");
  const [historyDelivery, setHistoryDelivery] = useState<"all" | DeliveryState>("all");
  const [ruleFilter, setRuleFilter] = useState<RuleFilter>("all");
  const canManage = alerts.data?.canManage ?? false;
  // Every project accepts the fixed environments, so new rules watch production.
  const defaultEnvironment = "production";
  function openTemplates(trigger: HTMLElement, starterPack = false) {
    setGallery({ trigger, starterPack, id: ++drawerCount.current });
  }
  function openEditor(state: RuleEditorState, over?: "gallery" | "details") {
    setEditor({ state, over, id: ++drawerCount.current });
  }

  function changeTab(next: string) {
    const value: AlertsTab = next === "history" ? "history" : "rules";
    setTab(value);
    const url = new URL(window.location.href);
    if (value === "rules") url.searchParams.delete("tab");
    else url.searchParams.set("tab", value);
    window.history.replaceState(window.history.state, "", url);
  }

  const toggle = useMutation({
    mutationFn: (rule: AlertRule) => updateAlert(project.id, rule.id, { enabled: !rule.enabled }),
    onSuccess: (_, rule) => {
      setNotice(tr(rule.enabled ? "已停用规则「{0}」。" : "已启用规则「{0}」。", rule.name));
      return refresh();
    },
  });
  const remove = useMutation({
    mutationFn: (rule: AlertRule) => deleteAlert(project.id, rule.id),
    onSuccess: (_, rule) => {
      setRemoving(null);
      setInspectingId((current) => (current === rule.id ? null : current));
      setNotice(tr("已删除规则「{0}」。", rule.name));
      void refresh();
    },
  });
  const requestDelete = (rule: AlertRule) => {
    remove.reset();
    setRemoving(rule);
  };

  const rules = alerts.data?.rules ?? [];
  const notifications = alerts.data?.notifications ?? [];
  const channelList = channels.data?.channels ?? [];
  const mutationFailure = toggle.error ?? remove.error;
  const canEdit = canManage && channels.isSuccess;
  const inspecting = rules.find((rule) => rule.id === inspectingId);
  const attention = ruleAttentions(rules, notifications, channelList, channels.isSuccess);
  const overview = alertOverview(rules, notifications, attention);
  const noChannel = channels.isSuccess && !channelList.some((channel) => channel.enabled);
  const firstRun = Boolean(alerts.data) && rules.length === 0;
  const showRules = (filter: RuleFilter) => {
    setRuleFilter(filter);
    changeTab("rules");
  };
  const showHistory = (delivery: "all" | DeliveryState) => {
    setHistoryRuleId("all");
    setHistoryDelivery(delivery);
    changeTab("history");
  };

  const editorDrawer = editor ? (
    <RuleEditor
      key={editor.id}
      project={project}
      state={editor.state}
      rules={rules}
      channels={channelList}
      canManageChannels={channels.data?.canManage ?? false}
      defaultEnvironment={defaultEnvironment}
      fromTemplates={editor.over === "gallery"}
      onClose={() => setEditor((current) => (current?.id === editor.id ? null : current))}
      onSaved={(message) => {
        // A rule created from the gallery closes the gallery too, to show the new rule in
        // the list; edits from the details return to the updated details.
        if (editor.over === "gallery") {
          setGallery(null);
          setEditor(null);
        }
        setNotice(message);
        changeTab("rules");
        void refresh();
      }}
    />
  ) : null;

  return (
    <ConsolePage width="wide">
      <ConsolePageHeader
        title={tr("告警")}
        description={tr("管理告警规则，查看触发记录与送达结果。")}
        actions={
          <>
            <Button asChild variant="ghost">
              <Link to="/settings/org/channels">
                <BellRingIcon data-icon="inline-start" />
                {tr("通知渠道")}
                {noChannel ? (
                  <span className="badge badge-sm badge-soft badge-warning">{tr("未配置")}</span>
                ) : null}
              </Link>
            </Button>
            {canManage ? (
              <>
                <Button
                  ref={galleryHeader}
                  variant="secondary"
                  className="btn-primary border-primary/25"
                  disabled={!canEdit}
                  onClick={(event) => openTemplates(event.currentTarget)}
                >
                  <LayoutTemplateIcon data-icon="inline-start" />
                  {tr("告警模板")}
                </Button>
                <Button disabled={!canEdit} onClick={() => openEditor({ mode: "create" })}>
                  <PlusIcon data-icon="inline-start" />
                  {tr("新建规则")}
                </Button>
              </>
            ) : null}
          </>
        }
      />
      {alerts.data && rules.length ? (
        <AlertOverview
          overview={overview}
          onShowBreached={() => showRules("breached")}
          onShowTriggers={() => showHistory("all")}
          onShowFailures={() =>
            showHistory(
              notifications.some((item) => item.delivery === "partial") ? "all" : "failed",
            )
          }
          onShowAttention={() => showRules("attention")}
        />
      ) : null}
      <Tabs value={tab} onValueChange={changeTab} className="gap-[var(--page-gap)]">
        <ConsolePageTabs>
          <TabsList variant="line">
            <TabsTrigger value="rules">
              {tr("告警规则")}
              {alerts.data && !firstRun ? <TabsCount>{rules.length}</TabsCount> : null}
            </TabsTrigger>
            <TabsTrigger value="history">
              {tr("触发记录")}
              {alerts.data && !firstRun ? <TabsCount>{notifications.length}</TabsCount> : null}
            </TabsTrigger>
          </TabsList>
        </ConsolePageTabs>
        <ConsolePageContent className="flex flex-col gap-4">
          {mutationFailure ? (
            <AsyncError
              error={mutationFailure}
              title={tr("告警操作失败")}
              remediation={tr("操作结果尚未确认，请先重试读取规则，再决定是否重新操作。")}
              onRetry={() => {
                toggle.reset();
                remove.reset();
                void refresh();
              }}
            />
          ) : null}
          {notice ? (
            <p role="status" className="text-sm text-muted-foreground">
              {notice}
            </p>
          ) : null}
          {channels.error ? (
            <AsyncError
              error={channels.error}
              title={tr("通知渠道读取失败")}
              remediation={tr("仍可查看规则与触发记录；恢复渠道信息后可编辑规则。")}
              onRetry={() => void channels.refetch()}
            />
          ) : null}
          {alerts.error ? (
            <AsyncError
              error={alerts.error}
              title={tr("告警数据加载失败")}
              remediation={tr("无法确认当前规则和触发情况，请重试。")}
              onRetry={() => void alerts.refetch()}
            />
          ) : null}
          {alerts.isPending ? (
            <Skeleton className="h-64" />
          ) : alerts.data ? (
            <>
              <TabsContent value="rules">
                <RulesTable
                  rules={rules}
                  channels={channelList}
                  notifications={notifications}
                  filter={ruleFilter}
                  onFilterChange={setRuleFilter}
                  canManage={canManage}
                  canCreate={canEdit}
                  channelsAvailable={channels.isSuccess}
                  onInspect={(rule) => setInspectingId(rule.id)}
                  toggling={toggle.isPending}
                  onCreate={() => openEditor({ mode: "create" })}
                  onOpenTemplates={openTemplates}
                  onEdit={(rule) => openEditor({ mode: "edit", rule })}
                  onDuplicate={(rule) => openEditor({ mode: "duplicate", rule })}
                  onToggle={(rule) => toggle.mutate(rule)}
                  onDelete={requestDelete}
                />
              </TabsContent>
              <TabsContent value="history">
                <DeliveryLog
                  key={`${historyRuleId}-${historyDelivery}`}
                  initialRuleId={historyRuleId}
                  initialDelivery={historyDelivery}
                  notifications={notifications}
                  rules={rules}
                  onShowRules={() => changeTab("rules")}
                />
              </TabsContent>
            </>
          ) : null}
        </ConsolePageContent>
      </Tabs>

      {inspecting ? (
        <RuleDetails
          key={inspecting.id}
          rule={inspecting}
          channels={channelList}
          notifications={notifications}
          canManage={canManage}
          canEdit={canEdit}
          toggling={toggle.isPending}
          toggleFailed={Boolean(toggle.error && toggle.variables?.id === inspecting.id)}
          channelsAvailable={channels.isSuccess}
          onClose={() => {
            setInspectingId((current) => (current === inspecting.id ? null : current));
            setEditor((current) => (current?.over === "details" ? null : current));
          }}
          onEdit={() => openEditor({ mode: "edit", rule: inspecting }, "details")}
          onDuplicate={() => openEditor({ mode: "duplicate", rule: inspecting }, "details")}
          onToggle={() => toggle.mutate(inspecting)}
          onDelete={() => requestDelete(inspecting)}
          onHistory={() => {
            setHistoryRuleId(inspecting.id);
            setHistoryDelivery("all");
            setInspectingId(null);
            changeTab("history");
          }}
        >
          {editor?.over === "details" ? editorDrawer : null}
        </RuleDetails>
      ) : null}
      {gallery ? (
        <Suspense fallback={null}>
          <TemplateGallery
            key={gallery.id}
            projectId={project.id}
            rules={rules}
            channels={channelList}
            defaultEnvironment={defaultEnvironment}
            starterPack={gallery.starterPack}
            focusTarget={gallery.trigger}
            focusFallback={() => galleryHeader.current?.focus()}
            onClose={() => {
              setGallery((current) => (current?.id === gallery.id ? null : current));
              setEditor((current) => (current?.over === "gallery" ? null : current));
            }}
            onSelect={(template) => openEditor({ mode: "create", template }, "gallery")}
            onBatchSettled={(created) => {
              if (created.length) {
                queryClient.setQueryData<Awaited<ReturnType<typeof getAlerts>>>(
                  alertsKey,
                  (current) => {
                    if (!current) return current;
                    const seen = new Set(current.rules.map((rule) => rule.id));
                    return {
                      ...current,
                      rules: [...current.rules, ...created.filter((rule) => !seen.has(rule.id))],
                    };
                  },
                );
                changeTab("rules");
              }
              void refresh();
            }}
          >
            {editor?.over === "gallery" ? editorDrawer : null}
          </TemplateGallery>
        </Suspense>
      ) : null}
      {editor && !editor.over ? editorDrawer : null}

      <AlertDialog
        open={removing !== null}
        onOpenChange={(open) => !open && !remove.isPending && setRemoving(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {tr("删除规则「")}
              {removing?.name}
              {tr("」？")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {tr(
                "规则和它的评估、通知记录会一并删除，无法恢复。只想暂时不通知的话，可以关闭启用开关。",
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {remove.error ? (
            <p className="alert alert-soft alert-error" role="alert">
              {tr("未能确认规则已删除，请返回规则列表核对后重试。")}
            </p>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={remove.isPending}>{tr("取消")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={remove.isPending}
              onClick={(event) => {
                event.preventDefault();
                if (removing) remove.mutate(removing);
              }}
            >
              {tr("删除规则")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </ConsolePage>
  );
}
