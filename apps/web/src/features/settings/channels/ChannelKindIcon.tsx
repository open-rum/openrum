import { MailIcon, WebhookIcon } from "lucide-react";
import { cn } from "@/lib/utils";

function FeishuLogo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
      <path d="M4.2 5.2 12.1 9.6 9.8 14.3 4.2 5.2Z" fill="#00D6B9" />
      <path d="M4.2 5.2 19.6 11.4 13.7 14.8 4.2 5.2Z" fill="#3370FF" />
      <path d="M9.8 14.3 19.6 11.4 12.2 19.8 9.8 14.3Z" fill="#1456F0" />
      <path d="M4.2 5.2 9.8 14.3 12.2 19.8 7.6 16.5 4.2 5.2Z" fill="#00B6A2" />
    </svg>
  );
}

function DingTalkLogo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
      <path
        d="M12 2.2C6.59 2.2 2.2 6.59 2.2 12c0 5.41 4.39 9.8 9.8 9.8s9.8-4.39 9.8-9.8c0-5.41-4.39-9.8-9.8-9.8Zm5.43 7.72c-.23.7-.74 1.67-1.41 2.75l1.39.04-4.72 5.89 1.07-3.68-1.82-.02c-.72-.02-1.1-.46-.9-1.15l.29-.89c-1.81-.34-3.71-1.3-4.65-2.81-.14-.22-.03-.43.22-.39 1.38.23 2.97.45 4.35.42-2.06-.86-3.76-2.09-4.5-3.44-.14-.26.02-.48.3-.4 2.52.71 5.95 1.8 8.39 2.24 1.24.22 2.34.59 1.99 1.44Z"
        fill="#0089FF"
      />
    </svg>
  );
}

function SlackLogo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
      <path
        d="M6.1 14.8a1.9 1.9 0 1 1-1.9-1.9h1.9v1.9Zm.96 0a1.9 1.9 0 1 1 3.8 0v4.76a1.9 1.9 0 1 1-3.8 0V14.8Z"
        fill="#E01E5A"
      />
      <path
        d="M8.96 6.1a1.9 1.9 0 1 1 1.9-1.9v1.9h-1.9Zm0 .96a1.9 1.9 0 1 1 0 3.8H4.2a1.9 1.9 0 1 1 0-3.8h4.76Z"
        fill="#36C5F0"
      />
      <path
        d="M17.66 8.96a1.9 1.9 0 1 1 1.9 1.9h-1.9v-1.9Zm-.96 0a1.9 1.9 0 1 1-3.8 0V4.2a1.9 1.9 0 1 1 3.8 0v4.76Z"
        fill="#2EB67D"
      />
      <path
        d="M14.8 17.66a1.9 1.9 0 1 1-1.9 1.9v-1.9h1.9Zm0-.96a1.9 1.9 0 1 1 0-3.8h4.76a1.9 1.9 0 1 1 0 3.8H14.8Z"
        fill="#ECB22E"
      />
    </svg>
  );
}

function WeComLogo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
      <path
        d="M10.4 4.2C6.1 4.2 2.6 7.1 2.6 10.7c0 2.02 1.1 3.82 2.83 5l-.66 2.38 2.55-1.31c.97.28 2.01.43 3.08.43 4.3 0 7.8-2.9 7.8-6.5s-3.5-6.5-7.8-6.5Z"
        fill="#2E8CFF"
      />
      <path
        d="M15.8 10.6c-3.1 0-5.6 2.06-5.6 4.6s2.5 4.6 5.6 4.6c.75 0 1.47-.12 2.13-.33l1.94 1-.49-1.82c1.24-.86 2.02-2.08 2.02-3.45 0-2.54-2.5-4.6-5.6-4.6Z"
        fill="#07C160"
      />
      <circle cx="8.2" cy="9.6" r="1.05" fill="#fff" />
      <circle cx="12.2" cy="9.6" r="1.05" fill="#fff" />
      <circle cx="14.2" cy="14.9" r="0.85" fill="#fff" />
      <circle cx="17.4" cy="14.9" r="0.85" fill="#fff" />
    </svg>
  );
}

const brandLogos: Record<string, (props: { className?: string }) => React.JSX.Element> = {
  feishu: FeishuLogo,
  dingtalk: DingTalkLogo,
  slack: SlackLogo,
  wecom: WeComLogo,
};

/**
 * Identity tile for a notification channel kind. Brand providers render their
 * signature mark on a neutral surface so colours stay faithful in light and dark themes.
 */
export function ChannelKindIcon({
  kind,
  size = "md",
  className,
}: {
  kind: string;
  size?: "sm" | "md";
  className?: string;
}) {
  const box = size === "sm" ? "size-5 rounded-field" : "size-9 rounded-field";
  const BrandLogo = brandLogos[kind];
  if (BrandLogo) {
    return (
      <span
        aria-hidden="true"
        className={cn(
          "inline-flex shrink-0 items-center justify-center border border-base-300/80 bg-base-100 shadow-2xs",
          box,
          className,
        )}
      >
        <BrandLogo className={size === "sm" ? "size-3.5" : "size-5"} />
      </span>
    );
  }
  const Icon = kind === "email" || kind === "smtp" ? MailIcon : WebhookIcon;
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex shrink-0 items-center justify-center border border-base-300/80 bg-base-200/75 text-base-content/75",
        box,
        className,
      )}
    >
      <Icon className={size === "sm" ? "size-3" : "size-4"} />
    </span>
  );
}
