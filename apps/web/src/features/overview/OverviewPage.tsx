import { tr } from "@/i18n";
import { lazy, Suspense } from "react";
import { Link, useParams } from "@tanstack/react-router";
import { ConsolePage } from "@/components/layout/ConsolePage";
import { AsyncError } from "@/components/ui/AsyncState";
import { useRouteProject } from "@/lib/projects/useRouteProject";

const ProjectDashboard = lazy(() => import("@/features/dashboard/ProjectDashboard"));

export function OverviewPage() {
  const { projectId: routeProjectId, dashboardId } = useParams({ strict: false }) as {
    projectId?: string;
    dashboardId?: string;
  };
  const { project, isLoading, error, retry } = useRouteProject(routeProjectId);
  if (isLoading) return <OverviewShellSkeleton />;
  if (error)
    return (
      <ConsolePage width="fluid">
        <AsyncError
          error={error}
          title={tr("无法加载项目")}
          remediation={tr("项目可能已被移除，或你已失去访问权限。")}
          onRetry={() => void retry()}
        />
      </ConsolePage>
    );
  if (!project) return <NoProject />;
  return (
    <Suspense fallback={<OverviewShellSkeleton />}>
      <ProjectDashboard project={project} dashboardId={dashboardId} />
    </Suspense>
  );
}

function NoProject() {
  return (
    <ConsolePage width="narrow">
      <div className="card card-border min-h-80 bg-base-100">
        <div className="card-body items-center justify-center text-center">
          <h2 className="card-title">{tr("先创建一个监控项目")}</h2>
          <p className="text-base-content/70">
            {tr("创建项目后，接入向导会带你完成 Browser SDK 验证。")}
          </p>
          <div className="card-actions mt-2">
            <Link className="btn btn-primary" to="/onboarding">
              {tr("创建项目")}
            </Link>
          </div>
        </div>
      </div>
    </ConsolePage>
  );
}

function OverviewShellSkeleton() {
  return (
    <ConsolePage width="fluid" aria-label={tr("正在加载仪表盘")}>
      <div className="skeleton h-24" />
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        {Array.from({ length: 4 }, (_, index) => (
          <div key={index} className="skeleton h-40" />
        ))}
      </div>
      <div className="skeleton h-80" />
    </ConsolePage>
  );
}
