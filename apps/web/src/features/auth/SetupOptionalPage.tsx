import { tr } from "@/i18n";
import { DevMockToggle } from "@/demo/DevMockToggle";
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { ArrowLeftIcon, ArrowRightIcon, InfoIcon } from "lucide-react";
import { BrandMark } from "@/components/brand/BrandMark";
import { ConsolePageTabs } from "@/components/layout/ConsolePage";
import { LanguageSwitcher } from "@/i18n/LanguageSwitcher";
import { ThemeController } from "@/components/theme/ThemeController";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AuthenticationSection } from "@/features/admin/AuthenticationPage";
import { RetentionDefaultPolicySection } from "@/features/admin/DataRetentionPage";
import { EmailServiceSection } from "@/features/admin/EmailServicePage";
import { ObjectStorageSection } from "@/features/admin/ObjectStoragePage";
import {
  adminConfigurationQueryOptions,
  emailStatusQueryOptions,
  objectStorageStatusQueryOptions,
} from "@/lib/api/admin";
import { getAdminAuthentication } from "@/lib/auth/providers";
import { getRegistrationStatus, registrationStatusQueryKey } from "@/lib/auth/registration";

const optionalSetupSteps = [
  {
    id: "email",
    label: tr("邮件服务"),
    description: tr(
      "配置 SMTP 服务器后，可使用找回密码、邀请成员、注册验证和邮件通知等功能。若部署环境变量已配置，本步会自动跳过。",
    ),
  },
  {
    id: "storage",
    label: tr("对象存储"),
    description: tr("用于存放 Source Map 构建产物以还原压缩后的堆栈，所有项目共用。"),
  },
  {
    id: "auth",
    label: tr("认证与访问"),
    description: tr("配置 Google、GitHub、OIDC 或 LDAP 等外部登录方式，并设置是否开放自助注册。"),
  },
  {
    id: "retention",
    label: tr("数据生命周期"),
    description: tr("按存储预算调整实例默认的原始事件、聚合指标和 Source Map 保留天数。"),
  },
] as const;

export type OptionalSetupStep = (typeof optionalSetupSteps)[number]["id"];

function isOptionalSetupStep(value: unknown): value is OptionalSetupStep {
  return optionalSetupSteps.some((step) => step.id === value);
}

export function SetupOptionalPage() {
  const navigate = useNavigate();
  const search = useSearch({ from: "/setup/optional" });

  const goToStep = (step: OptionalSetupStep) => {
    void navigate({
      to: "/setup/optional",
      search: { step },
      replace: true,
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const enterConsole = () => {
    void navigate({ to: "/", replace: true });
  };

  return (
    <SetupOptionalView
      explicitStep={search.step}
      onSelectStep={goToStep}
      onEnterConsole={enterConsole}
    />
  );
}

export function SetupOptionalView({
  explicitStep,
  onSelectStep,
  onEnterConsole,
}: {
  explicitStep?: OptionalSetupStep;
  onSelectStep: (step: OptionalSetupStep) => void;
  onEnterConsole: () => void;
}) {
  // Read live status for every optional step so tab badges reflect both deployment
  // environment variables and changes saved during the wizard.
  const storageQuery = useQuery(objectStorageStatusQueryOptions());
  const emailQuery = useQuery(emailStatusQueryOptions());
  const authQuery = useQuery({
    queryKey: ["admin", "authentication"],
    queryFn: ({ signal }) => getAdminAuthentication(signal),
  });
  const registrationQuery = useQuery({
    queryKey: registrationStatusQueryKey,
    queryFn: ({ signal }) => getRegistrationStatus(signal),
    retry: false,
  });
  const configurationQuery = useQuery(adminConfigurationQueryOptions());

  // Prioritize email setup first so password recovery works right away; when SMTP is
  // already configured via deployment environment variables, advance to the next step
  // automatically unless the administrator explicitly selected a step.
  const emailPreconfigured = emailQuery.data?.configured === true;
  const activeStep: OptionalSetupStep = explicitStep ?? (emailPreconfigured ? "storage" : "email");
  const skippedEmailAutomatically = !explicitStep && emailPreconfigured;
  const currentIndex = optionalSetupSteps.findIndex((step) => step.id === activeStep);
  const currentStep = optionalSetupSteps[currentIndex] ?? optionalSetupSteps[0];
  const isFirst = currentIndex <= 0;
  const isLast = currentIndex >= optionalSetupSteps.length - 1;

  const stepStatus: Record<OptionalSetupStep, { done: boolean; badge?: string }> = {
    email: emailQuery.data?.configured ? { done: true, badge: tr("已启用") } : { done: false },
    storage: storageQuery.data?.configured ? { done: true, badge: tr("已启用") } : { done: false },
    auth:
      (authQuery.data?.providers.some((provider) => provider.enabled) ?? false) ||
      Boolean(registrationQuery.data?.open)
        ? { done: true, badge: tr("已配置") }
        : { done: false },
    retention: configurationQuery.data?.settings.some(
      (item) => item.namespace === "retention" && item.source === "instance",
    )
      ? { done: true, badge: tr("已调整") }
      : { done: false },
  };

  return (
    <div className="auth-page">
      <title>{tr("控制台") + " · OpenRUM"}</title>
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

      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 pt-4 pb-12">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2">
            <Badge variant="success">{tr("实例已初始化")}</Badge>
            <h1 className="text-2xl font-semibold tracking-tight text-base-content">
              {tr("可选系统配置")}
            </h1>
            <p className="text-sm leading-6 text-base-content/70">
              {tr(
                "以下配置均为可选项，不配置也可直接开始监控。建议优先完成邮件服务以便后续通过邮箱找回密码，也可随时跳过进入控制台。",
              )}
            </p>
          </div>
          <Button type="button" variant="outline" onClick={onEnterConsole}>
            {tr("全部跳过，进入控制台")}
          </Button>
        </header>

        <Tabs
          value={activeStep}
          onValueChange={(value) => {
            if (isOptionalSetupStep(value)) onSelectStep(value);
          }}
          className="gap-6"
        >
          <ConsolePageTabs>
            <TabsList
              variant="line"
              className="w-full justify-start overflow-x-auto"
              aria-label={tr("可选配置步骤")}
            >
              {optionalSetupSteps.map((step, index) => {
                const status = stepStatus[step.id];
                return (
                  <TabsTrigger key={step.id} value={step.id} className="gap-2">
                    <span className="tabular-nums text-base-content/70">{index + 1}.</span>
                    <span>{step.label}</span>
                    {status.badge ? (
                      <Badge variant="success" className="badge-xs">
                        {status.badge}
                      </Badge>
                    ) : null}
                  </TabsTrigger>
                );
              })}
            </TabsList>
          </ConsolePageTabs>

          {skippedEmailAutomatically ? (
            <Alert variant="info" role="status">
              <InfoIcon aria-hidden="true" />
              <AlertDescription>
                {tr(
                  "邮件服务已通过环境变量启用，已自动跳过并进入下一项配置。您可随时点击上方「1. 邮件服务」查看当前状态或发送测试邮件。",
                )}
              </AlertDescription>
            </Alert>
          ) : null}

          <p className="text-sm text-base-content/70">{currentStep.description}</p>

          <TabsContent value="email">
            <EmailServiceSection />
          </TabsContent>
          <TabsContent value="storage">
            <ObjectStorageSection />
          </TabsContent>
          <TabsContent value="auth">
            <AuthenticationSection />
          </TabsContent>
          <TabsContent value="retention">
            <RetentionDefaultPolicySection />
          </TabsContent>
        </Tabs>

        <footer className="card card-border mt-auto bg-base-100">
          <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4">
            <div className="flex items-center gap-3">
              {!isFirst ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => onSelectStep(optionalSetupSteps[currentIndex - 1].id)}
                >
                  <ArrowLeftIcon data-icon="inline-start" aria-hidden="true" />
                  {tr("上一步")}
                </Button>
              ) : null}
              <span className="text-sm text-base-content/70 tabular-nums">
                {tr("第 ")}
                {currentIndex + 1} / {optionalSetupSteps.length}
                {tr(" 步")}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {!isLast ? (
                <>
                  <Button type="button" variant="ghost" onClick={onEnterConsole}>
                    {tr("全部跳过")}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => onSelectStep(optionalSetupSteps[currentIndex + 1].id)}
                  >
                    {stepStatus[activeStep].done ? tr("下一步") : tr("跳过此步")}
                    <ArrowRightIcon data-icon="inline-end" aria-hidden="true" />
                  </Button>
                </>
              ) : (
                <Button type="button" onClick={onEnterConsole}>
                  {tr("完成并进入控制台")}
                  <ArrowRightIcon data-icon="inline-end" aria-hidden="true" />
                </Button>
              )}
            </div>
          </div>
        </footer>
      </main>
    </div>
  );
}
