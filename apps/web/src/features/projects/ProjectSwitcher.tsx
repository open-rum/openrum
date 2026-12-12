import { tr } from "@/i18n";
import { CaretUpDown } from "@phosphor-icons/react";
import { lazy, Suspense, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { Building2Icon, CheckIcon, PlusIcon, Rows3Icon, UserPlusIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import {
  canManageMembers,
  canManageProjects,
  type Organization,
  type Project,
} from "@/lib/api/projects";
import { projectSwitchDestination } from "./projectSwitchDestination";
import { ProjectPlatformIcon, getProjectPlatform } from "./projectPlatforms";

const InviteDialog = lazy(() =>
  import("@/features/invitations/InviteDialog").then((module) => ({
    default: module.InviteDialog,
  })),
);

const organizationRoles: Record<Organization["role"], string> = {
  owner: tr("所有者"),
  admin: tr("管理员"),
  member: tr("普通成员"),
  viewer: tr("查看者"),
};

function OrganizationIdentity({
  organization,
  secondary = false,
}: {
  organization: Organization;
  secondary?: boolean;
}) {
  const Name = secondary ? "small" : "strong";
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <Name className="min-w-0 truncate">{organization.name}</Name>
      <Badge variant="secondary" className="h-4 shrink-0 px-1 text-[10px]">
        {organizationRoles[organization.role]}
      </Badge>
    </span>
  );
}

export function ProjectSwitcher({
  organization,
  organizations,
  organizationsLoading,
  organizationsError,
  retryOrganizations,
  switchOrganization,
  openCreateOrganization,
  projects,
  project,
  projectsLoading,
  projectsError,
  retryProjects,
}: {
  organization?: Organization;
  organizations: Organization[];
  organizationsLoading: boolean;
  organizationsError: boolean;
  retryOrganizations: () => void;
  switchOrganization: (id: string) => void;
  openCreateOrganization: (trigger: HTMLButtonElement | null) => void;
  projects: Project[];
  project?: Project;
  projectsLoading: boolean;
  projectsError: boolean;
  retryProjects: () => void;
}) {
  const navigate = useNavigate();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const openingCreateDialog = useRef(false);
  const [inviting, setInviting] = useState(false);
  const [inviteLoaded, setInviteLoaded] = useState(false);
  const [open, setOpen] = useState(false);
  const canInvite = organization && canManageMembers(organization.role);
  const canCreateProject =
    organization && !organization.system && canManageProjects(organization.role);
  const loading = organizationsLoading || projectsLoading;

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            ref={triggerRef}
            type="button"
            data-organization-switcher
            className="brand sidebar__workspace-switcher btn btn-ghost justify-start text-left"
            aria-label={
              organization
                ? tr("切换组织和项目，当前组织 {0}", organization.name)
                : tr("切换组织和项目")
            }
            aria-description={organization ? organizationRoles[organization.role] : undefined}
            title={organization?.name}
          >
            <span className="brand__identity">
              {project ? <strong>{project.name}</strong> : null}
              {organization ? (
                <OrganizationIdentity organization={organization} secondary={Boolean(project)} />
              ) : !project ? (
                <strong>{loading ? tr("正在加载组织…") : tr("选择组织")}</strong>
              ) : null}
            </span>
            <CaretUpDown className="brand__switcher-icon" aria-hidden="true" />
          </button>
        </PopoverTrigger>
        <PopoverContent
          className="project-hover-card max-h-[var(--radix-popover-content-available-height)] max-w-[calc(100vw-1rem)] overflow-y-auto"
          side="bottom"
          align="start"
          sideOffset={8}
          aria-label={tr("切换组织和项目")}
          onCloseAutoFocus={(event) => {
            if (!openingCreateDialog.current) return;
            openingCreateDialog.current = false;
            event.preventDefault();
          }}
        >
          <div className="project-hover-card__heading">
            <span>
              <small>{tr("当前组织")}</small>
              {organization ? (
                <OrganizationIdentity organization={organization} />
              ) : (
                <strong>{loading ? tr("正在加载…") : tr("未选择组织")}</strong>
              )}
            </span>
            {organization && !projectsError ? (
              <small role={projectsLoading ? "status" : undefined}>
                {projectsLoading ? tr("正在加载项目…") : tr("{0} 个项目", projects.length)}
              </small>
            ) : null}
          </div>
          <Separator />
          <div className="project-hover-card__list" role="group" aria-label={tr("切换组织")}>
            <p className="px-2 text-xs text-base-content/70">{tr("切换组织")}</p>
            {organizationsLoading ? (
              <p className="px-2" role="status">
                {tr("正在加载组织…")}
              </p>
            ) : null}
            {organizationsError ? (
              <div className="flex items-center justify-between gap-2 px-2">
                <p className="text-error" role="alert">
                  {tr("组织加载失败。")}
                </p>
                <Button size="sm" variant="ghost" onClick={retryOrganizations}>
                  {tr("重试")}
                </Button>
              </div>
            ) : null}
            {organizations.map((item) => (
              <Button
                key={item.id}
                className="project-hover-card__item"
                variant="ghost"
                size="sm"
                aria-current={item.id === organization?.id ? "true" : undefined}
                title={item.name}
                onClick={() => {
                  setOpen(false);
                  if (item.id !== organization?.id) switchOrganization(item.id);
                }}
              >
                <Building2Icon data-icon="inline-start" />
                <span>
                  <OrganizationIdentity organization={item} />
                  {item.system ? <small>{tr("系统组织")}</small> : null}
                </span>
                {item.id === organization?.id ? <CheckIcon data-icon="inline-end" /> : null}
              </Button>
            ))}
            <Button
              className="project-hover-card__item"
              variant="ghost"
              size="sm"
              onClick={() => {
                openingCreateDialog.current = true;
                setOpen(false);
                openCreateOrganization(triggerRef.current);
              }}
            >
              <PlusIcon data-icon="inline-start" />
              {tr("创建组织")}
            </Button>
          </div>
          <Separator />
          {organization ? (
            <>
              <nav className="project-hover-card__list" aria-label={tr("切换项目")}>
                {projectsError ? (
                  <div className="flex items-center justify-between gap-2 px-2">
                    <p className="text-error" role="alert">
                      {tr("项目加载失败。")}
                    </p>
                    <Button size="sm" variant="ghost" onClick={retryProjects}>
                      {tr("重试")}
                    </Button>
                  </div>
                ) : null}
                {!loading && !projectsError && projects.length === 0 ? (
                  <p className="px-2 text-base-content/70">{tr("此组织暂无项目。")}</p>
                ) : null}
                {projects.map((item) => (
                  <Button
                    key={item.id}
                    className="project-hover-card__item"
                    variant="ghost"
                    size="sm"
                    aria-current={item.id === project?.id ? "page" : undefined}
                    title={item.name}
                    onClick={() => {
                      setOpen(false);
                      void navigate(
                        projectSwitchDestination(
                          item.id,
                          window.location.pathname,
                          window.location.search,
                        ),
                      );
                    }}
                  >
                    <ProjectPlatformIcon platform={item.sdkPlatform} data-icon="inline-start" />
                    <span>
                      <strong>{item.name}</strong>
                      <small>{getProjectPlatform(item.sdkPlatform).label}</small>
                    </span>
                    {item.id === project?.id ? <CheckIcon data-icon="inline-end" /> : null}
                  </Button>
                ))}
              </nav>
              <Separator />
            </>
          ) : null}
          <div className="project-hover-card__footer">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setOpen(false);
                void navigate({ to: "/projects" });
              }}
            >
              <Rows3Icon data-icon="inline-start" />
              {tr("所有项目")}
            </Button>
            {canCreateProject ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setOpen(false);
                  void navigate({ to: "/projects/new" });
                }}
              >
                <PlusIcon data-icon="inline-start" />
                {tr("创建项目")}
              </Button>
            ) : null}
            {canInvite ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setInviteLoaded(true);
                  setInviting(true);
                }}
              >
                <UserPlusIcon data-icon="inline-start" />
                {tr("邀请成员")}
              </Button>
            ) : null}
          </div>
        </PopoverContent>
      </Popover>
      {organization && canInvite && inviteLoaded ? (
        <Suspense fallback={null}>
          <InviteDialog organization={organization} open={inviting} onOpenChange={setInviting} />
        </Suspense>
      ) : null}
    </>
  );
}
