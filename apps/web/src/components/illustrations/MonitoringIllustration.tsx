import type { LucideIcon } from "lucide-react";

export type EmptyReason = "search" | "time" | "clear";

/** The same paper windows as the project introduction, with the module on the back sheet. */
export function MonitoringIllustration({
  icon: Icon,
  reason,
}: {
  icon: LucideIcon;
  reason: EmptyReason;
}) {
  return (
    <svg
      viewBox="0 0 260 152"
      aria-hidden="true"
      focusable="false"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-auto w-48 max-w-full text-base-content sm:w-56"
    >
      <ellipse cx="130" cy="136" rx="98" ry="9" stroke="none" className="fill-base-content/5" />
      <path d="M32 85v23q0 10 10 10h172q12 0 12-12V56" strokeDasharray="3 5" strokeOpacity=".21" />
      <path
        d="M43 16v8m-4-4h8m167 2v12m-6-6h12M15 105v6m-3-3h6"
        strokeOpacity=".24"
        strokeWidth="1.5"
      />
      <circle cx="235" cy="47" r="2.5" stroke="none" className="fill-primary/50" />
      <g transform="rotate(-10 55 70)">
        <rect
          x="16"
          y="32"
          width="82"
          height="72"
          rx="9"
          className="fill-base-100"
          strokeOpacity=".22"
        />
        <path d="M16 48h82" strokeOpacity=".13" />
        <path d="M27 40h1m6 0h1m6 0h1" strokeWidth="2.5" strokeOpacity=".28" />
        <Icon x="28" y="59" size={32} strokeWidth={1.4} opacity=".42" />
      </g>
      <rect
        x="67"
        y="22"
        width="128"
        height="101"
        rx="11"
        stroke="none"
        className="fill-base-content/5"
      />
      <rect
        x="71"
        y="17"
        width="128"
        height="101"
        rx="10"
        strokeOpacity=".25"
        className="fill-base-100"
      />
      <path d="M71 39h128" strokeOpacity=".15" />
      <rect x="83" y="25" width="7" height="7" rx="2" stroke="none" className="fill-primary/75" />
      <path d="M97 28.5h33" strokeOpacity=".25" strokeWidth="3" />
      <path d="M92 56h47m-47 41h26" strokeWidth="4" strokeOpacity=".14" />
      <rect
        x="83"
        y="66"
        width="102"
        height="20"
        rx="5"
        className="fill-primary/5 stroke-primary/55"
        strokeDasharray="3 4"
      />
      <path d="M93 76h34" className="stroke-primary/50" strokeWidth="3" />
      <g transform="translate(184 86)">
        {reason === "search" && (
          <>
            <path d="m21 21 23 23" strokeWidth="10" className="stroke-base-100" />
            <path d="m21 21 23 23" strokeWidth="7" className="stroke-primary/80" />
          </>
        )}
        <circle r="32" className="fill-base-100" strokeOpacity=".15" />
        <circle r="28" className="fill-primary/5 stroke-primary/80" strokeWidth="3" />
        {reason === "search" ? (
          <>
            <path d="M-17-5q4-12 16-13" strokeWidth="3" className="stroke-primary/40" />
            <path d="M-10 3h20" strokeWidth="3.5" strokeDasharray="1 8" strokeOpacity=".4" />
          </>
        ) : reason === "time" ? (
          <>
            <path d="M0-21v2M21 0h-2M0 21v-2M-21 0h2" strokeWidth="2" strokeOpacity=".35" />
            <path d="M0-14V0l11 7" strokeWidth="3" strokeOpacity=".55" />
            <circle r="3" stroke="none" className="fill-primary" />
          </>
        ) : (
          <path d="m-12 0 8 8 17-18" className="stroke-primary" strokeWidth="4" />
        )}
      </g>
    </svg>
  );
}
