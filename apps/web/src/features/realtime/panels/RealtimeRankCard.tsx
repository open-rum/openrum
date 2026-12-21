import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { GlobeSimple, X } from "@phosphor-icons/react";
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
    return <SiX className="size-3.5 shrink-0 text-base-content/75" aria-hidden="true" />;
  }
  if (lower.includes("ycombinator.com")) {
    return <SiYcombinator className="size-3.5 shrink-0 text-base-content/75" aria-hidden="true" />;
  }
  return <GlobeSimple className="size-3.5 shrink-0 text-base-content/55" aria-hidden="true" />;
}

/**
 * Compact bottom-right floating ranking dock aligned to the top-right 30-min
 * histogram (284px). Uses transitions.dev Tabs sliding (16-tabs-sliding.md) for
 * measured-width tab pill motion, Accordion expand (21-accordion.md) for smooth
 * grid-row expand/collapse + symmetric chevron flip, and an active filter chip.
 */
export function RealtimeRankCard({
  topSources,
  topPages,
  activeReferrer,
  onSelectReferrer,
}: RealtimeRankCardProps) {
  const [tab, setTab] = useState<RankTab>("sources");
  const [open, setOpen] = useState(false);

  const pillRef = useRef<HTMLSpanElement | null>(null);
  const sourcesTabRef = useRef<HTMLButtonElement | null>(null);
  const pagesTabRef = useRef<HTMLButtonElement | null>(null);
  const didMeasureRef = useRef(false);

  const positionPill = useCallback((target: RankTab, animate: boolean) => {
    const pill = pillRef.current;
    const activeBtn = target === "sources" ? sourcesTabRef.current : pagesTabRef.current;
    if (!pill || !activeBtn) return;

    if (!animate) {
      const prev = pill.style.transition;
      pill.style.transition = "none";
      pill.style.transform = `translateX(${activeBtn.offsetLeft}px)`;
      pill.style.width = `${activeBtn.offsetWidth}px`;
      void pill.offsetWidth;
      pill.style.transition = prev;
    } else {
      pill.style.transform = `translateX(${activeBtn.offsetLeft}px)`;
      pill.style.width = `${activeBtn.offsetWidth}px`;
    }
  }, []);

  useLayoutEffect(() => {
    positionPill(tab, didMeasureRef.current);
    didMeasureRef.current = true;
  }, [tab, positionPill]);

  useEffect(() => {
    const handleResize = () => positionPill(tab, false);
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, [tab, positionPill]);

  const items = (tab === "sources" ? topSources : topPages).slice(0, 5);
  const maxSessions = Math.max(1, ...items.map((item) => item.sessions));

  return (
    <div className="pointer-events-none flex w-[284px] flex-col items-end gap-2">
      {activeReferrer ? (
        <button
          key={activeReferrer}
          type="button"
          onClick={() => onSelectReferrer("")}
          className="t-filter-chip pointer-events-auto inline-flex h-7 max-w-full items-center gap-1.5 rounded-full border border-success/40 bg-base-100/95 px-2.5 text-[11px] font-medium text-base-content shadow-sm transition-[border-color,background-color,transform] duration-150 hover:border-success/70 hover:bg-base-100 active:scale-[0.97]"
          title={tr("取消来源筛选")}
          aria-label={`${tr("取消来源筛选")}: ${activeReferrer}`}
        >
          <SourceGlyph domain={activeReferrer} />
          <span className="truncate">{activeReferrer}</span>
          <X className="size-3 shrink-0 text-base-content/55" aria-hidden="true" />
        </button>
      ) : null}

      <aside
        className="t-acc pointer-events-auto w-full overflow-hidden rounded-box border border-base-300/75 bg-base-100/95 shadow-sm"
        data-open={open ? "true" : "false"}
        aria-label={tr("访问来源")}
      >
        {/* Header with transitions.dev measured-width sliding tabs + flipping chevron */}
        <div className="flex items-center justify-between gap-2 px-2.5 py-2">
          <div
            role="tablist"
            aria-label={tr("访问来源")}
            className="t-tabs rounded-field bg-base-200/80 text-[11px] font-semibold"
          >
            <span
              ref={pillRef}
              aria-hidden="true"
              className="t-tabs-pill rounded-[calc(var(--radius-field)-2px)] bg-base-100 shadow-xs"
            />
            <button
              ref={sourcesTabRef}
              type="button"
              role="tab"
              aria-selected={tab === "sources"}
              onClick={() => {
                setTab("sources");
                setOpen(true);
              }}
              className={`t-tab px-2.5 py-1 ${
                tab === "sources"
                  ? "text-base-content"
                  : "text-base-content/60 hover:text-base-content"
              }`}
            >
              {tr("访问来源")}
            </button>
            <button
              ref={pagesTabRef}
              type="button"
              role="tab"
              aria-selected={tab === "pages"}
              onClick={() => {
                setTab("pages");
                setOpen(true);
              }}
              className={`t-tab px-2.5 py-1 ${
                tab === "pages"
                  ? "text-base-content"
                  : "text-base-content/60 hover:text-base-content"
              }`}
            >
              {tr("热门页面")}
            </button>
          </div>

          <button
            type="button"
            onClick={() => setOpen((prev) => !prev)}
            className="btn btn-ghost btn-xs btn-square text-base-content/60 hover:text-base-content"
            aria-expanded={open}
            aria-label={open ? tr("收起面板") : tr("展开面板")}
          >
            <span className="t-acc-chevron" aria-hidden="true">
              <svg viewBox="0 0 16 16" className="size-3.5" fill="none">
                <path
                  d="M4 10L8 6L12 10"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
          </button>
        </div>

        {/* Accordion expand body (padding lives strictly on .t-acc-panel-inner) */}
        <div className="t-acc-panel">
          <div className="t-acc-panel-inner">
            <div className="border-t border-base-300/55 px-2 py-2">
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
                    const rowStyle = { animationDelay: `${idx * 28}ms` };

                    if (tab === "sources") {
                      return (
                        <li key={item.label} className="realtime-rank-row" style={rowStyle}>
                          <button
                            type="button"
                            onClick={() => onSelectReferrer(isSelected ? "" : item.label)}
                            aria-pressed={isSelected}
                            className={`group relative flex h-8 w-full items-center justify-between gap-2 overflow-hidden rounded-field px-2 text-left text-xs transition-[background-color,transform] duration-150 active:scale-[0.985] ${
                              isSelected
                                ? "bg-success/10 ring-1 ring-success/50"
                                : "hover:bg-base-200/60"
                            }`}
                          >
                            <span
                              aria-hidden="true"
                              style={{ width: `${pct}%` }}
                              className={`pointer-events-none absolute inset-y-0 left-0 rounded-field transition-[width,background-color] duration-500 ease-out motion-reduce:transition-none ${
                                isSelected
                                  ? "bg-success/20"
                                  : "bg-success/12 group-hover:bg-success/18"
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
                            className="pointer-events-none absolute inset-y-0 left-0 rounded-field bg-success/12 transition-[width] duration-500 ease-out motion-reduce:transition-none"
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
          </div>
        </div>
      </aside>
    </div>
  );
}
