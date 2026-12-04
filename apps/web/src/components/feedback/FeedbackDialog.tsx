import { useState } from "react";
import { BugIcon, LightbulbIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { buildFeedbackIssueUrl, collectSafeEnvironment, type FeedbackKind } from "@/lib/feedback";
import { cn } from "@/lib/utils";

type FeedbackDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  currentVersion?: string;
};

export function FeedbackDialog({ open, onOpenChange, currentVersion }: FeedbackDialogProps) {
  const [kind, setKind] = useState<FeedbackKind>("bug");
  const [title, setTitle] = useState("");
  const [detail, setDetail] = useState("");
  const [includeEnvironment, setIncludeEnvironment] = useState(true);
  const environment = collectSafeEnvironment(currentVersion);

  const submit = () => {
    const href = buildFeedbackIssueUrl({
      kind,
      title,
      detail,
      includeEnvironment,
      environment,
    });
    window.open(href, "_blank", "noopener,noreferrer");
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>反馈与建议</DialogTitle>
          <DialogDescription>
            选择反馈类型后可前往 GitHub 提交 Issue。不会上传实例地址、项目或业务数据。
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4">
          <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="反馈类型">
            <KindOption
              active={kind === "bug"}
              icon={BugIcon}
              label="报告 Bug"
              description="功能异常或不符合预期"
              onSelect={() => setKind("bug")}
            />
            <KindOption
              active={kind === "feature"}
              icon={LightbulbIcon}
              label="功能建议"
              description="希望增加或改进的能力"
              onSelect={() => setKind("feature")}
            />
          </div>

          <label className="grid gap-1.5 text-sm">
            <span>标题（可选）</span>
            <Input
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder={kind === "bug" ? "简要描述问题" : "简要描述建议"}
              maxLength={200}
            />
          </label>

          <label className="grid gap-1.5 text-sm">
            <span>说明（可选）</span>
            <Textarea
              value={detail}
              onChange={(event) => setDetail(event.target.value)}
              placeholder={
                kind === "bug" ? "复现步骤、实际结果与期望结果" : "使用场景与希望看到的变化"
              }
              rows={4}
            />
          </label>

          <div className="grid gap-2 rounded-box border border-base-300 bg-base-200/40 p-3">
            <label className="flex items-start gap-2 text-sm">
              <Checkbox
                checked={includeEnvironment}
                onCheckedChange={(checked) => setIncludeEnvironment(checked === true)}
                className="mt-0.5"
                aria-describedby="feedback-environment-preview"
              />
              <span>附带 OpenRUM 版本与浏览器信息</span>
            </label>
            <p id="feedback-environment-preview" className="pl-7 text-xs text-base-content/70">
              {includeEnvironment
                ? `将附带：${environment.summary}。不含实例地址、项目名或账号信息。`
                : "已关闭环境信息附带。"}
            </p>
          </div>
        </div>

        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button type="button" onClick={submit}>
            前往 GitHub 提交
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function KindOption({
  active,
  icon: Icon,
  label,
  description,
  onSelect,
}: {
  active: boolean;
  icon: typeof BugIcon;
  label: string;
  description: string;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      className={cn(
        "flex items-start gap-3 rounded-box border border-base-300 bg-base-100 p-3 text-left transition-colors",
        active && "border-primary bg-primary/5",
      )}
      onClick={onSelect}
    >
      <span
        className={cn(
          "mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-field bg-base-200 text-base-content/70",
          active && "bg-primary/15 text-primary",
        )}
      >
        <Icon className="size-4" aria-hidden="true" />
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-medium">{label}</span>
        <span className="mt-0.5 block text-xs text-base-content/70">{description}</span>
      </span>
    </button>
  );
}

export default FeedbackDialog;
