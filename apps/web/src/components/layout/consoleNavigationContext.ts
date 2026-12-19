import { appBase } from "@/lib/appBase";
import { createContext } from "react";

export const ConsoleNavigateContext = createContext<((href: string) => void) | undefined>(
  undefined,
);

export function isInternalHref(href: string) {
  return href.startsWith("/") && !href.startsWith("//");
}

export function withAppBase(href: string) {
  if (appBase === "/" || !isInternalHref(href) || href.startsWith(appBase)) return href;
  return `${appBase.slice(0, -1)}${href}`;
}
