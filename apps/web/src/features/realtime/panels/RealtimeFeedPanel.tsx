import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Sparkle, WarningCircle } from "@phosphor-icons/react";
import { tr } from "@/i18n/realtime";
import { BrowserBrandIcon, OsBrandIcon } from "@/features/sessions/SessionClientMeta";
import { currencyPrefix } from "@/lib/currency";
import type { RealtimeFeedItem } from "@/lib/api/realtime";
import {
  countryCodeToFlag,
  formatCompactAge,
  formatCountryName,
  realtimeSessionLinkSearch,
} from "../formatters";
import { useRelativeNow } from "../useLiveFeed";

const MAX_ITEMS = 10;
const ITEM_HEIGHT = 34;
const ITEM_GAP = 6;
const STACK_PEEK = 10;

interface RealtimeFeedPanelProps {
  projectId: string;
  items: RealtimeFeedItem[];
  revenueCurrency?: string;
}

interface StackEntry {
  item: RealtimeFeedItem;
  leaving: boolean;
  /** Whether this banner arrived after initial mount and should play the enter transition. */
  animateEnter: boolean;
}

function readCloseDurationMs(): number {
  if (typeof window === "undefined") return 250;
  const raw = parseFloat(
    getComputedStyle(document.documentElement).getPropertyValue("--stack-close"),
  );
  return Number.isFinite(raw) ? raw : 250;
}

function formatPillPath(item: RealtimeFeedItem): string {
  if (item.eventType === "error") {
    return item.errorType || item.route || "/error";
  }
  if (item.eventType === "custom") {
    return item.customName || item.route || "/";
  }
  return item.route || item.pageUrl || "/";
}

function depthAttribute(index: number, leaving: boolean): string | undefined {
  if (leaving) return undefined;
  if (index <= 2) return String(index);
  return "hidden";
}

function StackBanner({
  entry,
  index,
  spread,
  projectId,
  revenueCurrency,
  nowMs,
}: {
  entry: StackEntry;
  index: number;
  spread: boolean;
  projectId: string;
  revenueCurrency?: string;
  nowMs: number;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const { item, leaving, animateEnter } = entry;

  // Flush the pre-open `.is-enter` state and release it in the same task
  // (transitions.dev 32-banner-stacking.md) so the CSS transition plays
  // smoothly even when rAF is throttled.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !animateEnter) return;
    el.classList.add("is-enter");
    void el.offsetWidth;
    el.classList.remove("is-enter");
  }, [animateEnter]);

  const isError = item.eventType === "error";
  const isCustom = item.eventType === "custom";
  const place = item.city?.trim() || formatCountryName(item.country);
  const pathText = formatPillPath(item);
  const hiddenFromUser = leaving || (!spread && index > 0);

  return (
    <div
      ref={ref}
      className={`t-stack-banner${leaving ? " is-leaving" : ""}`}
      data-depth={depthAttribute(index, leaving)}
      style={
        {
          "--stack-index": index,
          ...(spread && !leaving ? { zIndex: MAX_ITEMS + 2 - index } : {}),
        } as React.CSSProperties
      }
      aria-hidden={hiddenFromUser ? true : undefined}
    >
      <Link
        to="/projects/$projectId/sessions/$sessionId"
        params={{ projectId, sessionId: item.sessionId }}
        search={realtimeSessionLinkSearch(item.timestamp)}
        tabIndex={hiddenFromUser ? -1 : 0}
        className={`${
          animateEnter ? (isError ? "realtime-feed-glow--error" : "realtime-feed-glow") : ""
        } flex h-[34px] items-center gap-2 rounded-field border border-base-300/75 bg-base-100/95 px-2.5 text-xs shadow-sm transition-colors hover:border-success/55 hover:bg-base-100`}
      >
        <span className="shrink-0 text-sm leading-none" aria-hidden="true">
          {countryCodeToFlag(item.country)}
        </span>

        <span className="max-w-[92px] shrink-0 truncate font-medium text-base-content">
          {place}
        </span>

        <span
          className={`min-w-0 flex-1 truncate ${isError ? "text-error" : "text-base-content/55"}`}
        >
          {pathText}
        </span>

        {isError ? (
          <WarningCircle
            weight="fill"
            className="size-3.5 shrink-0 text-error"
            aria-hidden="true"
          />
        ) : item.amount && item.amount > 0 ? (
          <span className="shrink-0 text-[11px] font-semibold tabular-nums text-success">
            +{currencyPrefix(revenueCurrency)}
            {item.amount >= 100 ? Math.round(item.amount) : item.amount.toFixed(0)}
          </span>
        ) : isCustom ? (
          <Sparkle weight="fill" className="size-3 shrink-0 text-success/80" aria-hidden="true" />
        ) : null}

        {item.browser || item.os ? (
          <span className="inline-flex shrink-0 items-center gap-1.5 text-base-content/60">
            {item.browser ? (
              <span title={item.browser} className="inline-flex">
                <BrowserBrandIcon browser={item.browser} className="size-3.5 shrink-0" />
              </span>
            ) : null}
            {item.os ? (
              <span title={item.os} className="inline-flex">
                <OsBrandIcon os={item.os} className="size-3.5 shrink-0" />
              </span>
            ) : null}
          </span>
        ) : null}

        <span className="w-7 shrink-0 text-right text-[11px] tabular-nums text-base-content/55">
          {formatCompactAge(item.timestamp, nowMs)}
        </span>
      </Link>
    </div>
  );
}

interface StackState {
  prevItems: RealtimeFeedItem[];
  seeded: boolean;
  entries: StackEntry[];
}

function reconcileStack(state: StackState, items: RealtimeFeedItem[]): StackState {
  const incoming = items.slice(0, MAX_ITEMS);
  if (incoming.length === 0) {
    return { prevItems: items, seeded: false, entries: [] };
  }
  const incomingIds = new Set(incoming.map((item) => item.id));
  const prevById = new Map(state.entries.map((entry) => [entry.item.id, entry]));
  const isInitialSeed = !state.seeded;

  const active: StackEntry[] = incoming.map((item) => {
    const existing = prevById.get(item.id);
    if (existing) {
      return { item, leaving: false, animateEnter: existing.animateEnter };
    }
    return { item, leaving: false, animateEnter: !isInitialSeed };
  });

  const leaving: StackEntry[] = state.entries
    .filter((entry) => !incomingIds.has(entry.item.id))
    .map((entry) => ({ ...entry, leaving: true }));

  return { prevItems: items, seeded: true, entries: [...active, ...leaving] };
}

/**
 * transitions.dev Banner stacking feed floating beneath the top-left online counter.
 * New banners enter with rise + cross-blur + subtle scale while older banners push
 * back with depth-of-field blur; hovering spreads up to 10 live-updating items.
 */
export function RealtimeFeedPanel({ projectId, items, revenueCurrency }: RealtimeFeedPanelProps) {
  const [spread, setSpread] = useState(false);
  const [stack, setStack] = useState<StackState>(() => ({
    prevItems: items,
    seeded: items.length > 0,
    entries: items
      .slice(0, MAX_ITEMS)
      .map((item) => ({ item, leaving: false, animateEnter: false })),
  }));
  if (stack.prevItems !== items) {
    setStack(reconcileStack(stack, items));
  }

  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const nowMs = useRelativeNow(4000);

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    };
  }, []);

  useEffect(() => {
    const timers = timersRef.current;
    const leavingIds = new Set(
      stack.entries.filter((entry) => entry.leaving).map((entry) => entry.item.id),
    );
    for (const [id, timer] of timers.entries()) {
      if (!leavingIds.has(id)) {
        clearTimeout(timer);
        timers.delete(id);
      }
    }
    const closeWait = readCloseDurationMs() + 60;
    for (const id of leavingIds) {
      if (timers.has(id)) continue;
      const timer = setTimeout(() => {
        timers.delete(id);
        setStack((current) => ({
          ...current,
          entries: current.entries.filter((row) => row.item.id !== id),
        }));
      }, closeWait);
      timers.set(id, timer);
    }
  }, [stack.entries]);

  const { entries } = stack;
  const activeCount = entries.filter((entry) => !entry.leaving).length;
  if (entries.length === 0) return null;

  const collapsedHeight = ITEM_HEIGHT + Math.min(Math.max(0, activeCount - 1), 2) * STACK_PEEK;
  const expandedHeight = activeCount * ITEM_HEIGHT + Math.max(0, activeCount - 1) * ITEM_GAP;

  return (
    <aside
      className="pointer-events-none flex w-[min(324px,calc(100vw-3rem))] flex-col gap-2"
      aria-label={tr("实时事件")}
    >
      <div
        className="pointer-events-auto flex flex-col gap-1.5"
        onPointerEnter={() => setSpread(true)}
        onPointerLeave={() => setSpread(false)}
        onFocus={() => setSpread(true)}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
            setSpread(false);
          }
        }}
      >
        <div className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-base-content/60">
          <span>{tr("实时事件")}</span>
          <span className="tabular-nums text-base-content/45">{activeCount}</span>
        </div>

        <div
          className={`t-stack w-full${spread ? " is-spread" : ""}`}
          style={{ height: `${spread ? expandedHeight : collapsedHeight}px` }}
        >
          {entries.map((entry, index) => (
            <StackBanner
              key={entry.item.id}
              entry={entry}
              index={index}
              spread={spread}
              projectId={projectId}
              revenueCurrency={revenueCurrency}
              nowMs={nowMs}
            />
          ))}
        </div>
      </div>
    </aside>
  );
}
