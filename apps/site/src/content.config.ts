import { defineCollection } from "astro:content";
import { glob } from "astro/loaders";
import { z } from "astro/zod";
import { docsLoader, i18nLoader } from "@astrojs/starlight/loaders";
import { docsSchema } from "@astrojs/starlight/schema";
import { substituteVersions } from "./lib/versions.mjs";

export const collections = {
  docs: defineCollection({
    loader: docsLoader(),
    // `appliesTo` carries the Release a page describes. It lives in frontmatter
    // rather than in the prose so a gate can assert every page declares one, and it may
    // name the current version with a placeholder such as `{versions.browser}`.
    schema: docsSchema({
      extend: z.object({ appliesTo: z.string().transform(substituteVersions).optional() }),
    }),
  }),
  i18n: defineCollection({ loader: i18nLoader() }),
  blog: defineCollection({
    loader: glob({ base: "./src/content/blog", pattern: "**/*.md" }),
    schema: z.object({
      title: z.string(),
      description: z.string(),
      cover: z.string().startsWith("/"),
      coverAlt: z.string(),
      publishedAt: z.coerce.date(),
      updatedAt: z.coerce.date().optional(),
      author: z.string(),
      authorUrl: z.url().optional(),
      tags: z.array(z.string()).default([]),
      readingMinutes: z.number().int().positive().optional(),
      draft: z.boolean().default(false),
    }),
  }),
};
