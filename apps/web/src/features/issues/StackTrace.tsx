import { tr } from "@/i18n/issues";
import { useState } from "react";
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
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { EventDetail } from "@/lib/api/issues";
import { displayFrames, type OriginalPosition } from "./displayFrames";
import { tokenizeCodeLine } from "./highlightCode";
import { SourceMapGuidance } from "./SourceMapGuidance";
import { writeClipboardText } from "@/lib/clipboard";

export function StackTrace({ event }: { event: EventDetail }) {
  const mapped = event.mappedStack;
  const rawText = event.originalStack || mapped?.raw || "";
  const frames = displayFrames(event);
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

  return (
    <div className="issue-stack">
      <div className="stack-exception">
        <p className="stack-error">
          <strong>{event.errorType}</strong>
          {event.errorMessage ? `: ${event.errorMessage}` : null}
        </p>
        <div className="stack-badges">
          <Badge variant={event.handled ? "outline" : "destructive"}>
            {event.handled ? tr("已捕获") : tr("未捕获")}
          </Badge>
          {event.errorMechanism ? <Badge variant="outline">{event.errorMechanism}</Badge> : null}
          {mapped?.status ? (
            <Badge variant={mapped.status === "mapped" ? "secondary" : "warning"}>
              {mapped.status === "mapped"
                ? tr("已还原源码")
                : mapped.status === "partial"
                  ? tr("部分还原")
                  : tr("未还原")}
            </Badge>
          ) : null}
        </div>
      </div>
      <SourceMapGuidance event={event} />
      <div className="stack-toolbar">
        {/* Only offer the switch when hiding dependency frames actually changes the list. */}
        {appFrames > 0 && appFrames < frames.length && !raw ? (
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
          {frames.length > 1 && !raw ? (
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
          ) : null}
          <Button
            type="button"
            size="sm"
            variant={raw ? "secondary" : "outline"}
            aria-pressed={raw}
            disabled={!frames.length}
            onClick={() => setRaw((current) => !current)}
          >
            {tr("原始文本")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!rawText && !frames.length}
            onClick={() => void copyStack()}
          >
            {copied ? (
              <CheckIcon data-icon="inline-start" aria-hidden="true" />
            ) : (
              <CopyIcon data-icon="inline-start" aria-hidden="true" />
            )}
            {copied ? tr("已复制") : tr("复制堆栈")}
          </Button>
        </div>
      </div>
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
                        <span className="stack-frame__joiner">{tr(" 位于")} </span>
                        <span className="stack-frame__position">{position.join(":")}</span>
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
