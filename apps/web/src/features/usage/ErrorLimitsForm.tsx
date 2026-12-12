import { tr } from "@/i18n/settings";
import { formatLocale } from "@/i18n";
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { canManageProjects, updateProject, type Project } from "@/lib/api/projects";
import {
  errorLimitBounds,
  parseErrorLimit,
  sdkErrorLimitDefaults,
  type ErrorLimitField,
} from "./errorLimits";

const fields: Array<{
  field: ErrorLimitField;
  id: string;
  label: string;
  unit: string;
  hint: string;
}> = [
  {
    field: "errorDedupeWindowMs",
    id: "error-dedupe-window",
    label: tr("重复错误合并窗口"),
    unit: tr("毫秒"),
    hint: tr("窗口内类型、消息和首个堆栈帧相同的错误只上报一次，并记录重复次数。0 表示不合并。"),
  },
  {
    field: "maxErrorsPerMinute",
    id: "max-errors-per-minute",
    label: tr("每分钟错误上限"),
    unit: tr("个/分钟"),
    hint: tr("每个页面每分钟最多上报的错误数，超出部分将被丢弃。重复次数汇总不计入上限。"),
  },
];

function textOf(value: number | null | undefined) {
  return value === null || value === undefined ? "" : String(value);
}

export function ErrorLimitsForm({ project }: { project: Project }) {
  const queryClient = useQueryClient();
  const canManage = canManageProjects(project.role);
  const [saved, setSaved] = useState(project);
  const [values, setValues] = useState<Record<ErrorLimitField, string>>({
    errorDedupeWindowMs: textOf(project.errorDedupeWindowMs),
    maxErrorsPerMinute: textOf(project.maxErrorsPerMinute),
  });
  const parsed = {
    errorDedupeWindowMs: parseErrorLimit("errorDedupeWindowMs", values.errorDedupeWindowMs),
    maxErrorsPerMinute: parseErrorLimit("maxErrorsPerMinute", values.maxErrorsPerMinute),
  };
  const invalid = Boolean(parsed.errorDedupeWindowMs.error || parsed.maxErrorsPerMinute.error);
  const changed =
    parsed.errorDedupeWindowMs.value !== (saved.errorDedupeWindowMs ?? null) ||
    parsed.maxErrorsPerMinute.value !== (saved.maxErrorsPerMinute ?? null);
  const mutation = useMutation({
    mutationFn: () =>
      updateProject(project.id, {
        errorDedupeWindowMs: parsed.errorDedupeWindowMs.value,
        maxErrorsPerMinute: parsed.maxErrorsPerMinute.value,
      }),
    onSuccess: (updated) => {
      setSaved(updated);
      setValues({
        errorDedupeWindowMs: textOf(updated.errorDedupeWindowMs),
        maxErrorsPerMinute: textOf(updated.maxErrorsPerMinute),
      });
      queryClient.setQueryData(["project", project.id], updated);
    },
  });
  const disabled = !canManage || mutation.isPending;
  const overridden = saved.errorDedupeWindowMs != null || saved.maxErrorsPerMinute != null;

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!invalid) mutation.mutate();
      }}
    >
      <Card>
        <CardHeader>
          <CardTitle>{tr("错误上报限额")}</CardTitle>
          <CardDescription>
            {tr(
              "控制 Browser SDK 合并重复错误和限制错误数量的方式。留空表示使用 SDK 默认值或初始化配置；配置将在 5 分钟内分发到启用远程配置的在线 SDK。",
            )}
          </CardDescription>
          <CardAction>
            <Badge variant="secondary">
              {overridden ? tr("项目自定义") : tr("使用 SDK 默认值")}
            </Badge>
          </CardAction>
        </CardHeader>
        <CardContent>
          <FieldGroup className="grid gap-6 md:grid-cols-2">
            {fields.map(({ field, id, label, unit, hint }) => (
              <Field key={field} data-invalid={Boolean(parsed[field].error)}>
                <FieldLabel htmlFor={id}>
                  {label}
                  {tr("（")}
                  {unit}
                  {tr("）")}
                </FieldLabel>
                <Input
                  id={id}
                  type="number"
                  inputMode="numeric"
                  min={errorLimitBounds[field].min}
                  max={errorLimitBounds[field].max}
                  step={1}
                  placeholder={tr(
                    "默认 {0}",
                    sdkErrorLimitDefaults[field].toLocaleString(formatLocale),
                  )}
                  value={values[field]}
                  disabled={disabled}
                  aria-invalid={Boolean(parsed[field].error)}
                  onChange={(event) => {
                    mutation.reset();
                    setValues((current) => ({ ...current, [field]: event.target.value }));
                  }}
                />
                <FieldDescription>{hint}</FieldDescription>
                <FieldError>{parsed[field].error}</FieldError>
              </Field>
            ))}
          </FieldGroup>
        </CardContent>
        <CardFooter className="flex-row-reverse flex-wrap justify-start gap-3">
          <Button type="submit" disabled={disabled || invalid || !changed}>
            {mutation.isPending ? tr("保存中…") : tr("保存错误限额")}
          </Button>
          {!canManage ? (
            <span className="text-sm text-muted-foreground">{tr("仅 Owner / Admin 可修改")}</span>
          ) : null}
          {mutation.isSuccess && !changed ? (
            <span className="text-sm text-(--ds-success)" role="status">
              {tr("已保存并开始分发")}
            </span>
          ) : null}
          {mutation.error ? (
            <span className="text-sm text-destructive" role="alert">
              {tr("保存失败，请稍后重试。")}
            </span>
          ) : null}
        </CardFooter>
      </Card>
    </form>
  );
}
