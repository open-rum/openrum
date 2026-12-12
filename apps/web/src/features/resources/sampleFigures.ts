import { tr } from "@/i18n/network";
import {
  formatResourceBytes,
  formatResourceDuration,
  type ResourceSample,
} from "@/lib/api/resources";

/**
 * What a sample's duration and size cell shows. A failed element load has no timing, and a
 * cross-origin response without Timing-Allow-Origin reports no size: both read "—" with the
 * reason, never a misleading 0.
 */
export function sampleFigures(sample: ResourceSample) {
  const failedWithoutTiming = !sample.success && sample.durationMs === 0;
  const opaque = sample.success && sample.encodedBodySize === 0 && sample.transferSize === 0;
  return {
    duration: failedWithoutTiming ? "—" : formatResourceDuration(sample.durationMs),
    durationTitle: failedWithoutTiming ? tr("资源加载失败，没有耗时") : undefined,
    transfer:
      !sample.success && sample.transferSize === 0
        ? "—"
        : opaque
          ? "—"
          : sample.cacheHit
            ? tr("缓存")
            : formatResourceBytes(sample.transferSize),
    transferTitle: !sample.success
      ? tr("资源加载失败")
      : opaque
        ? tr("跨域资源未设置 Timing-Allow-Origin，传输体积不可见")
        : sample.cacheHit
          ? tr("从浏览器缓存读取，没有网络传输")
          : undefined,
  };
}
