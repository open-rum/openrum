import { locale } from "@/i18n";
// Public documentation lives on the marketing site. Deployments can override the base
// URL at runtime with OPENRUM_DOCS_URL (returned by /api/v1/system/version) or at build
// time with VITE_DOCS_URL.
const buildDocsBase =
  (import.meta.env.VITE_DOCS_URL as string | undefined) ?? "https://openrum.dev/docs";

let runtimeDocsBase: string | undefined;

export function setRuntimeDocsUrl(url: string | undefined) {
  const trimmed = url?.trim();
  runtimeDocsBase = trimmed ? trimmed : undefined;
}

export function getDocsBaseUrl(override?: string): string {
  const explicit = override?.trim();
  if (explicit) return explicit;
  return runtimeDocsBase ?? buildDocsBase;
}

export function docsUrl(slug = "", language: "zh" | "en" = locale, overrideBase?: string) {
  const base = getDocsBaseUrl(overrideBase).replace(/\/+$/, "");
  const localized = language === "zh" ? base.replace(/\/docs$/, "/zh/docs") : base;
  const cleanedSlug = slug.replace(/^\/+/, "");
  return cleanedSlug ? `${localized}/${cleanedSlug}` : `${localized}/`;
}
