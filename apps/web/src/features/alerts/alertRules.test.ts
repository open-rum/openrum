import { describe, expect, it } from "vitest";
import { alertMetrics } from "@/lib/api/alerts";
import {
  blankRule,
  conditionText,
  copyName,
  deliveryErrorText,
  formatMetricValue,
  metricText,
  ruleSummary,
  ruleTemplates,
  validateRule,
  withMetric,
} from "./alertRules";

describe("alert rule helpers", () => {
  it("describes a rule in one line with its unit", () => {
    expect(
      conditionText({
        metric: "error_rate",
        comparator: "gte",
        threshold: 2,
        windowMinutes: 5,
        resourceType: "",
        resourceHost: "",
      }),
    ).toBe("错误率 ≥ 2% · 5 分钟窗口");
    expect(formatMetricValue("lcp_p75", 2500)).toBe("2,500 ms");
    expect(formatMetricValue("error_count", 12)).toBe("12");
    expect(formatMetricValue("api_failure_rate", 3.456)).toBe("3.46%");
  });

  it("summarizes scope, condition, channels and cooldown", () => {
    const rule = { ...blankRule("production"), channelIds: ["a"] };
    expect(ruleSummary(rule, ["飞书·前端值班群"])).toBe(
      "当生产环境最近完成的 5 分钟固定窗口内，错误率 ≥ 2%时，通知 飞书·前端值班群。通知成功后，30 分钟内不重复通知。",
    );
    expect(ruleSummary({ ...rule, environment: "", cooldownMinutes: 60 }, [])).toContain(
      "所有环境",
    );
    expect(ruleSummary({ ...rule, channelIds: [] }, [])).toContain("只在控制台记录");
    expect(ruleSummary(rule, [])).not.toContain("延迟 2 分钟");
    expect(ruleSummary({ ...rule, comparator: "lt" }, [])).toContain(
      "延迟 2 分钟评估最近完成的窗口，避免上报延迟误报。",
    );
    expect(ruleSummary(rule, [], true)).toContain("暂无可用通知渠道");
    expect(ruleSummary(rule, [], true)).not.toContain("只在控制台记录");
  });

  it("validates like the backend", () => {
    expect(validateRule(blankRule("production"))).toEqual({ name: "请填写规则名称。" });
    const valid = { ...blankRule("production"), name: "错误率" };
    expect(validateRule(valid)).toEqual({});
    expect(validateRule({ ...valid, threshold: -1 }).threshold).toBeTruthy();
    expect(validateRule({ ...valid, threshold: Number.NaN }).threshold).toBeTruthy();
    // Errors per page view can exceed 100%, API failures cannot.
    expect(validateRule({ ...valid, threshold: 150 })).toEqual({});
    expect(
      validateRule({ ...valid, metric: "api_failure_rate", threshold: 150 }).threshold,
    ).toBeTruthy();
    expect(validateRule({ ...valid, windowMinutes: 7 }).windowMinutes).toBeTruthy();
    expect(validateRule({ ...valid, cooldownMinutes: 2 }).cooldownMinutes).toBeTruthy();
    expect(validateRule({ ...valid, environment: "Prod!" }).environment).toBeTruthy();
    expect(validateRule({ ...valid, name: "错".repeat(41) }).name).toBe("名称过长。");
    expect(
      validateRule({
        ...valid,
        channelIds: Array.from({ length: 11 }, (_, index) => String(index)),
      }).channelIds,
    ).toBeTruthy();
  });

  it("offers templates that are valid rules without channels", () => {
    const templates = ruleTemplates("production");
    expect(templates).toHaveLength(17);
    expect(new Set(templates.map((template) => template.rule.metric))).toEqual(
      new Set(alertMetrics),
    );
    expect(
      templates.filter((template) => template.recommended).map((template) => template.rule.name),
    ).toEqual(["生产错误率飙升", "API 失败率过高", "LCP 体验退化", "JS 脚本加载失败率过高"]);
    expect(new Set(templates.map((template) => template.id)).size).toBe(templates.length);
    for (const template of templates) {
      expect(validateRule(template.rule)).toEqual({});
      expect(template.rule.channelIds).toEqual([]);
    }
    expect(
      templates.find((template) => template.id === "error-rate-staging")?.rule.environment,
    ).toBe("staging");
    expect(templates.find((template) => template.id === "page-view-drop")?.rule.comparator).toBe(
      "lt",
    );
  });

  it("names copies without colliding", () => {
    expect(copyName("错误率", ["错误率"])).toBe("错误率 副本");
    expect(copyName("错误率", ["错误率", "错误率 副本"])).toBe("错误率 副本 2");
  });

  it("explains delivery failures in words", () => {
    expect(deliveryErrorText("feishu_keyword_mismatch")).toContain("OpenRUM");
    expect(deliveryErrorText("http_404")).toBe("目标地址返回 HTTP 404");
    expect(deliveryErrorText("something_new")).toBe("发送失败");
    expect(deliveryErrorText(undefined)).toBe("发送失败");
  });

  it("narrows static resource rules by type and host, and only those", () => {
    const resource = {
      ...withMetric({ ...blankRule("production"), name: "JS" }, "resource_failure_rate"),
      resourceType: "script",
      resourceHost: " CDN.Example.com ",
    };
    expect(resource.threshold).toBe(5);
    expect(validateRule(resource)).toEqual({});
    expect(metricText({ ...resource, resourceHost: "cdn.example.com" })).toBe(
      "静态资源失败率（JS · cdn.example.com）",
    );
    expect(ruleSummary(resource, [])).toBe(
      "当生产环境最近完成的 5 分钟固定窗口内，静态资源失败率（JS · cdn.example.com） ≥ 5%时，只在控制台记录，不发送通知。窗口内加载样本少于 20 次时不触发。",
    );
    expect(validateRule({ ...resource, threshold: 101 }).threshold).toBe(
      "静态资源失败率不会超过 100%。",
    );
    expect(validateRule({ ...resource, resourceType: "img" }).resourceType).toBeTruthy();
    for (const host of ["https://cdn.example.com", "cdn.example.com/app.js", "-cdn.example.com"])
      expect(validateRule({ ...resource, resourceHost: host }).resourceHost).toBeTruthy();
    expect(validateRule({ ...resource, resourceHost: "localhost:4173" })).toEqual({});

    // Another metric drops the filters it cannot use and takes its own default.
    const switched = withMetric(resource, "lcp_p75");
    expect(switched).toMatchObject({ threshold: 2500, resourceType: "", resourceHost: "" });
    expect(validateRule({ ...switched, resourceType: "script" }).resourceType).toBeTruthy();
    expect(withMetric(resource, "resource_p95")).toMatchObject({
      threshold: 3000,
      resourceType: "script",
    });
    expect(metricText({ ...switched, resourceType: "script" })).toBe("LCP P75");
  });
});
