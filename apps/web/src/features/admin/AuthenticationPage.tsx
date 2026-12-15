import { useSetupDraft } from "@/features/auth/useSetupDraft";
import { Textarea } from "@/components/ui/textarea";
import { NativeSelect } from "@/components/ui/native-select";
import { providerLabel } from "@/lib/auth/providerLabel";
import { tr } from "@/i18n/admin";
import { useState, type Dispatch, type SetStateAction } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckIcon, KeyRoundIcon } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ProviderIcon } from "@/features/auth/ProviderIcon";
import {
  disableAdminProvider,
  getAdminAuthentication,
  saveAdminProvider,
  testAdminProvider,
  type AdminAuthProvider,
  type AuthMethod,
  type ProviderSettings,
} from "@/lib/auth/providers";
import { sessionQueryOptions } from "@/lib/auth/session";
import { cn } from "@/lib/utils";
import { AdminPageLayout } from "./AdminPageLayout";
import { ReauthenticationDialog } from "./ReauthenticationDialog";
import { RegistrationPolicyCard } from "./RegistrationPolicyCard";
import { writeClipboardText } from "@/lib/clipboard";

type Draft = {
  id: string;
  kind: AuthMethod["kind"];
  label: string;
  enabled: boolean;
  settings: ProviderSettings;
  secret: string;
  existing: boolean;
  labelEdited?: boolean;
};

const providerChoices: Array<{
  kind: AuthMethod["kind"];
  label: string;
  description: string;
}> = [
  { kind: "google", label: "Google", description: tr("Google 账号与 Workspace") },
  { kind: "github", label: "GitHub", description: tr("GitHub 账号，没有已验证邮箱时登录后补填") },
  { kind: "ldap", label: "LDAP", description: tr("企业目录，支持 LDAPS 和 StartTLS") },
  { kind: "oidc", label: tr("通用 OIDC"), description: tr("连接企业 SSO，可添加多个提供者") },
  { kind: "feishu", label: tr("飞书"), description: tr("支持飞书中国版与 Lark 国际版") },
  { kind: "dingtalk", label: tr("钉钉"), description: tr("通过钉钉企业内部应用授权登录") },
  { kind: "wecom", label: tr("企业微信"), description: tr("支持企业微信内授权和网页扫码登录") },
];

const workplaceClientIDPattern = String.raw`[A-Za-z0-9_\-]{1,256}`;
const providerIDPattern = String.raw`[a-z][a-z0-9\-]{0,39}`;
const validProviderID = new RegExp(`^${providerIDPattern}$`);
const secretLabels: Partial<Record<AuthMethod["kind"], string>> = {
  ldap: tr("搜索账号密码"),
  feishu: "App Secret",
  dingtalk: tr("Client Secret（AppSecret）"),
  wecom: "CorpSecret",
};

function newDraft(kind: AuthMethod["kind"] = "google"): Draft {
  return {
    id: kind === "oidc" ? "" : kind,
    kind,
    label: {
      google: "Google",
      github: "GitHub",
      oidc: tr("企业 OIDC"),
      ldap: tr("企业 LDAP"),
      feishu: tr("飞书"),
      dingtalk: tr("钉钉"),
      wecom: tr("企业微信"),
    }[kind],
    enabled: false,
    settings:
      kind === "ldap"
        ? {
            ldapUrl: "ldaps://",
            userFilter: "(uid={username})",
            idAttribute: "entryUUID",
            emailAttribute: "mail",
            nameAttribute: "displayName",
          }
        : kind === "feishu"
          ? { region: "feishu" }
          : {},
    secret: "",
    existing: false,
  };
}

function fromProvider(provider: AdminAuthProvider): Draft {
  return {
    id: provider.id,
    kind: provider.kind,
    label: provider.label,
    enabled: provider.enabled,
    settings: provider.settings,
    secret: "",
    existing: true,
  };
}

export function AuthenticationPage() {
  return (
    <AdminPageLayout
      title={tr("认证与访问")}
      description={tr(
        "管理控制台登录方式。只有 Instance Owner 可以修改；本地 Owner 登录始终保留。",
      )}
    >
      <AuthenticationSection />
    </AdminPageLayout>
  );
}

export function AuthenticationSection({ providersOnly = false }: { providersOnly?: boolean }) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["admin", "authentication"],
    queryFn: ({ signal }) => getAdminAuthentication(signal),
  });
  const session = useQuery(sessionQueryOptions());
  const [draft, setDraft] = useState<Draft>(() => newDraft());
  const [baseline, setBaseline] = useState(draft);
  const canDiscard = useSetupDraft(draft !== baseline);
  function replaceDraft(next: Draft) {
    setBaseline(next);
    setDraft(next);
  }
  const [action, setAction] = useState<"save" | "disable" | "test" | null>(null);
  const [message, setMessage] = useState("");
  const save = useMutation({
    mutationFn: () =>
      saveAdminProvider(draft.id, {
        kind: draft.kind,
        label: draft.label,
        enabled: draft.enabled,
        settings: draft.settings,
        secret: draft.secret || undefined,
      }),
    onSuccess: async () => {
      replaceDraft({ ...draft, secret: "", existing: true });
      setMessage(tr("登录方式已保存。"));
      await queryClient.invalidateQueries({ queryKey: ["admin", "authentication"] });
    },
  });
  const disable = useMutation({
    mutationFn: () => disableAdminProvider(draft.id),
    onSuccess: async () => {
      if (draft === baseline) replaceDraft({ ...draft, enabled: false });
      else setDraft((current) => ({ ...current, enabled: false }));
      setMessage(tr("登录方式已停用。"));
      await queryClient.invalidateQueries({ queryKey: ["admin", "authentication"] });
    },
  });
  const test = useMutation({
    mutationFn: () => testAdminProvider(draft.id),
    onSuccess: (result) => {
      if (result.authorizationUrl) window.location.assign(result.authorizationUrl);
      else setMessage(tr("目录连接测试成功。请再用真实用户验证搜索过滤器。"));
    },
  });

  const actionError = test.error?.message || save.error?.message || disable.error?.message;
  const isOwner = session.data?.instanceRole === "instance_owner";
  const currentProvider = query.data?.providers.find((provider) => provider.id === draft.id);
  const isLocked = Boolean(currentProvider?.locked || currentProvider?.source === "deployment");
  const canEdit = isOwner && Boolean(query.data?.managedSecretsAvailable) && !isLocked;
  const canTest = isOwner && draft.existing && Boolean(currentProvider?.configured);
  const publicBaseUrl = query.data?.publicBaseUrl ?? window.location.origin;
  const callbackUrl = `${publicBaseUrl.replace(/\/$/, "")}/api/v1/auth/providers/${draft.id ? encodeURIComponent(draft.id) : "<provider-id>"}/callback`;
  const isWorkplace =
    draft.kind === "feishu" || draft.kind === "dingtalk" || draft.kind === "wecom";

  const selectProviderKind = (kind: AuthMethod["kind"]) => {
    const configured =
      kind === "oidc"
        ? undefined
        : query.data?.providers.find((provider) => provider.kind === kind);
    if (!canDiscard()) return;
    replaceDraft(configured ? fromProvider(configured) : newDraft(kind));
    setMessage("");
  };

  return (
    <>
      {query.data && !query.data.managedSecretsAvailable ? (
        <Alert className="mb-5">
          <AlertTitle>{tr("需要启用加密托管")}</AlertTitle>
          <AlertDescription>
            {tr(
              "可以选择卡片查看配置项。部署时设置 32 字节 Base64 的 OPENRUM_MASTER_KEY，重启 API 后即可在控制台保存并启用外部登录；也可以直接通过 ",
            )}
            <code>OPENRUM_AUTH_*</code> {tr("环境变量预配置，无需启用托管。")}
          </AlertDescription>
        </Alert>
      ) : null}
      {!providersOnly && <RegistrationPolicyCard canEdit={isOwner} />}
      <section
        className="card card-border bg-base-100 p-6"
        aria-labelledby="provider-choices-title"
      >
        <h2 id="provider-choices-title" className="text-base font-semibold">
          {tr("选择外部登录方式")}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {tr("选择卡片查看配置；只有保存并启用后，登录页才会显示该方式。")}
        </p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {providerChoices.map((choice) => {
            const configured = query.data?.providers.filter(
              (provider) => provider.kind === choice.kind,
            );
            const enabledCount = configured?.filter((provider) => provider.enabled).length ?? 0;
            const status: ProviderStatus = enabledCount
              ? {
                  tone: "enabled",
                  label: enabledCount > 1 ? tr("{0} 个已启用", enabledCount) : tr("已启用"),
                }
              : configured?.length
                ? { tone: "configured", label: tr("已配置 · 未启用") }
                : { tone: "empty", label: tr("未配置") };
            return (
              <button
                key={choice.kind}
                type="button"
                aria-label={tr("选择 {0} 登录方式", choice.label)}
                aria-pressed={draft.kind === choice.kind}
                onClick={() => selectProviderKind(choice.kind)}
                className={cn(
                  "flex min-h-36 flex-col items-start rounded-2xl border border-border bg-background p-4 text-left hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                  draft.kind === choice.kind &&
                    "border-[var(--ds-selection-border)] bg-[var(--ds-selection)] text-[var(--ds-selection-foreground)]",
                )}
              >
                <span className="flex w-full items-start justify-between">
                  <ProviderTypeIcon kind={choice.kind} />
                  {draft.kind === choice.kind ? (
                    <CheckIcon className="size-4" aria-hidden="true" />
                  ) : null}
                </span>
                <span className="mt-3 text-sm font-semibold">{choice.label}</span>
                <span className="mt-1 text-xs leading-5 text-muted-foreground">
                  {choice.description}
                </span>
                <span className="mt-auto pt-3">
                  <StatusPill status={status} />
                </span>
              </button>
            );
          })}
        </div>
      </section>
      <div className="mt-5 grid gap-5 xl:grid-cols-[minmax(260px,0.8fr)_minmax(0,1.4fr)]">
        <section
          className="card card-border self-start bg-base-100 p-6"
          aria-label={tr("登录方式列表")}
        >
          <h2 className="card-title text-base">{tr("已配置方式")}</h2>
          <div className="mt-4 space-y-2">
            <div className="rounded-field border border-base-300 px-3 py-3 text-sm">
              {tr("邮箱与 OpenRUM 密码 · 始终启用")}
            </div>
            {query.data?.providers.map((provider) => (
              <button
                key={provider.id}
                type="button"
                aria-pressed={draft.existing && draft.id === provider.id}
                onClick={() => {
                  if (!canDiscard()) return;
                  replaceDraft(fromProvider(provider));
                  setMessage("");
                }}
                className={cn(
                  "flex w-full items-center justify-between rounded-xl border border-border px-3 py-3 text-left text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring",
                  draft.existing &&
                    draft.id === provider.id &&
                    "border-[var(--ds-selection-border)] bg-[var(--ds-selection)]",
                )}
              >
                <span className="truncate">{providerLabel(provider.label, provider.kind)}</span>
                <span className="flex shrink-0 items-center gap-1.5">
                  {provider.locked || provider.source === "deployment" ? (
                    <Badge variant="secondary">{tr("环境变量")}</Badge>
                  ) : null}
                  <StatusPill
                    status={
                      provider.enabled
                        ? { tone: "enabled", label: tr("已启用") }
                        : { tone: "configured", label: tr("已停用") }
                    }
                  />
                </span>
              </button>
            ))}
          </div>
        </section>

        <section className="card card-border bg-base-100 p-6" aria-labelledby="provider-form-title">
          <div className="flex flex-wrap items-center gap-2">
            <KeyRoundIcon className="size-5 text-primary" />
            <h2 id="provider-form-title" className="text-base font-semibold">
              {tr("配置登录方式")}
            </h2>
            {isLocked ? <Badge variant="secondary">{tr("环境变量管理")}</Badge> : null}
          </div>
          {isLocked ? (
            <Alert className="mt-4">
              <AlertTitle>{tr("由部署环境配置（只读）")}</AlertTitle>
              <AlertDescription>
                {tr(
                  "该登录方式通过部署环境变量预配置，控制台只读，无法在此修改或停用。如需变更，请更新部署配置并重启服务。",
                )}
              </AlertDescription>
            </Alert>
          ) : null}
          {currentProvider?.managedOverridden ? (
            <Alert variant="warning" className="mt-4">
              <AlertTitle>{tr("控制台里保存的配置目前没有生效")}</AlertTitle>
              <AlertDescription>
                {tr(
                  "部署环境变量优先级更高。移除对应的部署环境变量后，控制台保存的配置会重新生效。",
                )}
              </AlertDescription>
            </Alert>
          ) : null}
          {query.error ? (
            <p className="mt-4 text-sm text-destructive" role="alert">
              {tr("无法读取认证配置，请检查 API。")}
            </p>
          ) : null}
          {new URLSearchParams(window.location.search).get("test") === "success" ? (
            <p className="mt-4 text-sm text-(--ds-success)" role="status">
              {tr("外部授权测试成功，未创建新账号。")}
            </p>
          ) : null}
          {new URLSearchParams(window.location.search).get("test") === "failed" ? (
            <p className="mt-4 text-sm text-destructive" role="alert">
              {tr("外部授权测试失败，请检查配置。")}
            </p>
          ) : null}
          {new URLSearchParams(window.location.search).get("test") === "cancelled" ? (
            <p className="mt-4 text-sm text-muted-foreground" role="status">
              {tr("已取消授权测试。")}
            </p>
          ) : null}
          {new URLSearchParams(window.location.search).get("test") === "expired" ? (
            <p className="mt-4 text-sm text-destructive" role="alert">
              {tr("授权测试已过期，请重新开始。")}
            </p>
          ) : null}
          <form
            className="mt-5 grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              setAction("save");
            }}
          >
            <label className="grid gap-2 text-sm font-medium">
              {tr("提供者 ID")}
              <Input
                value={draft.id}
                disabled={draft.existing || !canEdit}
                required
                pattern={providerIDPattern}
                placeholder={draft.kind === "oidc" ? tr("例如 company-sso") : draft.kind}
                onChange={(event) =>
                  setDraft((current) => ({ ...current, id: event.target.value }))
                }
              />
            </label>
            <label className="grid gap-2 text-sm font-medium">
              {tr("显示名称")}
              <Input
                value={
                  draft.existing && !draft.labelEdited
                    ? providerLabel(draft.label, draft.kind)
                    : draft.label
                }
                disabled={!canEdit}
                required
                maxLength={80}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    label: event.target.value,
                    labelEdited: true,
                  }))
                }
              />
            </label>
            {draft.kind === "ldap" ? (
              <LDAPFields draft={draft} setDraft={setDraft} disabled={!canEdit} />
            ) : (
              <>
                <OAuthFields draft={draft} setDraft={setDraft} disabled={!canEdit} />
                <CallbackField
                  key={callbackUrl}
                  url={callbackUrl}
                  canCopy={validProviderID.test(draft.id)}
                />
              </>
            )}
            <label className="grid gap-2 text-sm font-medium">
              {secretLabels[draft.kind] ?? "Client Secret"}
              <Input
                type="password"
                autoComplete="new-password"
                value={draft.secret}
                disabled={!canEdit}
                required={!currentProvider?.configured}
                placeholder={
                  isLocked
                    ? tr("已通过部署环境变量设置")
                    : currentProvider?.configured
                      ? tr("留空以保留现有密钥")
                      : tr("输入密钥")
                }
                onChange={(event) =>
                  setDraft((current) => ({ ...current, secret: event.target.value }))
                }
              />
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="checkbox checkbox-sm"
                checked={draft.enabled}
                disabled={!canEdit}
                onChange={(event) =>
                  setDraft((current) => ({ ...current, enabled: event.target.checked }))
                }
              />
              {tr("启用并在登录页展示")}
            </label>
            {message ? (
              <p className="text-sm text-(--ds-success)" role="status">
                {message}
              </p>
            ) : null}
            {save.error || disable.error || test.error ? (
              <p className="text-sm text-destructive" role="alert">
                {actionError ===
                "Check the provider ID, display name, Feishu or Lark region, and App ID."
                  ? tr("请检查提供者 ID、显示名称、飞书应用区域和 App ID。")
                  : actionError || tr("操作失败，请检查配置与当前密码后重试。")}
              </p>
            ) : null}
            {canEdit || canTest ? (
              <div className="flex flex-wrap gap-2">
                {canEdit ? (
                  <Button type="submit" disabled={save.isPending || !draft.id}>
                    {tr("保存配置")}
                  </Button>
                ) : null}
                {canEdit && draft.existing ? (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={!draft.enabled}
                    onClick={() => setAction("disable")}
                  >
                    {tr("停用")}
                  </Button>
                ) : null}
                {isOwner &&
                Boolean(query.data?.managedSecretsAvailable) &&
                draft.existing &&
                isWorkplace ? (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      if (!canDiscard()) return;
                      replaceDraft({ ...newDraft(draft.kind), id: "" });
                      setMessage("");
                    }}
                  >
                    {tr("新建此类型的配置")}
                  </Button>
                ) : null}
                {canTest ? (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={test.isPending}
                    onClick={() => setAction("test")}
                  >
                    {tr("测试连接")}
                  </Button>
                ) : null}
              </div>
            ) : null}
          </form>
          {draft.kind !== "ldap" ? (
            <p className="mt-3 text-xs text-muted-foreground">
              {tr("测试连接会打开提供者授权页；成功后返回此处，不创建用户账号。")}
            </p>
          ) : null}
          {isWorkplace ? (
            <p className="mt-2 text-xs text-base-content/70">
              {tr("应用标识为必填项。首次登录时，如果提供者没有返回邮箱，用户可手动补填。")}
            </p>
          ) : null}
        </section>
      </div>
      <ReauthenticationDialog
        open={action !== null}
        onOpenChange={(open) => {
          if (!open) setAction(null);
        }}
        title={tr("确认认证配置操作")}
        description={tr("请重新验证 Instance Owner 身份。")}
        confirmVariant="default"
        onConfirmed={async () => {
          if (action === "save") await save.mutateAsync();
          if (action === "disable") await disable.mutateAsync();
          if (action === "test") await test.mutateAsync();
          setAction(null);
        }}
      />
    </>
  );
}

type ProviderStatus = { tone: "enabled" | "configured" | "empty"; label: string };

// Enabled is the only state that changes the sign-in page, so it gets the strongest
// treatment; configured-but-off warns, and unconfigured stays neutral.
const statusPillVariant = {
  enabled: "success",
  configured: "warning",
  empty: "secondary",
} as const;

function StatusPill({ status }: { status: ProviderStatus }) {
  return <Badge variant={statusPillVariant[status.tone]}>{status.label}</Badge>;
}

function ProviderTypeIcon({ kind }: { kind: AuthMethod["kind"] }) {
  return (
    <span className="flex size-10 shrink-0 items-center justify-center rounded-field border border-base-300 bg-base-100">
      <ProviderIcon kind={kind} className="size-5" />
    </span>
  );
}

function OAuthFields({
  draft,
  setDraft,
  disabled,
}: {
  draft: Draft;
  setDraft: Dispatch<SetStateAction<Draft>>;
  disabled: boolean;
}) {
  const update = (key: keyof ProviderSettings, value: string) =>
    setDraft((current) => ({ ...current, settings: { ...current.settings, [key]: value } }));
  const isFeishu = draft.kind === "feishu";
  const isDingTalk = draft.kind === "dingtalk";
  const directoryDisabled = disabled || draft.existing;
  return (
    <>
      {isFeishu ? (
        <label className="grid gap-2 text-sm font-medium">
          {tr("应用区域")}
          <NativeSelect
            className="w-full"
            value={draft.settings.region}
            disabled={directoryDisabled}
            required
            onChange={(event) => {
              const region = event.target.value === "lark" ? "lark" : "feishu";
              setDraft((current) => ({
                ...current,
                label:
                  current.label === tr("飞书") || current.label === "Lark"
                    ? region === "lark"
                      ? "Lark"
                      : tr("飞书")
                    : current.label,
                settings: { ...current.settings, region },
              }));
            }}
          >
            <option value="feishu">{tr("飞书（中国版）")}</option>
            <option value="lark">{tr("Lark（国际版）")}</option>
          </NativeSelect>
        </label>
      ) : null}
      {draft.kind === "wecom" ? (
        <>
          <label className="grid gap-2 text-sm font-medium">
            CorpID
            <Input
              value={draft.settings.corpId ?? ""}
              disabled={directoryDisabled}
              required
              pattern={workplaceClientIDPattern}
              onChange={(event) => update("corpId", event.target.value)}
            />
          </label>
          <label className="grid gap-2 text-sm font-medium">
            AgentID
            <Input
              inputMode="numeric"
              value={draft.settings.agentId ?? ""}
              disabled={directoryDisabled}
              required
              pattern="[1-9][0-9]{0,18}"
              onChange={(event) => update("agentId", event.target.value)}
            />
          </label>
        </>
      ) : (
        <label className="grid gap-2 text-sm font-medium">
          {isFeishu ? "App ID" : isDingTalk ? tr("Client ID（AppKey）") : "Client ID"}
          <Input
            value={draft.settings.clientId ?? ""}
            disabled={isFeishu || isDingTalk ? directoryDisabled : disabled}
            pattern={isFeishu || isDingTalk ? workplaceClientIDPattern : undefined}
            required
            onChange={(event) => update("clientId", event.target.value)}
          />
        </label>
      )}
      {draft.kind === "oidc" ? (
        <label className="grid gap-2 text-sm font-medium">
          Issuer URL
          <Input
            type="url"
            value={draft.settings.issuerUrl ?? ""}
            disabled={disabled}
            required
            placeholder="https://sso.example.com"
            onChange={(event) => update("issuerUrl", event.target.value)}
          />
        </label>
      ) : null}
    </>
  );
}

function CallbackField({ url, canCopy }: { url: string; canCopy: boolean }) {
  const [message, setMessage] = useState("");
  return (
    <div className="grid gap-2">
      <div className="flex items-end gap-2">
        <label className="grid min-w-0 flex-1 gap-2 text-sm font-medium">
          {tr("回调地址")}
          <Input className="w-full" value={url} readOnly />
        </label>
        <Button
          type="button"
          variant="outline"
          disabled={!canCopy}
          onClick={async () => {
            try {
              await writeClipboardText(url);
              setMessage(tr("已复制回调地址。"));
            } catch {
              setMessage(tr("无法访问剪贴板，请手动复制回调地址。"));
            }
          }}
        >
          {tr("复制")}
        </Button>
      </div>
      <p className="text-xs text-base-content/70">{tr("在提供者的应用设置中登记此地址。")}</p>
      {message ? (
        <p className="text-xs text-base-content/70" role="status">
          {message}
        </p>
      ) : null}
    </div>
  );
}

function LDAPFields({
  draft,
  setDraft,
  disabled,
}: {
  draft: Draft;
  setDraft: Dispatch<SetStateAction<Draft>>;
  disabled: boolean;
}) {
  const update = (key: keyof ProviderSettings, value: string) =>
    setDraft((current) => ({ ...current, settings: { ...current.settings, [key]: value } }));
  const fields: Array<[keyof ProviderSettings, string, string]> = [
    ["ldapUrl", "LDAP URL", "ldaps://ldap.example.com:636"],
    ["baseDn", "Base DN", "dc=example,dc=com"],
    ["bindDn", tr("搜索账号 DN"), "cn=reader,dc=example,dc=com"],
    ["userFilter", tr("用户搜索过滤器"), "(uid={username})"],
    ["idAttribute", tr("稳定 ID 属性"), tr("entryUUID 或 objectGUID")],
    ["emailAttribute", tr("邮箱属性"), "mail"],
    ["nameAttribute", tr("显示名称属性"), "displayName"],
  ];
  return (
    <>
      {fields.map(([key, label, placeholder]) => (
        <label key={key} className="grid gap-2 text-sm font-medium">
          {label}
          <Input
            value={draft.settings[key] ?? ""}
            disabled={disabled}
            required={key !== "nameAttribute"}
            placeholder={placeholder}
            onChange={(event) => update(key, event.target.value)}
          />
        </label>
      ))}
      <label className="grid gap-2 text-sm font-medium">
        {tr("自定义 CA 证书（PEM，可选）")}
        <Textarea
          autoGrow={false}
          className="min-h-24 font-mono text-xs"
          value={draft.settings.caCertificate ?? ""}
          disabled={disabled}
          onChange={(event) => update("caCertificate", event.target.value)}
        />
      </label>
      <p className="text-xs text-muted-foreground">
        {tr("ldap:// 会先升级到 StartTLS；不会在明文连接上验证密码。")}
      </p>
    </>
  );
}
