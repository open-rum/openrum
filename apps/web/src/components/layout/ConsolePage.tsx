import { tr } from "@/i18n";
import { useContext, useEffect, type MouseEvent, type ReactNode } from "react";
import type { ComponentProps } from "react";
import { ConsoleNavigateContext, isInternalHref, withAppBase } from "./consoleNavigationContext";
import { PanelLeftOpen, SlidersHorizontal } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from "@/components/ui/drawer";
import { cn } from "@/lib/utils";

type ConsolePageWidth = "fluid" | "wide" | "narrow";

const widthClasses: Record<ConsolePageWidth, string> = {
  fluid: "max-w-none",
  wide: "max-w-[1280px]",
  narrow: "max-w-[1024px]",
};

export function ConsolePage({
  width = "wide",
  rail,
  railLabel = tr("页面导航"),
  children,
  className,
  ...props
}: Omit<ComponentProps<"section">, "children"> & {
  width?: ConsolePageWidth;
  rail?: ReactNode;
  railLabel?: string;
  children: ReactNode;
}) {
  return (
    <section
      className={cn(
        "w-full px-4 py-6 sm:px-6 lg:px-[var(--page-padding-x)] lg:py-[var(--page-padding-y)]",
        className,
      )}
      data-console-page=""
      data-width={width}
      {...props}
    >
      {rail ? (
        <div className="mb-5 lg:hidden">
          <Drawer direction="left">
            <DrawerTrigger asChild>
              <Button type="button" variant="outline">
                <PanelLeftOpen data-icon="inline-start" />
                {railLabel}
              </Button>
            </DrawerTrigger>
            <DrawerContent>
              <DrawerHeader>
                <DrawerTitle>{railLabel}</DrawerTitle>
                <DrawerDescription>{tr("选择当前页面的分区或视图。")}</DrawerDescription>
              </DrawerHeader>
              <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6">{rail}</div>
            </DrawerContent>
          </Drawer>
        </div>
      ) : null}

      <div
        className={cn(
          "grid min-w-0",
          rail ? "gap-8 lg:grid-cols-[208px_minmax(0,1fr)]" : "grid-cols-1",
        )}
      >
        {rail ? (
          <aside className="hidden min-w-0 lg:block" aria-label={railLabel}>
            {rail}
          </aside>
        ) : null}
        <div
          className={cn(
            "flex w-full min-w-0 flex-col gap-[var(--page-gap)]",
            widthClasses[width],
            !rail && "mx-auto",
          )}
        >
          {children}
        </div>
      </div>
    </section>
  );
}

export function ConsolePageRail({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return <div className={cn("flex min-w-0 flex-col gap-5", className)}>{children}</div>;
}

export function ConsolePageHeader({
  title,
  description,
  actions,
  titleAside,
  breadcrumbs,
  titleId,
  documentTitle,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  /** Small controls beside the title, kept outside the heading element. */
  titleAside?: ReactNode;
  /** Path from the list page to this detail; the last item is the current page. */
  breadcrumbs?: ConsoleBreadcrumb[];
  titleId?: string;
  /** Browser tab title; defaults to `title` when it is plain text. */
  documentTitle?: string;
  className?: string;
}) {
  const tabTitle = documentTitle ?? (typeof title === "string" ? title : undefined);
  useDocumentTitle(tabTitle);
  return (
    <header className={cn("flex min-w-0 flex-col gap-2", className)} data-console-page-header="">
      {breadcrumbs?.length ? <ConsoleBreadcrumbs items={breadcrumbs} /> : null}
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 sm:flex-nowrap sm:items-start sm:gap-4">
        <div className="min-w-0">
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            <h1
              id={titleId}
              className="text-2xl leading-tight font-semibold tracking-tight text-foreground"
            >
              {title}
            </h1>
            {titleAside}
          </div>
          {description ? (
            <div className="mt-2 max-w-3xl text-sm leading-6 text-muted-foreground">
              {description}
            </div>
          ) : null}
        </div>
        {actions ? (
          <div
            className="flex shrink-0 flex-wrap items-center gap-2 max-sm:max-w-full"
            data-console-page-actions=""
          >
            {actions}
          </div>
        ) : null}
      </div>
    </header>
  );
}

export function ConsolePageTabs({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    // A full-width rule runs under the tabs and the active indicator (daisyUI draws it at the
    // tab's bottom edge) sits on it: the list overlaps the rule by its own 1px. Sizes and
    // colours live with `[data-console-page-tabs]` in styles.css.
    <div
      className={cn("min-w-0 border-b border-base-content/15", className)}
      data-console-page-tabs=""
    >
      {children}
    </div>
  );
}

export function ConsoleFilterBar({
  variant = "panel",
  primary,
  secondary,
  sticky = false,
  mobileSecondaryLabel = tr("更多筛选"),
  className,
}: {
  variant?: "panel" | "search";
  primary?: ReactNode;
  secondary?: ReactNode;
  sticky?: boolean;
  mobileSecondaryLabel?: string;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex min-w-0 flex-wrap items-center",
        variant === "search"
          ? "gap-2"
          : "gap-3 rounded-2xl border border-border bg-card p-3 shadow-(--shadow-control)",
        sticky && "sticky top-[74px] z-20",
        className,
      )}
      data-console-filter-bar=""
    >
      {primary ? (
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">{primary}</div>
      ) : null}
      {secondary ? (
        <>
          <div className="ml-auto hidden flex-wrap items-center justify-end gap-2 md:flex">
            {secondary}
          </div>
          <div className="ml-auto md:hidden">
            <Drawer>
              <DrawerTrigger asChild>
                <Button type="button" variant="outline">
                  <SlidersHorizontal data-icon="inline-start" />
                  {mobileSecondaryLabel}
                </Button>
              </DrawerTrigger>
              <DrawerContent>
                <DrawerHeader>
                  <DrawerTitle>{mobileSecondaryLabel}</DrawerTitle>
                  <DrawerDescription>{tr("调整当前页面的辅助筛选条件。")}</DrawerDescription>
                </DrawerHeader>
                <div className="flex flex-col gap-3 px-4 pb-6">{secondary}</div>
              </DrawerContent>
            </Drawer>
          </div>
        </>
      ) : null}
    </div>
  );
}

export function ConsolePageContent({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("min-w-0", className)} data-console-page-content="">
      {children}
    </div>
  );
}

/** Sets the tab title to "<page> · OpenRUM" and restores the plain name on leave. */
function useDocumentTitle(page?: string) {
  useEffect(() => {
    if (!page) return undefined;
    document.title = `${page} · OpenRUM`;
    return () => {
      document.title = "OpenRUM";
    };
  }, [page]);
}

function isPlainLeftClick(event: MouseEvent<HTMLAnchorElement>) {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

export function ConsoleLink({
  href,
  onNavigate,
  onClick,
  target,
  ...props
}: ComponentProps<"a"> & {
  href: string;
  onNavigate?: () => void;
}) {
  const navigateHref = useContext(ConsoleNavigateContext);
  const handleNavigate =
    onNavigate ?? (navigateHref && isInternalHref(href) ? () => navigateHref(href) : undefined);

  return (
    <a
      {...props}
      target={target}
      href={withAppBase(href)}
      onClick={(event) => {
        onClick?.(event);
        if (
          event.defaultPrevented ||
          !handleNavigate ||
          (target && target !== "_self") ||
          !isPlainLeftClick(event)
        ) {
          return;
        }
        event.preventDefault();
        handleNavigate();
      }}
    />
  );
}

export type ConsoleBreadcrumb = {
  label: ReactNode;
  href?: string;
  /** In-page navigation for a plain click; modified clicks still follow `href`. */
  onNavigate?: () => void;
};

function ConsoleBreadcrumbs({ items }: { items: ConsoleBreadcrumb[] }) {
  return (
    <nav aria-label={tr("面包屑")} className="breadcrumbs -mt-1 py-0 text-sm text-base-content/70">
      <ul>
        {items.map((item, index) => {
          const current = index === items.length - 1;
          return (
            <li key={index} className="min-w-0">
              {current || !item.href ? (
                <span
                  aria-current={current ? "page" : undefined}
                  className="max-w-[40ch] cursor-default truncate text-base-content no-underline"
                >
                  {item.label}
                </span>
              ) : (
                <ConsoleLink href={item.href} onNavigate={item.onNavigate}>
                  {item.label}
                </ConsoleLink>
              )}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
