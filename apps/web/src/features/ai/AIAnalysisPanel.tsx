import { tr, locale } from "@/i18n";
import { Link } from "@tanstack/react-router";
import { ArrowRightIcon, SparkleIcon } from "lucide-react";
import { docsUrl } from "@/lib/docs";
import { aiContextLine, aiPrompts, type AIPromptContext } from "./aiPrompts";

/** The AI popover: what MCP gives, questions worth asking here, and where to connect it. */
export function AIAnalysisPanel({
  projectId,
  ...context
}: AIPromptContext & { projectId: string }) {
  return (
    <div className="ai-panel">
      <header className="ai-panel__header">
        <h2>{tr("用 AI 助手直接分析监控数据")}</h2>
        <p>
          {tr("接入 OpenRUM MCP 后，可在 Cursor、Claude Code、Codex 等 AI 工具里直接提问排查。")}
        </p>
      </header>
      <section className="ai-panel__questions" aria-labelledby="ai-panel-questions">
        <div className="ai-panel__questions-heading">
          <h3 id="ai-panel-questions">{tr("你可以这样问")}</h3>
          <span title={tr("提问时 AI 会按这些范围查询")}>{aiContextLine(context)}</span>
        </div>
        <ul>
          {aiPrompts(context).map((question) => (
            <li key={question}>
              <SparkleIcon aria-hidden="true" />
              <span>{question}</span>
            </li>
          ))}
        </ul>
      </section>
      <footer className="ai-panel__footer">
        <Link
          to="/projects/$projectId/integrations"
          params={{ projectId }}
          className="btn btn-primary btn-sm"
        >
          {tr("前往接入 MCP")}
          <ArrowRightIcon className="size-3.5" aria-hidden="true" />
        </Link>
        <a
          className="link link-hover text-sm text-base-content/70"
          href={docsUrl("product/mcp/", locale)}
          target="_blank"
          rel="noreferrer"
        >
          {tr("配置文档")}
        </a>
      </footer>
    </div>
  );
}
