import type { APIRoute } from "astro";
import { buildRssXml, getBlogPosts } from "../../../lib/blog";
import { blogPath, blogRssPath } from "../../../lib/site";

export const GET: APIRoute = async ({ site }) => {
  const resolvedSite = site ?? new URL("https://openrum.dev");
  const posts = await getBlogPosts("zh");
  const xml = buildRssXml({
    lang: "zh",
    site: resolvedSite,
    title: "OpenRUM 博客",
    description: "关于 OpenRUM 的产品动态、技术实践与开发思考。",
    channelPath: blogPath("zh"),
    selfPath: blogRssPath("zh"),
    posts,
  });
  return new Response(xml, {
    headers: { "Content-Type": "application/rss+xml; charset=utf-8" },
  });
};
