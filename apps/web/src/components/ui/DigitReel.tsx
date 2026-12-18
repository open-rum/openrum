import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";
import { parseReelTokens } from "./digitReelTokens";

interface Slot {
  el: HTMLSpanElement;
  col: HTMLElement | null;
  timer: number;
  out: boolean;
  ch: string;
}

const integerFormatter = new Intl.NumberFormat("en-US");

function createSlotElement(ch: string, order: number): Slot {
  const el = document.createElement("span");
  el.className = "digit-reel-slot";
  el.dataset.o = String(order);
  const inner = document.createElement("span");
  let col: HTMLElement | null = null;
  if (/\d/.test(ch)) {
    inner.className = "digit-reel-d";
    const spacer = document.createElement("i");
    spacer.textContent = "0";
    const column = document.createElement("b");
    for (let d = 0; d <= 9; d++) {
      const cell = document.createElement("span");
      cell.textContent = String(d);
      column.appendChild(cell);
    }
    inner.append(spacer, column);
    col = column;
  } else {
    inner.textContent = ch;
  }
  el.appendChild(inner);
  return { el, col, timer: 0, out: false, ch };
}

export function DigitReel({
  value,
  className,
}: {
  value: number | string;
  className?: string;
}) {
  const formatted =
    typeof value === "number"
      ? integerFormatter.format(Number.isFinite(value) ? Math.round(value) : 0)
      : value;

  const visRef = useRef<HTMLSpanElement | null>(null);
  const slotsRef = useRef<Map<string, Slot>>(new Map());
  const mountedRef = useRef(false);

  useEffect(() => {
    const vis = visRef.current;
    if (!vis) return;
    const slots = slotsRef.current;
    const animate = mountedRef.current;
    mountedRef.current = true;

    const want = parseReelTokens(formatted);
    const keys = new Set(want.map((w) => w[0]));

    for (const [key, slot] of slots) {
      if (keys.has(key) || slot.out) continue;
      slot.out = true;
      if (!animate) {
        slot.el.remove();
        slots.delete(key);
        continue;
      }
      slot.el.classList.add("is-out");
      slot.timer = window.setTimeout(() => {
        slot.el.remove();
        slots.delete(key);
      }, 560);
    }

    const fresh: Slot[] = [];
    for (const [key, ch, order] of want) {
      let slot = slots.get(key);
      if (slot) {
        if (slot.out) {
          window.clearTimeout(slot.timer);
          slot.out = false;
          slot.el.classList.remove("is-out");
        }
        if (!slot.col && slot.el.firstChild) {
          slot.el.firstChild.textContent = ch;
        }
      } else {
        slot = createSlotElement(ch, order);
        slots.set(key, slot);
        const next = [...vis.children].find(
          (node) => Number((node as HTMLElement).dataset.o) > order,
        );
        vis.insertBefore(slot.el, next ?? null);
        if (animate) {
          slot.el.classList.add("is-out");
          fresh.push(slot);
        }
      }
      slot.col?.style.setProperty("--v", animate && fresh.includes(slot) ? "0" : ch);
      slot.ch = ch;
    }

    if (fresh.length > 0) {
      void vis.offsetWidth;
      for (const slot of fresh) {
        slot.el.classList.remove("is-out");
        slot.col?.style.setProperty("--v", slot.ch);
      }
    }
  }, [formatted]);

  useEffect(() => {
    const slots = slotsRef.current;
    const vis = visRef.current;
    return () => {
      for (const slot of slots.values()) {
        window.clearTimeout(slot.timer);
        slot.el.remove();
      }
      slots.clear();
      vis?.replaceChildren();
      mountedRef.current = false;
    };
  }, []);

  return (
    <span className={cn("digit-reel-host", className)}>
      <span className="sr-only">{formatted}</span>
      <span ref={visRef} className="digit-reel" aria-hidden="true" />
    </span>
  );
}
