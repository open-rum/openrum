import type { APIRoute } from "astro";
import { buildRssXml, getBlogPosts } from "../../lib/blog";
import { blogPath, blogRssPath } from "../../lib/site";

export const GET: APIRoute = async ({ site }) => {
  const resolvedSite = site ?? new URL("https://openrum.dev");
  const posts = await getBlogPosts("en");
  const xml = buildRssXml({
    lang: "en",
    site: resolvedSite,
    title: "OpenRUM Blog",
    description: "Product updates, technical deep dives, and notes from the OpenRUM team.",
    channelPath: blogPath("en"),
    selfPath: blogRssPath("en"),
    posts,
  });
  return new Response(xml, {
    headers: { "Content-Type": "application/rss+xml; charset=utf-8" },
  });
};
