import { tr } from "@/i18n";
import { DevMockToggle } from "@/demo/DevMockToggle";
import { useId, type ComponentProps, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { BrandMark } from "@/components/brand/BrandMark";
import { LanguageSwitcher } from "@/i18n/LanguageSwitcher";
import { ThemeController } from "@/components/theme/ThemeController";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { currentVersionQueryOptions } from "@/lib/api/version";
import { cn } from "@/lib/utils";

export function AuthFrame({ children }: { children: ReactNode }) {
  const { data } = useQuery(currentVersionQueryOptions());
  return (
    <div className="auth-page">
      <title>{tr("控制台") + " · OpenRUM"}</title>
      <header className="auth-toolbar">
        <div className="auth-brand">
          <BrandMark size="lockup" />
          <span>OpenRUM</span>
        </div>
        <div className="flex items-center gap-1">
          {import.meta.env.DEV && import.meta.env.VITE_DEMO_MODE !== "true" ? (
            <DevMockToggle />
          ) : null}
          <LanguageSwitcher />
          <ThemeController />
        </div>
      </header>
      <main className="auth-body">
        <div className="auth-content">{children}</div>
      </main>
      <footer className="auth-footer break-all">
        {data?.currentVersion ? tr("版本 {0}", data.currentVersion) : null}
      </footer>
    </div>
  );
}

export function AuthField({
  label,
  hint,
  id,
  className,
  "aria-describedby": describedBy,
  ...props
}: ComponentProps<"input"> & { label: string; hint?: string }) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const hintId = hint ? `${inputId}-hint` : undefined;
  return (
    <Field
      className="auth-field"
      data-invalid={props["aria-invalid"]}
      data-disabled={props.disabled}
    >
      <FieldLabel htmlFor={inputId}>{label}</FieldLabel>
      <Input
        id={inputId}
        className={cn("h-11", className)}
        aria-describedby={[describedBy, hintId].filter(Boolean).join(" ") || undefined}
        {...props}
      />
      {hint ? <FieldDescription id={hintId}>{hint}</FieldDescription> : null}
    </Field>
  );
}
