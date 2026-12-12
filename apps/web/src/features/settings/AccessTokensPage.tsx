import { tr } from "@/i18n/settings";
import { formatLocale } from "@/i18n";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckIcon, CopyIcon, PlusIcon, TriangleAlertIcon, XIcon } from "lucide-react";
import { toast } from "sonner";
import { ConsolePage, ConsolePageHeader } from "@/components/layout/ConsolePage";
import { AsyncError } from "@/components/ui/AsyncState";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { HoldButton } from "@/components/ui/hold-button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  accessTokenState,
  createAccessToken,
  listAccessTokens,
  revokeAccessToken,
  type AccessToken,
  type AccessTokenScope,
} from "@/lib/api/accessTokens";
import { listOrganizations, listProjects } from "@/lib/api/projects";
import { claudeCodeMCPCommand } from "@/features/integrations/integrations";
import { useCurrentOrganization } from "@/lib/projects/currentOrganization";
import { writeClipboardText } from "@/lib/clipboard";

const queryKey = ["access-tokens"];

const scopeLabels: Record<AccessTokenScope, string> = {
  read: tr("只读"),
  "issues:write": tr("Issue 处理"),
  "project:write": tr("项目管理"),
  "alerts:write": tr("告警管理"),
};

const expiryOptions = [
  { value: "30", label: tr("30 天") },
  { value: "90", label: tr("90 天") },
  { value: "365", label: tr("1 年") },
  { value: "never", label: tr("永不过期") },
];

function formatDate(value: string) {
  return new Intl.DateTimeFormat(formatLocale, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

/**
 * The signed-in person's personal access tokens. A token acts as its owner within one
 * organization, bounded by its scopes and optional project list; the secret is shown once.
 */
export function AccessTokensPage() {
  const client = useQueryClient();
  const tokens = useQuery({ queryKey, queryFn: ({ signal }) => listAccessTokens(signal) });
  const [dialogOpen, setDialogOpen] = useState(false);
  const revoke = useMutation({
    mutationFn: (token: AccessToken) => revokeAccessToken(token.id),
    onSuccess: (_, token) => {
      toast.success(tr("已吊销访问令牌「{0}」", token.name));
      void client.invalidateQueries({ queryKey });
    },
  });
  const list = tokens.data?.tokens ?? [];

  return (
    <ConsolePage width="wide">
      <ConsolePageHeader
        title={tr("访问令牌")}
        description={tr(
          "个人访问令牌供 AI 编程工具等通过 MCP 以您的身份读取 OpenRUM 数据。令牌权限不会超过您在组织中的角色。",
        )}
        actions={
          <Button type="button" onClick={() => setDialogOpen(true)}>
            <PlusIcon />
            {tr("新建令牌")}
          </Button>
        }
      />
      <section className="card card-border bg-base-100" aria-label={tr("访问令牌列表")}>
        <div className="card-body">
          {tokens.isLoading ? (
            <p className="text-sm text-base-content/70">{tr("正在加载访问令牌…")}</p>
          ) : tokens.error ? (
            <AsyncError
              error={tokens.error}
              title={tr("无法加载访问令牌")}
              remediation={tr("请稍后重试。")}
              onRetry={() => void tokens.refetch()}
            />
          ) : list.length === 0 ? (
            <p className="text-sm text-base-content/70">{tr("尚无访问令牌。")}</p>
          ) : (
            <div className="overflow-x-auto">
              <Table aria-label={tr("访问令牌")}>
                <TableHeader>
                  <TableRow>
                    <TableHead>{tr("名称")}</TableHead>
                    <TableHead>{tr("前缀")}</TableHead>
                    <TableHead>{tr("组织与项目")}</TableHead>
                    <TableHead>{tr("权限")}</TableHead>
                    <TableHead>{tr("最近使用")}</TableHead>
                    <TableHead>{tr("过期时间")}</TableHead>
                    <TableHead>{tr("状态")}</TableHead>
                    <TableHead className="text-right">{tr("操作")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {list.map((token) => (
                    <AccessTokenRow
                      key={token.id}
                      token={token}
                      revoking={revoke.isPending}
                      onRevoke={() => revoke.mutate(token)}
                    />
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          {revoke.error ? (
            <p className="text-sm text-error" role="alert">
              {tr("吊销失败：")}
              {revoke.error.message}
            </p>
          ) : null}
        </div>
      </section>
      <CreateAccessTokenDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onCreated={() => void client.invalidateQueries({ queryKey })}
      />
    </ConsolePage>
  );
}

function AccessTokenRow({
  token,
  revoking,
  onRevoke,
}: {
  token: AccessToken;
  revoking: boolean;
  onRevoke: () => void;
}) {
  const state = accessTokenState(token);
  return (
    <TableRow>
      <TableCell className="font-medium">{token.name}</TableCell>
      <TableCell>
        <code className="text-xs">{token.tokenPrefix}…</code>
      </TableCell>
      <TableCell>
        <div>{token.organizationName}</div>
        <div className="text-xs text-base-content/70">
          {token.projectIds ? tr("{0} 个项目", token.projectIds.length) : tr("全部项目")}
        </div>
      </TableCell>
      <TableCell>
        <div className="flex flex-wrap gap-1">
          {token.scopes.map((scope) => (
            <Badge key={scope} variant="outline">
              {scopeLabels[scope]}
            </Badge>
          ))}
        </div>
      </TableCell>
      <TableCell className="text-base-content/70">
        {token.lastUsedAt ? formatDate(token.lastUsedAt) : tr("尚未使用")}
      </TableCell>
      <TableCell className="text-base-content/70">
        {token.expiresAt ? formatDate(token.expiresAt) : tr("永不过期")}
      </TableCell>
      <TableCell>
        {state === "revoked" ? (
          <Badge variant="secondary">{tr("已吊销")}</Badge>
        ) : state === "expired" ? (
          <Badge variant="warning">{tr("已过期")}</Badge>
        ) : (
          <Badge variant="success">{tr("有效")}</Badge>
        )}
      </TableCell>
      <TableCell className="text-right">
        {state === "revoked" ? null : (
          <HoldButton
            size="sm"
            doneLabel={tr("已吊销")}
            disabled={revoking}
            aria-label={tr("长按吊销访问令牌 {0}", token.name)}
            onHold={onRevoke}
          >
            {tr("长按吊销")}
          </HoldButton>
        )}
      </TableCell>
    </TableRow>
  );
}

function CreateAccessTokenDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: () => void;
}) {
  const [name, setName] = useState("");
  const [organizationId, setOrganizationId] = useState("");
  const [allProjects, setAllProjects] = useState(true);
  const [projectIds, setProjectIds] = useState<string[]>([]);
  const [expiry, setExpiry] = useState("90");
  const [copied, setCopied] = useState(false);
  const organizationsQuery = useQuery({
    queryKey: ["organizations"],
    queryFn: listOrganizations,
    enabled: open,
  });
  const organizations = useMemo(
    () => organizationsQuery.data?.organizations ?? [],
    [organizationsQuery.data],
  );
  const current = useCurrentOrganization();
  const activeOrganizationId =
    organizationId || (current ? current.organization?.id : organizations[0]?.id) || "";
  const projectsQuery = useQuery({
    queryKey: ["projects", activeOrganizationId],
    queryFn: () => listProjects(activeOrganizationId),
    enabled: open && Boolean(activeOrganizationId) && !allProjects,
  });
  const projects = projectsQuery.data?.projects ?? [];
  const create = useMutation({
    mutationFn: createAccessToken,
    onSuccess: (result) => {
      toast.success(tr("已创建访问令牌「{0}」", result.token.name));
      onCreated();
    },
  });
  const secret = create.data?.secret;
  const canSubmit =
    name.trim().length > 0 &&
    Boolean(activeOrganizationId) &&
    (allProjects || projectIds.length > 0) &&
    !create.isPending;

  function close(next: boolean) {
    onOpenChange(next);
    if (!next) {
      // Forget the secret as soon as the dialog closes; it is never shown again.
      setName("");
      setOrganizationId("");
      setAllProjects(true);
      setProjectIds([]);
      setExpiry("90");
      setCopied(false);
      create.reset();
    }
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent>
        {secret ? (
          <>
            <DialogHeader>
              <DialogTitle>{tr("保存访问令牌")}</DialogTitle>
              <DialogDescription>
                {tr("请将令牌保存在 MCP 客户端的配置或密钥管理工具中。")}
              </DialogDescription>
            </DialogHeader>
            <Alert variant="warning">
              <TriangleAlertIcon />
              <AlertTitle>{tr("明文仅显示一次")}</AlertTitle>
              <AlertDescription>
                {tr("关闭后无法再次查看；如遗失，请吊销后重新创建。")}
              </AlertDescription>
            </Alert>
            <code
              className="block overflow-x-auto rounded-box border border-base-300 bg-base-200 px-3 py-2 font-mono text-sm whitespace-nowrap"
              aria-label={tr("访问令牌明文")}
            >
              {secret}
            </code>
            <div className="grid gap-2">
              <p className="text-sm text-base-content/70">
                {tr("Claude Code 接入示例（其他 MCP 客户端使用相同的地址和请求头）：")}
              </p>
              <pre
                className="overflow-x-auto rounded-box border border-base-300 bg-base-200 px-3 py-2 font-mono text-xs"
                aria-label={tr("MCP 接入示例")}
              >
                {claudeCodeMCPCommand(window.location.origin, secret)}
              </pre>
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  void writeClipboardText(secret).then(
                    () => setCopied(true),
                    () => toast.error(tr("复制失败，请手动选择令牌")),
                  );
                }}
              >
                {copied ? <CheckIcon /> : <CopyIcon />}
                {copied ? tr("已复制") : tr("复制令牌")}
              </Button>
              <Button type="button" onClick={() => close(false)}>
                {tr("我已保存")}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (!canSubmit) return;
              create.mutate({
                name: name.trim(),
                organizationId: activeOrganizationId,
                scopes: ["read"],
                projectIds: allProjects ? null : projectIds,
                expiresInDays: expiry === "never" ? null : Number(expiry),
              });
            }}
          >
            <DialogHeader>
              <DialogTitle>{tr("新建访问令牌")}</DialogTitle>
              <DialogDescription>
                {tr("令牌以您的身份访问所选组织，权限为只读，且不会超过您在该组织中的角色。")}
              </DialogDescription>
            </DialogHeader>
            <fieldset className="fieldset">
              <legend className="fieldset-legend">{tr("名称")}</legend>
              <Input
                autoFocus
                aria-label={tr("名称")}
                value={name}
                maxLength={120}
                placeholder={tr("例如：Cursor · 工作电脑")}
                onChange={(event) => setName(event.target.value)}
              />
            </fieldset>
            <fieldset className="fieldset">
              <legend className="fieldset-legend">{tr("组织")}</legend>
              <Select
                value={activeOrganizationId}
                onValueChange={(value) => {
                  setOrganizationId(value);
                  setProjectIds([]);
                }}
              >
                <SelectTrigger className="w-full" aria-label={tr("组织")}>
                  <SelectValue placeholder={tr("选择组织")} />
                </SelectTrigger>
                <SelectContent>
                  {organizations.map((organization) => (
                    <SelectItem key={organization.id} value={organization.id}>
                      {organization.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </fieldset>
            <fieldset className="fieldset">
              <legend className="fieldset-legend">{tr("项目范围")}</legend>
              <label className="label">
                <input
                  type="radio"
                  className="radio radio-sm"
                  name="access-token-projects"
                  checked={allProjects}
                  onChange={() => setAllProjects(true)}
                />
                {tr("组织内全部项目（包括以后新建的项目）")}
              </label>
              <label className="label">
                <input
                  type="radio"
                  className="radio radio-sm"
                  name="access-token-projects"
                  checked={!allProjects}
                  onChange={() => setAllProjects(false)}
                />
                {tr("指定项目")}
              </label>
              {allProjects ? null : projectsQuery.isLoading ? (
                <p className="label">{tr("正在加载项目…")}</p>
              ) : projects.length === 0 ? (
                <p className="label">{tr("该组织暂无项目。")}</p>
              ) : (
                <div className="grid max-h-48 gap-2 overflow-y-auto rounded-box border border-base-300 p-3">
                  {projects.map((project) => (
                    <label key={project.id} className="flex items-center gap-2 text-sm">
                      <Checkbox
                        checked={projectIds.includes(project.id)}
                        onCheckedChange={(checked) =>
                          setProjectIds((current) =>
                            checked === true
                              ? [...current, project.id]
                              : current.filter((id) => id !== project.id),
                          )
                        }
                      />
                      {project.name}
                    </label>
                  ))}
                </div>
              )}
            </fieldset>
            <fieldset className="fieldset">
              <legend className="fieldset-legend">{tr("有效期")}</legend>
              <Select value={expiry} onValueChange={setExpiry}>
                <SelectTrigger className="w-full" aria-label={tr("有效期")}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {expiryOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </fieldset>
            {create.error ? (
              <p className="text-sm text-error" role="alert">
                {tr("创建失败：")}
                {create.error.message}
              </p>
            ) : null}
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => close(false)}>
                <XIcon />
                {tr("取消")}
              </Button>
              <Button type="submit" disabled={!canSubmit}>
                {create.isPending ? tr("创建中…") : tr("创建")}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
