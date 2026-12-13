import { tr } from "@/i18n/events";
import { Button } from "@/components/ui/button";
import { CopyIcon, LinkIcon } from "lucide-react";
import { toast } from "sonner";
import { writeClipboardText } from "@/lib/clipboard";
export function EventCopyButton({
  value,
  label,
  link = false,
}: {
  value: string;
  label: string;
  link?: boolean;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-xs"
      aria-label={label}
      title={label}
      onClick={async (click) => {
        click.stopPropagation();
        try {
          await writeClipboardText(value);
          toast.success(tr("已复制"));
        } catch {
          toast.error(tr("复制失败，请手动选择文本"));
        }
      }}
    >
      {link ? <LinkIcon /> : <CopyIcon />}
    </Button>
  );
}
