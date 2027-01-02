# Releases and commits

Follow these rules whenever committing changes, opening pull requests, bumping versions or publishing releases. Releases are prepared and published by an agent following the runbook in `docs/operations/releasing.md` ("Release procedure"); read it before any release work.

## Ordinary changes (not a release)

1. **Never bump release versions in ordinary PRs.** Only a release preparation PR does. Do not touch `versions.json`, `deploy/helm/openrum/Chart.yaml` versions, `image.tag` in `deploy/helm/openrum/values.yaml`, `packages/*/package.json` versions, or any line marked `versions.json:<key>` / between `versions.json:<key> start` and `versions.json:end`. CI (`pnpm release:versions`) fails when any of them disagrees with `versions.json`.
   - In public docs, write the current version as `{versions.openrum}`, `{versions.browser}`, `{versions.reactNative}`, `{versions.wechatMiniProgram}`, `{versions.sourcemap}` or `{versions.cli}` (prose, code blocks and `appliesTo` alike); the site build fills them in from `versions.json`. Keep statements about a specific past version, such as "later than 0.2.0", literal.
   - A line that names a current version outside a `package.json` needs a `versions.json:<key>` marker, and its file belongs in `MARKED_FILES` in `scripts/release/check-versions.mjs`.
2. **Use Conventional Commits for PR titles and commits merged to `main`**: `<type>(<scope>): <short summary>`.
   - Common types: `feat`, `fix`, `docs`, `refactor`, `perf`, `test`, `ci`, `chore`.
   - Mark breaking changes with `!` (e.g. `feat(api)!: ...`) or a `BREAKING CHANGE:` footer.
   - The PR title becomes the squashed commit. The releasing agent reads it, together with the changed paths, to decide which targets to release and how to bump them: fixes -> patch, features or `!` -> minor while `0.x`. `docs`, `chore`, `ci`, `test` and `refactor` alone do not need a release.
   - Align `scope` with release targets:
     - `api`, `ingest`, `console`, `helm`, `migrations` -> Product (`vX.Y.Z`)
     - `browser`, `protocol` -> `@openrum/browser` (`browser-vX.Y.Z`)
     - `react-native`, `protocol` -> `@openrum/react-native` (`react-native-vX.Y.Z`)
     - `wechat-miniprogram`, `protocol` -> `@openrum/wechat-miniprogram` (`wechat-miniprogram-vX.Y.Z`)
     - `sourcemap` -> `@openrum/sourcemap` (`sourcemap-vX.Y.Z`)
     - `cli` -> `@openrum/cli` (`cli-vX.Y.Z`)
     - `site`, `docs` -> Public site only (prefer `docs(site):` / `chore(site):` over `feat(site):`)
3. **Fill in `.github/PULL_REQUEST_TEMPLATE.md`**: check both **Affected release targets** and **Upgrade and breaking impact** (stateless/UI only, additive Expand-First migration, or breaking change).
4. **Prefer Squash and merge** into `main` so each PR lands as one clean Conventional Commit.

## Independent release targets

OpenRUM publishes five independently versioned targets:

| Target       | Tag format             | Published artifact                                                        |
| ------------ | ---------------------- | ------------------------------------------------------------------------- |
| Product      | `vX.Y.Z`               | `ghcr.io/open-rum/openrum` (Go services + Console `apps/web` + built-in SDK) & OCI Helm Chart |
| Browser      | `browser-vX.Y.Z`       | `@openrum/browser` on npm                                                 |
| React Native | `react-native-vX.Y.Z`  | `@openrum/react-native` on npm                                            |
| WeChat Mini Program | `wechat-miniprogram-vX.Y.Z` | `@openrum/wechat-miniprogram` on npm                                 |
| SourceMap    | `sourcemap-vX.Y.Z`     | `@openrum/sourcemap` on npm                                               |
| CLI          | `cli-vX.Y.Z`           | `@openrum/cli` on npm                                                     |

- **Release only what changed**: decide from each target's changed paths since its last tag (`pnpm release:status`). Only align all four targets to the same version when the user explicitly requests a full/milestone release.
- **Native Android SDK (`open-rum/openrum-android`)**: developed, versioned, and published to Maven Central (`dev.openrum:openrum-{core,android,okhttp}`) independently in `https://github.com/open-rum/openrum-android` following that repository's `AGENTS.md` and `.github/workflows/release.yml`. It is not tracked in this repository's `versions.json`.
- **Console changes (`apps/web`) ship inside the Product image**, so delivering Console changes requires a Product (`vX.Y.Z`) release, whereas public-site changes (`apps/site`) need no tag of their own: Railway automatically deploys `main` to `openrum.dev` on merge (using `deploy/railway/site.Dockerfile`).
- **Breaking changes**: bump `minor` during `0.x` (`major` after `1.0`), call out upgrade and rollback steps at the top of the GitHub Release notes, and never rely on `helm rollback` to revert schema migrations.

## Release procedure

Follow `docs/operations/releasing.md` ("Release procedure") step by step. In short:

1. Decide which targets changed and their versions (before 1.0: features -> minor, fixes -> patch; the user's choice wins), and confirm them with the user.
2. Open **one** release preparation PR, `chore(release): prepare <targets and versions>`, that updates `versions.json`, the package `package.json` files, the Helm Chart `version`/`appVersion`, `image.tag` and every marked line of the released targets (`git grep -n 'versions.json:'`, `pnpm release:versions`). For a Product release, merge the IP country database refresh in a separate PR first, and confirm `deploy/compose/upgrade.conf` (`MIN_FROM_VERSION`, renamed or removed settings) matches the upgrade notes.
3. Write English and Chinese release notes for each target in that PR's description: a short summary first, then Features, Fixes and Performance groups and upgrade notes, based on the merged PRs' actual content.
4. Merge only with the user's go-ahead. For a Product release, you can either start the manual `release.yml` rehearsal on `main` right after merge (so its verified `amd64`/`arm64` archives and release bundle can be reused within 24 hours) or tag directly once `main` CI is green (native `ubuntu-latest` + `ubuntu-24.04-arm` image builds run in parallel without QEMU). Push annotated tags from the merged `main` commit, npm packages (`browser-v*`, `react-native-v*`, `sourcemap-v*`, `cli-v*`) before the Product (`v*`).
5. Watch `release.yml`, `publish-sdk.yml` and `publish-tools.yml`, report run links and pending `public-release` approvals, check the ghcr image, the Chart and the npm versions, and put the reviewed notes on each GitHub Release (`gh release edit` for the Product, `gh release create --verify-tag` for npm packages).

Do not run the Playwright end-to-end tests for a release. Never create tags through the GitHub web Release UI, and never delete, move or republish an existing public version tag.

## Public site builds

The live public site (`openrum.dev`) deploys automatically from `main` via Railway (`deploy/railway/site.Dockerfile`) whenever changes merge to `main`, including version updates in `versions.json`. GitHub Actions release workflows never deploy `openrum.dev`; a Product release only attaches the versioned static-site archive to the GitHub Release.

Whenever a new repository path becomes an input to `pnpm site:build`, update the `site` path filter in `.github/workflows/ci.yml`.
