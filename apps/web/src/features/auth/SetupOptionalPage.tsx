import { type ReactNode, useEffect, useRef, useState } from "react";
import { useIsMutating, useQuery } from "@tanstack/react-query";
import { useBlocker, useNavigate, useSearch } from "@tanstack/react-router";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ChevronRightIcon,
  CircleCheckIcon,
  CloudIcon,
  HistoryIcon,
  LockKeyholeIcon,
  MailIcon,
  ShieldCheckIcon,
} from "lucide-react";
import { BrandMark } from "@/components/brand/BrandMark";
import { ThemeController } from "@/components/theme/ThemeController";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DevMockToggle } from "@/demo/DevMockToggle";
import { AuthenticationSection } from "@/features/admin/AuthenticationPage";
import { RetentionDefaultPolicySection } from "@/features/admin/DataRetentionPage";
import { RegistrationPolicyCard } from "@/features/admin/RegistrationPolicyCard";
import { EmailServiceSection } from "@/features/admin/EmailServicePage";
import { ObjectStorageSection } from "@/features/admin/ObjectStoragePage";
import { tr } from "@/i18n";
import { LanguageSwitcher } from "@/i18n/LanguageSwitcher";
import {
  adminConfigurationQueryOptions,
  emailStatusQueryOptions,
  objectStorageStatusQueryOptions,
} from "@/lib/api/admin";
import { sessionQueryOptions } from "@/lib/auth/session";
import { getAdminAuthentication } from "@/lib/auth/providers";
import { adminRegistrationQueryKey, getAdminRegistration } from "@/lib/auth/registration";
import { confirmDiscard, SetupDraftContext } from "./useSetupDraft";

const options = [
  {
    id: "email",
    icon: MailIcon,
    label: tr("邮件服务"),
    description: tr("发送重置密码、邀请和通知邮件。"),
  },
  {
    id: "storage",
    icon: CloudIcon,
    label: tr("对象存储"),
    description: tr("存储 Source Map，还原错误堆栈。"),
  },
  {
    id: "auth",
    icon: ShieldCheckIcon,
    label: tr("认证与访问"),
    description: tr("配置外部登录方式和自助注册。"),
  },
  {
    id: "retention",
    icon: HistoryIcon,
    label: tr("数据生命周期"),
    description: tr("设置监控数据和 Source Map 保留期。"),
  },
] as const;

export type OptionalSetupStep = (typeof options)[number]["id"];

type Status = {
  label: string;
  locked?: boolean;
  preview?: boolean;
  variant?: "success" | "warning";
};

function useOptionStatuses() {
  const email = useQuery(emailStatusQueryOptions());
  const storage = useQuery(objectStorageStatusQueryOptions());
  const auth = useQuery({
    queryKey: ["admin", "authentication"],
    queryFn: ({ signal }) => getAdminAuthentication(signal),
  });
  const registration = useQuery({
    queryKey: adminRegistrationQueryKey,
    queryFn: ({ signal }) => getAdminRegistration(signal),
    retry: false,
  });
  const configuration = useQuery(adminConfigurationQueryOptions());
  const retention = configuration.data?.settings.filter((item) => item.namespace === "retention");
  const failed: Status = { label: tr("读取失败"), variant: "warning" };
  const loading: Status = { label: tr("读取中…") };
  const enabled: Status = { label: tr("已启用"), variant: "success" };
  const unconfigured = (available: boolean): Status =>
    available ? { label: tr("未配置") } : { label: tr("需部署配置"), locked: true, preview: true };

  function emailStatus(): Status {
    if (email.isError) return failed;
    if (!email.data) return loading;
    if (!email.data.configured) return unconfigured(email.data.managedSecretsAvailable);
    return { ...enabled, locked: email.data.locked };
  }
  function storageStatus(): Status {
    if (storage.isError) return failed;
    if (!storage.data) return loading;
    if (!storage.data.configured) return unconfigured(storage.data.managedSecretsAvailable);
    const locked = !storage.data.managedSecretsAvailable;
    return storage.data.deleteAllowed
      ? { ...enabled, locked }
      : { label: tr("删除受限"), variant: "warning", locked };
  }
  function authStatus(): Status {
    if (auth.isError || registration.isError) return failed;
    if (!auth.data || !registration.data) return loading;
    if (registration.data.open) return { label: tr("开放注册"), variant: "success" };
    if (auth.data.providers.some((provider) => provider.enabled)) {
      return { label: tr("外部登录已启用"), variant: "success" };
    }
    return { label: tr("仅密码登录") };
  }
  function retentionStatus(): Status {
    if (configuration.isError) return failed;
    if (!retention) return loading;
    if (!retention.length) return failed;
    if (retention.every((item) => item.locked)) return { label: tr("部署管理"), locked: true };
    if (retention.some((item) => item.locked)) return { label: tr("部分锁定"), locked: true };
    return retention.some((item) => item.source !== "default")
      ? { label: tr("已调整"), variant: "success" }
      : { label: tr("默认策略") };
  }

  const errors = [email, storage, auth, registration, configuration].filter(
    (query) => query.isError || (query === configuration && retention?.length === 0),
  );
  return {
    statuses: {
      email: emailStatus(),
      storage: storageStatus(),
      auth: authStatus(),
      retention: retentionStatus(),
    },
    authError: auth.isError || registration.isError,
    previewProviders:
      auth.data && !auth.data.managedSecretsAvailable && auth.data.providers.length === 0,
    retry: errors.length ? () => errors.forEach((query) => void query.refetch()) : undefined,
  };
}

function ManagedSettings({ preview, children }: { preview?: boolean; children: ReactNode }) {
  if (!preview) return children;
  return (
    <>
      <Alert>
        <LockKeyholeIcon aria-hidden="true" />
        <AlertTitle>{tr("需部署配置")}</AlertTitle>
        <AlertDescription>
          {tr("如需在控制台保存配置，请先在部署环境设置 32 字节 Base64 的 OPENRUM_MASTER_KEY。")}
        </AlertDescription>
      </Alert>
      <details className="space-y-4">
        <summary className="cursor-pointer text-sm font-medium">{tr("查看配置项")}</summary>
        {children}
      </details>
    </>
  );
}

export function SetupOptionalPage() {
  const navigate = useNavigate();
  const { step } = useSearch({ from: "/setup/optional" });
  const session = useQuery(sessionQueryOptions());
  const active = options.find((option) => option.id === step);
  const [dirty, setDirty] = useState(false);
  const saving = useIsMutating() > 0;
  const { statuses, previewProviders, authError, retry } = useOptionStatuses();
  const heading = useRef<HTMLHeadingElement>(null);
  const previousStep = useRef(step);

  useBlocker({
    disabled: !dirty,
    enableBeforeUnload: dirty,
    shouldBlockFn: () => !confirmDiscard(),
  });

  useEffect(() => {
    if (step) {
      heading.current?.focus();
    } else if (previousStep.current) {
      document.getElementById(`setup-${previousStep.current}`)?.focus();
    }
    previousStep.current = step;
  }, [step]);

  function select(step?: OptionalSetupStep) {
    void navigate({ to: "/setup/optional", search: { step }, replace: true });
  }
  function enterProjects(saved = false) {
    void navigate({ to: "/setup/prepare", replace: true, ignoreBlocker: saved });
  }

  return (
    <div className="auth-page">
      <title>{(active?.label ?? tr("实例已初始化")) + " · OpenRUM"}</title>
      <header className="auth-toolbar mx-auto w-full max-w-5xl">
        <div className="auth-brand">
          <BrandMark size="lockup" />
          <span>OpenRUM</span>
        </div>
        <div className="flex items-center gap-1">
          {import.meta.env.DEV && import.meta.env.VITE_DEMO_MODE !== "true" ? (
            <DevMockToggle />
          ) : null}
          <LanguageSwitcher />
          <ThemeController />
        </div>
      </header>
      {active ? (
        <main className="mx-auto w-full max-w-5xl space-y-5 pt-4 pb-12 wrap-anywhere max-sm:[&_[data-slot=card-header]]:grid-cols-1! max-sm:[&_[data-slot=card-action]]:col-auto max-sm:[&_[data-slot=card-action]]:row-auto max-sm:[&_[data-slot=card-action]]:justify-self-start max-sm:[&_.alert:not(:has(>svg))]:grid-cols-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="-ml-3"
            disabled={saving}
            onClick={() => select()}
          >
            <ArrowLeftIcon aria-hidden="true" />
            {tr("返回可选配置")}
          </Button>
          <h1
            ref={heading}
            tabIndex={-1}
            className="text-2xl font-semibold tracking-tight outline-none"
          >
            {active.label}
          </h1>
          <SetupDraftContext.Provider value={setDirty}>
            {step === "email" && (
              <ManagedSettings preview={statuses.email.preview}>
                <EmailServiceSection />
              </ManagedSettings>
            )}
            {step === "storage" && (
              <ManagedSettings preview={statuses.storage.preview}>
                <ObjectStorageSection />
              </ManagedSettings>
            )}
            {step === "auth" && retry && authError && (
              <div role="alert" className="flex items-center gap-3 text-sm">
                {tr("无法读取完整的认证与访问配置。")}
                <Button size="sm" variant="outline" onClick={retry}>
                  {tr("重试")}
                </Button>
              </div>
            )}
            {step === "auth" && (
              <>
                <RegistrationPolicyCard
                  canEdit={session.data?.instanceRole === "instance_owner"}
                  emailHref="/setup/optional?step=email"
                />
                <ManagedSettings preview={previewProviders}>
                  <AuthenticationSection providersOnly />
                </ManagedSettings>
              </>
            )}
            {step === "retention" && (
              <RetentionDefaultPolicySection onSaved={() => enterProjects(true)} />
            )}
          </SetupDraftContext.Provider>
        </main>
      ) : (
        <main className="mx-auto w-full max-w-3xl pt-6 pb-12 sm:pt-16">
          <header className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h1 className="flex items-center gap-2.5 text-2xl font-semibold tracking-tight">
                <CircleCheckIcon className="size-6 shrink-0 text-success" aria-hidden="true" />
                {tr("实例已初始化")}
              </h1>
              <p className="mt-2 text-sm leading-6 text-base-content/70">
                {tr("现在可以开始使用 OpenRUM。以下四项均可稍后在系统设置中配置。")}
              </p>
            </div>
            <Button type="button" disabled={saving} onClick={() => enterProjects()}>
              {tr("进入项目列表")}
              <ArrowRightIcon data-icon="inline-end" aria-hidden="true" />
            </Button>
          </header>
          <div className="mt-8 mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-medium text-base-content/70">{tr("可选系统配置")}</h2>
            {retry && (
              <Button size="sm" variant="outline" onClick={retry}>
                {tr("重试")}
              </Button>
            )}
          </div>
          <ul className="card card-border divide-y divide-base-200 overflow-hidden bg-base-100">
            {options.map(({ id, icon: Icon, label, description }) => {
              const status = statuses[id];
              return (
                <li key={id}>
                  <button
                    id={`setup-${id}`}
                    type="button"
                    onClick={() => select(id)}
                    className="flex w-full cursor-pointer items-center gap-3 px-4 py-4 text-left hover:bg-base-200/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary sm:gap-4 sm:px-6 sm:py-5"
                  >
                    <Icon
                      aria-hidden="true"
                      className="size-5 shrink-0 self-start text-base-content/70 sm:self-center"
                    />
                    <span className="grid min-w-0 flex-1 gap-x-3 gap-y-1 sm:grid-cols-[1fr_auto]">
                      <span className="font-medium">{label}</span>
                      <span className="text-sm leading-5 text-base-content/70 sm:col-start-1">
                        {description}
                      </span>
                      <Badge
                        variant={status.variant ?? "secondary"}
                        className="mt-1 h-auto min-h-5 max-w-full whitespace-normal data-[variant=secondary]:text-base-content/85 sm:col-start-2 sm:row-span-2 sm:row-start-1 sm:mt-0 sm:self-center"
                      >
                        {status.locked && <LockKeyholeIcon aria-label={tr("配置受限")} />}
                        {status.label}
                      </Badge>
                    </span>
                    <ChevronRightIcon
                      className="size-4 shrink-0 text-base-content/70"
                      aria-hidden="true"
                    />
                  </button>
                </li>
              );
            })}
          </ul>
        </main>
      )}
    </div>
  );
}
