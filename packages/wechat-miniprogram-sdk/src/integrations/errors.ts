import type { BreadcrumbInput, CaptureErrorOptions, WxLike } from "../types.ts";

export function installGlobalErrorHandlers(
  wx: WxLike | undefined,
  captureError: (error: unknown, options: CaptureErrorOptions) => void,
  addBreadcrumb: (input: BreadcrumbInput) => void,
): () => void {
  if (!wx) return () => {};
  const cleanups: Array<() => void> = [];

  if (typeof wx.onError === "function") {
    const onError = (raw: unknown) => {
      captureError(parseWxErrorPayload(raw), {
        handled: false,
        mechanism: "wx.on_error",
      });
    };
    wx.onError(onError);
    cleanups.push(() => {
      wx.offError?.(onError);
    });
  }

  if (typeof wx.onUnhandledRejection === "function") {
    const onUnhandledRejection = (res: { reason?: unknown } | undefined) => {
      const reason =
        res && typeof res === "object" ? ("reason" in res ? res.reason : undefined) : res;
      captureError(parseWxErrorPayload(reason ?? "Unhandled promise rejection"), {
        handled: false,
        mechanism: "wx.unhandled_rejection",
      });
    };
    wx.onUnhandledRejection(onUnhandledRejection);
    cleanups.push(() => {
      wx.offUnhandledRejection?.(onUnhandledRejection);
    });
  }

  if (typeof wx.onPageNotFound === "function") {
    const onPageNotFound = (res: { path?: string; isEntryPage?: boolean }) => {
      const path = res?.path ? String(res.path) : "<unknown>";
      addBreadcrumb({
        category: "navigation",
        message: `Page not found: ${path}`,
        level: "warning",
        data: { is_entry_page: String(Boolean(res?.isEntryPage)) },
      });
      const notFoundErr = new Error(`Mini Program page not found: ${path}`);
      notFoundErr.name = "PageNotFoundError";
      notFoundErr.stack = undefined;
      captureError(notFoundErr, {
        handled: true,
        mechanism: "wx.page_not_found",
        fingerprint: ["wx.page_not_found", path],
      });
    };
    wx.onPageNotFound(onPageNotFound);
    cleanups.push(() => {
      wx.offPageNotFound?.(onPageNotFound);
    });
  }

  if (typeof wx.onMemoryWarning === "function") {
    const onMemoryWarning = (res: { level?: number }) => {
      addBreadcrumb({
        category: "system",
        message: `Memory warning (level ${res?.level ?? "unknown"})`,
        level: "warning",
      });
    };
    wx.onMemoryWarning(onMemoryWarning);
    cleanups.push(() => {
      wx.offMemoryWarning?.(onMemoryWarning);
    });
  }

  return () => {
    for (const cleanup of cleanups) {
      cleanup();
    }
  };
}

/**
 * WeChat `wx.onError` often delivers a multiline string whose first line is
 * `ThirdScriptError` or `TypeError: ...` followed by stack frames.
 */
function parseWxErrorPayload(raw: unknown): unknown {
  if (raw instanceof Error) return raw;
  if (typeof raw !== "string") return raw;
  const trimmed = raw.trim();
  if (!trimmed) {
    const emptyErr = new Error("Unknown Mini Program error");
    emptyErr.stack = undefined;
    return emptyErr;
  }
  const lines = trimmed.split("\n").map((line) => line.trimEnd());
  if (lines.length === 1) {
    const header = parseErrorHeader(lines[0]!);
    const singleErr = new Error(header.message);
    singleErr.name = header.name;
    singleErr.stack = undefined;
    return singleErr;
  }
  // Skip generic "ThirdScriptError" / "MiniProgramError" banner lines when a real message follows.
  let headerIndex = 0;
  if (
    lines.length > 1 &&
    /^(ThirdScriptError|MiniProgramError|AppServiceEngineKnownError)$/i.test(lines[0]!.trim()) &&
    lines[1]!.trim() !== ""
  ) {
    headerIndex = 1;
  }
  const header = parseErrorHeader(lines[headerIndex]!);
  const parsedErr = new Error(header.message);
  parsedErr.name = header.name;
  parsedErr.stack = trimmed;
  return parsedErr;
}

function parseErrorHeader(line: string): { name: string; message: string } {
  const match = /^([A-Za-z_$][\w$]*Error|Exception):\s*(.+)$/.exec(line.trim());
  if (match) {
    return { name: match[1]!, message: match[2]! };
  }
  return { name: "Error", message: line.trim() };
}
