import { tr } from "@/i18n";
import type { ReactNode } from "react";
import { ProjectConnectionIllustration } from "@/components/illustrations/ProjectConnectionIllustration";

export function ProjectEmptyState({
  noOrganization = false,
  restricted,
  children,
}: {
  noOrganization?: boolean;
  restricted: boolean;
  children?: ReactNode;
}) {
  return (
    <section className="card bg-base-100" aria-labelledby="project-empty-title">
      <div className="flex flex-col items-center px-6 py-12 text-center sm:py-16">
        <ProjectConnectionIllustration />
        <h2 id="project-empty-title" className="mt-6 text-xl font-semibold tracking-tight">
          {noOrganization
            ? tr("创建你的第一个组织")
            : restricted
              ? tr("还没有项目")
              : tr("创建你的第一个项目")}
        </h2>
        <p className="mt-2 max-w-sm text-sm leading-6 text-base-content/70">
          {noOrganization
            ? tr("组织用于管理项目和成员。")
            : restricted
              ? tr("当前角色不能创建项目，请联系组织 Owner 或 Admin。")
              : tr("接入应用，查看访问、性能和错误数据。")}
        </p>
        {children ? <div className="mt-6">{children}</div> : null}
      </div>
    </section>
  );
}
