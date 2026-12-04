import { useState } from "react";
import { CheckCircle2Icon, CheckIcon, CopyIcon, KeyRoundIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { docsUrl } from "@/lib/docs";
import { cliQuickStartSnippet, quickStartSnippet } from "./releaseLinks";

export function QuickStart({ projectId }: { projectId: string }) {
  const [mode, setMode] = useState<"vite" | "cli">("vite");
  const [copied, setCopied] = useState(false);

  const viteCode = quickStartSnippet(window.location.origin, projectId);
  const cliCode = cliQuickStartSnippet(window.location.origin, projectId);
  const activeCode = mode === "vite" ? viteCode : cliCode;

  async function copySnippet() {
    try {
      await navigator.clipboard.writeText(activeCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be unavailable in insecure contexts; leave the code selectable.
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>CI 自动上传</CardTitle>
        <CardDescription>
          构建结束后自动上传隐藏的 Source Map，并从公开目录删除 .map 与 sourceMappingURL 注释。
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        <Tabs
          value={mode}
          onValueChange={(value) => {
            setMode(value === "cli" ? "cli" : "vite");
            setCopied(false);
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <TabsList>
              <TabsTrigger value="vite">Vite（React / Vue / Astro）</TabsTrigger>
              <TabsTrigger value="cli">CLI（Next.js / Webpack / 其他）</TabsTrigger>
            </TabsList>
            <Button type="button" variant="outline" size="sm" onClick={() => void copySnippet()}>
              {copied ? <CheckIcon /> : <CopyIcon />}
              {copied ? "已复制" : "复制代码"}
            </Button>
          </div>
          <TabsContent value="vite" className="mt-3">
            <CodeMockup code={viteCode} mode="lines" />
          </TabsContent>
          <TabsContent value="cli" className="mt-3">
            <CodeMockup code={cliCode} mode="shell" />
          </TabsContent>
        </Tabs>
        <div className="flex flex-col gap-2 pt-1 text-xs leading-5 text-base-content/70">
          <p className="flex items-start gap-2">
            <KeyRoundIcon
              className="mt-0.5 size-4 shrink-0 text-base-content/70"
              aria-hidden="true"
            />
            <span>
              在 CI 中把上传令牌设为{" "}
              <code className="rounded-selector bg-base-200 px-1.5 py-0.5 font-mono text-xs text-base-content">
                OPENRUM_UPLOAD_TOKEN
              </code>
              ；仅在设置该环境变量时启用上传，不影响本地开发与构建。
            </span>
          </p>
          <p className="flex items-start gap-2">
            <CheckCircle2Icon className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
            <span>
              release 与 dist 必须与 SDK 的{" "}
              <code className="rounded-selector bg-base-200 px-1.5 py-0.5 font-mono text-xs text-base-content">
                init()
              </code>{" "}
              一致。{" "}
              <a
                className="link"
                href={docsUrl("sdk/source-maps/", "zh")}
                target="_blank"
                rel="noreferrer"
              >
                查看文档
              </a>
            </span>
          </p>
        </div>
      </CardContent>
    </Card>
  );
}

function CodeMockup({ code, mode }: { code: string; mode: "lines" | "shell" }) {
  const lines = code.split("\n");
  return (
    <div className="mockup-code w-full border border-base-300 text-xs leading-relaxed">
      {lines.map((line, index) => {
        if (mode === "lines") {
          return (
            <pre key={index} data-prefix={String(index + 1)}>
              <code>{line || " "}</code>
            </pre>
          );
        }
        const trimmed = line.trim();
        const continued = index > 0 && lines[index - 1].trimEnd().endsWith("\\");
        const isComment = trimmed.startsWith("#");
        const prefix = !trimmed || isComment ? undefined : continued ? ">" : "$";
        return (
          <pre
            key={index}
            data-prefix={prefix}
            className={isComment ? "text-neutral-content/60" : undefined}
          >
            <code>{line || " "}</code>
          </pre>
        );
      })}
    </div>
  );
}
