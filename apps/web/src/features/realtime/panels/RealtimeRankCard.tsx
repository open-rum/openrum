import { useState } from "react";
import { CaretDown, CaretUp, GlobeSimple, X } from "@phosphor-icons/react";
import { SiGithub, SiGoogle, SiX, SiYcombinator } from "@icons-pack/react-simple-icons";
import { tr } from "@/i18n/realtime";
import { DigitReel } from "@/components/ui/DigitReel";
import type { RealtimeRankItem } from "@/lib/api/realtime";

type RankTab = "sources" | "pages";

interface RealtimeRankCardProps {
  topSources: RealtimeRankItem[];
  topPages: RealtimeRankItem[];
  activeReferrer: string;
  onSelectReferrer: (referrer: string) => void;
}

function SourceGlyph({ domain }: { domain: string }) {
  const lower = domain.toLowerCase();
  if (lower.includes("github.com")) {
    return <SiGithub className="size-3.5 shrink-0 text-base-content/75" aria-hidden="true" />;
  }
  if (lower.includes("google.")) {
    return <SiGoogle className="size-3.5 shrink-0 text-base-content/75" aria-hidden="true" />;
  }
  if (lower === "x.com" || lower.includes("twitter.com")) {
    return <SiX className="size-3 shrink-0 text-base-content/75" aria-hidden="true" />;
  }
  if (lower.includes("ycombinator.com")) {
    return <SiYcombinator className="size-3.5 shrink-0 text-base-content/75" aria-hidden="true" />;
  }
  return <GlobeSimple className="size-3.5 shrink-0 text-base-content/55" aria-hidden="true" />;
}

/**
 * Compact bottom-right floating ranking card aligned to the top-right 30-min
 * histogram (284px). Defaults to Access Sources with a smooth sliding tab
 * switch to Top Pages, animated horizontal fill bars, and click-to-filter map.
 */
export function RealtimeRankCard({
  topSources,
  topPages,
  activeReferrer,
  onSelectReferrer,
}: RealtimeRankCardProps) {
  const [tab, setTab] = useState<RankTab>("sources");
  const [collapsed, setCollapsed] = useState(false);

  const items = (tab === "sources" ? topSources : topPages).slice(0, 5);
  const maxSessions = Math.max(1, ...items.map((item) => item.sessions));

  return (
    <aside
      className="pointer-events-auto w-[284px] overflow-hidden rounded-box border border-base-300/75 bg-base-100/92 shadow-sm backdrop-blur-md"
      aria-label={tr("访问来源")}
    >
      {/* Header with animated sliding segmented control */}
      <div className="flex items-center justify-between gap-2 px-3 py-2.5">
        <div
          role="tablist"
          aria-label={tr("访问来源")}
          className="relative grid grid-cols-2 rounded-field bg-base-200/85 p-0.5 text-[11px] font-semibold"
        >
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute top-0.5 bottom-0.5 left-0.5 w-[calc(50%-2px)] rounded-[calc(var(--radius-field)-2px)] bg-base-100 shadow-xs transition-transform duration-200 ease-out motion-reduce:transition-none ${
              tab === "pages" ? "translate-x-full" : "translate-x-0"
            }`}
          />
          <button
            type="button"
            role="tab"
            aria-selected={tab === "sources"}
            onClick={() => {
              setTab("sources");
              setCollapsed(false);
            }}
            className={`relative z-10 px-2.5 py-1 transition-colors ${
              tab === "sources"
                ? "text-base-content"
                : "text-base-content/60 hover:text-base-content"
            }`}
          >
            {tr("访问来源")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "pages"}
            onClick={() => {
              setTab("pages");
              setCollapsed(false);
            }}
            className={`relative z-10 px-2.5 py-1 transition-colors ${
              tab === "pages" ? "text-base-content" : "text-base-content/60 hover:text-base-content"
            }`}
          >
            {tr("热门页面")}
          </button>
        </div>

        <div className="flex items-center gap-1">
          {activeReferrer ? (
            <button
              type="button"
              onClick={() => onSelectReferrer("")}
              className="btn btn-ghost btn-xs h-6 gap-1 px-1.5 text-[11px] text-success"
              title={tr("取消来源筛选")}
              aria-label={tr("取消来源筛选")}
            >
              <X className="size-3" />
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => setCollapsed((prev) => !prev)}
            className="btn btn-ghost btn-xs btn-square text-base-content/60 hover:text-base-content"
            aria-expanded={!collapsed}
            aria-label={collapsed ? tr("展开面板") : tr("收起面板")}
          >
            {collapsed ? <CaretUp className="size-3.5" /> : <CaretDown className="size-3.5" />}
          </button>
        </div>
      </div>

      {!collapsed ? (
        <div className="border-t border-base-300/60 px-2.5 py-2">
          {items.length === 0 ? (
            <p className="py-4 text-center text-[11px] text-base-content/60">
              {tab === "sources"
                ? tr("近 30 分钟暂无外部来源数据。")
                : tr("近 30 分钟暂无活跃页面数据。")}
            </p>
          ) : (
            <ul key={tab} className="flex flex-col gap-1">
              {items.map((item, idx) => {
                const pct = Math.max(8, Math.round((item.sessions / maxSessions) * 100));
                const isSelected = tab === "sources" && activeReferrer === item.label;
                const rowStyle = { animationDelay: `${idx * 35}ms` };

                if (tab === "sources") {
                  return (
                    <li key={item.label} className="realtime-rank-row" style={rowStyle}>
                      <button
                        type="button"
                        onClick={() => onSelectReferrer(isSelected ? "" : item.label)}
                        aria-pressed={isSelected}
                        className={`group relative flex h-8 w-full items-center justify-between gap-2 overflow-hidden rounded-field px-2 text-left text-xs transition-colors ${
                          isSelected
                            ? "ring-1 ring-success/55 bg-success/10"
                            : "hover:bg-base-200/65"
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          style={{ width: `${pct}%` }}
                          className={`pointer-events-none absolute inset-y-0 left-0 rounded-field transition-[width] duration-700 ease-out motion-reduce:transition-none ${
                            isSelected ? "bg-success/20" : "bg-success/12 group-hover:bg-success/18"
                          }`}
                        />
                        <span className="relative flex min-w-0 items-center gap-2">
                          <SourceGlyph domain={item.label} />
                          <span className="truncate font-medium text-base-content">
                            {item.label}
                          </span>
                        </span>
                        <DigitReel
                          value={item.sessions}
                          className="relative shrink-0 text-xs font-semibold text-base-content/80"
                        />
                      </button>
                    </li>
                  );
                }

                return (
                  <li key={item.label} className="realtime-rank-row" style={rowStyle}>
                    <div className="relative flex h-8 items-center justify-between gap-2 overflow-hidden rounded-field px-2 text-xs">
                      <span
                        aria-hidden="true"
                        style={{ width: `${pct}%` }}
                        className="pointer-events-none absolute inset-y-0 left-0 rounded-field bg-success/12 transition-[width] duration-700 ease-out motion-reduce:transition-none"
                      />
                      <span className="relative truncate font-medium text-base-content">
                        {item.label}
                      </span>
                      <DigitReel
                        value={item.sessions}
                        className="relative shrink-0 text-xs font-semibold text-base-content/80"
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : null}
    </aside>
  );
}
