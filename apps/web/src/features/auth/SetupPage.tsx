import { tr } from "@/i18n";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { CheckIcon, CircleAlertIcon, CircleIcon } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FieldGroup } from "@/components/ui/field";
import { bootstrap, HTTPError, setupStatusQueryOptions } from "@/lib/auth/session";
import {
  passwordPattern,
  passwordRuleChecks,
  passwordRuleHint,
  passwordRuleMessage,
} from "@/lib/auth/password";
import { AuthField, AuthFrame } from "./AuthFrame";
import { AuthCredentialMethods } from "./AuthCredentialMethods";
import { AuthPasswordField } from "./AuthPasswordField";

type SetupField = "displayName" | "email" | "password" | "passwordConfirmation" | "ldapPassword";

type ClientIssue = {
  field: SetupField;
  message: string;
};

export function SetupPage() {
  const { data: status } = useQuery(setupStatusQueryOptions());
  const [useLDAP, setUseLDAP] = useState(false);
  const ldap = useLDAP && Boolean(status?.ldapLabel);
  const [password, setPassword] = useState("");
  const [passwordConfirmation, setPasswordConfirmation] = useState("");
  const [clientIssue, setClientIssue] = useState<ClientIssue | null>(null);

  const setup = useMutation({
    mutationFn: bootstrap,
    // A full load ensures the newly issued session cookie is read from scratch.
    onSuccess: () => window.location.replace("/setup/optional"),
  });

  const checks = passwordRuleChecks(password);
  const confirmationMismatch = passwordConfirmation.length > 0 && password !== passwordConfirmation;

  const serverError = setup.error ? resolveServerError(setup.error) : null;
  const activeError = clientIssue
    ? { message: clientIssue.message, field: clientIssue.field, alreadyInitialized: false }
    : serverError;

  const isFieldInvalid = (field: SetupField) =>
    activeError?.field === field || (field === "passwordConfirmation" && confirmationMismatch);

  return (
    <AuthFrame>
      <div className="auth-heading">
        <h1>{tr("初始化 OpenRUM")}</h1>
      </div>

      <AuthCredentialMethods
        directories={status?.ldapLabel ? [{ id: "ldap", label: status.ldapLabel }] : []}
        selectedDirectoryId={ldap ? "ldap" : null}
        disabled={setup.isPending}
        onSelect={(id) => {
          setUseLDAP(id === "ldap");
          setPassword("");
          setPasswordConfirmation("");
          setClientIssue(null);
          setup.reset();
        }}
      />

      <form
        key={ldap ? "ldap" : "local"}
        aria-label={tr("初始化 OpenRUM")}
        aria-busy={setup.isPending}
        onSubmit={(event) => {
          event.preventDefault();
          setClientIssue(null);
          setup.reset();

          const form = new FormData(event.currentTarget);
          if (ldap) {
            setup.mutate({
              ldap: {
                username: String(form.get("username") ?? "").trim(),
                password: String(form.get("ldapPassword") ?? ""),
              },
            });
            return;
          }
          const displayName = String(form.get("displayName") ?? "").trim();
          const email = String(form.get("email") ?? "").trim();

          if (!displayName) {
            setClientIssue({ field: "displayName", message: tr("请填写管理员姓名。") });
            return;
          }
          if (!email) {
            setClientIssue({ field: "email", message: tr("请填写工作邮箱。") });
            return;
          }
          const weak = passwordRuleMessage(password);
          if (weak) {
            setClientIssue({ field: "password", message: weak });
            return;
          }
          if (password !== passwordConfirmation) {
            setClientIssue({
              field: "passwordConfirmation",
              message: tr("两次输入的密码不一致。"),
            });
            return;
          }
          setup.mutate({ email, displayName, password });
        }}
      >
        <FieldGroup>
          {ldap ? (
            <>
              <AuthField
                name="username"
                label={tr("LDAP 账号")}
                maxLength={320}
                autoComplete="username"
                required
              />
              <AuthPasswordField
                name="ldapPassword"
                label={tr("LDAP 密码")}
                maxLength={1024}
                autoComplete="current-password"
                required
                aria-invalid={isFieldInvalid("ldapPassword") || undefined}
                aria-describedby={activeError?.field === "ldapPassword" ? "setup-error" : undefined}
              />
            </>
          ) : (
            <>
              <AuthField
                name="displayName"
                label={tr("管理员姓名")}
                placeholder={tr("例如：张明")}
                required
                autoFocus={!status?.ldapLabel}
                maxLength={120}
                autoComplete="name"
                aria-invalid={isFieldInvalid("displayName") || undefined}
                aria-describedby={activeError?.field === "displayName" ? "setup-error" : undefined}
                onChange={() => {
                  if (clientIssue?.field === "displayName") setClientIssue(null);
                }}
              />
              <AuthField
                name="email"
                label={tr("工作邮箱")}
                type="email"
                placeholder="you@company.com"
                required
                maxLength={320}
                autoComplete="email"
                aria-invalid={isFieldInvalid("email") || undefined}
                aria-describedby={activeError?.field === "email" ? "setup-error" : undefined}
                onChange={() => {
                  if (clientIssue?.field === "email") setClientIssue(null);
                }}
              />
              <AuthPasswordField
                name="password"
                label={tr("密码")}
                placeholder={tr("设置管理员密码")}
                required
                maxLength={1024}
                pattern={passwordPattern}
                title={passwordRuleHint}
                value={password}
                autoComplete="new-password"
                aria-invalid={isFieldInvalid("password") || undefined}
                aria-describedby={activeError?.field === "password" ? "setup-error" : undefined}
                onChange={(event) => {
                  setPassword(event.target.value);
                  if (
                    clientIssue?.field === "password" ||
                    clientIssue?.field === "passwordConfirmation"
                  ) {
                    setClientIssue(null);
                  }
                }}
                footer={
                  <ul
                    className="flex flex-wrap gap-x-3 gap-y-1 pt-0.5 text-xs"
                    aria-label={tr("密码要求")}
                  >
                    {checks.map((item) => (
                      <li
                        key={item.id}
                        className={
                          item.met
                            ? "inline-flex items-center gap-1 text-success"
                            : "inline-flex items-center gap-1 text-base-content/70"
                        }
                      >
                        {item.met ? (
                          <CheckIcon className="size-3.5" aria-hidden="true" />
                        ) : (
                          <CircleIcon className="size-3" aria-hidden="true" />
                        )}
                        <span>{item.label}</span>
                      </li>
                    ))}
                  </ul>
                }
              />
              <AuthPasswordField
                name="passwordConfirmation"
                label={tr("确认密码")}
                placeholder={tr("再次输入密码")}
                required
                maxLength={1024}
                value={passwordConfirmation}
                autoComplete="new-password"
                aria-invalid={isFieldInvalid("passwordConfirmation") || undefined}
                aria-describedby={
                  activeError?.field === "passwordConfirmation" ? "setup-error" : undefined
                }
                onChange={(event) => {
                  setPasswordConfirmation(event.target.value);
                  if (clientIssue?.field === "passwordConfirmation") setClientIssue(null);
                }}
                footer={
                  confirmationMismatch ? (
                    <p className="text-xs text-error" role="status">
                      {tr("两次输入的密码不一致。")}
                    </p>
                  ) : null
                }
              />
            </>
          )}

          {activeError ? (
            <Alert variant="destructive" id="setup-error" role="alert">
              <CircleAlertIcon aria-hidden="true" />
              <AlertDescription>
                {activeError.message}
                {activeError.alreadyInitialized ? (
                  <>
                    {" "}
                    <Link
                      className="underline underline-offset-2"
                      to="/login"
                      search={{ returnTo: undefined, expired: undefined }}
                    >
                      {tr("前往登录")}
                    </Link>
                  </>
                ) : null}
              </AlertDescription>
            </Alert>
          ) : null}

          <div className="space-y-2.5 pt-1">
            <Button type="submit" size="lg" className="h-11 w-full" disabled={setup.isPending}>
              {setup.isPending ? tr("正在初始化…") : tr("创建实例并继续")}
            </Button>
          </div>
        </FieldGroup>
      </form>
    </AuthFrame>
  );
}

function resolveServerError(error: Error): {
  message: string;
  field?: SetupField;
  alreadyInitialized?: boolean;
} {
  if (!(error instanceof HTTPError)) {
    return { message: tr("无法连接到服务，请检查网络与后端状态后重试。") };
  }
  if (error.status === 409 || error.code === "ALREADY_INITIALIZED") {
    return {
      message: tr("实例已完成初始化，请使用现有账号登录。"),
      alreadyInitialized: true,
    };
  }
  if (error.code === "INVALID_CREDENTIALS") {
    return { message: tr("LDAP 验证失败，请检查账号和密码后重试。"), field: "ldapPassword" };
  }
  if (error.code === "LOGIN_RATE_LIMITED") {
    return { message: tr("尝试次数过多，请稍后重试。") };
  }
  if (error.status === 400 || error.code === "VALIDATION_ERROR") {
    const lower = error.message.toLowerCase();
    if (lower.includes("email")) {
      return { message: tr("工作邮箱格式不正确，请检查账号信息。"), field: "email" };
    }
    if (lower.includes("display name")) {
      return { message: tr("管理员姓名长度需在 1 至 120 个字符之间。"), field: "displayName" };
    }
    if (lower.includes("password")) {
      return { message: passwordRuleHint, field: "password" };
    }
    return { message: tr("提交的信息格式有误，请检查表单内容后重试。") };
  }
  if (error.status >= 500 || error.code === "INTERNAL_ERROR") {
    return { message: tr("初始化未能完成，请检查服务端日志后稍后重试。") };
  }
  return { message: error.message || tr("请求失败，请稍后重试。") };
}
