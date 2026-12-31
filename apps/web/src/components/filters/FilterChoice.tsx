import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/** Shared appearance for quick filters, with selection exposed separately from colour. */
export function FilterChoice({ className, ...props }: ComponentProps<"button">) {
  return (
    <button
      type="button"
      className={cn(
        "btn btn-ghost btn-sm gap-1.5 px-1.5 text-xs font-medium text-base-content/75 sm:px-2.5",
        "aria-pressed:bg-primary/15 aria-pressed:font-semibold aria-pressed:text-base-content",
        "aria-pressed:inset-ring aria-pressed:inset-ring-primary/25",
        className,
      )}
      {...props}
    />
  );
}
