import { useEffect, useRef, useState, type ComponentType } from "react";
import type { GlassButtonProps } from "../liquid-glass/glass-button";

type HeroGlassCtaProps = {
  href: string;
  label: string;
  /** `white`: the docs' white tinted glass ("Get started"). `accent`: tinted glass in the
   * palette's action colour, as the link's own primary button. `clear`: glass that bends the page
   * behind it, for the secondary link. */
  variant: "white" | "accent" | "clear";
  icon: "arrow" | "star" | "github";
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
  star: (
    <path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z" />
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
    let cancelled = false;
    let loading = false;
    const load = () => {
      if (loading) return;
      loading = true;
      import("../liquid-glass/glass-button").then(({ GlassButton }) => {
        if (!cancelled) setGlass(() => GlassButton);
      });
    };
    const link = ref.current;
    if (!link) return;
    link.addEventListener("pointerenter", load, { once: true });
    link.addEventListener("focus", load, { once: true });
    const stop = () => {
      cancelled = true;
      link.removeEventListener("pointerenter", load);
      link.removeEventListener("focus", load);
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
