import { getCollection, type CollectionEntry } from "astro:content";
import { blogPath, type SiteLang } from "./site";

export type BlogEntry = CollectionEntry<"blog">;

export interface BlogPostItem {
  entry: BlogEntry;
  lang: SiteLang;
  slug: string;
  href: string;
  readingMinutes: number;
}

export function parseBlogId(id: string): { lang: SiteLang; slug: string } {
  const normalized = id.replace(/\.(?:md|mdx)$/i, "");
  const slash = normalized.indexOf("/");
  if (slash === -1) {
    throw new Error(`Blog entry "${id}" must live under en/ or zh/`);
  }
  const locale = normalized.slice(0, slash);
  const slug = normalized.slice(slash + 1);
  if (locale !== "en" && locale !== "zh") {
    throw new Error(`Blog entry "${id}" has unsupported locale "${locale}"`);
  }
  return { lang: locale, slug };
}

export function estimateReadingMinutes(body: string | undefined): number {
  if (!body) return 1;
  const plain = body
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`]*`/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[#>*_~|]/g, " ");
  const cjkChars = (plain.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const latinWords = plain
    .replace(/[\u4e00-\u9fff]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
  const minutes = cjkChars / 380 + latinWords / 220;
  return Math.max(1, Math.round(minutes));
}

export async function getBlogPosts(lang: SiteLang): Promise<BlogPostItem[]> {
  const entries = await getCollection("blog", ({ id, data }) => {
    if (data.draft) return false;
    return parseBlogId(id).lang === lang;
  });

  return entries
    .map((entry) => {
      const { slug } = parseBlogId(entry.id);
      return {
        entry,
        lang,
        slug,
        href: blogPath(lang, slug),
        readingMinutes: entry.data.readingMinutes ?? estimateReadingMinutes(entry.body),
      };
    })
    .sort((a, b) => {
      const delta = b.entry.data.publishedAt.getTime() - a.entry.data.publishedAt.getTime();
      return delta !== 0 ? delta : a.slug.localeCompare(b.slug);
    });
}

// Keep short Chinese conjunctions and negations with the next character in
// balanced headings. The original title stays intact for RSS and Markdown.
export function formatBlogHeading(title: string): string {
  return title.replace(/[且不](?=\p{Script=Han})/gu, "$&\u2060");
}

export function collectTags(posts: BlogPostItem[]): string[] {
  const seen = new Set<string>();
  for (const post of posts) {
    for (const tag of post.entry.data.tags) {
      seen.add(tag);
    }
  }
  return [...seen];
}

export function formatBlogDate(date: Date, lang: SiteLang): string {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const day = date.getUTCDate();
  if (lang === "zh") {
    return `${year} 年 ${month + 1} 月 ${day} 日`;
  }
  const months = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];
  return `${months[month]} ${day}, ${year}`;
}

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

export function buildRssXml(options: {
  lang: SiteLang;
  site: URL;
  title: string;
  description: string;
  channelPath: string;
  selfPath: string;
  posts: BlogPostItem[];
}): string {
  const { lang, site, title, description, channelPath, selfPath, posts } = options;
  const channelUrl = new URL(channelPath, site).href;
  const selfUrl = new URL(selfPath, site).href;
  const lastBuildDate = (posts[0]?.entry.data.publishedAt ?? new Date()).toUTCString();
  const items = posts
    .map((post) => {
      const link = new URL(post.href, site).href;
      const categories = post.entry.data.tags
        .map((tag) => `      <category>${escapeXml(tag)}</category>`)
        .join("\n");
      return [
        "    <item>",
        `      <title>${escapeXml(post.entry.data.title)}</title>`,
        `      <link>${escapeXml(link)}</link>`,
        `      <guid isPermaLink="true">${escapeXml(link)}</guid>`,
        `      <pubDate>${post.entry.data.publishedAt.toUTCString()}</pubDate>`,
        `      <description>${escapeXml(post.entry.data.description)}</description>`,
        categories,
        "    </item>",
      ]
        .filter(Boolean)
        .join("\n");
    })
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${escapeXml(title)}</title>
    <link>${escapeXml(channelUrl)}</link>
    <description>${escapeXml(description)}</description>
    <language>${lang === "zh" ? "zh-CN" : "en"}</language>
    <lastBuildDate>${lastBuildDate}</lastBuildDate>
    <atom:link href="${escapeXml(selfUrl)}" rel="self" type="application/rss+xml" />
${items}
  </channel>
</rss>
`;
}
