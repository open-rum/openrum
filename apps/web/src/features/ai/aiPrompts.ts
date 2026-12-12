import { tr } from "@/i18n";
/**
 * Questions to ask an AI client connected to OpenRUM MCP about the page the reader is on.
 * They are short and natural; the project, range and environment are shown once beside them
 * (aiContextLine), not repeated in every question.
 */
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

/** "Shop · 最近 24 小时 · production": what the questions are about, said once. */
export function aiContextLine(
  context: Pick<AIPromptContext, "projectName" | "range" | "environment">,
) {
  return [context.projectName, context.range, context.environment ?? tr("全部环境")].join(" · ");
}

const questions: Record<AIPage, string[]> = {
  resources: [
    tr("哪些静态资源最慢、失败最多？主要卡在哪些地区和 CDN？"),
    tr("失败最多的资源是从哪个版本开始出问题的？帮我找个典型会话看看。"),
    tr("哪些 JS / CSS 缓存命中率低、体积又大？该怎么优化？"),
  ],
  apis: [
    tr("哪些接口失败率最高、P95 最慢？"),
    tr("和上周期比，哪些接口明显变慢了？影响了哪些页面？"),
    tr("找一个接口报错的用户会话，还原他当时在做什么。"),
  ],
  issues: [
    tr("最近新增的异常里，哪个影响的用户最多？"),
    tr("这个高频报错一般在什么操作之后出现？"),
    tr("上次发版之后有哪些异常回归了？"),
  ],
  performance: [
    tr("LCP 和 INP 最差的是哪几个页面？"),
    tr("这些慢页面是被哪些接口或静态资源拖慢的？"),
    tr("和上周期比，哪些页面的体验变差了？"),
  ],
  sessions: [
    tr("找几个遇到报错或慢请求的会话，还原用户的操作路径。"),
    tr("用户 user.id=<ID> 最近都做了什么，遇到了哪些问题？"),
    tr("哪些会话出现了静态资源加载失败？"),
  ],
  default: [
    tr("总结一下项目最近 24 小时的健康状况，最大的风险是什么？"),
    tr("和上周期比，哪些指标变化最大？"),
    tr("日志里最近冒出了哪些新的警告和错误？"),
  ],
};

export function aiPrompts(context: AIPromptContext): string[] {
  const page = aiPage(context.pathname);
  const name = context.resourceUrl ? fileName(context.resourceUrl) : undefined;
  if (page === "resources" && name) {
    return [
      tr("{0} 为什么慢或加载失败？集中在哪些地区、页面和版本？", name),
      ...questions.resources,
    ];
  }
  return questions[page];
}

function fileName(url: string) {
  try {
    return new URL(url).pathname.split("/").filter(Boolean).at(-1) ?? url;
  } catch {
    return url;
  }
}
