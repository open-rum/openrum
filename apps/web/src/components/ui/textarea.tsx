import * as React from "react";
import { cn } from "@/lib/utils";

/** daisyUI's `textarea`, growing with its content. */
function Textarea({
  className,
  autoGrow = true,
  ...props
}: React.ComponentProps<"textarea"> & { autoGrow?: boolean }) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "textarea w-full rounded-[min(var(--radius-field),0.75rem)] px-4 py-3 aria-invalid:textarea-error",
        autoGrow && "field-sizing-content min-h-24",
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
