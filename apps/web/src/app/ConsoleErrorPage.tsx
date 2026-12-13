import { lazy, Suspense, useState } from "react";
import { useRouter, type ErrorComponentProps } from "@tanstack/react-router";
import { tr } from "@/i18n";
import { Button } from "@/components/ui/button";
import { HTTPError } from "@/lib/auth/session";

const FeedbackDialog = lazy(() => import("@/components/feedback/FeedbackDialog"));

export function RouteErrorPage({ error, reset }: ErrorComponentProps) {
  const router = useRouter();
  const [retrying, setRetrying] = useState(false);

  function retry() {
    setRetrying(true);
    const finish = () => {
      setRetrying(false);
      reset();
    };
    void router.invalidate({ sync: true }).then(finish, finish);
  }

  return (
    <ConsoleErrorPage
      onRetry={retry}
      retrying={retrying}
      requestId={error instanceof HTTPError ? error.requestId : undefined}
    />
  );
}

export function ConsoleErrorPage({
  onRetry,
  retrying = false,
  requestId,
}: {
  onRetry: () => void;
  retrying?: boolean;
  requestId?: string;
}) {
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  return (
    <section className="mx-auto grid min-h-[min(32rem,65dvh)] w-full max-w-xl place-items-center px-5 py-12 text-center sm:px-8 sm:py-16">
      <div className="grid justify-items-center gap-5">
        <ErrorIllustration />
        <div role="alert" className="grid gap-2">
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">
            {tr("此页面暂时无法显示")}
          </h1>
          <p className="max-w-sm text-sm text-pretty text-base-content/70">
            {tr("请重试。如果问题仍然存在，请提交反馈。")}
          </p>
          {requestId ? <p className="font-mono text-xs">Request ID: {requestId}</p> : null}
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          <Button type="button" disabled={retrying} onClick={onRetry}>
            {retrying ? tr("正在重试…") : tr("重试")}
          </Button>
          <Button type="button" variant="outline" onClick={() => setFeedbackOpen(true)}>
            {tr("提交反馈")}
          </Button>
        </div>
      </div>
      {feedbackOpen ? (
        <Suspense fallback={null}>
          <FeedbackDialog open onOpenChange={setFeedbackOpen} />
        </Suspense>
      ) : null}
    </section>
  );
}

function ErrorIllustration() {
  return (
    <svg
      width="144"
      height="98"
      viewBox="0 0 120 82"
      fill="none"
      aria-hidden="true"
      className="h-auto w-28 sm:w-36"
    >
      <ellipse cx="60" cy="72" rx="39" ry="4" fill="var(--color-base-300)" opacity=".55" />
      <g stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
        <path d="M13 38h6m-3-3v6M92 10h8m-4-4v8M103 52h4m-2-2v4" opacity=".25" />
        <rect
          x="32"
          y="14"
          width="56"
          height="49"
          rx="7"
          transform="rotate(10 60 39)"
          fill="var(--color-base-200)"
          strokeOpacity=".28"
        />
        <rect
          x="26"
          y="17"
          width="62"
          height="49"
          rx="7"
          transform="rotate(-6 57 41)"
          fill="var(--color-base-100)"
          strokeOpacity=".48"
        />
      </g>
      <g transform="rotate(-6 57 41)" stroke="currentColor">
        <path d="M26 30h62" opacity=".22" />
        <path d="M34 24h1m4 0h1m4 0h1" strokeWidth="2.8" strokeLinecap="round" opacity=".4" />
        <path
          d="M34 49h9l5-10 6 18 5-12 3 4h5"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
      <circle
        cx="83"
        cy="56"
        r="15"
        fill="var(--color-primary)"
        stroke="var(--color-base-100)"
        strokeWidth="3"
      />
      <path
        d="M83 49v8m0 5v.2"
        stroke="var(--color-primary-content)"
        strokeWidth="2.8"
        strokeLinecap="round"
      />
    </svg>
  );
}
