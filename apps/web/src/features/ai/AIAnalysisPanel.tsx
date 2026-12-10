import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { CheckIcon, CopyIcon, ExternalLinkIcon } from "lucide-react";
import { docsUrl } from "@/lib/docs";
import { aiPrompts, type AIPromptContext } from "./aiPrompts";

/** The AI analysis popover's body: why MCP, questions for this page, and how to connect. */
export function AIAnalysisPanel({
  projectId,
  ...context
}: AIPromptContext & { projectId: string }) {
  const prompts = aiPrompts(context);
  const [copied, setCopied] = useState<number | null>(null);
  useEffect(() => {
    if (copied === null) return undefined;
    const timer = window.setTimeout(() => setCopied(null), 1600);
    return () => window.clearTimeout(timer);
  }, [copied]);
  return (
    <div className="ai-panel">
      <header className="ai-panel__header">
        <h2>用 AI 分析当前数据（MCP）</h2>
        <p>
          接入 OpenRUM MCP 后，Cursor、Claude、Codex
          等工具可用自然语言直接查询项目的真实用户监控数据。
        </p>
      </header>
      <ol className="ai-panel__prompts" aria-label="推荐提问">
        {prompts.map((item, index) => (
          <li key={item.title}>
            <div className="min-w-0">
              <strong>{item.title}</strong>
              <p>{item.prompt}</p>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-xs shrink-0"
              aria-label={`复制提问：${item.title}`}
              onClick={() => {
                void navigator.clipboard?.writeText(item.prompt).then(() => setCopied(index));
              }}
            >
              {copied === index ? (
                <>
                  <CheckIcon className="size-3.5 text-success" aria-hidden="true" />
                  已复制
                </>
              ) : (
                <>
                  <CopyIcon className="size-3.5" aria-hidden="true" />
                  复制提问
                </>
              )}
            </button>
          </li>
        ))}
      </ol>
      <footer className="ai-panel__footer">
        <Link
          to="/projects/$projectId/integrations"
          params={{ projectId }}
          className="btn btn-primary btn-sm"
        >
          接入 MCP
        </Link>
        <a
          className="link link-hover inline-flex items-center gap-1 text-sm"
          href={docsUrl("product/mcp/", "zh")}
          target="_blank"
          rel="noreferrer"
        >
          MCP 文档
          <ExternalLinkIcon className="size-3.5" aria-hidden="true" />
        </a>
      </footer>
    </div>
  );
}
