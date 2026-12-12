import { tr } from "@/i18n";
import { useEffect } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useSearch } from "@tanstack/react-router";
import { Clock3Icon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { logout, safeReturnTo, sessionQueryOptions } from "@/lib/auth/session";
import { AuthFrame } from "./AuthFrame";

export function AwaitingAccessPage() {
  const search = useSearch({ from: "/awaiting-access" });
  const session = useQuery({ ...sessionQueryOptions(), refetchInterval: 15_000 });
  const signOut = useMutation({
    mutationFn: logout,
    onSuccess: () => window.location.replace("/login"),
  });

  const waiting = session.data?.pendingOrganizations ?? [];
  // LDAP accounts may have no email; fall back to the name they signed in with.
  const account = session.data?.email || session.data?.displayName;

  useEffect(() => {
    if (session.data?.accessStatus === "approved")
      window.location.replace(safeReturnTo(search.returnTo));
  }, [session.data?.accessStatus, search.returnTo]);

  return (
    <AuthFrame>
      <div className="space-y-5 text-center">
        <span className="mx-auto grid size-12 place-items-center rounded-box bg-muted text-foreground">
          <Clock3Icon aria-hidden="true" />
        </span>
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{tr("等待审核")}</h1>
          {waiting.length ? (
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              {tr("已申请加入")}
              {waiting.map((name) => `${tr("「")}${name}${tr("」")}`).join(tr("、"))}
              {tr("，等待管理员通过。通过后这个页面会自动进入控制台。")}
            </p>
          ) : (
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              {tr(
                "账号已创建，等待实例管理员批准。您也可以打开组织管理员提供的邀请链接，申请加入指定组织。",
              )}
            </p>
          )}
        </div>
        {session.error ? (
          <p className="text-sm text-destructive" role="alert">
            {tr("无法检查授权状态，请刷新页面。")}
          </p>
        ) : null}
        {account ? (
          <p className="text-xs text-muted-foreground">
            {tr("当前账号：")}
            <span className="font-medium text-foreground">{account}</span>
          </p>
        ) : null}
        <div className="flex justify-center gap-3">
          <Button
            variant="outline"
            onClick={() => void session.refetch()}
            disabled={session.isFetching}
          >
            {tr("检查状态")}
          </Button>
          <Button variant="outline" onClick={() => signOut.mutate()} disabled={signOut.isPending}>
            {tr("退出登录")}
          </Button>
        </div>
      </div>
    </AuthFrame>
  );
}
