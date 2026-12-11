import { useEffect, useRef, useState, type ComponentType } from "react";
import type { GlassButtonProps } from "../liquid-glass/glass-button";

type HeroGlassCtaProps = {
  href: string;
  label: string;
  /** `tinted` takes the brand action colour; `clear` bends the hero behind it. */
  material: "tinted" | "clear";
  icon: "arrow" | "star";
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
  star: (
    <path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z" />
  ),
};

function Icon({ name }: { name: HeroGlassCtaProps["icon"] }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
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
 * A hero call to action. The server renders a plain link with a CSS glass look; on desktop the
 * Liquid Glass engine (one shared WebGL2 context for every glass on the page) is fetched once the
 * main thread is idle, or as soon as the pointer or focus reaches the link, and takes over the
 * same element box. Phones and reduced motion never hydrate this island and keep the CSS link.
 */
export default function HeroGlassCta({
  href,
  label,
  material,
  icon,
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
    link?.addEventListener("pointerenter", load, { once: true });
    link?.addEventListener("focus", load, { once: true });
    // Safari has no requestIdleCallback; a short timer after load stands in for it.
    const hasIdle = typeof window.requestIdleCallback === "function";
    const idle = hasIdle
      ? window.requestIdleCallback(load, { timeout: 2500 })
      : window.setTimeout(load, 1200);
    return () => {
      cancelled = true;
      if (hasIdle) window.cancelIdleCallback(idle);
      else window.clearTimeout(idle);
      link?.removeEventListener("pointerenter", load);
      link?.removeEventListener("focus", load);
    };
  }, []);

  const className = `lp-hero-glass lp-hero-glass-${material}`;
  const linkProps = {
    href,
    "aria-label": ariaLabel,
    "data-hero-cta": material,
    ...(external ? { target: "_blank", rel: "noopener noreferrer" } : {}),
  };

  if (Glass) {
    return (
      <Glass
        size="lg"
        material={material}
        asChild
        icon={<Icon name={icon} />}
        iconPosition={icon === "arrow" ? "end" : "start"}
        className={className}
      >
        <a {...linkProps}>{label}</a>
      </Glass>
    );
  }

  return (
    <a ref={ref} className={className} {...linkProps}>
      {icon === "arrow" ? null : <Icon name={icon} />}
      <span>{label}</span>
      {icon === "arrow" ? <Icon name={icon} /> : null}
    </a>
  );
}
