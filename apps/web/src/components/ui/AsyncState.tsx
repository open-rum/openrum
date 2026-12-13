import { tr } from "@/i18n";
import type { ReactNode } from "react";
import { RefreshCwIcon, TriangleAlertIcon } from "lucide-react";
import { HTTPError, RequestNotSentError } from "@/lib/auth/session";
import { Alert, AlertDescription, AlertTitle } from "./alert";
import { Button } from "./button";
import { Skeleton } from "./skeleton";

export function AsyncError({
  error,
  title,
  remediation,
  onRetry,
  action,
}: {
  error: unknown;
  title: string;
  remediation: string;
  onRetry?: () => void;
  /** A way out that fits this failure better than retrying, shown before 重新加载. */
  action?: ReactNode;
}) {
  const requestId = error instanceof HTTPError ? error.requestId : "";
  const diagnosis = describeUnansweredError(error);
  return (
    <Alert variant="destructive" role="alert">
      <TriangleAlertIcon />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>
        <span>{remediation}</span>
        {requestId ? <small className="mt-1 block font-mono">Request ID: {requestId}</small> : null}
        {diagnosis ? <small className="mt-1 block">{diagnosis}</small> : null}
        {action || onRetry ? (
          <span className="mt-3 flex flex-wrap gap-2">
            {action}
            {onRetry ? (
              <Button type="button" size="sm" variant="outline" onClick={onRetry}>
                <RefreshCwIcon />
                {tr(" 重新加载")}
              </Button>
            ) : null}
          </span>
        ) : null}
      </AlertDescription>
    </Alert>
  );
}

/** Explains a failure that never got a server response, and so has no Request ID. */
function describeUnansweredError(error: unknown) {
  if (error instanceof RequestNotSentError)
    return tr("未收到服务端响应。请检查网络连接或浏览器扩展后重试。");
  // A built-in exception is a Console bug; a plain Error already carries a message for people.
  if (
    error instanceof Error &&
    [TypeError, RangeError, ReferenceError, SyntaxError].some((type) => error instanceof type)
  )
    return tr("控制台暂时无法完成此操作。如果问题仍然存在，请提交反馈。");
  return undefined;
}

export function AsyncLoading({
  label = tr("正在加载数据"),
  children,
}: {
  label?: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3" aria-label={label} aria-busy="true">
      {children ?? (
        <>
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-52 w-full" />
        </>
      )}
    </div>
  );
}
