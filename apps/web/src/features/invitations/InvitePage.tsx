import { tr } from "@/i18n";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams, useSearch } from "@tanstack/react-router";
import { CircleAlertIcon, CircleCheckIcon } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FieldGroup } from "@/components/ui/field";
import { AuthField, AuthFrame } from "@/features/auth/AuthFrame";
import { LoginPage } from "@/features/auth/LoginPage";
import { roleLabels } from "@/features/settings/roleLabels";
import {
  getInvitationPreview,
  invitationPath,
  joinWithInvitation,
  registerWithInvitation,
  type InvitationPreview,
} from "@/lib/api/invitations";
import { passwordPattern, passwordRuleHint } from "@/lib/auth/password";
import { HTTPError, logout, sessionQueryOptions } from "@/lib/auth/session";

/**
 * Where an invitation link lands. Someone with no account registers here, someone with one
 * signs in and comes back; either way the result is a request to join, which an
 * administrator still has to approve.
 */
export function InvitePage() {
  // Leave this document by replacement so the next page has a fresh history
  // entry and receives only the origin, even on same-site navigation.
  return (
    <>
      <meta name="referrer" content="strict-origin" />
      <Invitation />
    </>
  );
}

function Invitation() {
  const { token } = useParams({ from: "/invite/$token" });
  const { error: externalError } = useSearch({ from: "/invite/$token" });
  const preview = useQuery({
    queryKey: ["invitation", token],
    queryFn: ({ signal }) => getInvitationPreview(token, signal),
    retry: false,
  });
  const session = useQuery(sessionQueryOptions());
  const signedOut = session.error instanceof HTTPError && session.error.status === 401;

  if (preview.isLoading || (session.isLoading && !session.data)) {
    return (
      <AuthFrame>
        <p className="text-center text-sm text-muted-foreground" role="status">
          {tr("正在读取邀请…")}
        </p>
      </AuthFrame>
    );
  }
  if (preview.error || !preview.data) {
    const missing = preview.error instanceof HTTPError && preview.error.status === 404;
    return (
      <Notice
        tone="warning"
        title={missing ? tr("这个邀请链接无效") : tr("无法读取邀请")}
        text={
          missing
            ? tr("链接可能被截断或复制错了。请让管理员重新发一个。")
            : tr("请稍后刷新页面重试。")
        }
      />
    );
  }
  const invitation = preview.data;
  if (invitation.state !== "valid") {
    return (
      <Notice
        tone="warning"
        title={invitation.state === "expired" ? tr("这个邀请已过期") : tr("这个邀请已被撤销")}
        text={tr("请联系「{0}」的管理员，重新发一个邀请。", invitation.organizationName)}
      />
    );
  }
  if (signedOut) {
    return (
      <GuestInvitation
        key={token}
        token={token}
        invitation={invitation}
        externalError={externalError}
      />
    );
  }
  if (!session.data) {
    return <Notice tone="warning" title={tr("无法检查登录状态")} text={tr("请稍后重试。")} />;
  }
  return (
    <JoinPanel
      key={`${token}:${session.data.userId}`}
      token={token}
      invitation={invitation}
      account={`${session.data.displayName}${tr("（")}${session.data.email}${tr("）")}`}
      pending={session.data.accessStatus === "pending"}
    />
  );
}

function GuestInvitation({
  token,
  invitation,
  externalError,
}: {
  token: string;
  invitation: InvitationPreview;
  externalError?: "external" | "cancelled" | "expired";
}) {
  const [registering, setRegistering] = useState(false);
  if (registering) {
    return (
      <RegisterForm token={token} invitation={invitation} onSignIn={() => setRegistering(false)} />
    );
  }
  return (
    <LoginPage
      returnTo={invitationPath(token)}
      externalError={externalError}
      invitation={{
        heading: <Heading invitation={invitation} signIn />,
        registrationPrompt: (
          <p className="mt-6 text-center text-sm text-base-content/70">
            {tr("只有邮箱？")}{" "}
            <button
              type="button"
              className="text-base-content underline underline-offset-2"
              onClick={() => setRegistering(true)}
            >
              {tr("使用邮箱注册并申请")}
            </button>
          </p>
        ),
      }}
    />
  );
}

function Heading({ invitation, signIn }: { invitation: InvitationPreview; signIn?: boolean }) {
  return (
    <div className="auth-heading">
      <h1>{tr("加入「{0}」", invitation.organizationName)}</h1>
      <p>
        {invitation.inviterName
          ? tr("{0} 邀请你以 {1} 身份加入。", invitation.inviterName, roleLabels[invitation.role])
          : tr("你被邀请以 {0} 身份加入。", roleLabels[invitation.role])}
        {signIn
          ? tr("登录后可提交申请。提交申请后，需要管理员通过才会生效。")
          : tr("提交申请后，需要管理员通过才会生效。")}
      </p>
    </div>
  );
}

function RegisterForm({
  token,
  invitation,
  onSignIn,
}: {
  token: string;
  invitation: InvitationPreview;
  onSignIn: () => void;
}) {
  const register = useMutation({
    mutationFn: (input: { email: string; displayName: string; password: string }) =>
      registerWithInvitation(token, input),
    // A full load, so the new session is read from scratch and the waiting page takes over.
    onSuccess: () => window.location.replace("/awaiting-access"),
  });
  const code = register.error instanceof HTTPError ? register.error.code : undefined;
  return (
    <AuthFrame>
      <Heading invitation={invitation} />
      <form
        aria-label={tr("注册并申请加入")}
        aria-busy={register.isPending}
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          register.mutate({
            displayName: String(form.get("displayName") ?? ""),
            email: String(form.get("email") ?? ""),
            password: String(form.get("password") ?? ""),
          });
        }}
      >
        <FieldGroup>
          <AuthField
            name="displayName"
            label={tr("姓名")}
            placeholder={tr("同事看到的名字")}
            required
            maxLength={120}
            autoComplete="name"
            autoFocus
          />
          <AuthField
            name="email"
            label={tr("邮箱")}
            type="email"
            placeholder="you@company.com"
            required
            maxLength={320}
            autoComplete="email"
            aria-invalid={code === "EMAIL_TAKEN" || undefined}
          />
          <AuthField
            name="password"
            label={tr("密码")}
            type="password"
            required
            pattern={passwordPattern}
            title={passwordRuleHint}
            maxLength={1024}
            autoComplete="new-password"
            hint={passwordRuleHint}
          />
          {register.error ? (
            <Alert variant="destructive" role="alert">
              <CircleAlertIcon aria-hidden="true" />
              <AlertDescription>
                {registerErrorMessage(register.error)}
                {code === "EMAIL_TAKEN" ? (
                  <>
                    {" "}
                    <button
                      type="button"
                      className="underline underline-offset-2"
                      onClick={onSignIn}
                    >
                      {tr("返回登录")}
                    </button>
                  </>
                ) : null}
              </AlertDescription>
            </Alert>
          ) : null}
          <Button
            type="submit"
            size="lg"
            className="mt-1 h-11 w-full"
            disabled={register.isPending}
          >
            {register.isPending ? tr("正在提交…") : tr("注册并申请加入")}
          </Button>
        </FieldGroup>
      </form>
      <p className="mt-6 text-center text-sm text-muted-foreground">
        {tr("已有账号？")}{" "}
        <button
          type="button"
          className="text-base-content underline underline-offset-2"
          disabled={register.isPending}
          onClick={onSignIn}
        >
          {tr("返回登录")}
        </button>
      </p>
    </AuthFrame>
  );
}

function JoinPanel({
  token,
  invitation,
  account,
  pending,
}: {
  token: string;
  invitation: InvitationPreview;
  account: string;
  pending: boolean;
}) {
  const queryClient = useQueryClient();
  const join = useMutation({
    mutationFn: () => joinWithInvitation(token),
    onSuccess: ({ outcome }) => {
      if (pending && outcome !== "already_member") window.location.replace("/awaiting-access");
    },
  });
  const signOut = useMutation({
    mutationFn: logout,
    onSuccess: () => {
      queryClient.clear();
      window.location.replace(window.location.pathname);
    },
  });
  if (join.data) {
    const member = join.data.outcome === "already_member";
    return (
      <Notice
        tone="success"
        title={member ? tr("你已经是这个组织的成员") : tr("申请已提交，等待管理员通过")}
        text={
          member
            ? tr("你已经在「{0}」里了，不需要再申请。", join.data.organizationName)
            : tr("管理员通过后，「{0}」会出现在你的控制台里。", join.data.organizationName)
        }
        note={member ? undefined : tr("通过时不会另行通知，过一会儿再打开控制台看一下。")}
        action={
          <Button asChild variant="outline">
            <Link to="/" reloadDocument replace>
              {tr("进入控制台")}
            </Link>
          </Button>
        }
      />
    );
  }
  return (
    <AuthFrame>
      <Heading invitation={invitation} />
      <p className="mb-5 text-center text-sm text-muted-foreground">
        {tr("将使用当前账号 ")}
        {account}
        {tr(" 提交申请。")}
      </p>
      {join.error ? (
        <Alert variant="destructive" className="mb-5" role="alert">
          <CircleAlertIcon aria-hidden="true" />
          <AlertDescription>{joinErrorMessage(join.error)}</AlertDescription>
        </Alert>
      ) : null}
      <Button
        type="button"
        size="lg"
        className="h-11 w-full"
        disabled={join.isPending}
        onClick={() => join.mutate()}
      >
        {join.isPending ? tr("正在提交…") : tr("申请加入")}
      </Button>
      <p className="mt-6 text-center text-sm text-muted-foreground">
        {tr("不是这个账号？")}{" "}
        <button
          type="button"
          className="text-foreground underline underline-offset-2"
          disabled={signOut.isPending}
          onClick={() => signOut.mutate()}
        >
          {tr("退出登录")}
        </button>
      </p>
    </AuthFrame>
  );
}

function Notice({
  tone,
  title,
  text,
  note,
  action,
}: {
  tone: "warning" | "success";
  title: string;
  text: string;
  /** A quieter line under the text, with a check mark. */
  note?: string;
  action?: React.ReactNode;
}) {
  return (
    <AuthFrame>
      <div className="space-y-5 text-center">
        <div className="auth-heading">
          <h1>{title}</h1>
          <p>{text}</p>
        </div>
        {note ? (
          <p className="flex items-center justify-center gap-1.5 text-sm text-muted-foreground">
            <CircleCheckIcon className="size-4" aria-hidden="true" />
            {note}
          </p>
        ) : null}
        <div className="flex justify-center gap-3">
          {action}
          {tone === "warning" ? (
            <Button asChild variant="outline">
              <Link
                to="/login"
                search={{ returnTo: undefined, expired: undefined }}
                reloadDocument
                replace
              >
                {tr("去登录")}
              </Link>
            </Button>
          ) : null}
        </div>
      </div>
    </AuthFrame>
  );
}

function registerErrorMessage(error: Error) {
  const code = error instanceof HTTPError ? error.code : undefined;
  if (code === "EMAIL_TAKEN") return tr("这个邮箱已经注册过了，请登录后申请。");
  if (code === "INVITATION_INVALID") return tr("这个邀请已经失效，请联系管理员重新发一个。");
  if (code === "INVITATION_LIMIT") return tr("这个组织待处理的申请太多了，请联系管理员。");
  if (code === "RATE_LIMITED") return tr("这个网络地址注册得太频繁了，请稍后再试。");
  return error.message;
}

function joinErrorMessage(error: Error) {
  const code = error instanceof HTTPError ? error.code : undefined;
  if (code === "INVITATION_INVALID") return tr("这个邀请已经失效，请联系管理员重新发一个。");
  if (code === "INVITATION_LIMIT") return tr("这个组织待处理的申请太多了，请联系管理员。");
  return error.message;
}
