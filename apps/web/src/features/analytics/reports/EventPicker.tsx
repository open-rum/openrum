import { ReportQueryError } from "./ReportQueryError";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import { choices, type Choice } from "./data";
import { zh } from "./reportLabels";
import type { ReportLibrary } from "./useLibrary";

export function EventPicker({
  project,
  end,
  current,
  library,
  onChange,
}: {
  project: string;
  end: number;
  current: Choice;
  library: ReportLibrary;
  onChange: (choice: Pick<Choice, "kind" | "name">) => void;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const { data, error, refetch } = useQuery({
    queryKey: ["report-catalog", project, null, null, end],
    queryFn: ({ signal }) => choices(project, end, signal),
    enabled: open,
    staleTime: 300000,
    retry: false,
  });
  const identity = (kind: string, name: string) => kind + ":" + name;
  const selected = identity(current.kind, current.name);
  const items = new Map<string, { kind: string; name: string }>();
  for (const { report } of library.items) {
    items.set(identity(report.kind, report.event), { kind: report.kind, name: report.event });
  }
  const configured = new Set(items.keys());
  for (const item of data ?? []) items.set(identity(item.kind, item.name), item);
  items.set(selected, current);
  const matches = Array.from(items.entries()).filter(([, item]) =>
    library.metadata.get(item.kind, item.name).search.includes(q.toLowerCase().trim()),
  );
  const label = library.metadata.get(current.kind, current.name).displayName;
  return (
    <Popover
      open={open}
      onOpenChange={(v) => {
        setOpen(v);
        setQ("");
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={(zh ? "切换事件，当前 " : "Switch event, current ") + label}
          className="flex max-w-[min(70vw,38rem)] cursor-pointer items-center gap-1.5 rounded-field hover:bg-base-200"
        >
          <span className="truncate">{label}</span>
          <ChevronDown size={18} className="shrink-0 text-base-content/60" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-80 max-w-[90vw] p-2 gap-1"
        aria-label={zh ? "切换事件" : "Switch event"}
      >
        <Input
          type="search"
          placeholder={zh ? "搜索事件或显示名称" : "Search events or display names"}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="input-sm w-full"
        />
        <div className="max-h-[min(50vh,24rem)] overflow-auto">
          {[true, false].map((has) => {
            const group = matches.filter(([id]) => configured.has(id) === has);
            return group.length ? (
              <div key={String(has)}>
                <p className="px-2 py-1.5 text-xs text-base-content/60">
                  {has
                    ? zh
                      ? "已配置分析"
                      : "Configured"
                    : configured.size
                      ? zh
                        ? "其他事件"
                        : "Other events"
                      : zh
                        ? "全部事件"
                        : "All events"}
                </p>
                {group.map(([id, item]) => {
                  const display = library.metadata.get(item.kind, item.name).displayName;
                  return (
                    <button
                      key={id}
                      className="flex gap-2 w-full cursor-pointer items-center px-2 py-2 text-left rounded-field hover:bg-base-200"
                      onClick={() => {
                        setOpen(false);
                        setQ("");
                        if (id !== selected) onChange(item);
                      }}
                    >
                      <span className="flex-1 truncate">
                        <span className="inline-flex items-center gap-1.5">
                          <span className="truncate">{display}</span>
                          {item.kind !== "custom" && (
                            <span className="badge badge-xs badge-soft badge-info shrink-0">
                              {zh ? "内置" : "Built-in"}
                            </span>
                          )}
                        </span>
                        {display !== item.name && (
                          <small className="block truncate text-base-content/60">{item.name}</small>
                        )}
                      </span>
                      {selected === id && <Check size={15} />}
                    </button>
                  );
                })}
              </div>
            ) : null;
          })}
          {error ? (
            <ReportQueryError scope="catalog" error={error} retry={() => void refetch()} />
          ) : !data ? (
            <div className="skeleton h-10" />
          ) : !matches.length ? (
            <div className="py-5 text-center text-base-content/60">
              {zh ? "没有匹配的事件" : "No matching events"}
            </div>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  );
}
