import { tr } from "@/i18n";
import { SmartphoneIcon, TagIcon } from "lucide-react";
import { isNativeSDKPlatform, type SDKPlatform } from "@/lib/api/projects";
import type { SearchQueryField } from "./SearchQueryInput";

export function routeLabel(platform?: SDKPlatform) {
  return !isNativeSDKPlatform(platform)
    ? tr("页面路由")
    : platform === "wechat-miniprogram"
      ? tr("小程序页面")
      : tr("页面 / Screen");
}

export function clientAttributes(wechat: boolean) {
  const attributes: SearchQueryField[] = [
    {
      key: "attributes.device.model",
      label: tr("机型"),
      type: "text",
      icon: SmartphoneIcon,
      hint: tr("按设备型号筛选，需读取原始事件"),
    },
  ];
  if (wechat) {
    for (const [tag, label] of [
      ["version", tr("微信版本")],
      ["library", tr("基础库版本")],
      ["scene", tr("访问场景值")],
    ] as const) {
      attributes.push({
        key: "attributes.tag.wx." + tag,
        label,
        type: "text",
        icon: TagIcon,
        hint: tr("按小程序运行环境筛选，需读取原始事件"),
      });
    }
  }
  return attributes;
}

export const platformDimensions = [
  "release",
  "browser",
  "os",
  "attributes.device.model",
  "device",
  "country",
  "route",
  "attributes.tag.wx.version",
  "attributes.tag.wx.library",
  "attributes.tag.wx.scene",
];
