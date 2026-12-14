import { useMemo, useSyncExternalStore } from "react";
import { keepTimePreset } from "@/lib/filters/timeRange";
import { useMinuteClock } from "@/lib/filters/useMinuteClock";
import {
  defaultBehaviorFilters,
  serializeBehaviorFilters,
  type BehaviorFilters,
} from "@/lib/api/analytics";

export function useBehaviorFilters(projectId: string) {
  const search = useSyncExternalStore(
    subscribeLocation,
    () => window.location.search,
    () => "",
  );
  const minute = useMinuteClock();
  const filters = useMemo(
    () => defaultBehaviorFilters(projectId, new URLSearchParams(search)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `minute` rolls a relative range
    [projectId, search, minute],
  );
  const update = (patch: Partial<BehaviorFilters>, mode: "push" | "replace" = "push") => {
    const parameters = serializeBehaviorFilters({ ...filters, ...patch });
    const view = new URLSearchParams(search).get("view");
    if (view === "configured" || view === "reports") parameters.set("view", view);
    if (patch.from === undefined && patch.to === undefined) {
      keepTimePreset(parameters, new URLSearchParams(window.location.search));
    }
    window.history[mode === "push" ? "pushState" : "replaceState"](
      {},
      "",
      `${window.location.pathname}?${parameters}`,
    );
    window.dispatchEvent(new Event("openrum:urlchange"));
  };
  return { filters, update };
}

function subscribeLocation(callback: () => void) {
  window.addEventListener("popstate", callback);
  window.addEventListener("openrum:urlchange", callback);
  return () => {
    window.removeEventListener("popstate", callback);
    window.removeEventListener("openrum:urlchange", callback);
  };
}
