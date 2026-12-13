import * as React from "react";

import { cn } from "@/lib/utils";

/** The editable element when a composite field owns the border and focus state. */
function InputControl(props: React.ComponentProps<"input">) {
  return <input data-slot="input" {...props} />;
}

type InputProps = React.ComponentProps<"input"> & {
  leading?: React.ReactNode;
  trailing?: React.ReactNode;
};

/** With an icon or unit, className styles the frame. Form props and ref stay on the input. */
function Input({ className, leading, trailing, ...props }: InputProps) {
  const frame = cn("input w-full min-w-0 aria-invalid:input-error", className);
  if (leading == null && trailing == null) {
    return <InputControl className={frame} {...props} />;
  }

  return (
    <label className={frame}>
      {leading}
      <InputControl className="min-w-0 grow" {...props} />
      {trailing}
    </label>
  );
}

export { Input, InputControl };
