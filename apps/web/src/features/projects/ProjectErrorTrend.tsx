import { useId, useRef, useState, type KeyboardEvent } from "react";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { formatLocale, tr } from "@/i18n";
import type { ProjectListSummary } from "@/lib/api/projects";
import { cn } from "@/lib/utils";
import type { projectErrorHours } from "./projectErrorHours";

type Reading = { index: number; mode: "hover" | "keyboard" | "touch" };

export function ProjectErrorTrend({
  hours,
  series,
}: {
  hours: ReturnType<typeof projectErrorHours>;
  series: ProjectListSummary["series"];
}) {
  const id = useId();
  const chart = useRef<HTMLDivElement>(null);
  const touch = useRef(false);
  const [reading, setReading] = useState<Reading | null>(null);
  const counts = new Map(
    series.map(({ bucket, errorEvents }) => [Date.parse(bucket), errorEvents]),
  );
  const values = hours.map(({ timestamp }) => counts.get(timestamp));
  const peak = Math.max(0, ...values.map((value) => value ?? 0));
  const lastIndex = hours.length - 1;
  const active = reading && hours[reading.index];

  function valueLabel(index: number) {
    const value = values[index];
    return value === undefined
      ? tr("此时段无数据")
      : tr("{0} 条错误事件", value.toLocaleString(formatLocale));
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const current = reading?.index ?? lastIndex;
    const targets: Record<string, number> = {
      ArrowLeft: Math.max(0, current - 1),
      ArrowRight: Math.min(lastIndex, current + 1),
      Home: 0,
      End: lastIndex,
      Enter: current,
      " ": current,
    };
    if (Object.hasOwn(targets, event.key)) {
      event.preventDefault();
      setReading({ index: targets[event.key], mode: "keyboard" });
    } else if (event.key === "Escape" && reading) {
      event.preventDefault();
      setReading(null);
    }
  }

  return (
    <Popover open={Boolean(active)} onOpenChange={(open) => !open && setReading(null)}>
      <PopoverAnchor asChild>
        <div
          ref={chart}
          role="listbox"
          aria-label={tr("每小时错误事件趋势")}
          aria-orientation="horizontal"
          aria-activedescendant={active ? `${id}-${reading.index}` : undefined}
          tabIndex={0}
          className="grid h-8 w-max shrink-0 touch-manipulation auto-cols-[3px] grid-flow-col items-center rounded-field outline-offset-2 focus-visible:outline-2 focus-visible:outline-primary sm:auto-cols-[4px] lg:auto-cols-[5px]"
          onFocus={(event) => {
            if (event.currentTarget.matches(":focus-visible")) {
              setReading({ index: lastIndex, mode: "keyboard" });
            }
          }}
          onKeyDown={handleKeyDown}
          onPointerDown={(event) => {
            touch.current = event.pointerType === "touch" || event.pointerType === "pen";
          }}
          onPointerLeave={() => {
            setReading((current) => (current?.mode === "hover" ? null : current));
          }}
          onBlur={() => {
            setReading((current) => (current?.mode === "keyboard" ? null : current));
          }}
        >
          {hours.map(({ timestamp, label }, index) => {
            const value = values[index];
            const selected = reading?.index === index;
            return (
              <span
                key={timestamp}
                id={`${id}-${index}`}
                role="option"
                aria-label={`${label} · ${valueLabel(index)}`}
                aria-selected={selected}
                className={cn("relative h-full", selected && "bg-base-content/15")}
                onPointerEnter={(event) => {
                  if (event.pointerType === "mouse") setReading({ index, mode: "hover" });
                }}
                onClick={() => setReading({ index, mode: touch.current ? "touch" : "hover" })}
              >
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute bottom-1.5 left-0 h-5 w-[2px] overflow-hidden rounded-t-[min(2px,var(--radius-selector))] bg-base-content/10 sm:left-px lg:w-[3px]"
                >
                  {value !== undefined ? (
                    <span
                      className={cn(
                        "absolute inset-x-0 bottom-0 rounded-t-[min(2px,var(--radius-selector))]",
                        value > 0 ? "bg-(--ds-danger-ink)" : "h-px bg-base-content/60",
                      )}
                      style={value > 0 ? { height: Math.max(2, (value / peak) * 20) } : undefined}
                    />
                  ) : null}
                </span>
              </span>
            );
          })}
        </div>
      </PopoverAnchor>
      {active ? (
        <PopoverContent
          role={reading.mode === "touch" ? "dialog" : "tooltip"}
          aria-label={reading.mode === "touch" ? tr("每小时错误事件趋势") : undefined}
          side="top"
          collisionPadding={8}
          hideWhenDetached
          className="w-max max-w-[calc(100vw-1rem)] gap-1 px-3 py-2 text-xs data-open:animate-none data-closed:animate-none"
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onInteractOutside={(event) => {
            if (event.target instanceof Node && chart.current?.contains(event.target)) {
              event.preventDefault();
            }
          }}
        >
          <div
            className="grid gap-1 tabular-nums"
            aria-live={reading.mode === "touch" ? "polite" : undefined}
          >
            <span className="text-base-content/70">{active.label}</span>
            <strong>{valueLabel(reading.index)}</strong>
          </div>
          {reading.mode === "touch" ? (
            <div className="flex justify-between">
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="size-11"
                aria-label={tr("上一个小时")}
                disabled={reading.index === 0}
                onClick={() => setReading({ index: reading.index - 1, mode: "touch" })}
              >
                <ChevronLeftIcon />
              </Button>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="size-11"
                aria-label={tr("下一个小时")}
                disabled={reading.index === lastIndex}
                onClick={() => setReading({ index: reading.index + 1, mode: "touch" })}
              >
                <ChevronRightIcon />
              </Button>
            </div>
          ) : null}
        </PopoverContent>
      ) : null}
    </Popover>
  );
}
