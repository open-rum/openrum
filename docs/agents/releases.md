# Releases and commits

Follow these rules whenever committing changes, opening pull requests, bumping versions or publishing releases. The full human-facing runbook lives in `docs/operations/releasing.md`.

## Ordinary changes (not a release)

1. **Never bump release versions in ordinary PRs.** Release Please owns them. Do not touch `.release-please-manifest.json`, `CHANGELOG.md` files, `deploy/helm/openrum/Chart.yaml` versions, `image.tag` in `deploy/helm/openrum/values.yaml`, `packages/*/package.json` versions, or any line marked `x-release-please-version` / between `x-release-please-start-version` and `x-release-please-end`.
   - In public docs, write the current version as `{versions.openrum}`, `{versions.browser}`, `{versions.sourcemap}` or `{versions.cli}` (prose, code blocks and `appliesTo` alike); the site build fills them in from the manifest. Keep statements about a specific past version, such as "later than 0.2.0", literal.
   - Do not put another `X.Y.Z`-looking string (for example `127.0.0.1`) on a marked line: Release Please replaces the first one on the line.
2. **Use Conventional Commits for PR titles and commits merged to `main`**: `<type>(<scope>): <short summary>`.
   - Common types: `feat`, `fix`, `docs`, `refactor`, `perf`, `test`, `ci`, `chore`.
   - Mark breaking changes with `!` (e.g. `feat(api)!: ...`) or a `BREAKING CHANGE:` footer.
   - The PR title becomes the squashed commit, and Release Please builds each target's changelog and version bump from it: `fix` -> patch, `feat` or `!` -> minor while `0.x`. `docs`, `chore`, `ci`, `test` and `refactor` do not release anything.
   - Align `scope` with release targets:
     - `api`, `ingest`, `console`, `helm`, `migrations` -> Product (`vX.Y.Z`)
     - `browser`, `protocol` -> `@openrum/browser` (`browser-vX.Y.Z`)
     - `sourcemap` -> `@openrum/sourcemap` (`sourcemap-vX.Y.Z`)
     - `cli` -> `@openrum/cli` (`cli-vX.Y.Z`)
     - `site`, `docs` -> Public site only (prefer `docs(site):` / `chore(site):` over `feat(site):`)
3. **Fill in `.github/PULL_REQUEST_TEMPLATE.md`**: check both **Affected release targets** and **Upgrade and breaking impact** (stateless/UI only, additive Expand-First migration, or breaking change).
4. **Prefer Squash and merge** into `main` so each PR lands as one clean Conventional Commit.

## Independent release targets

OpenRUM publishes four independently versioned targets:

| Target    | Tag format        | Published artifact                                                        |
| --------- | ----------------- | ------------------------------------------------------------------------- |
| Product   | `vX.Y.Z`          | `ghcr.io/open-rum/openrum` (Go services + Console `apps/web` + built-in SDK) & OCI Helm Chart |
| Browser   | `browser-vX.Y.Z`  | `@openrum/browser` on npm                                                 |
| SourceMap | `sourcemap-vX.Y.Z`| `@openrum/sourcemap` on npm                                               |
| CLI       | `cli-vX.Y.Z`      | `@openrum/cli` on npm                                                     |

- **Release only what changed**: Release Please versions each target from its own commits. Only align all four targets to the same version (with `Release-As` footers) when the user explicitly requests a full/milestone release.
- **Console changes (`apps/web`) ship inside the Product image**, so delivering Console changes requires a Product (`vX.Y.Z`) release, whereas public-site changes (`apps/site`) need no tag of their own: Netlify deploys them on the next product release or a manual **Deploy public site** run.
- **Breaking changes**: bump `minor` during `0.x` (`major` after `1.0`), call out upgrade and rollback steps at the top of the GitHub Release notes, and never rely on `helm rollback` to revert schema migrations.

## Release procedure (Release Please)

The full runbook is `docs/operations/releasing.md` ("Release automation").

1. **Release Please opens one pull request per target** (`chore(release): prepare <component> <version>`) on pushes to `main` when releasable commits touched that target's path. Do not create release-preparation PRs by hand, and do not push to a `release-please--*` branch; Release Please replaces it. `pnpm release:status` still lists unreleased commits per target.
2. **The owner writes the release summary** (English and Chinese) in the release PR's description, above the `<!-- Write the English and Chinese release summary ... -->` line. It is kept when Release Please regenerates the PR and becomes the top of the GitHub Release. When an SDK feature needs a minimum Product version (or the reverse), the summary states it.
3. **Product release**: refresh the IP country database in a separate PR first (`go run ./internal/geo/ipdb/cmd/geoip-update`, `go test ./internal/geo/...`).
4. **Merge order**: npm release PRs (`browser`, `sourcemap`, `cli`) before the Product PR when both are pending, so npm packages exist before the Product release announces them. Merge only with the user's go-ahead; merging a release PR publishes.
5. **After a merge**, Release Please tags the merge commit (`vX.Y.Z`, `browser-vX.Y.Z`, `sourcemap-vX.Y.Z`, `cli-vX.Y.Z`) and creates the GitHub Release (a draft for the Product, published by `release.yml` once the image and Chart exist). The tag starts `release.yml`, `publish-sdk.yml` or `publish-tools.yml`; without the `RELEASE_PLEASE_TOKEN` secret the Release Please workflow starts them through `workflow_dispatch` with `publish: true`. Report the run links and whether `public-release` approval is pending.
6. **Manual fallback**: only when the user asks. Update the manifest and every marked file in a PR, then push an annotated tag from `main`. Never create tags through the GitHub web Release UI, and never delete, move or republish an existing public version tag.

## Public site and Netlify builds

The public site deploys only on product releases by default: `netlify.toml` runs `scripts/site/netlify-ignore.sh` as `build.ignore`, which skips every Git-triggered Netlify build (including deploy previews) unless the Netlify environment variable `OPENRUM_SITE_DEPLOY_MODE=auto`. Build-hook builds always run; `release.yml` calls the hook through `deploy-site.yml` after publishing a product release, and `deploy-site.yml` can be run manually. Merging `apps/site` changes therefore does not update `openrum.netlify.app` until the next release or manual deploy. Setup and switching back are in `docs/operations/releasing.md` ("Public site deploys").

Whenever a new repository path becomes an input to `pnpm site:build`, update both `.github/workflows/ci.yml` (`site` filter) and the path list in `scripts/site/netlify-ignore.sh` together.
