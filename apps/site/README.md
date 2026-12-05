# OpenRUM public site

Static Astro + Starlight product pages and documentation. It does not depend on the OpenRUM API or Console authentication.

```sh
pnpm site:dev
pnpm site:build
pnpm site:check
```

The public site defaults to `https://openrum.netlify.app`. To change its canonical origin, set `PUBLIC_SITE_URL` at build time. Canonical links, the sitemap, `robots.txt`, and the bilingual documentation index at `/llms.txt` use that origin. Production builds also support `PUBLIC_REPOSITORY_URL`, `PUBLIC_OPENRUM_RELEASE` and `PUBLIC_COMMIT_SHA`. The output is `apps/site/dist`; serve HTML with a short cache and hashed `/_astro/*` assets as immutable.

Netlify builds the public site from `main`. Pull requests and main-branch changes also build and retain a static-site artifact. A tagged product release attaches a versioned archive for use with any static-site host. DNS and the first external adoption walkthrough remain launch-owner checks.
