import { useRef, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, ChartColumn, Ellipsis, Settings, X } from "lucide-react";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerTitle,
  DrawerTrigger,
} from "@/components/ui/drawer";
import { locale, tr } from "@/i18n";
import { projectNavigation } from "./consoleNavigation";

export default function MobileNavigation({
  projectId,
  platform,
  pathname,
  search,
  settingsActive,
  settingsNav,
}: {
  projectId?: string;
  platform?: string;
  pathname: string;
  search?: { from?: string; to?: string; timePreset?: string; environment?: string };
  settingsActive: boolean;
  settingsNav: ReactNode;
}) {
  const items = projectNavigation(platform).flat();
  const tabs = items.slice(0, 4);
  const extra = items.slice(4);
  const [open, setOpen] = useState(false);
  const [settings, setSettings] = useState(false);
  const start = useRef<{ x: number; y: number } | null>(null);
  function changeOpen(next: boolean) {
    if (next) setSettings(settingsActive);
    setOpen(next);
  }
  const current = extra.find((item) => {
    const path = item.to.replace("$projectId", projectId ?? "");
    return pathname === path || pathname.startsWith(path + "/");
  });
  const usage = pathname === "/usage";
  const moreActive = Boolean(current || settingsActive || usage);
  const MoreIcon = current?.icon ?? (settingsActive ? Settings : usage ? ChartColumn : Ellipsis);
  const label =
    current?.label ?? (settingsActive ? tr("设置") : usage ? tr("组织用量") : tr("更多"));

  const destination = ({ to, label, icon: Icon, ...item }: (typeof items)[number]) =>
    projectId && (
      <Link
        key={to}
        to={to}
        params={{ projectId }}
        search={"preserveAnalysisContext" in item ? search : undefined}
        activeOptions={{ includeSearch: false }}
        activeProps={{ className: "is-active" }}
        className="mobile-destination"
      >
        <span>
          <Icon size={22} aria-hidden="true" />
        </span>
        <span>{label}</span>
      </Link>
    );

  return (
    <Drawer open={open} onOpenChange={changeOpen}>
      <nav
        className="mobile-tabs"
        aria-label={tr("主导航")}
        onTouchStart={(event) => {
          const t = event.touches[0];
          start.current = event.touches.length === 1 ? { x: t.clientX, y: t.clientY } : null;
        }}
        onTouchCancel={() => {
          start.current = null;
        }}
        onTouchEnd={(event) => {
          const origin = start.current;
          start.current = null;
          if (!origin) return;
          const t = event.changedTouches[0];
          const dy = origin.y - t.clientY;
          if (dy > 36 && dy > Math.abs(origin.x - t.clientX)) changeOpen(true);
        }}
      >
        {projectId ? (
          tabs.map(destination)
        ) : (
          <Link to="/projects" className="mobile-destination">
            <span>
              <ArrowLeft size={20} />
            </span>
            {tr("OpenRUM 项目列表")}
          </Link>
        )}
        <DrawerTrigger
          className={`mobile-destination${moreActive || open ? " is-active" : ""}`}
          aria-label={moreActive ? label + " · " + tr("更多") : label}
        >
          <span>
            <MoreIcon size={22} aria-hidden="true" />
          </span>
          <span>{usage && locale === "en" ? "Usage" : label}</span>
        </DrawerTrigger>
      </nav>
      <DrawerContent className="mobile-menu" aria-describedby={undefined}>
        <div className="flex items-center px-4 py-2">
          {settings && (
            <button
              type="button"
              className="btn btn-ghost btn-circle -ml-2"
              aria-label={tr("全部功能")}
              onClick={() => setSettings(false)}
            >
              <ArrowLeft size={18} />
            </button>
          )}
          <DrawerTitle>{settings ? tr("设置") : tr("全部功能")}</DrawerTitle>
          <DrawerClose className="btn btn-ghost btn-circle ml-auto -mr-2" aria-label={tr("关闭")}>
            <X size={18} />
          </DrawerClose>
        </div>
        <nav
          className="mobile-menu-body"
          aria-label={tr("更多")}
          onClick={(event) => {
            if (event.target instanceof Element && event.target.closest("a")) changeOpen(false);
          }}
        >
          {settings ? (
            settingsNav
          ) : (
            <>
              <div className="mobile-menu-grid">
                {extra.map(destination)}
                <button
                  type="button"
                  className="mobile-destination"
                  onClick={() => setSettings(true)}
                >
                  <span>
                    <Settings size={22} />
                  </span>
                  <span>{tr("设置")}</span>
                </button>
              </div>
              <Link to="/usage" className="mobile-usage" activeProps={{ className: "is-active" }}>
                <ChartColumn size={18} />
                {tr("组织用量")}
              </Link>
            </>
          )}
        </nav>
      </DrawerContent>
    </Drawer>
  );
}
