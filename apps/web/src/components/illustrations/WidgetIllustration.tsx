export type WidgetSketch = "bars" | "trend" | "rank" | "donut" | "stat";

export function WidgetIllustration({ variant }: { variant: WidgetSketch }) {
  if (variant === "stat")
    return (
      <svg
        viewBox="0 0 88 44"
        className="ml-auto h-auto w-1/3 max-w-24 text-base-content"
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        aria-hidden="true"
        focusable="false"
      >
        <ellipse cx="42" cy="38" rx="31" ry="3" stroke="none" className="fill-base-content/5" />
        <g transform="rotate(-9 43 22)">
          <rect
            x="21"
            y="7"
            width="43"
            height="28"
            rx="5"
            className="fill-base-100"
            strokeOpacity=".24"
          />
          <path d="M28 15h16m-16 6h26m-26 6h10" strokeWidth="2" strokeOpacity=".18" />
        </g>
        <circle
          cx="62"
          cy="26"
          r="9"
          className="fill-base-100 stroke-primary/65"
          strokeWidth="1.5"
        />
        <path d="M62 21v5l3 2" strokeOpacity=".45" strokeWidth="1.5" />
        <path d="M12 12v6m-3-3h6M76 7v4m-2-2h4" strokeOpacity=".25" />
      </svg>
    );
  return (
    <svg
      viewBox="0 0 152 96"
      aria-hidden="true"
      focusable="false"
      className="h-auto w-32 max-w-full text-base-content"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <ellipse cx="76" cy="85" rx="55" ry="5" className="fill-base-content/5" stroke="none" />
      <path d="M15 56v10q0 7 7 7h107q8 0 8-8V46" strokeDasharray="2 4" strokeOpacity=".22" />
      <path d="M15 27v8m-4-4h8m110-19v6m-3-3h6" strokeOpacity=".25" strokeWidth="1.5" />
      <rect
        x="34"
        y="17"
        width="88"
        height="60"
        rx="7"
        transform="rotate(8 78 47)"
        className="fill-base-200"
        strokeOpacity=".18"
      />
      <rect
        x="29"
        y="12"
        width="88"
        height="62"
        rx="7"
        className="fill-base-100"
        strokeOpacity=".26"
      />
      <path d="M29 27h88" strokeOpacity=".14" />
      <path d="M38 20h2" className="stroke-primary/70" strokeWidth="4" />
      <path d="M46 20h18" strokeOpacity=".24" strokeWidth="2.5" />
      {variant === "rank" ? (
        <>
          <path d="M49 38h48m-48 12h34M49 62h23" strokeWidth="4" strokeOpacity=".17" />
          <path d="M40 38h1m-1 12h1m-1 12h1" strokeWidth="4" className="stroke-primary/55" />
        </>
      ) : variant === "bars" ? (
        <>
          <path d="M39 64h65" strokeOpacity=".18" />
          <path d="M45 57V49M58 57V40M84 57V47M97 57V43" strokeWidth="7" strokeOpacity=".15" />
          <path d="M71 57V36" strokeWidth="7" className="stroke-primary/55" />
        </>
      ) : variant === "donut" ? (
        <>
          <circle cx="59" cy="50" r="14" strokeWidth="7" strokeOpacity=".12" />
          <path
            d="M59 36a14 14 0 0 1 14 14"
            className="stroke-primary/65"
            strokeWidth="7"
            strokeLinecap="butt"
          />
          <path d="M86 43h17M86 51h12M86 59h16" strokeOpacity=".2" strokeWidth="3" />
        </>
      ) : (
        <>
          <path d="M40 38h65M40 50h65M40 62h65" strokeOpacity=".1" />
          <path
            d="m40 56 14-10 14 5 15-14 13 6 8-3"
            strokeDasharray="3 4"
            className="stroke-primary/60"
            strokeWidth="2"
          />
          <circle cx="83" cy="37" r="3" className="fill-primary/80" stroke="none" />
        </>
      )}
      <g transform="rotate(-7 113 69)">
        <rect
          x="97"
          y="59"
          width="32"
          height="20"
          rx="6"
          className="fill-base-100"
          strokeOpacity=".24"
        />
        <path d="M106 69h14" strokeDasharray="1 6" strokeWidth="3" strokeOpacity=".32" />
      </g>
    </svg>
  );
}
