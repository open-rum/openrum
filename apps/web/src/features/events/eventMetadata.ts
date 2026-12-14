import { useMemo, useSyncExternalStore } from "react";
import { eventLabel } from "@/features/analytics/labels";
export const commerceNames = {
  view_item: ["浏览商品", "View item"],
  add_to_cart: ["加入购物车", "Add to cart"],
  begin_checkout: ["发起结账", "Begin checkout"],
  purchase: ["支付成功", "Purchase"],
};
export function recommended(kind: string, name: string) {
  return kind === "custom" && Object.hasOwn(commerceNames, name);
}
export type EventInfo = { displayName: string; description: string };
const changed = "openrum:event-metadata";
function subscribe(refresh: () => void) {
  window.addEventListener("storage", refresh);
  window.addEventListener(changed, refresh);
  window.addEventListener("pageshow", refresh);
  return () => {
    window.removeEventListener("storage", refresh);
    window.removeEventListener(changed, refresh);
    window.removeEventListener("pageshow", refresh);
  };
}
function parse(value: string | null): Record<string, EventInfo> {
  try {
    const obj: Record<string, EventInfo> = JSON.parse(value ?? "{}");
    return Object.fromEntries(
      Object.entries(obj).filter(
        ([, v]) => typeof v?.displayName === "string" && typeof v?.description === "string",
      ),
    );
  } catch {
    return {};
  }
}
type ProjectLabels = {
  labels: (EventInfo & { event: string; kind: string; revision: number })[];
  editable: boolean;
  save: (kind: string, event: string, info?: EventInfo, revision?: number) => Promise<boolean>;
};
export function useEventMetadata(scope: string, server?: ProjectLabels) {
  const key = scope + ".events";
  const raw = useSyncExternalStore(
    subscribe,
    () => {
      try {
        return scope ? localStorage.getItem(key) : null;
      } catch {
        return null;
      }
    },
    () => null,
  );
  return useMemo(() => {
    const legacy = parse(raw);
    const items = server
      ? Object.fromEntries(server.labels.map((l) => [l.kind + ":" + l.event, l]))
      : legacy;
    const propertyKey = (kind: string, name: string) =>
      scope + ".event-property." + kind + ":" + name;
    return {
      get(kind: string, name: string) {
        const id = kind + ":" + name;
        const info = items[id];
        const displayName = info?.displayName || eventLabel(kind, name);
        const description = info?.description ?? "";
        return {
          revision: info && "revision" in info ? Number(info.revision) : 0,
          draft: server && !info ? legacy[id] : undefined,
          displayName,
          description,
          search: [displayName, name, description, kind === "click" ? "ui.click" : ""]
            .join(" ")
            .toLowerCase(),
        };
      },
      save(kind: string, name: string, info?: EventInfo, revision?: number) {
        if (server) return server.save(kind, name, info, revision);
        if (!scope) return false;
        try {
          const next = parse(localStorage.getItem(key)),
            id = kind + ":" + name;
          if (info)
            next[id] = {
              displayName: info.displayName.trim(),
              description: info.description.trim(),
            };
          else delete next[id];
          localStorage.setItem(key, JSON.stringify(next));
          window.dispatchEvent(new Event(changed));
          return true;
        } catch {
          return false;
        }
      },
      property(kind: string, name: string) {
        try {
          return scope ? (localStorage.getItem(propertyKey(kind, name)) ?? "") : "";
        } catch {
          return "";
        }
      },
      setProperty(kind: string, name: string, value: string) {
        if (!scope) return;
        try {
          if (value) localStorage.setItem(propertyKey(kind, name), value);
          else localStorage.removeItem(propertyKey(kind, name));
        } catch {
          /* The drawer selection still works without storage. */
        }
      },
      projectWide: !!server,
      editable: Boolean(scope) && (!server || server.editable),
    };
  }, [scope, key, raw, server]);
}
export type EventMetadata = ReturnType<typeof useEventMetadata>;
