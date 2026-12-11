import * as React from "react";
import { Drawer as DrawerPrimitive } from "vaul";
import { cn } from "@/lib/utils";

function Drawer({ ...props }: React.ComponentProps<typeof DrawerPrimitive.Root>) {
  return <DrawerPrimitive.Root data-slot="drawer" {...props} />;
}

function DrawerTrigger({ ...props }: React.ComponentProps<typeof DrawerPrimitive.Trigger>) {
  return <DrawerPrimitive.Trigger data-slot="drawer-trigger" {...props} />;
}

function DrawerPortal({ ...props }: React.ComponentProps<typeof DrawerPrimitive.Portal>) {
  return <DrawerPrimitive.Portal data-slot="drawer-portal" {...props} />;
}

function DrawerClose({ ...props }: React.ComponentProps<typeof DrawerPrimitive.Close>) {
  return <DrawerPrimitive.Close data-slot="drawer-close" {...props} />;
}

function DrawerOverlay({
  className,
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.Overlay>) {
  return (
    <DrawerPrimitive.Overlay
      data-slot="drawer-overlay"
      className={cn(
        "fixed inset-0 z-50 bg-black/40 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0",
        className,
      )}
      {...props}
    />
  );
}

function DrawerContent({
  className,
  children,
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.Content>) {
  return (
    <DrawerPortal data-slot="drawer-portal">
      <DrawerOverlay />
      <DrawerPrimitive.Content
        data-slot="drawer-content"
        className={cn(
          "group/drawer-content fixed z-50 flex h-auto flex-col bg-base-100 text-sm text-base-content data-[vaul-drawer-direction=bottom]:inset-x-0 data-[vaul-drawer-direction=bottom]:bottom-0 data-[vaul-drawer-direction=bottom]:mt-24 data-[vaul-drawer-direction=bottom]:max-h-[80vh] data-[vaul-drawer-direction=bottom]:rounded-t-xl data-[vaul-drawer-direction=bottom]:border-t data-[vaul-drawer-direction=left]:inset-y-0 data-[vaul-drawer-direction=left]:left-0 data-[vaul-drawer-direction=left]:w-3/4 data-[vaul-drawer-direction=left]:rounded-r-xl data-[vaul-drawer-direction=left]:border-r data-[vaul-drawer-direction=right]:inset-y-0 data-[vaul-drawer-direction=right]:right-0 data-[vaul-drawer-direction=right]:w-3/4 data-[vaul-drawer-direction=right]:rounded-l-xl data-[vaul-drawer-direction=right]:border-l data-[vaul-drawer-direction=top]:inset-x-0 data-[vaul-drawer-direction=top]:top-0 data-[vaul-drawer-direction=top]:mb-24 data-[vaul-drawer-direction=top]:max-h-[80vh] data-[vaul-drawer-direction=top]:rounded-b-xl data-[vaul-drawer-direction=top]:border-b data-[vaul-drawer-direction=left]:sm:max-w-sm data-[vaul-drawer-direction=right]:sm:max-w-sm",
          className,
        )}
        {...props}
      >
        <div className="mx-auto mt-4 hidden h-1 w-[100px] shrink-0 rounded-full bg-base-200 group-data-[vaul-drawer-direction=bottom]/drawer-content:block" />
        {children}
      </DrawerPrimitive.Content>
    </DrawerPortal>
  );
}

function DrawerHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="drawer-header"
      className={cn(
        "flex flex-col gap-0.5 p-4 group-data-[vaul-drawer-direction=bottom]/drawer-content:text-center group-data-[vaul-drawer-direction=top]/drawer-content:text-center md:gap-0.5 md:text-left",
        className,
      )}
      {...props}
    />
  );
}

function DrawerFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="drawer-footer"
      className={cn("mt-auto flex flex-col gap-2 p-4", className)}
      {...props}
    />
  );
}

function DrawerTitle({ className, ...props }: React.ComponentProps<typeof DrawerPrimitive.Title>) {
  return (
    <DrawerPrimitive.Title
      data-slot="drawer-title"
      className={cn("text-lg font-bold", className)}
      {...props}
    />
  );
}

function DrawerDescription({
  className,
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.Description>) {
  return (
    <DrawerPrimitive.Description
      data-slot="drawer-description"
      className={cn("text-sm text-base-content/60", className)}
      {...props}
    />
  );
}

// Right-side drawers that can stack. A drawer rendered inside another one opens as a Vaul
// nested drawer: it is a little narrower, so the parent stays visible on its left, and the
// parent recedes (data-receded, see styles.css) until the child closes. Dragging is limited
// to handles, so text selection and form controls inside never move the panel.
type StackFrame = { width: number; nested: boolean; setChildOpen: (open: boolean) => void };
const StackContext = React.createContext<StackFrame | null>(null);
const RecededContext = React.createContext(false);
const nestedInset = 56;

function StackedDrawer({
  width,
  open,
  onOpenChange,
  children,
}: {
  width: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: React.ReactNode;
}) {
  const parent = React.useContext(StackContext);
  const [childOpen, setChildOpen] = React.useState(false);
  const parentSetChildOpen = parent?.setChildOpen;
  React.useEffect(() => {
    if (!parentSetChildOpen) return;
    parentSetChildOpen(open);
    return () => parentSetChildOpen(false);
  }, [parentSetChildOpen, open]);
  const effectiveWidth = parent ? Math.min(width, parent.width - nestedInset) : width;
  const nested = parent !== null;
  const frame = React.useMemo(
    () => ({ width: effectiveWidth, nested, setChildOpen }),
    [effectiveWidth, nested],
  );
  const Root = parent ? DrawerPrimitive.NestedRoot : DrawerPrimitive.Root;
  return (
    <Root direction="right" handleOnly autoFocus open={open} onOpenChange={onOpenChange}>
      <StackContext.Provider value={frame}>
        <RecededContext.Provider value={childOpen}>{children}</RecededContext.Provider>
      </StackContext.Provider>
    </Root>
  );
}

function StackedDrawerContent({
  className,
  style,
  children,
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.Content>) {
  const frame = React.useContext(StackContext);
  const receded = React.useContext(RecededContext);
  const nested = frame?.nested ?? false;
  // A nested drawer leaves a strip of its parent visible, even on a phone.
  const width = `min(${frame?.width ?? 0}px, ${nested ? "100vw - 1.5rem" : "100vw"})`;
  return (
    <DrawerPortal>
      <DrawerOverlay className={nested ? "bg-black/25" : undefined} />
      <DrawerPrimitive.Content
        data-slot="drawer-content"
        data-stacked-drawer=""
        data-receded={receded ? "" : undefined}
        className={cn(
          "fixed inset-y-0 right-0 z-50 flex h-dvh flex-col overflow-clip border-l border-base-300 bg-base-100 text-sm text-base-content shadow-2xl outline-none sm:rounded-l-box",
          className,
        )}
        style={{ width, maxWidth: "none", ...style }}
        {...props}
      >
        {children}
      </DrawerPrimitive.Content>
    </DrawerPortal>
  );
}

export {
  StackedDrawer,
  StackedDrawerContent,
  Drawer,
  DrawerPortal,
  DrawerOverlay,
  DrawerTrigger,
  DrawerClose,
  DrawerContent,
  DrawerHeader,
  DrawerFooter,
  DrawerTitle,
  DrawerDescription,
};
