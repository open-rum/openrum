import { tr } from "@/i18n/admin";
import { formatLocale } from "@/i18n";
import { useEffect, useState, type ReactNode } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ChevronLeftIcon, ChevronRightIcon, SearchIcon } from "lucide-react";
import { ConsolePageContent, ConsolePageTabs } from "@/components/layout/ConsolePage";
import { AsyncError, AsyncLoading } from "@/components/ui/AsyncState";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsCount, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  directoryOrganizationsQueryOptions,
  directoryUsersQueryOptions,
  type DirectoryOrganization,
  type DirectoryProject,
} from "@/lib/api/admin";
import { AdminPageLayout } from "./AdminPageLayout";
import {
  instanceRoleBadge,
  ORGANIZATIONS_PAGE_SIZE,
  pageRange,
  projectStateBadge,
  userStateBadge,
  USERS_PAGE_SIZE,
} from "./directoryPresentation";

const dateFormat = new Intl.DateTimeFormat(formatLocale, {
  dateStyle: "medium",
  timeStyle: "short",
});

type DirectoryTab = "users" | "organizations";

export function DirectoryPage() {
  const [tab, setTab] = useState<DirectoryTab>("users");
  const [userTotal, setUserTotal] = useState<number>();
  const [organizationTotal, setOrganizationTotal] = useState<number>();
  return (
    <AdminPageLayout
      title={tr("用户与组织")}
      description={tr(
        "可查看实例内的全部用户、组织及其项目。本页仅供查看，成员与项目的变更请在对应组织中进行。",
      )}
    >
      <Tabs
        value={tab}
        onValueChange={(value) => setTab(value as DirectoryTab)}
        className="gap-[var(--page-gap)]"
      >
        <ConsolePageTabs>
          <TabsList variant="line">
            <TabsTrigger value="users">
              {tr("所有用户")}
              {userTotal !== undefined ? <TabsCount>{userTotal}</TabsCount> : null}
            </TabsTrigger>
            <TabsTrigger value="organizations">
              {tr("组织与项目")}
              {organizationTotal !== undefined ? <TabsCount>{organizationTotal}</TabsCount> : null}
            </TabsTrigger>
          </TabsList>
        </ConsolePageTabs>
        <ConsolePageContent>
          {/* Both panels stay mounted so each keeps its search and page across tab switches. */}
          <TabsContent value="users" forceMount className="data-[state=inactive]:hidden">
            <UsersPanel onTotal={setUserTotal} />
          </TabsContent>
          <TabsContent value="organizations" forceMount className="data-[state=inactive]:hidden">
            <OrganizationsPanel onTotal={setOrganizationTotal} />
          </TabsContent>
        </ConsolePageContent>
      </Tabs>
    </AdminPageLayout>
  );
}

function useDebouncedValue<T>(value: T, delay: number) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

/** A search box whose debounced value resets the page to the first one. */
function useDirectorySearch() {
  const [input, setInput] = useState("");
  const search = useDebouncedValue(input.trim(), 300);
  // The page belongs to the search it was chosen for, so a new search starts on the first page.
  const [paging, setPaging] = useState({ search, offset: 0 });
  const offset = paging.search === search ? paging.offset : 0;
  const setOffset = (next: number) => setPaging({ search, offset: next });
  return { input, setInput, search, offset, setOffset };
}

function UsersPanel({ onTotal }: { onTotal: (total: number) => void }) {
  const { input, setInput, search, offset, setOffset } = useDirectorySearch();
  const users = useQuery({
    ...directoryUsersQueryOptions({ search, limit: USERS_PAGE_SIZE, offset }),
    placeholderData: keepPreviousData,
  });
  const total = users.data?.total;
  useEffect(() => {
    if (total !== undefined && !search) onTotal(total);
  }, [total, search, onTotal]);
  const items = users.data?.items ?? [];
  return (
    <div className="flex flex-col gap-4">
      <SearchField
        value={input}
        onChange={setInput}
        label={tr("搜索用户")}
        placeholder={tr("按姓名或邮箱搜索")}
      />
      <section className="card card-border bg-base-100">
        <div className="card-body gap-4">
          {users.error ? (
            <AsyncError
              error={users.error}
              title={tr("无法加载用户")}
              remediation={tr("请检查实例管理员权限和服务状态后重试。")}
              onRetry={() => void users.refetch()}
            />
          ) : users.isPending ? (
            <AsyncLoading />
          ) : items.length === 0 ? (
            <p className="py-6 text-center text-base-content/70">
              {search ? tr("没有符合条件的用户。") : tr("暂无用户。")}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col">{tr("用户")}</th>
                    <th scope="col">{tr("实例角色")}</th>
                    <th scope="col">{tr("状态")}</th>
                    <th scope="col" className="text-right">
                      {tr("所属组织")}
                    </th>
                    <th scope="col">{tr("创建时间")}</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((user) => {
                    const role = instanceRoleBadge(user.instanceRole);
                    const state = userStateBadge(user);
                    return (
                      <tr key={user.id}>
                        <td>
                          <div className="font-medium">{user.name}</div>
                          {user.name !== user.email ? (
                            <div className="text-base-content/70">{user.email}</div>
                          ) : null}
                        </td>
                        <td>
                          {role ? (
                            <Badge variant={role.variant}>{role.label}</Badge>
                          ) : (
                            <span className="text-base-content/70">{tr("普通用户")}</span>
                          )}
                        </td>
                        <td>
                          <Badge variant={state.variant}>{state.label}</Badge>
                        </td>
                        <td className="text-right tabular-nums">{user.organizationCount}</td>
                        <td className="whitespace-nowrap">
                          {dateFormat.format(new Date(user.createdAt))}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {users.data ? (
            <Pagination
              offset={offset}
              rows={items.length}
              total={users.data.total}
              pageSize={USERS_PAGE_SIZE}
              onOffset={setOffset}
            />
          ) : null}
        </div>
      </section>
    </div>
  );
}

function OrganizationsPanel({ onTotal }: { onTotal: (total: number) => void }) {
  const { input, setInput, search, offset, setOffset } = useDirectorySearch();
  const organizations = useQuery({
    ...directoryOrganizationsQueryOptions({ search, limit: ORGANIZATIONS_PAGE_SIZE, offset }),
    placeholderData: keepPreviousData,
  });
  const total = organizations.data?.total;
  useEffect(() => {
    if (total !== undefined && !search) onTotal(total);
  }, [total, search, onTotal]);
  const items = organizations.data?.items ?? [];
  return (
    <div className="flex flex-col gap-4">
      <SearchField
        value={input}
        onChange={setInput}
        label={tr("搜索组织或项目")}
        placeholder={tr("按组织或项目的名称、Slug 搜索")}
      />
      {organizations.error ? (
        <AsyncError
          error={organizations.error}
          title={tr("无法加载组织")}
          remediation={tr("请检查实例管理员权限和服务状态后重试。")}
          onRetry={() => void organizations.refetch()}
        />
      ) : organizations.isPending ? (
        <AsyncLoading />
      ) : items.length === 0 ? (
        <p className="py-6 text-center text-base-content/70">
          {search ? tr("没有符合条件的组织或项目。") : tr("暂无组织。")}
        </p>
      ) : (
        items.map((organization) => (
          <OrganizationCard key={organization.id} organization={organization} />
        ))
      )}
      {organizations.data ? (
        <Pagination
          offset={offset}
          rows={items.length}
          total={organizations.data.total}
          pageSize={ORGANIZATIONS_PAGE_SIZE}
          onOffset={setOffset}
        />
      ) : null}
    </div>
  );
}

function OrganizationCard({ organization }: { organization: DirectoryOrganization }) {
  return (
    <section
      className="card card-border bg-base-100"
      aria-labelledby={`directory-organization-${organization.id}`}
    >
      <div className="card-body gap-4">
        <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 id={`directory-organization-${organization.id}`} className="card-title text-base">
                {organization.name}
              </h2>
              {organization.isDefault ? <Badge variant="brand">{tr("默认组织")}</Badge> : null}
            </div>
            <div className="font-mono text-xs text-base-content/70">{organization.slug}</div>
          </div>
          <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
            <Fact label={tr("成员")}>{organization.memberCount}</Fact>
            <Fact label={tr("项目")}>{organization.projectCount}</Fact>
            <Fact label={tr("创建时间")}>
              {dateFormat.format(new Date(organization.createdAt))}
            </Fact>
          </dl>
        </header>
        {organization.projects.length === 0 ? (
          <p className="text-sm text-base-content/70">{tr("该组织暂无项目。")}</p>
        ) : (
          <div className="overflow-x-auto rounded-box border border-base-300">
            <table className="table min-w-[36rem] table-fixed">
              <thead>
                <tr>
                  <th scope="col" className="w-2/5">
                    {tr("项目")}
                  </th>
                  <th scope="col" className="w-1/5">
                    Slug
                  </th>
                  <th scope="col" className="w-1/6">
                    {tr("状态")}
                  </th>
                  <th scope="col">{tr("创建时间")}</th>
                </tr>
              </thead>
              <tbody>
                {organization.projects.map((project) => (
                  <ProjectRow key={project.id} project={project} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}

function ProjectRow({ project }: { project: DirectoryProject }) {
  const state = projectStateBadge(project.status);
  return (
    <tr>
      <td>
        <div className="font-medium">{project.name}</div>
        {project.description ? (
          <div className="line-clamp-1 text-base-content/70">{project.description}</div>
        ) : null}
      </td>
      <td className="truncate font-mono text-xs">{project.slug}</td>
      <td>
        <Badge variant={state.variant}>{state.label}</Badge>
      </td>
      <td className="whitespace-nowrap">{dateFormat.format(new Date(project.createdAt))}</td>
    </tr>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline gap-1.5">
      <dt className="text-base-content/70">{label}</dt>
      <dd className="font-medium tabular-nums">{children}</dd>
    </div>
  );
}

function SearchField({
  value,
  onChange,
  label,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
  placeholder: string;
}) {
  return (
    <label className="input w-full max-w-md">
      <SearchIcon className="size-4 opacity-70" aria-hidden="true" />
      <input
        type="search"
        className="grow"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        aria-label={label}
      />
    </label>
  );
}

function Pagination({
  offset,
  rows,
  total,
  pageSize,
  onOffset,
}: {
  offset: number;
  rows: number;
  total: number;
  pageSize: number;
  onOffset: (offset: number) => void;
}) {
  if (total <= pageSize && offset === 0) return null;
  return (
    <footer className="flex flex-wrap items-center justify-between gap-3 text-sm">
      <span className="text-base-content/70">{pageRange(offset, rows, total)}</span>
      <div className="flex gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={offset === 0}
          onClick={() => onOffset(Math.max(0, offset - pageSize))}
        >
          <ChevronLeftIcon data-icon="inline-start" />
          {tr("上一页")}
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={offset + rows >= total}
          onClick={() => onOffset(offset + pageSize)}
        >
          {tr("下一页")}
          <ChevronRightIcon data-icon="inline-end" />
        </Button>
      </div>
    </footer>
  );
}
