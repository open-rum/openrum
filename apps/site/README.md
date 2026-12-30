# OpenRUM public site

Static Astro + Starlight product pages and documentation. It does not depend on the OpenRUM API or Console authentication.

```sh
pnpm site:dev
pnpm site:build
pnpm site:check
```

The site build includes a standalone Console preview at `/playground/`. Static hosts that
support `_redirects` (such as Railway) read the scoped SPA rewrite from `dist/_redirects`.
Other hosts should serve existing files first, then rewrite missing paths under `/playground/`
to `/playground/index.html`.

Run `pnpm --filter @openrum/web dev:demo` to preview the Console without a backend.
`pnpm --filter @openrum/web build:demo` writes a standalone build to `apps/web/dist/demo`.
Set `VITE_DEMO_BASE` to change its base path. Alert and channel edits reset on reload.

The public site defaults to `https://openrum.dev`. To change its canonical origin, set `PUBLIC_SITE_URL` at build time. Canonical links, the sitemap, `robots.txt`, and the bilingual documentation index at `/llms.txt` use that origin. Production builds also support `PUBLIC_REPOSITORY_URL`, `PUBLIC_OPENRUM_RELEASE` and `PUBLIC_COMMIT_SHA`. The output is `apps/site/dist`; serve HTML with a short cache and hashed `/_astro/*` assets as immutable.

Pull requests and main-branch changes build and retain a static-site artifact. A tagged product release attaches a versioned archive for use with any static-site host. DNS and the first external adoption walkthrough remain launch-owner checks.

## Official website analytics

Only `deploy/railway/site.Dockerfile` adds the Google Tag Manager loader, after
both the site and Playground have built. It runs on `https://openrum.dev` and
uses GA4 analytics cookies without a consent prompt. It skips embedded previews,
language redirects and browsers that send GPC or Do Not Track. Ordinary site
archives, SDKs and the self-hosted Console do not include the loader.

The container owns the GA4 configuration and history tracking. The loader
omits the query and fragment from the initial page URL and keeps only the
referrer origin. Enhanced measurement on later Playground navigations can
include query parameters. Review data redaction in GA4 when changing routes
or tag settings. Avoid adding a second page view tag.

## Homepage screenshots

`pnpm site:dev` and `pnpm site:build` download missing or stale WebP files to the
ignored `apps/site/public/screenshots/` cache. The first run needs GitHub access.
The site serves local files, so repeat builds with a complete cache and page views
do not need GitHub for screenshots.

Keep originals outside the cache. To refresh the images, publish the WebP files under
`site/screenshots/` on the shared `pr-assets` branch, preserving the PR directories.
Update the commit SHA and SHA-256 hashes in `scripts/site/screenshots.json` and pin
both root READMEs to that same commit.
