import type { ComponentProps } from "react";
import SiAndroid from "@icons-pack/react-simple-icons/icons/SiAndroid";
import SiAngular from "@icons-pack/react-simple-icons/icons/SiAngular";
import SiApple from "@icons-pack/react-simple-icons/icons/SiApple";
import SiHarmonyos from "@icons-pack/react-simple-icons/icons/SiHarmonyos";
import SiFlutter from "@icons-pack/react-simple-icons/icons/SiFlutter";
import SiJavascript from "@icons-pack/react-simple-icons/icons/SiJavascript";
import SiNextdotjs from "@icons-pack/react-simple-icons/icons/SiNextdotjs";
import SiNuxt from "@icons-pack/react-simple-icons/icons/SiNuxt";
import SiReact from "@icons-pack/react-simple-icons/icons/SiReact";
import SiSvelte from "@icons-pack/react-simple-icons/icons/SiSvelte";
import SiVuedotjs from "@icons-pack/react-simple-icons/icons/SiVuedotjs";
import SiWechat from "@icons-pack/react-simple-icons/icons/SiWechat";
import { PanelsTopLeftIcon } from "lucide-react";
import { tr } from "@/i18n";
import type { SDKPlatform } from "@/lib/api/projects";
import { cn } from "@/lib/utils";

// Shared by the selector and project summaries; keeping the metadata beside
// the icon component prevents platform labels and icons from drifting.
// eslint-disable-next-line react-refresh/only-export-components
export const projectPlatforms = [
  { value: "javascript", label: "JavaScript", icon: SiJavascript, brandColor: true },
  { value: "react", label: "React", icon: SiReact, brandColor: true },
  { value: "vue", label: "Vue", icon: SiVuedotjs, brandColor: true },
  { value: "nextjs", label: "Next.js", icon: SiNextdotjs, brandColor: false },
  { value: "nuxt", label: "Nuxt", icon: SiNuxt, brandColor: true },
  { value: "angular", label: "Angular", icon: SiAngular, brandColor: false },
  { value: "svelte", label: "Svelte", icon: SiSvelte, brandColor: true },
  { value: "android", label: "Android", icon: SiAndroid, brandColor: true },
  { value: "ios", label: "iOS", icon: SiApple, brandColor: false },
  { value: "react-native", label: "React Native", icon: SiReact, brandColor: true },
  { value: "harmonyos", label: "HarmonyOS", icon: SiHarmonyos, brandColor: false },
  { value: "flutter", label: "Flutter", icon: SiFlutter, brandColor: true },
  { value: "wechat-miniprogram", label: "WeChat Mini Program", icon: SiWechat, brandColor: true },
] as const satisfies ReadonlyArray<{
  value: SDKPlatform;
  label: string;
  icon: typeof SiJavascript;
  /**
   * Draw in the brand's own colour from Simple Icons. Brands whose colour is black
   * (Next.js, Angular) keep the text colour so they stay visible in dark mode.
   */
  brandColor: boolean;
}>;

// eslint-disable-next-line react-refresh/only-export-components
export function findProjectPlatform(platform?: string) {
  return projectPlatforms.find((item) => item.value === platform);
}

// eslint-disable-next-line react-refresh/only-export-components
export function getProjectPlatform(platform: SDKPlatform) {
  return findProjectPlatform(platform) ?? projectPlatforms[0];
}

export function ProjectPlatformIcon({
  platform,
  className,
  ...props
}: { platform?: SDKPlatform } & Omit<ComponentProps<typeof SiJavascript>, "title">) {
  const definition = findProjectPlatform(platform);
  if (!definition) {
    return (
      <PanelsTopLeftIcon
        aria-label={tr("未知平台")}
        role="img"
        className={cn("size-5 shrink-0", className)}
      />
    );
  }
  const Icon = definition.icon;
  return (
    <Icon
      aria-label={definition.label}
      role="img"
      color={definition.brandColor ? "default" : "currentColor"}
      className={cn("size-5 shrink-0", className)}
      {...props}
    />
  );
}
