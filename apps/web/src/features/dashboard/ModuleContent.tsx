import { ExperienceMap } from "./ExperienceMap";
import { EXPERIENCE_MAP_ID } from "./experience";
import { PurchaseFunnel } from "./PurchaseFunnel";
import { tr } from "@/i18n/dashboard";
import { memo, useContext, Component, type ReactNode } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { HTTPError } from "@/lib/auth/session";
import type { OverviewFilters } from "@/lib/filters/schema";
import { BuiltInOverviewContext } from "./builtInOverview";
import { PlotChart } from "@/components/charts/PlotChart";
import { moduleRegistry } from "./registry";
import { readWidget, type StoredWidget, type Widget } from "./model";
import type { ModuleQuery } from "./queries";
import { ModuleDetailContent } from "./ModuleDetails";

export function ModuleContent({
  record,
  query,
  filters,
  detailed = false,
}: {
  record: StoredWidget;
  query?: ModuleQuery;
  filters: OverviewFilters;
  detailed?: boolean;
}) {
  const widget = readWidget(record);
  if (!widget)
    return (
      <Alert>
        <AlertTitle>{tr("此模块暂不可用")}</AlertTitle>
        <AlertDescription>
          {tr("当前版本不支持该模块或其配置。配置已保留，可在编辑模式移除它。")}
        </AlertDescription>
      </Alert>
    );
  if (query?.isError)
    return (
      <Alert variant="destructive">
        <AlertTitle>{tr("模块数据暂不可用")}</AlertTitle>
        <AlertDescription>
          <span>
            {query.error instanceof HTTPError
              ? query.error.code === "QUERY_TOO_EXPENSIVE"
                ? tr("查询超出预算，请缩短时间范围或增加筛选。")
                : query.error.message
              : tr("无法完成查询，请稍后重试。")}
          </span>
          <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
            {tr("重试")}
          </Button>
        </AlertDescription>
      </Alert>
    );
  if (!query?.data)
    return (
      <Skeleton
        className={
          widget.type === "stat" ? "min-h-20 w-full" : "min-h-64 w-full min-[1680px]:min-h-72"
        }
        aria-label={tr("正在加载模块")}
      />
    );
  return (
    <ModuleBoundary key={widget.id} updatedAt={query.dataUpdatedAt}>
      {detailed ? (
        <ModuleDetailContent widget={widget} data={query.data} filters={filters} />
      ) : (
        <ResolvedModule widget={widget} data={query.data} filters={filters} />
      )}
    </ModuleBoundary>
  );
}

const ResolvedModule = memo(
  function ResolvedModule({
    widget,
    data,
    filters,
  }: {
    widget: Widget;
    data: NonNullable<ModuleQuery["data"]>;
    filters: OverviewFilters;
  }) {
    const definition = moduleRegistry[widget.type];
    const Render = definition.Render;
    const adapted = definition.adapt(widget, data, filters);
    const overview = useContext(BuiltInOverviewContext);
    if (
      overview &&
      widget.view === "line" &&
      widget.type === "timeseries" &&
      widget.data.metrics[0] === "behavior.events" &&
      widget.data.source === "catalog" &&
      widget.data.dimension === "eventName" &&
      widget.data.groups?.length &&
      !filters.release &&
      !filters.route
    ) {
      return (
        <PurchaseFunnel filters={filters} steps={widget.data.groups}>
          <Render widget={widget} data={adapted} />
        </PurchaseFunnel>
      );
    }
    if (
      overview &&
      (adapted.kind === "series" || adapted.kind === "categories") &&
      !adapted.empty
    ) {
      if (
        widget.id === EXPERIENCE_MAP_ID &&
        widget.view === "bar" &&
        adapted.kind === "categories" &&
        widget.data.source === "catalog" &&
        widget.data.dimension === "country" &&
        widget.data.metrics[0] === "traffic.uniqueUsers"
      )
        return <ExperienceMap data={adapted} title={widget.title} />;
      if (
        widget.id === "default-errors" &&
        widget.view === "bar" &&
        widget.data.metrics[0] === "traffic.errors"
      )
        return (
          <div className="dashboard-error-bars">
            <PlotChart compact highlightPeak view="bar" data={adapted} title={widget.title} />
          </div>
        );
    }
    return <Render widget={widget} data={adapted} />;
  },
  (a, b) =>
    a.data === b.data &&
    JSON.stringify(a.widget) === JSON.stringify(b.widget) &&
    JSON.stringify(a.filters) === JSON.stringify(b.filters),
);

class ModuleBoundary extends Component<
  { children: ReactNode; updatedAt: number },
  { failed: boolean }
> {
  componentDidUpdate(previous: Readonly<{ updatedAt: number }>) {
    if (this.state.failed && previous.updatedAt !== this.props.updatedAt)
      this.setState({ failed: false });
  }
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <Alert variant="destructive">
        <AlertTitle>{tr("模块暂时无法显示")}</AlertTitle>
        <AlertDescription>
          <span>{tr("其余模块仍可使用，配置已保留。")}</span>
          <Button size="sm" variant="outline" onClick={() => this.setState({ failed: false })}>
            {tr("重新显示")}
          </Button>
        </AlertDescription>
      </Alert>
    ) : (
      this.props.children
    );
  }
}
