import { tr } from "@/i18n";
import { CaretUpDown } from "@phosphor-icons/react";
import { lazy, Suspense, type ReactElement, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import {
  Building2Icon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  PlusIcon,
  Rows3Icon,
  SearchIcon,
  UserPlusIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import {
  canManageMembers,
  canManageProjects,
  type Organization,
  type Project,
} from "@/lib/api/projects";
import { projectSwitchDestination } from "./projectSwitchDestination";
import { ProjectPlatformIcon, findProjectPlatform } from "./projectPlatforms";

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

function OrganizationIdentity({ organization }: { organization: Organization }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <strong className="min-w-0 truncate">{organization.name}</strong>
      <Badge variant="secondary" className="h-4 shrink-0 px-1 text-[10px] text-base-content/80">
        {organizationRoles[organization.role]}
      </Badge>
    </span>
  );
}

type SwitcherProject = Pick<Project, "id" | "name" | "sdkPlatform">;

function platformLabel(project: SwitcherProject) {
  return findProjectPlatform(project.sdkPlatform)?.label ?? tr("未知平台");
}

// Match whole platform names so "Studios" still gets its iOS label.
function nameIncludesPlatform(name: string, platform: string) {
  const words = (text: string) =>
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  const label = words(platform);
  return label.length > 0 && ` ${words(name)} `.includes(` ${label} `);
}

function ProjectOptions({
  projects,
  current,
  onSelect,
}: {
  projects: SwitcherProject[];
  current?: SwitcherProject;
  onSelect: (projectId: string) => void;
}) {
  const [search, setSearch] = useState("");
  const searchable = projects.length > 8;
  const query = searchable ? search.trim().toLowerCase() : "";
  const matches = query
    ? projects.filter(
        (item) =>
          item.name.toLowerCase().includes(query) ||
          platformLabel(item).toLowerCase().includes(query) ||
          item.sdkPlatform?.includes(query),
      )
    : projects;

  return (
    <>
      {searchable && (
        <Input
          className="input-sm"
          type="search"
          aria-label={tr("搜索项目或平台")}
          placeholder={tr("搜索项目或平台")}
          leading={<SearchIcon aria-hidden className="size-3.5 opacity-60" />}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      )}
      {query && matches.length === 0 && (
        <p role="status" className="px-2 py-3 text-base-content/70">
          {tr("没有匹配结果")}
        </p>
      )}
      {matches.map((item) => {
        const label = platformLabel(item);
        return (
          <Button
            key={item.id}
            className="project-hover-card__item"
            variant="ghost"
            size="sm"
            aria-current={item.id === current?.id ? "page" : undefined}
            title={item.name + " · " + label}
            onClick={() => onSelect(item.id)}
          >
            <ProjectPlatformIcon
              platform={item.sdkPlatform}
              className="size-4"
              aria-hidden="true"
            />
            <span>
              <strong>{item.name}</strong>
              {!nameIncludesPlatform(item.name, label) && <small>{label}</small>}
            </span>
            {item.id === current?.id ? <CheckIcon data-icon="inline-end" /> : null}
          </Button>
        );
      })}
    </>
  );
}

export function ProjectSwitcher({
  collapsedMark,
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
  collapsedMark?: ReactElement;
  organization?: Organization;
  organizations: Organization[];
  organizationsLoading: boolean;
  organizationsError: boolean;
  retryOrganizations: () => void;
  switchOrganization: (id: string) => void;
  openCreateOrganization: (trigger: HTMLButtonElement | null) => void;
  projects: SwitcherProject[];
  project?: SwitcherProject;
  projectsLoading: boolean;
  projectsError: boolean;
  retryProjects: () => void;
}) {
  const navigate = useNavigate();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const headingRef = useRef<HTMLButtonElement>(null);
  const openingDialog = useRef(false);
  const [inviting, setInviting] = useState(false);
  const [inviteLoaded, setInviteLoaded] = useState(false);
  const [open, setOpen] = useState(false);
  const [showOrganizations, setShowOrganizations] = useState(false);
  const organizationView = !organization || showOrganizations;
  const platform = project ? platformLabel(project) : undefined;
  const projectTitle = project ? `${project.name} · ${platform}` : undefined;
  const canInvite = organization && canManageMembers(organization.role);
  const canCreateProject =
    organization && !organization.system && canManageProjects(organization.role);
  const loading = organizationsLoading || projectsLoading;
  const trigger = (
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
        aria-description={[projectTitle, organization && organizationRoles[organization.role]]
          .filter(Boolean)
          .join(" · ")}
        title={collapsedMark ? undefined : (projectTitle ?? organization?.name)}
      >
        {collapsedMark ?? (
          <>
            <span className="brand__identity">
              {project ? (
                <>
                  <strong>{project.name}</strong>
                  <small className="flex items-center gap-1.5">
                    <ProjectPlatformIcon
                      platform={project.sdkPlatform}
                      className="size-3.5 fill-current"
                      aria-hidden="true"
                    />
                    {platform}
                  </small>
                </>
              ) : organization ? (
                <OrganizationIdentity organization={organization} />
              ) : (
                <strong>{loading ? tr("正在加载组织…") : tr("选择组织")}</strong>
              )}
            </span>
            <CaretUpDown className="brand__switcher-icon" aria-hidden="true" />
          </>
        )}
      </button>
    </PopoverTrigger>
  );

  return (
    <>
      <Popover
        open={open}
        onOpenChange={(next) => {
          if (next) setShowOrganizations(false);
          setOpen(next);
        }}
      >
        {collapsedMark ? (
          <Tooltip>
            <TooltipTrigger asChild>{trigger}</TooltipTrigger>
            {!open && (
              <TooltipContent side="right" sideOffset={8}>
                {project?.name ?? organization?.name ?? tr("切换组织和项目")}
              </TooltipContent>
            )}
          </Tooltip>
        ) : (
          trigger
        )}
        <PopoverContent
          className="project-hover-card max-h-[var(--radix-popover-content-available-height)] max-w-[calc(100vw-1rem)] overflow-y-auto"
          side="bottom"
          align="start"
          sideOffset={8}
          aria-label={tr("切换组织和项目")}
          onEscapeKeyDown={(event) => {
            if (organization && showOrganizations) {
              event.preventDefault();
              headingRef.current?.focus();
              setShowOrganizations(false);
            }
          }}
          onCloseAutoFocus={(event) => {
            if (!openingDialog.current) return;
            openingDialog.current = false;
            event.preventDefault();
          }}
        >
          {organization ? (
            <Button
              variant="ghost"
              ref={headingRef}
              className="project-hover-card__heading"
              aria-label={
                organizationView
                  ? tr("返回项目列表")
                  : tr("切换组织，当前组织 {0}", organization.name)
              }
              aria-description={organizationView ? undefined : organizationRoles[organization.role]}
              onClick={() => setShowOrganizations(!organizationView)}
            >
              {organizationView ? (
                <>
                  <ChevronLeftIcon />
                  {tr("切换组织")}
                </>
              ) : (
                <>
                  <OrganizationIdentity organization={organization} />
                  <ChevronRightIcon className="ml-auto opacity-65" />
                </>
              )}
            </Button>
          ) : (
            <strong className="px-2 py-2">{tr("选择组织")}</strong>
          )}
          <Separator />
          {organizationView ? (
            <>
              <div className="project-hover-card__list" role="group" aria-label={tr("切换组织")}>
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
              </div>
              <Separator />
              <div className="project-hover-card__footer">
                <Button
                  className="project-hover-card__item"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    openingDialog.current = true;
                    setOpen(false);
                    openCreateOrganization(triggerRef.current);
                  }}
                >
                  <PlusIcon data-icon="inline-start" />
                  {tr("创建组织")}
                </Button>
                {canInvite ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      openingDialog.current = true;
                      setOpen(false);
                      setInviteLoaded(true);
                      setInviting(true);
                    }}
                  >
                    <UserPlusIcon data-icon="inline-start" />
                    {tr("邀请成员")}
                  </Button>
                ) : null}
              </div>
            </>
          ) : (
            <>
              <nav className="project-hover-card__list" aria-label={tr("切换项目")}>
                {projectsLoading && (
                  <p role="status" className="px-2">
                    {tr("正在加载项目…")}
                  </p>
                )}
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
                <ProjectOptions
                  key={organization.id}
                  projects={projects}
                  current={project}
                  onSelect={(id) => {
                    setOpen(false);
                    void navigate(
                      projectSwitchDestination(
                        id,
                        window.location.pathname,
                        window.location.search,
                      ),
                    );
                  }}
                />
              </nav>
              <Separator />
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
              </div>
            </>
          )}
        </PopoverContent>
      </Popover>
      {organization && canInvite && inviteLoaded ? (
        <Suspense fallback={null}>
          <InviteDialog
            organization={organization}
            open={inviting}
            onOpenChange={setInviting}
            restoreFocus={() => triggerRef.current?.focus()}
          />
        </Suspense>
      ) : null}
    </>
  );
}
