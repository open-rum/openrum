import { useEffect, useRef, useState } from "react";
import { Link, Navigate } from "@tanstack/react-router";
import { ActivityIcon, CircleAlertIcon, ClockIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { tr } from "@/i18n";
import { AuthFrame } from "./AuthFrame";

export function ConsolePreparation({ ready, failed }: { ready: boolean; failed: boolean }) {
  const [slow, setSlow] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
    const timer = window.setTimeout(() => setSlow(true), 8000);
    return () => window.clearTimeout(timer);
  }, []);

  // Project browsing doesn't depend on ingestion or the overview's first rollup.
  if (ready) return <Navigate to="/projects" replace />;
  const canContinue = slow || failed;

  return (
    <AuthFrame>
      <div className="space-y-5 text-center">
        <div
          aria-hidden="true"
          className="mx-auto grid size-12 place-items-center rounded-box bg-base-200"
        >
          {failed ? (
            <CircleAlertIcon className="text-error" />
          ) : slow ? (
            <ClockIcon />
          ) : (
            <>
              <ActivityIcon className="motion-safe:hidden" />
              <span className="loading loading-spinner loading-lg motion-reduce:hidden" />
            </>
          )}
        </div>
        <div role={failed ? "alert" : "status"} aria-atomic="true">
          <h1
            ref={heading}
            tabIndex={-1}
            className="text-2xl font-semibold tracking-tight outline-none"
          >
            {failed
              ? tr("无法启动控制台自监控")
              : slow
                ? tr("自监控启动时间较长")
                : tr("正在启动控制台自监控")}
          </h1>
          <p className="mt-2 text-sm leading-6 text-base-content/70">
            {failed
              ? tr("请检查网络连接后重试，或先查看项目列表。")
              : slow
                ? tr("您可以先查看项目列表，自监控将在后台继续启动。")
                : tr("启动后将自动打开项目列表。")}
          </p>
        </div>
        {canContinue ? (
          <div className="flex flex-wrap justify-center gap-3">
            {failed ? (
              <Button type="button" variant="outline" onClick={() => window.location.reload()}>
                {tr("重试")}
              </Button>
            ) : null}
            <Button asChild>
              <Link to="/projects" replace>
                {tr("查看项目列表")}
              </Link>
            </Button>
          </div>
        ) : null}
      </div>
    </AuthFrame>
  );
}
