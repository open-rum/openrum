import { useState } from "react";
import { Pencil } from "lucide-react";
import { toast } from "sonner";
import { locale } from "@/i18n";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@/components/ui/dialog";
import { recommended, type EventMetadata } from "./eventMetadata";
const zh = locale === "zh";
export function EventType({ kind, name }: { kind: string; name: string }) {
  return (
    <div className="flex flex-wrap items-center gap-1 text-xs">
      <span
        className={
          "badge badge-sm whitespace-nowrap " +
          (kind === "custom" ? "badge-ghost" : "badge-info badge-soft")
        }
      >
        {kind === "custom"
          ? zh
            ? "自定义事件"
            : "Custom event"
          : zh
            ? "系统事件"
            : "System event"}
      </span>
      {recommended(kind, name) && (
        <span
          className="badge badge-sm badge-soft badge-primary whitespace-nowrap"
          title={zh ? "内置电商仪表盘使用此事件名" : "Used by the e-commerce dashboard"}
        >
          {zh ? "电商推荐" : "E-commerce"}
        </span>
      )}
    </div>
  );
}
export function EventInfoEditor({
  kind,
  name,
  metadata,
}: {
  kind: string;
  name: string;
  metadata: EventMetadata;
}) {
  const [open, setOpen] = useState(false);
  const [displayName, setDisplayName] = useState("");
  const [description, setDescription] = useState("");
  const [revision, setRevision] = useState(0);
  const [saving, setSaving] = useState(false);
  if (!metadata.editable) return null;
  async function save(reset = false) {
    if (saving) return;
    setSaving(true);
    const ok = await metadata.save(
      kind,
      name,
      reset ? undefined : { displayName, description },
      revision,
    );
    setSaving(false);
    if (!ok) {
      if (metadata.projectWide) return;
      toast.error(zh ? "无法在当前浏览器保存" : "Browser storage unavailable");
      return;
    }
    setOpen(false);
  }
  const title = zh ? "编辑事件信息" : "Edit event details";
  return (
    <div onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      <button
        type="button"
        className="btn btn-ghost btn-xs btn-circle text-base-content/65"
        title={title}
        aria-label={title}
        onClick={() => {
          const info = metadata.get(kind, name);
          setRevision(info.revision);
          setDisplayName(
            info.draft?.displayName ?? (info.displayName === name ? "" : info.displayName),
          );
          setDescription(info.draft?.description ?? info.description);
          setOpen(true);
        }}
      >
        <Pencil size={14} />
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {metadata.projectWide
              ? zh
                ? "保存后对项目所有成员生效，原始事件名和统计不变。"
                : "Visible to all project members. Event keys and counts stay unchanged."
              : zh
                ? "仅在当前浏览器生效，原始事件名和统计不变。"
                : "Changes apply in this browser. The original event name and counts stay unchanged."}
          </DialogDescription>
          <form
            className="grid gap-4 min-w-0"
            onSubmit={(e) => {
              e.preventDefault();
              save();
            }}
          >
            <div className="text-sm">
              <span className="text-base-content/65">{zh ? "原始事件名" : "Event key"}</span>{" "}
              <code className="break-all">{kind === "click" ? "ui.click" : name}</code>
            </div>
            <label className="grid gap-2 text-sm">
              {zh ? "显示名称" : "Display name"}
              <Input
                maxLength={60}
                placeholder={name}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
              />
            </label>
            <label className="grid gap-2 text-sm">
              {zh ? "事件描述" : "Description"}
              <Textarea
                aria-label={zh ? "事件描述" : "Description"}
                rows={3}
                maxLength={240}
                placeholder={zh ? "说明触发时机和统计口径" : "When does this event fire?"}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </label>
            <DialogFooter>
              <button type="button" className="btn btn-ghost sm:mr-auto" onClick={() => save(true)}>
                {zh ? "恢复默认" : "Reset"}
              </button>
              <button className="btn" type="button" onClick={() => setOpen(false)}>
                {zh ? "取消" : "Cancel"}
              </button>
              <button disabled={saving} className="btn btn-primary" type="submit">
                {zh ? "保存" : "Save"}
              </button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
