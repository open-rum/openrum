import { tr } from "@/i18n";
import type { AuthMethod } from "./providers";

// Deployment defaults and older Console versions use different names. Keep
// custom labels and the stored provider configuration intact. The registration
// profile supplies only the label, without the provider kind.
export function providerLabel(label: string, kind?: AuthMethod["kind"]) {
  if (kind && kind !== "feishu") return label;
  // An explicit Lark label identifies the international region even in Chinese.
  return /^(?:feishu|飞书)(?: \/ Lark)?$/i.test(label) ? tr("飞书") : label;
}
