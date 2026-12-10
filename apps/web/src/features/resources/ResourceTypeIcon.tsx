import {
  BracesIcon,
  FileCode2Icon,
  FileIcon,
  ImageIcon,
  TypeIcon,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { resourceTypeLabel } from "@/lib/api/resources";

const icons: Record<string, LucideIcon> = {
  script: FileCode2Icon,
  stylesheet: BracesIcon,
  image: ImageIcon,
  font: TypeIcon,
};

/** The icon of a resource type, tinted by `data-resource-type` in styles.css. */
export function ResourceTypeIcon({ type, className }: { type: string; className?: string }) {
  const Icon = icons[type] ?? FileIcon;
  return (
    <Icon
      aria-hidden="true"
      data-resource-type={icons[type] ? type : "other"}
      className={cn("resource-type-icon", className)}
    />
  );
}

/** A resource type as icon and short label, such as "JS" or "图片". */
export function ResourceTypeBadge({
  type,
  iconOnly = false,
}: {
  type: string;
  iconOnly?: boolean;
}) {
  const label = resourceTypeLabel(type);
  return (
    <span className="resource-type-badge" title={label} aria-label={iconOnly ? label : undefined}>
      <ResourceTypeIcon type={type} />
      {iconOnly ? null : <span>{label}</span>}
    </span>
  );
}
