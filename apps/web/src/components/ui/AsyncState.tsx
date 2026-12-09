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
                <RefreshCwIcon /> 重新加载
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
    return `请求未到达服务端，所以没有 Request ID（${error.method} ${error.path}：${error.message}）。如果开发者工具的网络面板显示 ERR_BLOCKED_BY_CLIENT，是广告拦截或隐私扩展拦截了它，请对本站停用后重试；否则请检查网络连接。`;
  // A built-in exception is a Console bug; a plain Error already carries a message for people.
  if (
    error instanceof Error &&
    [TypeError, RangeError, ReferenceError, SyntaxError].some((type) => error instanceof type)
  )
    return `控制台在本地出错，没有服务端 Request ID（${error.name}: ${error.message}）。请刷新页面；仍出现时请把这条信息反馈给管理员。`;
  return undefined;
}

export function AsyncLoading({
  label = "正在加载数据",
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
