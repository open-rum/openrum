import { locale } from "@/i18n";
import { tr } from "@/i18n/admin";
import type { AdminOverview } from "@/lib/api/admin";

type Dependency = AdminOverview["dependencies"][number];

// The overview API supplies human-readable diagnostics, including a variable
// heartbeat timeout. Localize only the diagnostics owned by these checks.
export function dependencyDetail({
  id,
  status,
  detail,
}: Pick<Dependency, "id" | "status" | "detail">) {
  if (locale === "zh") return detail;
  switch (id) {
    case "api":
      if (status === "healthy") return tr("当前 API 实例可响应");
      break;
    case "postgres":
    case "clickhouse":
      if (status === "healthy")
        return id === "postgres" ? tr("元数据存储可连接") : tr("事件存储可连接");
      if (status === "unhealthy")
        return tr(
          "{0} 不可连接，请检查服务状态与部署配置",
          id === "postgres" ? "PostgreSQL" : "ClickHouse",
        );
      break;
    case "redis":
      if (status === "healthy") return tr("缓存与接入状态可连接");
      if (status === "unhealthy") return tr("缓存服务不可用，请检查 Redis");
      break;
    case "kafka":
      if (status === "unknown") return tr("消费延迟采集将在维护任务阶段接入");
      break;
    case "object-storage":
      if (status === "configured") return tr("对象存储已由部署配置；凭证不会回显");
      if (status === "not_configured") return tr("可选能力未启用；核心监控不受影响");
      break;
    case "worker": {
      const seconds = detail.match(/^(?:最近 )?(\d+) 秒内/)?.[1];
      if (status === "healthy" && seconds)
        return tr("最近 {0} 秒内收到进程心跳；后台任务结果需单独检查", seconds);
      if (status === "unhealthy" && seconds)
        return tr("{0} 秒内未收到心跳；请检查 Worker 服务及 REDIS_ADDR", seconds);
      if (status === "unknown" && detail === "无法检查 Worker 心跳；请先检查 Redis")
        return tr("无法检查 Worker 心跳；请先检查 Redis");
      break;
    }
  }
  return detail;
}

export function capacityDetail(capacity: AdminOverview["pipeline"]["capacity"]) {
  if (locale === "zh") return capacity.detail;
  if (capacity.status === "available")
    return tr(
      "容量来自 ClickHouse system.disks；Docker 部署时可能是虚拟磁盘，不代表宿主机剩余空间。占用及预留包含同盘其他数据，并非 OpenRUM 数据量",
    );
  return capacity.capacityBytes === null
    ? tr("容量暂时无法读取")
    : tr("容量探测失败；展示最近一次成功结果");
}

export function endpointLabel(endpoint: string) {
  switch (endpoint) {
    case "Alibaba OSS 默认区域 Endpoint":
    case "Amazon S3 默认区域 Endpoint":
    case "自定义 Endpoint":
      return tr(endpoint);
    default:
      return endpoint;
  }
}
