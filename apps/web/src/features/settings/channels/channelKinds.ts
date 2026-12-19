import { locale } from "@/i18n";
import { tr } from "@/i18n/settings";
import type { StoredChannelKind } from "@/lib/api/alerts";

// The Console's view of notification channel kinds. "available" kinds match the
// registry in internal/notify/kinds.go; the rest are shown disabled until delivery for
// them ships. See docs/agents/alerts.md before adding one.
export type ChannelKindId = StoredChannelKind | "wecom" | "email";

export type ChannelField = {
  key: string;
  label: string;
  placeholder?: string;
  description?: string;
  required: boolean;
  secret?: boolean;
  maxLength: number;
  /** Returns an error message, or null when the value is acceptable. */
  validate?: (value: string) => string | null;
};

export type ChannelKindDefinition = {
  id: ChannelKindId;
  name: string;
  description: string;
  dialogDescription?: string;
  status: "available" | "soon";
  docsSlug?: string;
  fields: ChannelField[];
};

const feishuHook =
  /^https:\/\/open\.(feishu\.cn|larksuite\.com)\/open-apis\/bot\/v2\/hook\/[^/?#]+$/;

const slackHook =
  /^https:\/\/hooks\.slack(?:-gov)?\.com\/services\/[^/\s?#]+\/[^/\s?#]+\/[^/\s?#]+$/;

function validateDingTalkWebhook(value: string): string | null {
  try {
    const parsed = new URL(value.trim());
    const token = parsed.searchParams.get("access_token")?.trim();
    if (
      parsed.protocol === "https:" &&
      parsed.hostname.toLowerCase() === "oapi.dingtalk.com" &&
      parsed.port === "" &&
      parsed.pathname === "/robot/send" &&
      token &&
      token.length <= 128
    ) {
      return null;
    }
  } catch {
    // Fall through to validation error.
  }
  return tr("请填写钉钉自定义机器人的 Webhook 地址（需包含 access_token）。");
}

export const channelKinds: ChannelKindDefinition[] = [
  {
    id: "feishu",
    name: tr("飞书"),
    description: tr("推送卡片消息到飞书群机器人"),
    dialogDescription: tr("告警会以卡片消息发到飞书群，卡片里带「进入诊断」按钮。"),
    status: "available",
    docsSlug: "product/alerts/feishu/",
    fields: [
      {
        key: "webhookUrl",
        label: tr("Webhook 地址"),
        placeholder:
          locale === "en"
            ? "https://open.larksuite.com/open-apis/bot/v2/hook/…"
            : "https://open.feishu.cn/open-apis/bot/v2/hook/…",
        description: tr(
          "飞书群 → 设置 → 群机器人 → 添加机器人 → 自定义机器人，复制 Webhook 地址。",
        ),
        required: true,
        secret: true,
        maxLength: 512,
        validate: (value) =>
          feishuHook.test(value.trim())
            ? null
            : tr("请填写飞书或 Lark 自定义机器人的 Webhook 地址。"),
      },
      {
        key: "secret",
        label: tr("签名校验密钥"),
        placeholder: tr("可选，推荐开启"),
        description: tr("在机器人安全设置里开启「签名校验」后复制密钥。"),
        required: false,
        secret: true,
        maxLength: 128,
      },
    ],
  },
  {
    id: "dingtalk",
    name: tr("钉钉"),
    description: tr("推送卡片消息到钉钉群机器人"),
    dialogDescription: tr("告警会以 ActionCard 消息发到钉钉群，卡片里带「进入诊断」按钮。"),
    status: "available",
    docsSlug: "product/alerts/dingtalk/",
    fields: [
      {
        key: "webhookUrl",
        label: tr("Webhook 地址"),
        placeholder: "https://oapi.dingtalk.com/robot/send?access_token=…",
        description: tr("钉钉群 → 群设置 → 机器人 → 添加机器人 → 自定义，复制 Webhook 地址。"),
        required: true,
        secret: true,
        maxLength: 512,
        validate: validateDingTalkWebhook,
      },
      {
        key: "secret",
        label: tr("加签密钥"),
        placeholder: tr("可选，通常以 SEC 开头"),
        description: tr("在机器人安全设置里勾选「加签」后复制密钥；也可改用自定义关键词 OpenRUM。"),
        required: false,
        secret: true,
        maxLength: 128,
      },
    ],
  },
  {
    id: "slack",
    name: "Slack",
    description: tr("推送消息到 Slack Incoming Webhook"),
    dialogDescription: tr("告警会以 Block Kit 消息发到 Slack 频道，附带「Open in OpenRUM」按钮。"),
    status: "available",
    docsSlug: "product/alerts/slack/",
    fields: [
      {
        key: "webhookUrl",
        label: tr("Webhook 地址"),
        placeholder: "https://hooks.slack.com/services/T00000000/B00000000/…",
        description: tr("在 Slack App 的 Incoming Webhooks 页面为目标频道创建并复制 Webhook URL。"),
        required: true,
        secret: true,
        maxLength: 512,
        validate: (value) =>
          slackHook.test(value.trim()) ? null : tr("请填写 Slack Incoming Webhook 地址。"),
      },
    ],
  },
  {
    id: "webhook",
    name: "Webhook",
    description: tr("向你的 HTTPS 服务发送签名 JSON"),
    dialogDescription: tr("告警会以签名 JSON 发到你的 HTTPS 服务。"),
    status: "available",
    docsSlug: "product/alerts/webhook/",
    fields: [
      {
        key: "url",
        label: tr("HTTPS 地址"),
        placeholder: "https://hooks.example.com/openrum",
        required: true,
        maxLength: 2048,
        validate: (value) =>
          /^https:\/\/[^/\s]+/.test(value.trim()) ? null : tr("请填写 HTTPS 地址。"),
      },
      {
        key: "secret",
        label: tr("签名密钥"),
        placeholder: tr("至少 16 个字符"),
        description: tr("用于计算请求头 X-OpenRUM-Signature，接收方据此验证请求来源。"),
        required: true,
        secret: true,
        maxLength: 256,
        validate: (value) => (value.trim().length >= 16 ? null : tr("签名密钥至少 16 个字符。")),
      },
    ],
  },
  {
    id: "wecom",
    name: tr("企业微信"),
    description: tr("企业微信群机器人"),
    status: "soon",
    fields: [],
  },
  {
    id: "email",
    name: tr("邮件"),
    description: tr("通过 SMTP 发送邮件"),
    status: "soon",
    fields: [],
  },
];

export function channelKind(id: string) {
  return channelKinds.find((kind) => kind.id === id || (id === "smtp" && kind.id === "email"));
}
