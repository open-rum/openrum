import { useState, type ReactNode } from "react";
import { Popover } from "radix-ui";
import { cn } from "@/lib/utils";

/** A daisyUI list in a non-modal Radix popover, mounted only while open. */
export function DaisyDropdown({
  label,
  title,
  trigger,
  triggerClassName,
  menuClassName,
  placement = "end",
  disabled,
  children,
}: {
  label: string;
  title?: string;
  trigger: ReactNode;
  triggerClassName?: string;
  menuClassName?: string;
  /** "end" aligns the right edges; "top-end" prefers opening upwards. */
  placement?: "start" | "end" | "top-end";
  disabled?: boolean;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          className={triggerClassName}
          aria-label={label}
          title={title}
          disabled={disabled}
        >
          {trigger}
        </button>
      </Popover.Trigger>
      {open ? (
        <Popover.Portal>
          <Popover.Content
            data-slot="daisy-dropdown"
            aria-label={label}
            side={placement === "top-end" ? "top" : "bottom"}
            align={placement === "start" ? "start" : "end"}
            sideOffset={4}
            collisionPadding={8}
            className="z-50 flex max-h-(--radix-popover-content-available-height) max-w-(--radix-popover-content-available-width) flex-col rounded-box bg-base-100 shadow-lg"
          >
            <ul
              className={cn(
                "menu min-h-0 max-w-full flex-nowrap overflow-auto overscroll-contain",
                // Match the soft tint of a selected field option.
                "[--menu-active-bg:color-mix(in_oklab,var(--color-base-content)_8%,transparent)] [--menu-active-fg:var(--color-base-content)]",
                menuClassName,
              )}
            >
              {children(() => setOpen(false))}
            </ul>
          </Popover.Content>
        </Popover.Portal>
      ) : null}
    </Popover.Root>
  );
}
