import { appBase } from "@/lib/appBase";
import { usage } from "./settings";

// TanStack Router prefixes its own links. Native investigation links (including
// links rendered in portal drawers) are root-relative in the standalone Console.
const base = appBase;
const selector =
  'a[href^="/projects/"],a[href^="/settings/"],a[href="/projects"],a[href^="/usage"]';
function prefix(anchor: Element) {
  const href = anchor.getAttribute("href");
  if (!href || !anchor.matches(selector) || href.startsWith(base)) return;
  const url = new URL(base + href.slice(1), window.location.origin);
  const returnTo = url.searchParams.get("analysisReturnTo");
  if (returnTo?.startsWith(base))
    url.searchParams.set("analysisReturnTo", returnTo.slice(base.length - 1));
  anchor.setAttribute("href", url.pathname + url.search + url.hash);
}
// CSV is normally downloaded by the browser directly, outside sendRequest.
if (typeof document !== "undefined") {
  document.addEventListener("click", (event) => {
    const link =
      event.target instanceof Element
        ? event.target.closest<HTMLAnchorElement>('a[download][href^="/api/v1/projects/"]')
        : null;
    if (!link || !link.pathname.endsWith("/usage.csv")) return;
    event.preventDefault();
    const data = usage(new URLSearchParams(link.search));
    const csv = [
      "bucket,type,events,bytes",
      ...data.breakdown.map((r) => [r.bucket, r.eventType, r.events, r.bytes].join(",")),
    ].join("\n");
    const download = document.createElement("a");
    download.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    download.download = "acme-usage.csv";
    download.click();
    setTimeout(() => URL.revokeObjectURL(download.href), 1000);
  });
}
if (typeof document !== "undefined" && base !== "/") {
  new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === "attributes" && record.target instanceof Element) prefix(record.target);
      for (const node of record.addedNodes) {
        if (!(node instanceof Element)) continue;
        prefix(node);
        node.querySelectorAll(selector).forEach(prefix);
      }
    }
  }).observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["href"],
  });
}
