import { tr } from "@/i18n";
import type { ReactNode } from "react";
import { Outlet } from "@tanstack/react-router";
import { RouteProgress } from "./RouteLoading";
import { RouteLoadingInShellContext } from "./routeLoadingContext";

export function AppShell({
  navigation,
  statusBar,
  banner,
  bottomNavigation,
  floatingTools,
  sidebarCollapsed = false,
  contentKey,
  content,
  projectList = false,
}: {
  navigation: ReactNode;
  statusBar: ReactNode;
  banner?: ReactNode;
  bottomNavigation?: ReactNode;
  floatingTools?: ReactNode;
  sidebarCollapsed?: boolean;
  /** A project switch resets local page drafts and selections to the new project's data. */
  contentKey?: string;
  content?: ReactNode;
  projectList?: boolean;
}) {
  return (
    <div
      className="app-shell"
      data-sidebar-state={sidebarCollapsed ? "collapsed" : "expanded"}
      data-floating-tools={floatingTools ? "" : undefined}
      data-project-list={projectList ? "" : undefined}
    >
      <a className="skip-link" href="#main-content">
        {tr("跳到主要内容")}
      </a>
      <aside className="sidebar" id="app-sidebar" aria-label={tr("主导航")}>
        {navigation}
      </aside>
      <main className="app-main" id="main-content" tabIndex={-1}>
        <div className="app-sticky-header">
          {statusBar}
          {banner ? <div className="app-global-banner">{banner}</div> : null}
          <RouteProgress />
        </div>
        <RouteLoadingInShellContext.Provider value={true}>
          {content ?? <Outlet key={contentKey} />}
        </RouteLoadingInShellContext.Provider>
      </main>
      {bottomNavigation}
      {floatingTools}
    </div>
  );
}
