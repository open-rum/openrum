import { useEffect, useRef, useState, type ComponentType } from "react";
import { flushSync } from "react-dom";
import type { GlassButtonProps } from "../liquid-glass/glass-button";

type HeroGlassCtaProps = {
  href: string;
  label: string;
  /** `white`: the docs' white tinted glass ("Get started"). `accent`: tinted glass in the
   * palette's action colour, as the link's own primary button. `clear`: glass that bends the page
   * behind it, for the secondary link. */
  variant: "white" | "accent" | "clear";
  icon: "arrow" | "gamepad" | "github";
  /** When the glass engine is fetched: once the main thread is idle (above the fold), or once
   * the link comes near the viewport (further down the page). */
  load?: "idle" | "visible";
  /** The link's own OpenRUM button classes, which phones and reduced motion keep as they are. */
  buttonClass: string;
  /** Overrides the visible label for assistive technology. */
  ariaLabel?: string;
  /** Opens in a new tab (an off-site link). */
  external?: boolean;
};

// Lucide's paths, drawn inline so the island adds no icon library.
const paths = {
  arrow: (
    <>
      <path d="M5 12h14" />
      <path d="m12 5 7 7-7 7" />
    </>
  ),
  github: (
    <>
      <path d="M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.403 5.403 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4" />
      <path d="M9 18c-4.51 2-5-2-7-2" />
    </>
  ),
  gamepad: (
    <>
      <path d="M6 11h4m-2-2v4m7-1h.01M18 10h.01" />
      <path d="M17.32 5H6.68a4 4 0 0 0-3.978 3.59c-.006.052-.01.101-.017.152C2.604 9.416 2 14.456 2 16a3 3 0 0 0 3 3c1 0 1.5-.5 2-1l1.414-1.414A2 2 0 0 1 9.828 16h4.344a2 2 0 0 1 1.414.586L17 18c.5.5 1 1 2 1a3 3 0 0 0 3-3c0-1.545-.604-6.584-.685-7.258-.007-.05-.011-.1-.017-.151A4 4 0 0 0 17.32 5z" />
    </>
  ),
};

function Icon({ name }: { name: HeroGlassCtaProps["icon"] }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={18}
      height={18}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={name === "arrow" ? 2.2 : 2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  );
}

/**
 * A landing-page call to action in Liquid Glass. The server renders the plain OpenRUM
 * button link; on desktop it wears the glass's look in CSS until the glass engine (one shared WebGL2 context for every glass on the
 * page) is fetched once the main thread is idle or the link comes near the viewport (`load`), or
 * as soon as the pointer or focus reaches it, and takes over the same element box. Phones and
 * reduced motion never hydrate this island and keep the CSS link.
 */
export default function HeroGlassCta({
  href,
  label,
  variant,
  icon,
  load: when = "idle",
  buttonClass,
  ariaLabel,
  external = false,
}: HeroGlassCtaProps) {
  const ref = useRef<HTMLAnchorElement>(null);
  const [Glass, setGlass] = useState<ComponentType<GlassButtonProps> | null>(null);

  useEffect(() => {
    const link = ref.current;
    if (!link) return;
    const controller = new AbortController();
    const { signal } = controller;
    let frame = 0;
    let loading = false;
    const load = () => {
      if (loading) return;
      loading = true;
      import("../liquid-glass/glass-button").then(({ GlassButton }) => {
        // GlassButton replaces the anchor. WebKit drops the native click if
        // the press and release land on different nodes. Keep keyboard focus too.
        const retry = () => {
          cancelAnimationFrame(frame);
          frame = requestAnimationFrame(upgrade);
        };
        const upgrade = () => {
          if (signal.aborted) return;
          if (link.matches(":focus")) {
            link.addEventListener("blur", retry, { once: true, signal });
            return;
          }
          if (link.matches(":active")) {
            window.addEventListener("pointerup", retry, { once: true, capture: true, signal });
            window.addEventListener("pointercancel", retry, { once: true, capture: true, signal });
            return;
          }
          // Commit in the same task as the interaction check.
          controller.abort();
          flushSync(() => setGlass(() => GlassButton));
        };
        upgrade();
      });
    };
    link.addEventListener("pointerenter", load, { once: true, signal });
    link.addEventListener("focus", load, { once: true, signal });
    const stop = () => {
      controller.abort();
      cancelAnimationFrame(frame);
    };
    if (when === "visible") {
      const near = new IntersectionObserver(
        ([entry]) => {
          if (!entry?.isIntersecting) return;
          near.disconnect();
          load();
        },
        { rootMargin: "300px 0px" },
      );
      near.observe(link);
      return () => {
        near.disconnect();
        stop();
      };
    }
    // Safari has no requestIdleCallback; a short timer after load stands in for it.
    const hasIdle = typeof window.requestIdleCallback === "function";
    const idle = hasIdle
      ? window.requestIdleCallback(load, { timeout: 2500 })
      : window.setTimeout(load, 1200);
    return () => {
      if (hasIdle) window.cancelIdleCallback(idle);
      else window.clearTimeout(idle);
      stop();
    };
  }, [when]);

  const className = `lp-glass-cta lp-glass-cta-${variant}`;
  const linkProps = {
    href,
    "aria-label": ariaLabel,
    "data-glass-cta": variant,
    ...(external ? { target: "_blank", rel: "noopener noreferrer" } : {}),
  };

  if (Glass) {
    return (
      <Glass
        size="lg"
        material={variant === "clear" ? "clear" : "tinted"}
        asChild
        icon={<Icon name={icon} />}
        iconPosition={icon === "arrow" ? "end" : "start"}
        // The docs' white tinted recipe; tinted glass takes its colour from the CSS background.
        className={`${className}${variant === "white" ? " border border-black/15 bg-white text-neutral-900" : ""}`}
      >
        <a {...linkProps}>{label}</a>
      </Glass>
    );
  }

  return (
    <a ref={ref} className={`${buttonClass} ${className}`} {...linkProps}>
      {icon === "arrow" ? null : <Icon name={icon} />}
      <span>{label}</span>
      {icon === "arrow" ? <Icon name={icon} /> : null}
    </a>
  );
}
