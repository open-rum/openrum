import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/** Native picker and form submission, styled like the Radix SelectTrigger. */
export function NativeSelect({ className, ...props }: ComponentProps<"select">) {
  return (
    <select
      data-slot="native-select"
      className={cn("select aria-invalid:select-error", className)}
      {...props}
    />
  );
}
