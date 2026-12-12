import { tr } from "@/i18n/analytics";
export function eventLabel(kind: string, name: string) {
  if (name !== kind) return name;
  return (
    {
      page_view: tr("页面访问"),
      navigation: tr("页面导航"),
      click: tr("元素点击"),
      custom: tr("自定义事件"),
    }[kind] ?? name
  );
}
