import { tr } from "@/i18n";
import { Link, useRouterState } from "@tanstack/react-router";
import type { ReactNode } from "react";
import {
  ArrowLeft,
  BellRingIcon,
  Building2Icon,
  ClipboardListIcon,
  ChartColumnIcon,
  DatabaseIcon,
  FileArchiveIcon,
  HardDriveIcon,
  KeyRoundIcon,
  MailIcon,
  PlugZapIcon,
  ServerCogIcon,
  SlidersHorizontalIcon,
  UserRoundIcon,
  UsersRoundIcon,
} from "lucide-react";

import { getSymbolProfile, supportsDebugArtifacts } from "@/features/releases/symbolProfile";
import type { Project } from "@/lib/api/projects";
import { projectDataSettings } from "./projectDataSettings";

// App owns the scope data and passes it here so the hidden panel does not subscribe to a
// second copy of the same organization, project, and session queries.

const itemClassName = "settings-sidebar-nav__item";
const activeProps = { className: "is-active" };

export function SettingsNav({
  organizationName,
  project,
  showInstance,
  instanceOwner,
}: {
  organizationName?: string;
  project?: Project;
  showInstance: boolean;
  instanceOwner: boolean;
}) {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const systemSettings = pathname.startsWith("/settings/instance");
  const backLabel = systemSettings ? tr("返回控制台") : tr("返回设置");
  return (
    <div className="settings-sidebar-nav">
      <Link
        to={project ? "/projects/$projectId/overview" : "/projects"}
        params={project ? { projectId: project.id } : undefined}
        className="settings-sidebar-nav__back"
        aria-label={backLabel}
      >
        <ArrowLeft size={16} aria-hidden="true" />
        <span>{backLabel}</span>
      </Link>

      {!systemSettings ? (
        <>
          <Scope label={tr("账户")}>
            <NavItem to="/settings/account" icon={<UserRoundIcon />} exact>
              {tr("个人资料")}
            </NavItem>
            <NavItem to="/settings/account/access-tokens" icon={<KeyRoundIcon />}>
              {tr("访问令牌")}
            </NavItem>
          </Scope>

          <Scope label={tr("组织")} badge={organizationName}>
            <NavItem to="/settings/org/members" icon={<UsersRoundIcon />} exact>
              {tr("成员与权限")}
            </NavItem>
            <NavItem to="/settings/org/channels" icon={<BellRingIcon />}>
              {tr("通知渠道")}
            </NavItem>
          </Scope>

          {project ? (
            <Scope label={tr("项目")} badge={project.name}>
              <NavItem
                to="/settings/project/$projectId/general"
                params={{ projectId: project.id }}
                icon={<SlidersHorizontalIcon />}
                exact
              >
                {tr("常规")}
              </NavItem>
              <NavItem
                to="/projects/$projectId/onboarding"
                params={{ projectId: project.id }}
                icon={<PlugZapIcon />}
              >
                {tr("接入指引")}
              </NavItem>
              {supportsDebugArtifacts(project.sdkPlatform) && (
                <NavItem
                  to="/settings/project/$projectId/sourcemaps"
                  params={{ projectId: project.id }}
                  icon={<FileArchiveIcon />}
                >
                  {getSymbolProfile(project.sdkPlatform).navLabel}
                </NavItem>
              )}

              <NavItem
                to="/settings/project/$projectId/sampling"
                params={{ projectId: project.id }}
                icon={<DatabaseIcon />}
                active={projectDataSettings.some(
                  (item) =>
                    pathname.replace(/\/$/, "") === item.path.replace("$projectId", project.id),
                )}
              >
                {tr("数据管理")}
              </NavItem>
              <NavItem
                to="/settings/project/$projectId/usage"
                params={{ projectId: project.id }}
                icon={<ChartColumnIcon />}
              >
                {tr("项目用量")}
              </NavItem>
            </Scope>
          ) : null}
        </>
      ) : null}

      {/* Mirrors the condition the instance routes enforce: without an instance role the
          whole scope is absent rather than present and rejecting. */}
      {showInstance && systemSettings ? (
        <Scope label={tr("系统设置")} badge={instanceOwner ? "Owner" : "Admin"}>
          <NavItem to="/settings/instance" icon={<ServerCogIcon />} exact>
            {tr("实例概览")}
          </NavItem>
          <NavItem to="/settings/instance/retention" icon={<DatabaseIcon />}>
            {tr("数据生命周期")}
          </NavItem>
          <NavItem to="/settings/instance/object-storage" icon={<HardDriveIcon />}>
            {tr("对象存储")}
          </NavItem>
          <NavItem to="/settings/instance/email" icon={<MailIcon />}>
            {tr("邮件服务")}
          </NavItem>
          <NavItem to="/settings/instance/account-approvals" icon={<UsersRoundIcon />}>
            {tr("账号审批")}
          </NavItem>
          <NavItem to="/settings/instance/directory" icon={<Building2Icon />}>
            {tr("用户与组织")}
          </NavItem>
          {instanceOwner ? (
            <NavItem to="/settings/instance/authentication" icon={<ServerCogIcon />}>
              {tr("认证与访问")}
            </NavItem>
          ) : null}
          <NavItem to="/settings/instance/audit" icon={<ClipboardListIcon />}>
            {tr("维护与审计")}
          </NavItem>
        </Scope>
      ) : null}
    </div>
  );
}

function Scope({ label, badge, children }: { label: string; badge?: string; children: ReactNode }) {
  return (
    <section className="settings-sidebar-nav__scope">
      <div className="settings-sidebar-nav__scope-heading">
        <h2>{label}</h2>
        {badge ? <span title={badge}>{badge}</span> : null}
      </div>
      <nav className="settings-sidebar-nav__items" aria-label={tr("设置 · {0}", label)}>
        {children}
      </nav>
    </section>
  );
}

function NavItem({
  to,
  params,
  icon,
  exact = false,
  active,
  children,
}: {
  to: string;
  params?: { projectId: string };
  icon: ReactNode;
  exact?: boolean;
  active?: boolean;
  children: ReactNode;
}) {
  return (
    <Link
      // The route table is generated from literal paths, so `to` is widened here rather
      // than threading every settings path through this one component's type.
      to={to as never}
      params={params as never}
      activeOptions={exact ? { exact: true } : undefined}
      className={`${itemClassName}${active ? " is-active" : ""}`}
      aria-current={active ? "page" : undefined}
      activeProps={activeProps}
    >
      <span className="settings-sidebar-nav__icon" aria-hidden="true">
        {icon}
      </span>
      <span className="settings-sidebar-nav__label">{children}</span>
    </Link>
  );
}
