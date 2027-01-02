import { readdir, readFile, stat } from "node:fs/promises";
import { dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const dist = join(root, "apps/site/dist");
const site = new URL(process.env.PUBLIC_SITE_URL || "https://openrum.dev");
const pages = [];

async function walk(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) await walk(path);
    else if (extname(path) === ".html") pages.push(resolve(path));
  }
}

await walk(dist);
const pageSet = new Set(pages);
const inbound = new Map(pages.map((page) => [page, new Set()]));
const canonicalOwners = new Map();
const htmlByPage = new Map(
  await Promise.all(pages.map(async (page) => [page, await readFile(page, "utf8")])),
);
const failures = [];
const indexablePages = new Set();
// A redirect stub (Astro's `redirects`) keeps an old address working. It has no canonical of
// its own, no build marker and no reason to be linked to, but its destination must exist,
// fragment included, so its link is still checked below.
const isRedirect = (html) => /<meta\s+http-equiv=["']refresh["']/i.test(html);

for (const page of pages) {
  const html = htmlByPage.get(page);
  const redirect = isRedirect(html);
  const canonicals = redirect
    ? []
    : [
        ...html.matchAll(
          /<link\b(?=[^>]*\brel=["']canonical["'])[^>]*\bhref=["']([^"']+)["'][^>]*>/gi,
        ),
      ].map((match) => match[1]);
  if (!redirect && canonicals.length !== 1) {
    failures.push(`${display(page)}: expected one canonical link, found ${canonicals.length}`);
  } else if (!redirect) {
    const owners = canonicalOwners.get(canonicals[0]) ?? [];
    owners.push(page);
    canonicalOwners.set(canonicals[0], owners);

    const route = routeFor(page);
    if (!/\/404(?:\.html)?\/?$/.test(route)) {
      const expected = new URL(route, site).href;
      if (canonicals[0] !== expected) {
        failures.push(`${display(page)}: expected canonical ${expected}, found ${canonicals[0]}`);
      }
      if (
        !/<meta\b(?=[^>]*\bname=["']robots["'])(?=[^>]*\bcontent=["'][^"']*\bnoindex\b)[^>]*>/i.test(
          html,
        )
      ) {
        indexablePages.add(expected);
      }
    }
  }

  if (!redirect && !html.includes("data-openrum-build")) {
    failures.push(`${display(page)}: missing Release/commit build marker`);
  }

  for (const match of html.matchAll(/\bhref=["']([^"']+)["']/gi)) {
    // Astro can encode query separators as &#x26;. Decode before looking for a fragment.
    const href = match[1].replace(/&(?:amp|#38|#x26);/gi, "&");
    if (!href.startsWith("/") && !href.startsWith("#")) continue;
    if (href.startsWith("//") || href.startsWith("/api/")) continue;
    const [pathnamePart, fragment] = href.split("#", 2);
    const pathname = (pathnamePart || routeFor(page)).split("?")[0];
    const target = await resolveTarget(pathname);
    if (!target) {
      failures.push(`${display(page)}: missing internal target ${href}`);
      continue;
    }
    if (!redirect && pageSet.has(target) && target !== page) inbound.get(target).add(page);
    if (fragment && pageSet.has(target)) {
      const decoded = decodeURIComponent(fragment);
      const targetHTML = htmlByPage.get(target);
      if (!targetHTML.includes(`id="${escapeAttribute(decoded)}"`)) {
        failures.push(`${display(page)}: missing fragment target ${href}`);
      }
    }
  }
}

for (const [canonical, owners] of canonicalOwners) {
  if (owners.length > 1) {
    failures.push(`duplicate canonical ${canonical}: ${owners.map(display).join(", ")}`);
  }
}

for (const page of pages) {
  const route = routeFor(page);
  if (route === "/" || /\/404(?:\.html)?\/?$/.test(route)) continue;
  if (!isRedirect(htmlByPage.get(page)) && inbound.get(page).size === 0)
    failures.push(`${display(page)}: orphan page has no inbound link`);
}

checkHomeLinks();
await checkDiscoveryFiles();

if (failures.length) {
  console.error(`Public-site content graph failed:\n${failures.join("\n")}`);
  process.exit(1);
}
console.log(
  `Checked ${pages.length} HTML pages and ${indexablePages.size} indexable URLs. Links, homepage entry points, canonicals, build markers, and discovery files pass.`,
);

function checkHomeLinks() {
  for (const lang of ["en", "zh"]) {
    const prefix = lang === "zh" ? "/zh" : "";
    const page = join(dist, prefix, "index.html");
    const controls = htmlByPage
      .get(page)
      ?.match(/<div class="lp-actions lp-rise lp-rise-3">([\s\S]*?)<\/div>/)?.[1];
    const links = [...(controls ?? "").matchAll(/<a\b[^>]*\bhref="([^"]+)"[^>]*>/g)];
    const expected = [`${prefix}/docs/self-hosting/overview/`, `/playground/?lang=${lang}`];
    const sameTabLinks = links.filter(([tag]) => !/\starget\s*=/.test(tag));
    if (
      links.length !== expected.length ||
      !expected.every((href) => sameTabLinks.some((link) => link[1] === href))
    ) {
      failures.push(
        `${display(page)}: expected only the same-tab hero links ${expected.join(", ")}`,
      );
    }
  }
}

async function checkDiscoveryFiles() {
  const [robots, sitemap, llms] = await Promise.all(
    ["robots.txt", "sitemap-index.xml", "llms.txt"].map((file) =>
      readFile(join(dist, file), "utf8"),
    ),
  );
  const indexUrl = new URL("/sitemap-index.xml", site).href;
  if (!robots.split(/\r?\n/).includes(`Sitemap: ${indexUrl}`)) {
    failures.push(`robots.txt: expected sitemap ${indexUrl}`);
  }

  const listed = new Set();
  for (const [, url] of sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)) {
    const chunkUrl = new URL(url);
    const file = chunkUrl.pathname.slice(1);
    if (chunkUrl.origin !== site.origin || !/^sitemap-\d+\.xml$/.test(file)) {
      failures.push(`sitemap-index.xml: invalid sitemap URL ${url}`);
      continue;
    }
    const content = await readFile(join(dist, file), "utf8");
    for (const [, page] of content.matchAll(/<loc>([^<]+)<\/loc>/g)) {
      if (!indexablePages.has(page)) failures.push(`${file}: unexpected URL ${page}`);
      listed.add(page);
    }
  }
  for (const page of indexablePages) {
    if (!listed.has(page)) failures.push(`sitemap: missing indexable URL ${page}`);
  }

  const links = [...llms.matchAll(/\]\(([^)]+)\)/g)].map(([, url]) => url);
  if (links.length === 0) failures.push("llms.txt: missing documentation links");
  for (const url of links) {
    if (!indexablePages.has(url)) failures.push(`llms.txt: invalid documentation URL ${url}`);
  }
}

async function resolveTarget(pathname) {
  const relativeTarget = pathname.replace(/^\/+/, "");
  const direct = resolve(dist, relativeTarget);
  if (!direct.startsWith(resolve(dist))) return null;
  const candidates = pathname.endsWith("/")
    ? [join(direct, "index.html")]
    : [direct, `${direct}.html`, join(direct, "index.html")];
  for (const candidate of candidates) {
    try {
      if ((await stat(candidate)).isFile()) return resolve(candidate);
    } catch {
      // Try the next static-server resolution form.
    }
  }
  return null;
}

function routeFor(page) {
  const path = relative(dist, page).replaceAll("\\", "/");
  if (path === "index.html") return "/";
  if (path.endsWith("/index.html")) return `/${path.slice(0, -"index.html".length)}`;
  return `/${path.replace(/\.html$/, "")}`;
}

function display(page) {
  return relative(root, page);
}

function escapeAttribute(value) {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;");
}
