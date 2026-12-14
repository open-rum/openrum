import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { toast } from "sonner";
import { requestJSON } from "@/lib/api/client";
import { csrfHeaders, HTTPError } from "@/lib/auth/session";
import { useEventMetadata, type EventInfo } from "@/features/events/eventMetadata";
import { demo, zh } from "./reportLabels";
import { reportSchema, load, storageKey, type Saved } from "./storage";
import type { Report } from "./eventReport";

const schema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      revision: z.number(),
      editable: z.boolean(),
      shared: z.boolean(),
      favorite: z.boolean(),
      pinned: z.boolean(),
      report: reportSchema,
    }),
  ),
  labels: z.array(
    z.object({
      kind: z.string(),
      event: z.string(),
      displayName: z.string(),
      description: z.string(),
      revision: z.number(),
    }),
  ),
  canShare: z.boolean(),
  canLabel: z.boolean(),
  savedId: z.string().optional(),
});
type Library = {
  items: Saved[];
  labels: z.infer<typeof schema>["labels"];
  canShare: boolean;
  canLabel: boolean;
  savedId?: string;
};
type Action =
  | { action: "create"; report: Report; shared: boolean }
  | { action: "update"; report: Report; id: string; revision?: number }
  | { action: "preferences"; id: string; favorite?: boolean; pinned?: boolean }
  | { action: "delete"; id: string; revision?: number }
  | { action: "label"; label: EventInfo & { kind: string; event: string; revision: number } }
  | { action: "import"; report: Report; legacyId: string; favorite: boolean; pinned?: boolean };

function local(key: string, action?: Action): Library {
  let items = load(key);
  let savedId: string | undefined;
  if (action) {
    if (action.action === "create") {
      savedId = String(Date.now());
      items = [{ id: savedId, report: action.report, favorite: false }, ...items];
    } else if (action.action === "delete") items = items.filter((item) => item.id !== action.id);
    else if (action.action === "update" || action.action === "preferences") {
      if (action.action === "update") savedId = action.id;
      items = items.map((item) =>
        item.id !== action.id
          ? item
          : action.action === "update"
            ? { ...item, report: action.report }
            : {
                ...item,
                favorite: action.favorite ?? item.favorite,
                pinned: action.pinned ?? item.pinned,
              },
      );
    }
    localStorage.setItem(key, JSON.stringify(items));
  }
  return { items, savedId, canShare: false, canLabel: true, labels: [] };
}
export function useLibrary(project: string, user?: string) {
  const key = user && project ? storageKey(project, user) : "";
  const url = "/api/v1/projects/" + encodeURIComponent(project) + "/event-reports";
  const queryKey = ["event-library", key, demo];
  const client = useQueryClient();
  const query = useQuery<Library>({
    queryKey,
    enabled: !!key,
    retry: false,
    staleTime: 30000,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    queryFn: ({ signal }) => (demo ? local(key) : requestJSON(schema, url, { signal })),
  });
  useEffect(() => {
    if (!key) return;
    const refresh = () => void client.invalidateQueries({ queryKey: ["event-library", key] });
    const onStorage = (e: StorageEvent) => {
      if (demo && e.key === key) refresh();
    };
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) refresh();
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener("pageshow", onShow);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pageshow", onShow);
    };
  }, [key, client]);
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  async function write(action: Action): Promise<Library | undefined> {
    if (!key || lock.current || !query.data) return;
    lock.current = true;
    setBusy(true);
    try {
      await client.cancelQueries({ queryKey });
      const next = demo
        ? local(key, action)
        : await requestJSON(schema, url, {
            method: "POST",
            headers: { "Content-Type": "application/json", ...csrfHeaders() },
            body: JSON.stringify(action),
          });
      await client.cancelQueries({ queryKey });
      client.setQueryData(queryKey, next);
      return next;
    } catch (error) {
      const code = error instanceof HTTPError ? error.code : "";
      if (code === "REVISION_CONFLICT")
        toast.error(
          zh ? "内容已更新，请刷新后重试，或另存副本" : "Content changed. Reload or save a copy.",
        );
      else if (code === "PIN_LIMIT") toast.error(zh ? "最多固定 6 张报表" : "Pin up to 6 reports");
      else
        toast.error(
          zh ? "保存失败，请检查权限和配置后重试" : "Could not save. Check access and settings.",
        );
      return;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const metadata = useEventMetadata(
    key,
    demo
      ? undefined
      : {
          editable: !!query.data?.canLabel,
          labels: query.data?.labels ?? [],
          save: async (kind, event, info, revision) =>
            !!(await write({
              action: "label",
              label: {
                kind,
                event,
                displayName: info?.displayName.trim() ?? "",
                description: info?.description.trim() ?? "",
                revision: revision ?? 0,
              },
            })),
        },
  );
  const [importing, setImporting] = useState(false);
  const legacy =
    !demo && key && query.data ? load(key).filter((s) => s.report.kind === "custom") : [];
  async function importLegacy() {
    if (importing || busy) return;
    setImporting(true);
    try {
      for (const item of legacy) {
        const result = await write({
          action: "import",
          legacyId: item.id,
          report: item.report,
          favorite: item.favorite,
          pinned: item.pinned,
        });
        if (!result) return;
        // Keep the original until an acknowledged import. Never share old filters automatically.
        const remaining = load(key).filter((r) => r.id !== item.id);
        localStorage.setItem(key, JSON.stringify(remaining));
      }
      toast.success(zh ? "已导入个人报表" : "Imported as personal reports");
    } catch {
      toast.error(zh ? "请检查浏览器存储" : "Check browser storage");
    } finally {
      setImporting(false);
    }
  }
  return {
    key,
    metadata,
    items: query.data?.items ?? [],
    canShare: !!query.data?.canShare,
    write,
    busy: busy || importing,
    importLegacy,
    legacy,
    ready: !!query.data,
    error: query.error,
    retry: query.refetch,
  };
}
export type ReportLibrary = ReturnType<typeof useLibrary>;
