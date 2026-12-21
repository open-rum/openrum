import { tr } from "@/i18n/sessions";
import SiAndroid from "@icons-pack/react-simple-icons/icons/SiAndroid";
import SiApple from "@icons-pack/react-simple-icons/icons/SiApple";
import SiArc from "@icons-pack/react-simple-icons/icons/SiArc";
import SiBrave from "@icons-pack/react-simple-icons/icons/SiBrave";
import SiDuckduckgo from "@icons-pack/react-simple-icons/icons/SiDuckduckgo";
import SiFirefoxbrowser from "@icons-pack/react-simple-icons/icons/SiFirefoxbrowser";
import SiHarmonyos from "@icons-pack/react-simple-icons/icons/SiHarmonyos";
import SiLinux from "@icons-pack/react-simple-icons/icons/SiLinux";
import SiOpera from "@icons-pack/react-simple-icons/icons/SiOpera";
import SiSamsung from "@icons-pack/react-simple-icons/icons/SiSamsung";
import SiUbuntu from "@icons-pack/react-simple-icons/icons/SiUbuntu";
import SiVivaldi from "@icons-pack/react-simple-icons/icons/SiVivaldi";
import {
  AppWindowIcon,
  CpuIcon,
  LayoutGridIcon,
  MonitorIcon,
  SmartphoneIcon,
  TabletIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export function SessionClientMeta({
  country,
  deviceType,
  browser,
  os,
  className,
}: {
  country?: string;
  deviceType?: string;
  browser?: string;
  os?: string;
  className?: string;
}) {
  if (!country && !deviceType && !browser && !os) {
    return <span className={cn("text-muted-foreground", className)}>{tr("未知设备")}</span>;
  }

  return (
    <TooltipProvider delayDuration={150}>
      <span
        role="group"
        className={cn("inline-flex flex-wrap items-center gap-2.5", className)}
        aria-label={[country, deviceType, browser, os].filter(Boolean).join(tr("，"))}
      >
        {country ? (
          <MetaTooltip label={tr("国家或地区：{0}", country.toUpperCase())}>
            <span className="text-base leading-none" aria-hidden="true">
              {countryFlag(country)}
            </span>
          </MetaTooltip>
        ) : null}
        {deviceType ? (
          <MetaTooltip label={tr("设备：{0}", deviceLabel(deviceType))}>
            <DeviceTypeIcon deviceType={deviceType} />
          </MetaTooltip>
        ) : null}
        {browser ? (
          <MetaTooltip label={tr("浏览器：{0}", browser)}>
            <BrowserBrandIcon browser={browser} />
          </MetaTooltip>
        ) : null}
        {os ? (
          <MetaTooltip label={tr("操作系统：{0}", os)}>
            <OsBrandIcon os={os} />
          </MetaTooltip>
        ) : null}
      </span>
    </TooltipProvider>
  );
}

function MetaTooltip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex text-muted-foreground">{children}</span>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

export function DeviceTypeIcon({ deviceType }: { deviceType: string }) {
  const normalized = deviceType.toLowerCase();
  if (normalized === "mobile" || normalized === "phone") {
    return <SmartphoneIcon className="size-4" aria-hidden="true" />;
  }
  if (normalized === "tablet") {
    return <TabletIcon className="size-4" aria-hidden="true" />;
  }
  return <MonitorIcon className="size-4" aria-hidden="true" />;
}

export function BrowserBrandIcon({
  browser,
  className = "size-4",
}: {
  browser: string;
  className?: string;
}) {
  const normalized = browser.toLowerCase();
  const properties = { className, color: "default", "aria-hidden": true } as const;
  if (normalized.includes("chrome") || normalized.includes("chromium")) {
    return <DeviconBrowserIcon name="chrome" className={className} />;
  }
  if (normalized.includes("safari")) {
    return <DeviconBrowserIcon name="safari" className={className} />;
  }
  if (normalized.includes("firefox")) return <SiFirefoxbrowser {...properties} />;
  if (normalized.includes("opera")) return <SiOpera {...properties} />;
  if (normalized.includes("brave")) return <SiBrave {...properties} />;
  if (normalized.includes("samsung")) return <SiSamsung {...properties} />;
  if (normalized.includes("vivaldi")) return <SiVivaldi {...properties} />;
  if (normalized === "arc" || normalized.includes("arc browser")) {
    return <SiArc {...properties} />;
  }
  if (normalized.includes("duckduckgo")) return <SiDuckduckgo {...properties} />;
  return <AppWindowIcon className={className} aria-hidden="true" />;
}

/** Operating-system mark; Windows uses a neutral four-pane glyph, unknown systems a chip. */
export function OsBrandIcon({ os, className = "size-4" }: { os: string; className?: string }) {
  const normalized = os.toLowerCase();
  const properties = { className, color: "default", "aria-hidden": true } as const;
  if (normalized.includes("android")) return <SiAndroid {...properties} />;
  if (/ios|ipados|iphone|ipad|mac ?os|os x|darwin/.test(normalized))
    return <SiApple className={className} aria-hidden="true" />;
  if (normalized.includes("harmony"))
    return <SiHarmonyos className={className} aria-hidden="true" />;
  if (normalized.includes("ubuntu")) return <SiUbuntu {...properties} />;
  if (normalized.includes("linux")) return <SiLinux className={className} aria-hidden="true" />;
  if (normalized.includes("windows"))
    return <LayoutGridIcon className={className} aria-hidden="true" />;
  return <CpuIcon className={className} aria-hidden="true" />;
}

function DeviconBrowserIcon({
  name,
  className = "size-4",
}: {
  name: "chrome" | "safari";
  className?: string;
}) {
  return (
    <img
      src={`${import.meta.env.BASE_URL}icons/devicon-${name}.svg`}
      alt=""
      className={cn(className, "shrink-0")}
      aria-hidden="true"
      draggable={false}
      data-icon-source={`devicon:${name}`}
    />
  );
}

function deviceLabel(deviceType: string) {
  const normalized = deviceType.toLowerCase();
  if (normalized === "desktop") return tr("桌面端");
  if (normalized === "mobile" || normalized === "phone") return tr("移动端");
  if (normalized === "tablet") return tr("平板");
  return deviceType;
}

function countryFlag(country: string) {
  const code = country.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code)) return "🌐";
  return String.fromCodePoint(...[...code].map((letter) => 127397 + letter.charCodeAt(0)));
}
