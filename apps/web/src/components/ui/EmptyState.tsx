import {
  MonitoringIllustration,
  type EmptyReason,
} from "@/components/illustrations/MonitoringIllustration";
import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { InboxIcon } from "lucide-react";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "./empty";

export function EmptyState({
  title,
  description,
  icon: Icon = InboxIcon,
  illustration,
  action,
}: {
  title: string;
  description: string;
  icon?: LucideIcon;
  illustration?: EmptyReason;
  /** A next step, such as a link or button, shown under the description. */
  action?: ReactNode;
}) {
  return (
    <Empty className={illustration ? "py-10 sm:py-12" : undefined}>
      <EmptyHeader>
        <EmptyMedia variant={illustration ? "default" : "icon"}>
          {illustration ? <MonitoringIllustration icon={Icon} reason={illustration} /> : <Icon />}
        </EmptyMedia>
        <EmptyTitle className={illustration ? "text-lg font-semibold tracking-tight" : undefined}>
          {title}
        </EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription>
      </EmptyHeader>
      {action}
    </Empty>
  );
}
