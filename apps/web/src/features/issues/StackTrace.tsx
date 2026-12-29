import { tr } from "@/i18n/issues";
import { useState, type ReactNode } from "react";
import {
  AlertTriangleIcon,
  ArrowDownUpIcon,
  CheckIcon,
  ChevronDownIcon,
  CopyIcon,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { EventDetail } from "@/lib/api/issues";
import type { SDKPlatform } from "@/lib/api/projects";
import { displayFrames, type OriginalPosition } from "./displayFrames";
import { tokenizeCodeLine } from "./highlightCode";
import { SourceMapGuidance } from "./SourceMapGuidance";
import { writeClipboardText } from "@/lib/clipboard";

export function StackTrace({
  event,
  sdkPlatform,
  renderSection,
}: {
  event: EventDetail;
  sdkPlatform?: SDKPlatform;
  renderSection?: (actions: ReactNode, body: ReactNode) => ReactNode;
}) {
  const mapped = event.mappedStack;
  const rawText = event.originalStack || mapped?.raw || "";
  const frames = displayFrames(event);
  const culprit = frames.find((frame) => !frame.library) ?? frames[0];
  const appFrames = frames.filter((frame) => !frame.library).length;
  const [scope, setScope] = useState<"app" | "full">(appFrames ? "app" : "full");
  const [raw, setRaw] = useState(frames.length === 0);
  const [copied, setCopied] = useState(false);
  // Browsers report the most recent call first; 最早调用在前 reads it bottom-up.
  const [order, setOrder] = useState<"recent" | "oldest">("recent");
  const scoped = scope === "app" ? frames.filter((frame) => !frame.library) : frames;
  const visible = order === "recent" ? scoped : [...scoped].reverse();
  const [expanded, setExpanded] = useState<Set<number>>(() => {
    const first = frames.findIndex((frame) => frame.source && !frame.library);
    return new Set(first >= 0 ? [first] : []);
  });
  const toggle = (index: number) =>
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  const copyStack = async () => {
    const headline = event.errorMessage
      ? `${event.errorType}: ${event.errorMessage}`
      : event.errorType;
    const formattedFrames = frames
      .map((frame) => {
        const position = [frame.line, frame.column].filter((part) => part !== undefined).join(":");
        const loc = position ? `${frame.location}:${position}` : frame.location;
        return `    at ${frame.function || "<anonymous>"} (${loc})`;
      })
      .join("\n");
    const payload = rawText || (formattedFrames ? `${headline}\n${formattedFrames}` : headline);
    try {
      await writeClipboardText(payload);
      setCopied(true);
      toast.success(tr("堆栈已复制"));
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error(tr("复制失败，请手动复制"));
    }
  };

  const actions = (
    <>
      <Button
        type="button"
        size="sm"
        variant={raw ? "secondary" : "ghost"}
        aria-pressed={raw}
        disabled={!frames.length || !rawText}
        onClick={() => setRaw((current) => !current)}
      >
        {tr("原始文本")}
      </Button>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        aria-label={copied ? tr("已复制") : tr("复制堆栈")}
        title={tr("复制堆栈")}
        disabled={!rawText && !frames.length}
        onClick={() => void copyStack()}
      >
        {copied ? (
          <CheckIcon data-icon="inline-start" aria-hidden="true" />
        ) : (
          <CopyIcon data-icon="inline-start" aria-hidden="true" />
        )}
        <span className="stack-copy-label">{copied ? tr("已复制") : tr("复制堆栈")}</span>
      </Button>
    </>
  );
  const body = (
    <div className="issue-stack">
      <div className="stack-exception">
        <span className="stack-error">
          <strong>{event.errorType}</strong>
          {event.errorMessage ? `: ${event.errorMessage}` : null}
        </span>{" "}
        <StackBadges event={event} />
      </div>
      <SourceMapGuidance event={event} sdkPlatform={sdkPlatform} />
      {frames.length > 1 && !raw ? (
        <div className="stack-toolbar">
          {/* Only offer the switch when hiding dependency frames actually changes the list. */}
          {appFrames > 0 && appFrames < frames.length ? (
            <ToggleGroup
              type="single"
              size="sm"
              variant="outline"
              value={scope}
              onValueChange={(value) => value && setScope(value as "app" | "full")}
              aria-label={tr("调用帧范围")}
            >
              <ToggleGroupItem value="app" disabled={!appFrames}>
                {tr("应用代码")}
              </ToggleGroupItem>
              <ToggleGroupItem value="full">{tr("完整堆栈")}</ToggleGroupItem>
            </ToggleGroup>
          ) : (
            <span />
          )}
          <div className="stack-toolbar__end">
            <Button
              type="button"
              size="sm"
              variant="outline"
              title={tr("切换调用顺序")}
              onClick={() => setOrder((current) => (current === "recent" ? "oldest" : "recent"))}
            >
              <ArrowDownUpIcon data-icon="inline-start" />
              {order === "recent" ? tr("最近调用在前") : tr("最早调用在前")}
            </Button>
          </div>
        </div>
      ) : null}
      {raw ? (
        <pre className="raw-stack">
          <code>{rawText || tr("此事件没有堆栈。")}</code>
        </pre>
      ) : (
        <ol
          className="stack-frames"
          aria-label={mapped?.frames.length ? tr("映射后的调用帧") : tr("调用帧")}
        >
          {visible.map((frame) => {
            const index = frames.indexOf(frame);
            const open = expanded.has(index);
            const position = [frame.line, frame.column].filter((part) => part !== undefined);
            return (
              <li
                key={`${frame.location}:${frame.line}:${frame.column}:${index}`}
                data-library={frame.library || undefined}
                data-culprit={frame === culprit || undefined}
                title={frame.failure}
              >
                <button
                  type="button"
                  className="stack-frame__row"
                  aria-expanded={open}
                  onClick={() => toggle(index)}
                >
                  <span className="stack-frame__text">
                    <span className="stack-frame__file" title={frame.location}>
                      {frame.file}
                    </span>
                    <span className="stack-frame__joiner">{tr(" 中的")} </span>
                    <span className="stack-frame__function">{frame.function || "anonymous"}</span>
                    {position.length ? (
                      <>
                        <span className="whitespace-nowrap">
                          <span className="stack-frame__joiner">{tr(" 位于")} </span>
                          <span className="stack-frame__position">{position.join(":")}</span>
                        </span>
                      </>
                    ) : null}
                  </span>
                  {frame.library ? <span className="stack-frame__tag">{tr("依赖")}</span> : null}
                  {frame.failure ? (
                    <AlertTriangleIcon className="stack-frame__warning" aria-label={tr("未还原")} />
                  ) : null}
                  <ChevronDownIcon className="stack-frame__chevron" aria-hidden="true" />
                </button>
                {open ? (
                  <div className="stack-frame__detail">
                    {frame.failure ? (
                      <p className="stack-frames__failure">{frame.failure}</p>
                    ) : null}
                    <SourceContext source={frame.source} location={frame.location} />
                  </div>
                ) : frame.failure ? (
                  <p className="stack-frames__failure">{frame.failure}</p>
                ) : null}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
  return renderSection ? (
    renderSection(actions, body)
  ) : (
    <>
      {actions}
      {body}
    </>
  );
}

const mechanismLabels = new Map([
  ["onerror", tr("JavaScript 运行时异常")],
  ["window.onerror", tr("JavaScript 运行时异常")],
  ["onunhandledrejection", tr("Promise 未处理异常")],
  ["unhandledrejection", tr("Promise 未处理异常")],
  ["resource", tr("资源加载异常")],
  ["custom", tr("自定义上报")],
  ["react.error_boundary", tr("React 错误边界")],
  ["react.caught_error", tr("React 捕获异常")],
  ["react.root_error", tr("React 根组件异常")],
  ["vue.error_handler", tr("Vue 异常处理器")],
  ["console.error", tr("控制台错误")],
  ["handled", tr("应用处理异常")],
]);

function StackBadges({ event }: { event: EventDetail }) {
  const source = event.errorMechanism;
  return (
    <TooltipProvider delayDuration={150} disableHoverableContent>
      <span className="stack-badges">
        <StackBadge
          tone={event.handled ? "info" : "error"}
          label={event.handled ? tr("已捕获") : tr("未捕获")}
          hint={
            event.handled
              ? tr("应用或框架已捕获该异常。")
              : tr("SDK 将该异常标记为未捕获，可能影响正常运行。")
          }
          field={`handled = ${event.handled}`}
        />
        {source && (
          <StackBadge
            tone="neutral"
            label={mechanismLabels.get(source) ?? source}
            hint={tr("上报来源")}
            field={`errorMechanism = ${source}`}
          />
        )}
        {event.mappedStack?.status === "mapped" && (
          <StackBadge
            tone="success"
            label={tr("已还原源码")}
            hint={tr("已通过 Source Map 定位到原始代码。")}
            field="mappedStack.status = mapped"
          />
        )}
      </span>
    </TooltipProvider>
  );
}

function StackBadge({
  tone,
  label,
  hint,
  field,
}: {
  tone: "info" | "error" | "neutral" | "success";
  label: string;
  hint: string;
  field: string;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge variant="outline" data-tone={tone} tabIndex={0}>
          {label}
        </Badge>
      </TooltipTrigger>
      <TooltipContent sideOffset={5} className="flex-col items-start gap-1 rounded-lg px-3 py-2">
        {hint}
        <code className="max-w-full [overflow-wrap:anywhere]">{field}</code>
      </TooltipContent>
    </Tooltip>
  );
}

function SourceContext({ source, location }: { source?: OriginalPosition; location: string }) {
  if (!source) {
    return (
      <p className="source-note">
        {tr("压缩后的位置 ")}
        <code>{location}</code>
        {tr("。上传这个版本的 Source Map 后可查看源码。")}
      </p>
    );
  }
  const lines = source.sourceContent?.split("\n") ?? [];
  if (!lines.length) {
    return <p className="source-note">{tr("Source Map 未包含 sourcesContent，无法显示源码。")}</p>;
  }
  const from = Math.max(0, source.line - 4);
  const to = Math.min(lines.length, source.line + 3);
  return (
    <div className="source-context" aria-label={tr("源码 {0}", source.source)}>
      <pre>
        <code>
          {lines.slice(from, to).map((line, offset) => {
            const lineNumber = from + offset + 1;
            const tokens = line ? tokenizeCodeLine(line) : [];
            return (
              <span
                key={lineNumber}
                className={lineNumber === source.line ? "is-error-line" : undefined}
              >
                <b>{lineNumber}</b>
                {tokens.length
                  ? tokens.map((token, tokenIndex) =>
                      token.kind === "plain" ? (
                        token.text
                      ) : (
                        <span key={tokenIndex} className={`code-tok-${token.kind}`}>
                          {token.text}
                        </span>
                      ),
                    )
                  : " "}
                {"\n"}
              </span>
            );
          })}
        </code>
      </pre>
    </div>
  );
}
