/**
 * Questions to ask an AI client connected to OpenRUM MCP, phrased for the page the reader is
 * on. Each names the project, the time window and the environment so the answer reads the
 * same data the page shows.
 */
export type AIPrompt = { title: string; prompt: string };

export type AIPromptContext = {
  pathname: string;
  projectName: string;
  /** The analysis window in words, such as "最近 24 小时". */
  range: string;
  environment?: string;
  /** The resource open in the Resources drawer, when there is one. */
  resourceUrl?: string;
};

export type AIPage = "resources" | "apis" | "issues" | "performance" | "sessions" | "default";

export function aiPage(pathname: string): AIPage {
  const section = pathname.match(/^\/projects\/[^/]+\/([^/]+)/)?.[1] ?? pathname.split("/")[1];
  if (section === "resources" || section === "apis" || section === "issues") return section;
  if (section === "performance" || section === "sessions") return section;
  return "default";
}

export function aiPrompts(context: AIPromptContext): AIPrompt[] {
  // Leading space: the scope follows Chinese text, and Latin words take a space around them.
  const scope = ` OpenRUM 项目「${context.projectName}」${context.range}${
    context.environment ? `（${context.environment} 环境）` : "（全部环境）"
  }`;
  switch (aiPage(context.pathname)) {
    case "resources":
      return [
        ...(context.resourceUrl
          ? [
              {
                title: "排查当前资源",
                prompt: `用 OpenRUM MCP 查${scope}静态资源 ${context.resourceUrl} 的加载失败样本：按国家/地区、页面和发版版本归纳失败与慢加载，并用 get_session 还原一个典型会话。`,
              },
            ]
          : []),
        {
          title: "最慢与失败率最高的资源",
          prompt: `用 OpenRUM MCP 排查${scope}最慢和失败率最高的静态资源，说明拖慢的国家/地区与 CDN 域名，并给出优先处理顺序。`,
        },
        {
          title: "失败资源对应的会话与版本",
          prompt: `用 OpenRUM MCP 找出${scope}失败最多的静态资源，查看失败样本，定位对应会话与发版版本，判断是否由某次发布引入。`,
        },
        {
          title: "缓存命中率低的 JS/CSS",
          prompt: `用 OpenRUM MCP 找出${scope}缓存命中率低、体积大的 JS 和 CSS 资源，并给出缓存与拆包优化建议。`,
        },
      ].slice(0, 4);
    case "apis":
      return [
        {
          title: "失败率最高与最慢的接口",
          prompt: `用 OpenRUM MCP 排查${scope}失败率最高和 P95 最慢的接口，并关联出现报错的会话。`,
        },
        {
          title: "接口耗时异常",
          prompt: `用 OpenRUM MCP 对比${scope}与上一周期的接口耗时，找出明显变慢的接口及其影响的页面。`,
        },
        {
          title: "失败请求的用户路径",
          prompt: `用 OpenRUM MCP 列出${scope}失败最多的接口的失败请求，用 get_session 还原一个受影响用户的操作路径。`,
        },
      ];
    case "issues":
      return [
        {
          title: "影响最大的新增异常",
          prompt: `用 OpenRUM MCP 汇总${scope}影响用户最多的新增异常，按优先级排序并说明判断依据。`,
        },
        {
          title: "高频报错的用户路径",
          prompt: `用 OpenRUM MCP 找出${scope}发生最频繁的报错，用 get_session 还原典型用户会话路径，推断触发条件。`,
        },
        {
          title: "发版后的回归",
          prompt: `用 OpenRUM MCP 查看${scope}最近版本引入或回归的异常，列出受影响的版本与页面。`,
        },
      ];
    case "performance":
      return [
        {
          title: "体验最差的页面",
          prompt: `用 OpenRUM MCP 找出${scope}LCP 和 INP 最差的页面路由，并关联同页面的慢接口和慢静态资源。`,
        },
        {
          title: "性能回归",
          prompt: `用 OpenRUM MCP 对比${scope}与上一周期的 Web Vitals，找出变差的页面和可能的原因。`,
        },
        {
          title: "慢资源拖累首屏",
          prompt: `用 OpenRUM MCP 查${scope}首屏最慢的页面加载了哪些慢静态资源，给出优化建议。`,
        },
      ];
    case "sessions":
      return [
        {
          title: "典型异常会话",
          prompt: `用 OpenRUM MCP 找出${scope}包含报错或慢请求的典型用户会话，用 get_session 还原操作路径。`,
        },
        {
          title: "某个用户的访问",
          prompt: `用 OpenRUM MCP 查${scope}用户 user.id=<用户ID> 的会话，按时间说明他做了什么、遇到了哪些问题。`,
        },
        {
          title: "资源加载失败的会话",
          prompt: `用 OpenRUM MCP 找出${scope}出现静态资源加载失败的会话，说明失败资源与所在页面。`,
        },
      ];
    default:
      return [
        {
          title: "核心健康度总结",
          prompt: `用 OpenRUM MCP 总结${scope}的核心健康度：错误、慢接口、慢静态资源与 Web Vitals 的 Top 风险，并给出优先处理建议。`,
        },
        {
          title: "最值得关注的变化",
          prompt: `用 OpenRUM MCP 对比${scope}与上一周期，列出变化最大的指标及其原因线索。`,
        },
        {
          title: "日志里的新问题",
          prompt: `用 OpenRUM MCP 查看${scope}新出现的警告和错误日志，并关联对应的会话和异常。`,
        },
      ];
  }
}
