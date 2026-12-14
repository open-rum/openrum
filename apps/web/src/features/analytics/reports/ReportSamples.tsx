import { useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { EventSamples } from "@/features/events/EventSamples";
import { type BehaviorFilters, getBehaviorSamples } from "@/lib/api/analytics";
import { formatLocale } from "@/i18n";
import { zh } from "./reportLabels";

export function ReportSamples({
  filters,
  conditions,
  title,
  close,
}: {
  filters: BehaviorFilters;
  conditions: string[];
  title: string;
  close: () => void;
}) {
  const samples = useQuery({
    queryKey: ["behavior-samples", filters],
    queryFn: ({ signal }) => getBehaviorSamples(filters, signal),
  });
  return (
    <Drawer open direction="right" onOpenChange={(open) => !open && close()}>
      <DrawerContent className="event-detail-drawer">
        <DrawerHeader className="event-detail-drawer__header">
          <DrawerTitle className="truncate" title={title}>
            {title}
          </DrawerTitle>
          <button
            className="btn btn-ghost btn-circle btn-sm"
            aria-label={zh ? "关闭样本" : "Close samples"}
            onClick={close}
          >
            <X size={16} />
          </button>
          <DrawerDescription className="col-span-full">
            {filters.environment || (zh ? "全部环境" : "All environments")} ·{" "}
            {filters.from.toLocaleString(formatLocale)} – {filters.to.toLocaleString(formatLocale)}
          </DrawerDescription>
          <div className="col-span-full flex gap-1.5 flex-wrap max-h-20 overflow-auto">
            {conditions.map((condition, index) => (
              <span
                key={index}
                title={condition}
                className="text-xs rounded-field px-2 py-1 bg-base-200 truncate"
              >
                {condition}
              </span>
            ))}
          </div>
        </DrawerHeader>
        <div className="event-detail-drawer__body flex-1">
          <EventSamples
            projectId={filters.projectId}
            range={filters}
            page={samples.data}
            isLoading={samples.isLoading}
            error={samples.error}
            onRetry={() => void samples.refetch()}
          />
        </div>
      </DrawerContent>
    </Drawer>
  );
}
