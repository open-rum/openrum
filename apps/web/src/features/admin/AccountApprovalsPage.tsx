import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ConsolePage, ConsolePageHeader } from "@/components/layout/ConsolePage";
import { AsyncError } from "@/components/ui/AsyncState";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { apiFetch, csrfHeaders, HTTPError } from "@/lib/auth/session";

type PendingAccount = {
  userId: string;
  email: string;
  displayName: string;
  authSource: string;
  createdAt: string;
};

const queryKey = ["instance", "account-approvals"] as const;
const path = "/api/v1/admin/account-approvals";
const dateFormat = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" });
const authenticationLabels: Record<string, string> = {
  ldap: "LDAP",
  oidc: "OIDC",
  google: "Google",
  github: "GitHub",
  feishu: "飞书",
  dingtalk: "钉钉",
  wecom: "企业微信",
};

export function AccountApprovalsPage() {
  const queryClient = useQueryClient();
  const pending = useQuery({
    queryKey,
    queryFn: ({ signal }) => apiFetch<{ accounts: PendingAccount[] }>(path, { signal }),
    refetchInterval: 15_000,
  });
  const approve = useMutation({
    mutationFn: (userId: string) =>
      apiFetch<void>(`${path}/${encodeURIComponent(userId)}/approve`, {
        method: "POST",
        headers: csrfHeaders(),
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey }),
  });
  const accounts = pending.data?.accounts ?? [];
  const defaultUnavailable =
    approve.error instanceof HTTPError && approve.error.code === "DEFAULT_ORGANIZATION_UNAVAILABLE";
  return (
    <ConsolePage width="wide">
      <ConsolePageHeader
        title="账号审批"
        description="批准外部登录账号后，用户将以 Viewer 身份加入默认组织。其他组织的加入申请由对应组织审批。"
      />
      {pending.error ? (
        <AsyncError
          error={pending.error}
          title="无法加载待审批账号"
          remediation="请检查实例管理员权限和服务状态后重试。"
          onRetry={() => void pending.refetch()}
        />
      ) : pending.isPending ? (
        <p role="status" className="text-base-content/70">
          正在加载待审批账号…
        </p>
      ) : accounts.length === 0 ? (
        <p className="text-base-content/70">暂无待审批账号。</p>
      ) : (
        <section className="card card-border bg-base-100">
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">账号</th>
                  <th scope="col">登录来源</th>
                  <th scope="col">首次登录</th>
                  <th scope="col">操作</th>
                </tr>
              </thead>
              <tbody>
                {accounts.map((account) => (
                  <tr key={account.userId}>
                    <td>
                      <div className="font-medium">{account.displayName}</div>
                      {account.displayName !== account.email ? (
                        <span className="text-base-content/70">{account.email}</span>
                      ) : null}
                    </td>
                    <td>{authenticationLabels[account.authSource] ?? account.authSource}</td>
                    <td>{dateFormat.format(new Date(account.createdAt))}</td>
                    <td>
                      <Button
                        size="sm"
                        disabled={approve.isPending}
                        onClick={() => approve.mutate(account.userId)}
                        aria-label={`批准 ${account.email}`}
                      >
                        {approve.isPending && approve.variables === account.userId
                          ? "正在批准…"
                          : "批准"}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {approve.error ? (
        <Alert variant="destructive" role="alert">
          <AlertDescription>
            {defaultUnavailable
              ? "无法确认实例初始化时创建的组织，账号仍待审批。"
              : "无法批准账号，请稍后重试。"}
          </AlertDescription>
        </Alert>
      ) : null}
    </ConsolePage>
  );
}
