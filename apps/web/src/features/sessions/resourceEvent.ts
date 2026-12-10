import { resourceTypeLabel, resourceURLParts } from "@/lib/api/resources";
import type { SessionTimelineEvent } from "@/lib/api/sessions";

/** A resource load's title: its type and file name, such as "JS · app.:hash.js". */
export function resourceTitle(
  event: Pick<SessionTimelineEvent, "resourceType" | "resourceUrl" | "title">,
) {
  return `${resourceTypeLabel(event.resourceType ?? "other")} · ${resourceURLParts(event.resourceUrl || event.title).name}`;
}
