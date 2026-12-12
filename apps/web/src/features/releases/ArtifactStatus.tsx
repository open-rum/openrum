import { tr } from "@/i18n/releases";
import { Badge } from "@/components/ui/badge";

export function ArtifactStatus({ status }: { status: "pending" | "ready" | "failed" }) {
  return (
    <Badge
      variant={status === "ready" ? "success" : status === "failed" ? "destructive" : "outline"}
    >
      {status === "ready" ? tr("可用") : status === "failed" ? tr("失败") : tr("校验中")}
    </Badge>
  );
}
