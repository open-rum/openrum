import { translator } from "./index";

export const tr = await translator(() => import("./en/dashboard"));

// Only localize server-owned catalog metadata. Never translate group values or user titles.
export function catalogText(text: string) {
  return tr.known(text);
}
