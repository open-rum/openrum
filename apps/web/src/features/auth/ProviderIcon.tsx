import { Building2Icon, ShieldCheckIcon } from "lucide-react";
import { SiGithub } from "@icons-pack/react-simple-icons";
import { GoogleIcon } from "@/components/icons/GoogleIcon";
import dingTalkIcon from "@/components/icons/dingtalk.png";
import larkIcon from "@/components/icons/lark.png";
import weComIcon from "@/components/icons/wecom.png";
import type { AuthMethod } from "@/lib/auth/providers";
import { cn } from "@/lib/utils";

export function ProviderIcon({
  kind,
  className = "size-4",
}: {
  kind: AuthMethod["kind"];
  className?: string;
}) {
  if (kind === "google") return <GoogleIcon className={cn("rounded-[2px] bg-white", className)} />;
  if (kind === "github") return <SiGithub className={className} aria-hidden="true" />;
  if (kind === "ldap") return <Building2Icon className={className} aria-hidden="true" />;
  if (kind === "feishu" || kind === "dingtalk" || kind === "wecom") {
    const src = { feishu: larkIcon, dingtalk: dingTalkIcon, wecom: weComIcon }[kind];
    return <img alt="" src={src} className={cn("shrink-0 object-contain", className)} />;
  }
  return <ShieldCheckIcon className={className} aria-hidden="true" />;
}
