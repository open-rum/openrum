import { useQuery } from "@tanstack/react-query";
import { locale, formatLocale } from "@/i18n";
import { docsUrl } from "@/lib/docs";
import { getNativeMarker } from "@/lib/api/mobilePerformance";
const zh = locale === "zh";
export function NativeSetup({ projectId }: { projectId: string }) {
  const { data, isPending, error } = useQuery({
    queryKey: ["native-setup", projectId],
    refetchInterval: 30000,
    queryFn: ({ signal }) => getNativeMarker(projectId, signal),
  });
  const status = error
    ? zh
      ? "检测失败，稍后自动重试"
      : "Check failed. Retrying automatically."
    : isPending
      ? zh
        ? "正在检测…"
        : "Checking…"
      : data?.nativeMarker
        ? (zh ? "最近监控时间 " : "Last monitored ") +
          new Date(data.nativeMarker).toLocaleString(formatLocale)
        : zh
          ? "近 24 小时未收到原生监控标记"
          : "No native monitoring marker in the last 24 hours";
  return (
    <section className="card card-border bg-base-100">
      <div className="card-body gap-2">
        <h2 className="text-base font-semibold">
          {zh ? "可选原生监控" : "Optional native monitoring"}
        </h2>
        <p role="status" className="text-sm font-medium">
          {status}
        </p>
        <p>
          {zh
            ? "从 SDK 安装包链接原生桥接模块，重新构建 Bare React Native 或 Expo 开发客户端，获得用户同意后启用采集。Expo Go 仅支持 JS。"
            : "Link the bridge from the SDK package, rebuild your bare React Native app or Expo development client, then enable collection after consent. Expo Go supports JS only."}
        </p>
        <a
          className="link self-start"
          href={docsUrl("sdk/react-native/native-monitoring/")}
          target="_blank"
          rel="noreferrer"
        >
          {zh ? "安装并验证原生桥接" : "Install and verify the native bridge"}
        </a>
      </div>
    </section>
  );
}
