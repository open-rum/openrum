import { tr } from "@/i18n/releases";
import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { FlaskConicalIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { sourceMapFailureLabel } from "@/features/issues/sourceMapFailures";
import { shortScriptPath } from "@/features/issues/stackFrames";
import { testSourceMap, type Release } from "@/lib/api/releases";
import { ArtifactStatus } from "./ArtifactStatus";
import { expectedArtifactName, parseStackFrameInput, type SampleFrame } from "./releaseLinks";
import { describeUploadError } from "./uploadQueue";

export function MatchTester({
  projectId,
  release,
  initialFrame,
}: {
  projectId: string;
  release?: Release;
  initialFrame?: SampleFrame;
}) {
  const [url, setURL] = useState(initialFrame?.url ?? "https://example.com/assets/app.js");
  const [line, setLine] = useState(initialFrame?.line ?? "1");
  const [column, setColumn] = useState(initialFrame?.column ?? "0");
  const match = useMutation({
    mutationFn: () =>
      testSourceMap(projectId, {
        release: release?.version ?? "",
        dist: release?.dist ?? "",
        stack: `at OpenRUMTest (${url}:${line}:${column})`,
      }),
  });
  const firstFrame = match.data?.frames[0];
  const original = match.data?.frames.find((item) => item.original)?.original;
  const failure =
    sourceMapFailureLabel(firstFrame?.failure) ?? sourceMapFailureLabel(match.data?.failure);

  function handleUrlChange(value: string) {
    const parsed = parseStackFrameInput(value);
    if (parsed) {
      setURL(parsed.url);
      setLine(parsed.line);
      setColumn(parsed.column);
      return;
    }
    setURL(value);
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{tr("匹配测试")}</CardTitle>
        <CardDescription>
          {release
            ? tr(
                "用 {0}{1} 的 Source Map 还原一个生产位置，支持直接粘贴堆栈帧自动拆分。",
                release.version,
                release.dist ? `${tr("（")}dist ${release.dist}${tr("）")}` : "",
              )
            : tr("先选择一个版本，再输入或粘贴生产报错堆栈位置。")}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <Field>
          <FieldLabel htmlFor="match-tester-url">{tr("脚本 URL 或堆栈帧")}</FieldLabel>
          <Input
            id="match-tester-url"
            value={url}
            placeholder={tr("https://example.com/assets/app.js 或粘贴 at fn (url:行:列)")}
            onChange={(event) => handleUrlChange(event.target.value)}
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="match-tester-line">{tr("行")}</FieldLabel>
            <Input
              id="match-tester-line"
              inputMode="numeric"
              value={line}
              onChange={(event) => setLine(event.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="match-tester-column">{tr("列")}</FieldLabel>
            <Input
              id="match-tester-column"
              inputMode="numeric"
              value={column}
              onChange={(event) => setColumn(event.target.value)}
            />
          </Field>
        </div>
        <div>
          <Button
            type="button"
            variant="outline"
            disabled={!release || match.isPending}
            onClick={() => match.mutate()}
          >
            <FlaskConicalIcon />
            {match.isPending ? tr("测试中…") : tr("测试匹配")}
          </Button>
        </div>
        {match.data ? (
          <div className="flex items-center gap-2.5 rounded-box border border-base-300 bg-base-200/60 px-3.5 py-2.5">
            <ArtifactStatus status={original ? "ready" : "failed"} />
            <strong
              className="min-w-0 truncate font-mono text-xs font-medium text-base-content"
              title={
                original ? `${original.source}:${original.line}:${original.column}` : undefined
              }
            >
              {original
                ? `${shortScriptPath(original.source)}:${original.line}:${original.column}`
                : (failure ?? tr("没有匹配位置"))}
            </strong>
          </div>
        ) : null}
        {match.data && !original && firstFrame?.failure === "missing_artifact" ? (
          <p className="text-xs leading-5 text-base-content/70">
            {tr("期望的匹配名是脚本 URL 路径加 .map，例如")}{" "}
            <code className="rounded-selector bg-base-200 px-1.5 py-0.5 font-mono text-xs text-base-content">
              {expectedArtifactName(url) ?? "assets/app.js.map"}
            </code>
            {tr("。")}
          </p>
        ) : null}
        {match.error ? (
          <p className="text-sm text-error" role="alert">
            {tr("测试失败：")}
            {describeUploadError(match.error).message}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}
