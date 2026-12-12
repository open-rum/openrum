import { useState } from "react";
import { XIcon } from "lucide-react";

const hiddenKey = "openrum.demoBannerHidden";

export function DemoBanner() {
  const [hidden, setHidden] = useState(() => {
    try {
      return sessionStorage.getItem(hiddenKey) === "true";
    } catch {
      return false;
    }
  });
  if (hidden) return null;
  return (
    <div className="alert alert-soft flex justify-center gap-2 rounded-none py-2 text-xs">
      <strong>Demo</strong> 只读体验 · 告警修改仅在当前页面有效
      <a className="link" href="https://openrum.dev/docs/" target="_blank" rel="noreferrer">
        自托管指南
      </a>
      <button
        type="button"
        className="btn btn-ghost btn-xs btn-square"
        aria-label="隐藏说明（方便截图）"
        title="隐藏说明（方便截图）"
        onClick={() => {
          setHidden(true);
          try {
            sessionStorage.setItem(hiddenKey, "true");
          } catch {
            // Dismiss for this mount even when storage is unavailable.
          }
        }}
      >
        <XIcon className="size-4" aria-hidden="true" />
      </button>
    </div>
  );
}
