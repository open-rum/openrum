import { describe, expect, it } from "vitest";
import { channelKind, channelKinds } from "./channelKinds";

describe("channel kinds", () => {
  it("offers Feishu, DingTalk, Slack and Webhook today and shows the rest as coming soon", () => {
    const available = channelKinds
      .filter((kind) => kind.status === "available")
      .map((kind) => kind.id);
    // Must match the registry in internal/notify/kinds.go.
    expect(available).toEqual(["feishu", "dingtalk", "slack", "webhook"]);
    const soon = channelKinds.filter((kind) => kind.status === "soon").map((kind) => kind.id);
    expect(soon).toEqual(["wecom", "email"]);
    for (const kind of channelKinds.filter((item) => item.status === "soon"))
      expect(kind.fields).toEqual([]);
  });

  it("accepts only Feishu or Lark bot hooks for Feishu", () => {
    const hook = channelKind("feishu")!.fields.find((field) => field.key === "webhookUrl")!;
    expect(hook.validate!("https://open.feishu.cn/open-apis/bot/v2/hook/abc")).toBeNull();
    expect(hook.validate!("https://open.larksuite.com/open-apis/bot/v2/hook/abc")).toBeNull();
    expect(hook.validate!("https://hooks.example.com/abc")).not.toBeNull();
    expect(hook.validate!("http://open.feishu.cn/open-apis/bot/v2/hook/abc")).not.toBeNull();
    expect(channelKind("feishu")!.fields.find((field) => field.key === "secret")!.required).toBe(
      false,
    );
  });

  it("accepts only DingTalk robot webhooks with an access_token", () => {
    const hook = channelKind("dingtalk")!.fields.find((field) => field.key === "webhookUrl")!;
    expect(hook.validate!("https://oapi.dingtalk.com/robot/send?access_token=abc123")).toBeNull();
    expect(hook.validate!("https://oapi.dingtalk.com/robot/send")).not.toBeNull();
    expect(hook.validate!("https://hooks.example.com/robot/send?access_token=abc")).not.toBeNull();
    expect(hook.validate!("http://oapi.dingtalk.com/robot/send?access_token=abc")).not.toBeNull();
    expect(channelKind("dingtalk")!.fields.find((field) => field.key === "secret")!.required).toBe(
      false,
    );
  });

  it("accepts only Slack incoming webhook URLs", () => {
    const hook = channelKind("slack")!.fields.find((field) => field.key === "webhookUrl")!;
    expect(
      hook.validate!("https://hooks.slack.com/services/T123/B456/example-token"),
    ).toBeNull();
    expect(hook.validate!("https://hooks.slack-gov.com/services/T1/B2/C3")).toBeNull();
    expect(hook.validate!("https://hooks.slack.com/services/T1/B2")).not.toBeNull();
    expect(hook.validate!("https://hooks.example.com/services/T1/B2/C3")).not.toBeNull();
  });

  it("maps stored SMTP channels onto the email kind", () => {
    expect(channelKind("smtp")?.id).toBe("email");
  });
});
