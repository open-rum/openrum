import { providerLabel } from "@/lib/auth/providerLabel";
import { tr } from "@/i18n";
import { useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearch } from "@tanstack/react-router";
import { CheckCircle2Icon, CircleAlertIcon, ClockAlertIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { FieldGroup } from "@/components/ui/field";
import { HTTPError, login, safeReturnTo, sessionQueryOptions } from "@/lib/auth/session";
import { getAuthMethods, loginLDAP, startOAuthLogin } from "@/lib/auth/providers";
import {
  getRegistrationStatus,
  registrationStatusQueryKey,
  resendVerification,
} from "@/lib/auth/registration";
import { AuthField, AuthFrame } from "./AuthFrame";
import { AuthCredentialMethods } from "./AuthCredentialMethods";
import { AuthPasswordField } from "./AuthPasswordField";
import { ProviderIcon } from "./ProviderIcon";

type LoginPageProps = {
  returnTo?: string;
  expired?: boolean;
  reset?: boolean;
  externalError?: "external" | "cancelled" | "expired";
  invitation?: { heading: ReactNode; registrationPrompt: ReactNode };
};

export function LoginRoutePage() {
  const search = useSearch({ from: "/login" });
  return (
    <LoginPage
      returnTo={search.returnTo}
      expired={search.expired}
      reset={search.reset}
      externalError={search.error}
    />
  );
}

export function LoginPage({ returnTo, expired, reset, externalError, invitation }: LoginPageProps) {
  const queryClient = useQueryClient();
  const methods = useQuery({
    queryKey: ["auth", "methods"],
    queryFn: ({ signal }) => getAuthMethods(signal),
  });
  const [directoryId, setDirectoryId] = useState<string | null>(null);
  const ldapMethods = methods.data?.providers.filter((method) => method.kind === "ldap") ?? [];
  const selectedDirectory = ldapMethods.find((method) => method.id === directoryId);
  const oauthMethods = methods.data?.providers.filter((method) => method.kind !== "ldap") ?? [];
  const oauth = useMutation({
    mutationFn: (providerId: string) => startOAuthLogin(providerId, safeReturnTo(returnTo)),
    onSuccess: ({ authorizationUrl }) => window.location.assign(authorizationUrl),
  });
  const directory = useMutation({
    mutationFn: ({
      providerId,
      username,
      password,
    }: {
      providerId: string;
      username: string;
      password: string;
    }) => loginLDAP(providerId, { username, password, returnTo: safeReturnTo(returnTo) }),
    onSuccess: (user) => {
      queryClient.setQueryData(sessionQueryOptions().queryKey, user);
      window.location.replace(user.returnTo);
    },
  });
  const authenticate = useMutation({
    mutationFn: login,
    onSuccess: (user) => {
      queryClient.setQueryData(sessionQueryOptions().queryKey, user);
      window.location.replace(safeReturnTo(returnTo));
    },
  });
  const invalidCredentials =
    authenticate.error instanceof HTTPError && authenticate.error.status === 401;
  const notVerified =
    authenticate.error instanceof HTTPError && authenticate.error.code === "EMAIL_NOT_VERIFIED";
  const invalidDirectoryCredentials =
    directory.error instanceof HTTPError && directory.error.status === 401;
  const signInPending = authenticate.isPending || directory.isPending || oauth.isPending;
  // Without a registration answer the link is simply left out; sign-in never waits for it.
  const registration = useQuery({
    queryKey: registrationStatusQueryKey,
    queryFn: ({ signal }) => getRegistrationStatus(signal),
    retry: false,
    enabled: !invitation,
  });
  const resend = useMutation({ mutationFn: (email: string) => resendVerification(email) });

  return (
    <AuthFrame>
      {invitation?.heading ?? (
        <div className="auth-heading">
          <h1>{tr("欢迎使用 OpenRUM")}</h1>
          <p>{tr("登录监控控制台")}</p>
        </div>
      )}

      {reset ? (
        <Alert variant="success" className="mb-5" role="status">
          <CheckCircle2Icon aria-hidden="true" />
          <AlertDescription>{tr("密码已重置，请使用新密码登录。")}</AlertDescription>
        </Alert>
      ) : null}
      {expired ? (
        // An expired session is the reason the person is here, so it gets the warning tone
        // rather than the near-invisible default card.
        <Alert variant="warning" className="mb-5" role="status">
          <ClockAlertIcon aria-hidden="true" />
          <AlertDescription>
            {tr("登录已过期，请重新登录。完成后会返回刚才的页面。")}
          </AlertDescription>
        </Alert>
      ) : null}
      {externalError ? (
        <Alert
          variant={externalError === "cancelled" ? "default" : "destructive"}
          className="mb-5"
          role="alert"
        >
          {externalError === "cancelled" ? null : <CircleAlertIcon aria-hidden="true" />}
          <AlertDescription>
            {externalError === "cancelled"
              ? tr("已取消外部授权，您可以选择其他登录方式。")
              : externalError === "expired"
                ? tr("外部登录已过期，请重新开始。")
                : tr("外部登录未完成。请重试，或先用已绑定的方式登录后到 Account 连接身份。")}
          </AlertDescription>
        </Alert>
      ) : null}

      <AuthCredentialMethods
        directories={ldapMethods}
        selectedDirectoryId={selectedDirectory?.id ?? null}
        disabled={signInPending}
        onSelect={(id) => {
          authenticate.reset();
          directory.reset();
          resend.reset();
          setDirectoryId(id);
        }}
      />
      {selectedDirectory ? (
        <form
          key={`ldap:${selectedDirectory.id}`}
          aria-label={tr("{0}表单", selectedDirectory.label)}
          aria-busy={directory.isPending}
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            directory.mutate({
              providerId: selectedDirectory.id,
              username: String(form.get("username") ?? ""),
              password: String(form.get("password") ?? ""),
            });
          }}
        >
          <FieldGroup>
            <AuthField
              name="username"
              label={tr("目录用户名")}
              autoComplete="username"
              required
              aria-invalid={invalidDirectoryCredentials || undefined}
              aria-describedby={directory.error ? "login-error" : undefined}
            />
            <AuthPasswordField
              name="password"
              label={tr("目录密码")}
              autoComplete="current-password"
              required
              aria-invalid={invalidDirectoryCredentials || undefined}
              aria-describedby={directory.error ? "login-error" : undefined}
            />
            {directory.error ? (
              <Alert variant="destructive" id="login-error">
                <AlertDescription>{loginErrorMessage(directory.error, true)}</AlertDescription>
              </Alert>
            ) : null}
            <Button type="submit" size="lg" className="mt-1 h-11 w-full" disabled={signInPending}>
              {directory.isPending ? tr("正在登录…") : tr("登录")}
            </Button>
          </FieldGroup>
        </form>
      ) : (
        <form
          key="email"
          aria-label={tr("登录 OpenRUM")}
          aria-busy={authenticate.isPending}
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            authenticate.mutate({
              email: String(form.get("email") ?? ""),
              password: String(form.get("password") ?? ""),
            });
          }}
        >
          <FieldGroup>
            <AuthField
              name="email"
              label={tr("邮箱")}
              type="email"
              placeholder="you@company.com"
              required
              maxLength={320}
              autoComplete="email"
              autoFocus={!methods.data?.providers.length}
              aria-invalid={invalidCredentials || undefined}
              aria-describedby={authenticate.error ? "login-error" : undefined}
            />
            <div className="relative">
              <AuthPasswordField
                name="password"
                label={tr("密码")}
                placeholder={tr("输入密码")}
                required
                autoComplete="current-password"
                aria-invalid={invalidCredentials || undefined}
                aria-describedby={authenticate.error ? "login-error" : undefined}
              />
              <a
                className="absolute end-0 top-0 text-xs text-base-content/70 underline underline-offset-2 hover:text-base-content"
                href="/forgot-password"
              >
                {tr("忘记密码？")}
              </a>
            </div>

            {authenticate.error ? (
              <Alert variant="destructive" id="login-error">
                <AlertDescription>
                  {loginErrorMessage(authenticate.error)}
                  {notVerified ? (
                    <>
                      {" "}
                      {resend.isSuccess ? (
                        <span role="status">{tr("验证邮件已重新发送，请查收。")}</span>
                      ) : (
                        <button
                          type="button"
                          className="underline underline-offset-2"
                          disabled={resend.isPending}
                          onClick={() => resend.mutate(authenticate.variables?.email ?? "")}
                        >
                          {tr("重新发送验证邮件")}
                        </button>
                      )}
                    </>
                  ) : null}
                </AlertDescription>
              </Alert>
            ) : null}

            <Button type="submit" size="lg" className="mt-1 h-11 w-full" disabled={signInPending}>
              {authenticate.isPending ? tr("正在登录…") : tr("登录")}
            </Button>
          </FieldGroup>
        </form>
      )}
      {oauthMethods.length ? (
        <section className="mt-5 space-y-2" aria-label={tr("其他登录方式")}>
          <div className="divider my-2 text-xs text-base-content/70" aria-hidden="true">
            {tr("其他登录方式")}
          </div>
          {oauthMethods.map((method) => (
            <Button
              key={method.id}
              type="button"
              variant="outline"
              className="h-11 w-full justify-center"
              disabled={signInPending}
              onClick={() => oauth.mutate(method.id)}
            >
              <ProviderIcon kind={method.kind} />
              {tr("使用 {0} 登录", providerLabel(method.label, method.kind))}
            </Button>
          ))}
          {oauth.error ? (
            <p className="text-sm text-error" role="alert">
              {tr("无法开始外部登录，请稍后重试。")}
            </p>
          ) : null}
        </section>
      ) : null}
      {invitation?.registrationPrompt ??
        (registration.data?.open ? (
          <p className="mt-6 text-center text-sm text-muted-foreground">
            {tr("还没有账号？")}{" "}
            <a className="text-foreground underline underline-offset-2" href="/register">
              {tr("注册")}
            </a>
          </p>
        ) : null)}
    </AuthFrame>
  );
}

function loginErrorMessage(error: Error, directory = false) {
  if (error instanceof HTTPError && error.status === 401)
    return directory ? tr("目录用户名或密码不正确。") : tr("邮箱或密码不正确。");
  if (error instanceof HTTPError && error.status === 429)
    return tr("尝试次数过多，请 15 分钟后再试。");
  if (error instanceof HTTPError && error.code === "EMAIL_NOT_VERIFIED")
    return tr("邮箱还没有验证。请打开注册时收到的邮件里的链接。");
  return error.message;
}
