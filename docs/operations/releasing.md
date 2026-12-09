# Publishing an OpenRUM release

The tagged product release publishes an application image, an OCI Helm Chart, a versioned static documentation archive, and finally a GitHub Release. The operator decides when to install the Chart. Netlify deploys the documentation website at `https://openrum.netlify.app` from `main` when a release calls its build hook; see [Public site deploys](#public-site-deploys).

Architecture diagrams are committed SVG assets edited directly. Preview and release workflows build from the committed asset; they do not start a headless browser or rerender the diagram. Browser E2E remains an opt-in job in the standalone CI workflow, not a release gate.

The Chart and release workflow are pinned to `ghcr.io/open-rum`. Before tagging, use the dry runs described below: **Publish release** and **Publish browser SDK** both validate everything without pushing an image, package or tag.

## One-time GitHub setup

1. Run the release workflow in the official `open-rum/openrum` repository. It deliberately will not publish from a fork.
2. Grant Actions package write access, and make the `ghcr.io/open-rum/openrum` and `ghcr.io/open-rum/charts/openrum` packages public before telling readers that they can install anonymously.
3. Configure the `public-release` GitHub Environment with required reviewers. The workflow names this environment, but GitHub will not require approval unless the repository configures protection rules.
4. Protect `v*` tags against updates and deletion in repository rulesets; a published tag must keep naming the same commit.
5. The documentation site is built by Netlify from `main` at `openrum.netlify.app` when its build hook is called. Complete the one-time setup in [Public site deploys](#public-site-deploys) and verify the Netlify production deployment after each release. The release workflow attaches the tagged documentation archive to the GitHub Release.
6. Set up Release Please's token and permissions; see [One-time setup for Release Please](#one-time-setup-for-release-please).

## Release automation

[Release Please](https://github.com/googleapis/release-please) prepares every release. Its configuration is `release-please-config.json`, and `.release-please-manifest.json` records the current version of each release target:

| Target | Manifest path | Tag | Publish workflow |
| --- | --- | --- | --- |
| Product (image and Helm Chart) | `.` | `vX.Y.Z` | `release.yml` |
| `@openrum/browser` | `packages/browser-sdk` | `browser-vX.Y.Z` | `publish-sdk.yml` |
| `@openrum/sourcemap` | `packages/sourcemap` | `sourcemap-vX.Y.Z` | `publish-tools.yml` |
| `@openrum/cli` | `packages/cli` | `cli-vX.Y.Z` | `publish-tools.yml` |

On every push to `main`, the **Release Please** workflow (`release-please.yml`) reads the Conventional Commit titles merged since each target's last tag. A target gets a release pull request only when a releasable commit (`feat`, `fix`, `perf`, `revert` or a breaking change) touched its path, so each target keeps its own version. The pull request is titled `chore(release): prepare <component> <version>` and contains the version bump, the target's `CHANGELOG.md` and the release notes. While it is open, later commits update it.

Versions follow SemVer while `0.x`: `fix` bumps the patch version, `feat` and breaking changes bump the minor version. To choose a version yourself, add a `Release-As: 0.5.0` footer to a commit in that target's path.

Which commits count for which target:

- Product is the repository root, minus `apps/site`, `docs`, `examples`, `packages/browser-sdk`, `packages/cli`, `packages/sourcemap`, `scripts`, `tests`, `cmd` and the agent and workflow directories. `packages/protocol`, `packages/ui`, `packages/design-tokens` and `deploy/` count as Product. A commit that also touches a root file such as `pnpm-lock.yaml` counts for Product too, so read the Product changelog before merging.
- Each npm package is its own directory. Release Please cannot add a second path to a package, so a protocol change that also needs a Browser SDK release must touch `packages/browser-sdk`, or carry a `Release-As` footer there.

### What a release pull request changes

Release Please updates every place that names a current version, so there is no separate release-preparation pull request:

| Target | Files |
| --- | --- |
| Product | `deploy/helm/openrum/Chart.yaml` (`version`, `appVersion`), `deploy/helm/openrum/values.yaml` (`image.tag`), `OPENRUM_IMAGE` in `deploy/compose/.env.production.example`, root `CHANGELOG.md` |
| `@openrum/browser` | `packages/browser-sdk/package.json`, `SDK_VERSION` in `src/transport/sender.ts`, `OPENRUM_BROWSER_SDK_VERSION` in `packages/protocol/src/dsn.ts`, the SDK path constants in `services/api/internal/handlers/browser_sdk.go`, the CDN path in the Console onboarding test and in `README.md`, `README.zh-CN.md` and `packages/browser-sdk/README.md`, `packages/browser-sdk/CHANGELOG.md` |
| `@openrum/sourcemap`, `@openrum/cli` | the package's `package.json` and `CHANGELOG.md` |

Lines outside `package.json` carry an `x-release-please-version` comment, or sit between `x-release-please-start-version` and `x-release-please-end`. Release Please replaces the first `X.Y.Z` on each marked line, so keep anything else that looks like a version, such as `127.0.0.1`, off those lines. `node --test scripts/release/*.test.mjs` fails when a marked line disagrees with the manifest.

The public docs do not contain version numbers. They write `{versions.openrum}`, `{versions.browser}`, `{versions.sourcemap}` or `{versions.cli}` in prose, code blocks and `appliesTo`, and the site build replaces them with the versions in `.release-please-manifest.json` (`apps/site/src/lib/versions.mjs`). The generated Helm values page does the same for `image.tag`. Statements about a specific past version, such as "later than 0.2.0", stay literal. The site content test rejects a literal version in an image tag, a `--version` flag, a `/sdk/browser/` path or an `appliesTo` field.

### Write the release summary

Before merging a release pull request, edit its description and write a short English and Chinese summary above the `<!-- Write the English and Chinese release summary ... -->` line, that is, above the generated list. Do not use a line that contains only `---`; Release Please uses that line to find the generated list. Cover what an operator needs:

- **Upgrade steps**: new migrations and whether they are additive (they must be, see [upgrades](upgrades.md)), new or changed Helm values, anything to do before or after `helm upgrade`.
- **Behaviour changes**: anything an existing user would notice without changing anything, such as a filter that now matches more, a default that moved, or a field that is now collected.
- **Compatibility**: when a Browser SDK feature needs a minimum Product version, or a Product feature needs a minimum SDK version, say so in both releases' summaries, for example "`setRoute` needs OpenRUM 0.4.0 or later". Release Please does not know about these relationships, so they are written by hand.

Release Please rewrites the description on every push to `main`. The workflow saves the summary before that and puts it back afterwards, and when the pull request is merged it places the summary at the top of the GitHub Release, above the generated list.

### Merge and publish

1. For a Product release, first merge a separate pull request that refreshes the built-in IP country database (it downloads DB-IP's current monthly Lite CSV; deployments never download anything): `go run ./internal/geo/ipdb/cmd/geoip-update`, then `go test ./internal/geo/...`. Do not push to the release pull request's branch; Release Please replaces it.
2. Check that the release pull request's CI is green (see [One-time setup for Release Please](#one-time-setup-for-release-please) when it has not run). Use **Publish release → Run workflow** or the npm workflows' **Run workflow** on the pull request branch for a dry run when the change is risky.
3. When the Product and npm packages are released together, merge the npm release pull requests first: the documentation tells readers to `npm install @openrum/browser`, so the package should exist before the Product release announces it.
4. Write the [release summary](#write-the-release-summary), then squash and merge. Release Please then tags the merge commit with the target's tag and creates the GitHub Release: a draft for the Product, which `release.yml` publishes after the image and Chart exist, and a pre-release for each npm package.
5. The tag starts the target's publish workflow, which waits for approval in the `public-release` environment as before. Check **Publish release**, **Publish browser SDK** or **Publish CLI and Source Map packages** in the Actions tab.

You can still publish by pushing an annotated tag by hand (see [Publish](#publish)); first update the manifest and the marked files in a pull request so they agree with the tag.

### One-time setup for Release Please

- **Token**: GitHub does not run workflows for pull requests and tags created with the default `GITHUB_TOKEN`. Add a GitHub App installation token or a fine-grained personal access token (contents, pull requests and issues: read and write; workflows: read and write) as the repository secret `RELEASE_PLEASE_TOKEN`. Then release pull requests run CI like any other pull request, and the tags start the publish workflows themselves.
- **Without the token**: the workflow uses `GITHUB_TOKEN`. Release pull requests show no checks until a maintainer closes and reopens them (or pushes to their branch), and after a merge the Release Please workflow starts the publish workflow for each new tag itself, through **Run workflow** with `publish` set.
- **Allow GitHub Actions to create pull requests**: **Settings → Actions → General → Workflow permissions → Allow GitHub Actions to create and approve pull requests** must be on when the default token is used.
- **Tag rulesets**: if a ruleset restricts who can create `v*`, `browser-v*`, `sourcemap-v*` or `cli-v*` tags, allow the token's identity (the App, the user behind the token, or GitHub Actions) to create them. Keep updates and deletion blocked.

### Compatibility between the SDK and an Instance

The npm package and the Instance are upgraded by different people at different times, so both directions must keep working:

- An Instance must accept what the previous SDK sends. New fields in the envelope or in an automatic event's attributes are optional, and the server drops what it does not recognise rather than rejecting the Event.
- A new SDK sent to an older Instance must degrade quietly: a feature that needs the new server (a new attribute, a new config endpoint) does nothing there, and nothing errors.

The npm package is independent of the product, but the script an Instance serves at `/sdk/browser/X.Y.Z/` is built into its image, so Instances only serve a new SDK path after the next product release. When a release relies on a minimum version of the other side, write it in the release summary.

Keep the docs for unreleased features in review until the corresponding artifact is published. The current public docs site shows one current version; the versioned static archive preserves the exact docs built from each tag, but the site does not yet serve archived versions at separate URLs. In the default release deploy mode, a merged release pull request changes the versions the site prints only when the site is next deployed, which happens after the Product release is published.

## Publish

Release Please normally creates the tags. This section describes what the workflows do, and how to publish by hand when you need to.

A tag pushed by hand must come from a clone, not from the GitHub web interface. Before tagging:

1. The version files and `.release-please-manifest.json` already name the version, and the `main` commit you are releasing has a green CI run (`gh run list --repo open-rum/openrum --branch main --limit 3`). CI on the PR runs the integration tests; run them locally with `bash scripts/test-integration.sh` against the development stack when the change touches queries or migrations.
2. The dry run of the workflow you are about to trigger passed on that commit. If anything landed or a day passed since the dry run, look at the latest CI on `main` again: the Go vulnerability scan fails as soon as a new advisory is published against the pinned Go version or a dependency, even with no code change. The fix is usually the patch release of Go in `go.mod`, `go.work` and the `Dockerfile` build stage.
3. Your clone is on that commit: `git checkout main && git pull`. Both release workflows refuse a tag that is not on `main`.

Do not create the tag through **Releases → Draft a new release**. That publishes a GitHub Release, and the workflow deliberately fails when a published release for the tag already exists. (A draft, which Release Please creates, is allowed.)

Then create and push an immutable tag:

```sh
git tag -a v0.1.1 -m "OpenRUM v0.1.1"
git push origin v0.1.1
```

`Publish release` then reuses the main CI checks, validates that the tag points to a commit on `main`, checks all Chart/image versions, and runs Helm lint/template plus documentation build/link checks. Only after those checks pass does the `public-release` job:

1. Build and publish `ghcr.io/open-rum/openrum:0.1.1` for amd64 and arm64, then inspect the published image.
2. Push `openrum-0.1.1.tgz` to `oci://ghcr.io/open-rum/charts`, then pull its metadata back.
3. Attach the static docs archive built from the same commit to the GitHub Release. The Netlify site deploys from `main` through its build hook, not from this archive.
4. Publish the Release Please draft as a pre-release with the artifacts attached, or create the GitHub pre-release with generated notes when the tag was pushed by hand, only after the artifacts have been published.
5. Call the Netlify build hook through `deploy-site.yml` so the public site deploys `main`. A missing `NETLIFY_BUILD_HOOK_URL` secret prints a notice and does not fail the release.

Do not move or republish a public version tag. If publication fails partway through, inspect which versioned artifacts exist before retrying; use a new patch/prerelease version when their contents might differ. Publishing does not run `helm upgrade` against any cluster.

After the workflow finishes:

- Check the artifacts exist: `docker pull ghcr.io/open-rum/openrum:0.1.1` and `helm show chart oci://ghcr.io/open-rum/charts/openrum --version 0.1.1`.
- The first time, packages created by the workflow are private. Make `openrum` and `charts/openrum` public under the organization's **Packages** settings before telling anyone they can install anonymously.
- If a `public-release` reviewer is configured, the publish job waits at **Review deployments** until that person approves it.

The mutable Docker registry cache entry only stores intermediate build layers across release tags. It is not an installable product version and must not be used in Helm values.

## Public site deploys

The public site (`openrum.netlify.app`) deploys only when a product release is published, by default. `scripts/site/netlify-ignore.sh` is the `build.ignore` command in `netlify.toml` and reads the Netlify environment variable `OPENRUM_SITE_DEPLOY_MODE`:

| Mode | Behavior |
| --- | --- |
| `release` (default, also when unset) | Netlify skips every Git-triggered build: pushes to `main`, deploy previews and branch deploys. Only build-hook builds run. |
| `auto` | Netlify builds when a commit touches a site input (the paths listed in the script), as it did before release-only deploys. |

Netlify always runs a build that a build hook triggers. The `deploy-site` job in `release.yml` calls the hook after a product release (`vX.Y.Z`) is published; npm-only tags (`browser-v*`, `sourcemap-v*`, `cli-v*`) do not deploy the site. To publish site changes between releases, run the **Deploy public site** workflow (`deploy-site.yml`) manually. A hook builds the current head of `main`, not the release tag.

One-time setup:

1. In Netlify, open **Site configuration → Build & deploy → Continuous deployment → Build hooks**, add a hook named `GitHub release` for the `main` branch, and copy its URL.
2. In GitHub, add the URL as the repository secret `NETLIFY_BUILD_HOOK_URL` (**Settings → Secrets and variables → Actions**). Without it, releases still succeed and print a notice instead of deploying the site.
3. Optional: in Netlify, under **Site configuration → Environment variables**, set `OPENRUM_SITE_DEPLOY_MODE` to `release` (Builds scope) to make the mode visible. Leaving it unset has the same effect.

To switch back to deploying on every site change, set `OPENRUM_SITE_DEPLOY_MODE=auto` in Netlify; no code change is needed. Set it back to `release`, or delete it, to return to release-only deploys. A new value applies to the next build.

## Publish the browser SDK

`@openrum/browser` is versioned independently of the product, so an SDK fix does not need a Chart or image release. (`@openrum/sourcemap` and `@openrum/cli` are the other npm packages; see [below](#publish-the-cli-and-source-map-packages).)

One-time setup:

1. The `openrum` organization on npmjs.com owns the `@openrum` scope.
2. The package publishes through npm Trusted Publishing, so there is no npm token in GitHub. On npmjs.com open the package's **Settings → Trusted Publisher → GitHub Actions** and enter organization `open-rum`, repository `openrum`, workflow filename `publish-sdk.yml` and environment `public-release`, and tick **Allow npm publish** (without it npm only accepts staged publishing, which the workflow does not use). npm fixes these fields when the connection is created; to change one, delete the connection and create it again. The workflow needs `id-token: write`, which it already declares.
3. Run the workflow in the official `open-rum/openrum` repository; like the product release it will not publish from a fork.

To release, merge the `chore(release): prepare browser X.Y.Z` pull request (see [Merge and publish](#merge-and-publish)). Release Please tags `browser-vX.Y.Z` and the workflow publishes it. To validate first, use **Publish browser SDK → Run workflow** on the release pull request's branch with a tag such as `browser-v0.1.1`. It checks the tag against the package version and that `repository.url` names this repository (npm rejects a provenance-signed upload otherwise), runs lint, type check, tests and the build, then packs the tarball and installs it into an empty project to import it and type-check against it. That last step is what catches a private workspace dependency leaking into the published package. A dry run never publishes.

To publish by hand instead, run the same pre-tag checks as for a product release (green `main`, clone on the latest `main`, no GitHub web Release), then push the tag:

```sh
git tag -a browser-v0.1.1 -m "@openrum/browser 0.1.1"
git push origin browser-v0.1.1
```

If **Publish to npm** fails with `ERR_PNPM_AUTH_TOKEN_EXCHANGE ... (status code 404)` followed by `E404 Not Found - PUT https://registry.npmjs.org/@openrum%2fbrowser`, npm did not accept the workflow's identity: the package has no Trusted Publisher, or one of its fields (organization, repository, workflow filename, environment) differs from this workflow. npm answers 404 rather than 403 here. Fix the connection on npmjs.com (delete and recreate it to change a field), then rerun only the failed job; the tag stays as it is: `gh run rerun <run-id> --failed --repo open-rum/openrum`.

The workflow refuses an existing npm version, publishes with provenance (only while the repository is public; npm cannot sign provenance for a private repository), and reads the version back from the registry (waiting up to 10 minutes, because a new version can take a few minutes to appear). A plain version publishes under `latest`; a prerelease such as `browser-v0.1.1-alpha.1` publishes under `next`, so `npm install @openrum/browser` never picks it up. npm does not allow republishing a version, so fix a bad release with a new patch version. When both are released together, merge the SDK release pull request first: the documentation tells readers to `npm install @openrum/browser`, so the package should exist before the product release announces it. Verify with `npm view @openrum/browser@0.1.1 version`.

## Publish the CLI and Source Map packages

`@openrum/sourcemap` (the upload library and Vite plugin) and `@openrum/cli` (the `openrum` command) are versioned independently of the product and of the browser SDK. The CLI bundles the upload code at build time, so it does not depend on `@openrum/sourcemap` being published first, and each can be released alone. They publish through **Publish CLI and Source Map packages** (`publish-tools.yml`) on tags `sourcemap-vX.Y.Z` and `cli-vX.Y.Z`.

Bootstrapping a new package. Trusted Publishing is configured on the package's own npm page, so the package has to exist first:

1. From a scratch directory, publish a placeholder `0.0.0` under your own interactive `npm login` (it asks for your 2FA code): a `package.json` with just the name, `"version": "0.0.0"` and `"license": "MIT"`, then `npm publish --access public --tag placeholder`.
2. On npmjs.com open the package's **Settings → Trusted Publisher → GitHub Actions** and enter organization `open-rum`, repository `openrum`, workflow filename `publish-tools.yml` and environment `public-release`, and tick **Allow npm publish**.
3. Release the real first version through the workflow, so it carries provenance.

Do this once for each package. Afterwards, merge the package's `chore(release): prepare cli X.Y.Z` or `chore(release): prepare sourcemap X.Y.Z` pull request; Release Please tags it and the workflow publishes it. For a dry run, use **Publish CLI and Source Map packages → Run workflow** on the release pull request's branch with a tag such as `cli-v0.1.0`. It checks the tag against the package, type-checks, tests and builds it, then packs the tarball, installs it into an empty project and runs it the way a user would (imports for the library, the installed `openrum` bin for the CLI). A dry run never publishes.

To publish by hand instead, run the same pre-tag checks as for a product release (green `main`, clone on the latest `main`, no GitHub web Release), then push the tag:

```sh
git tag -a cli-v0.1.0 -m "@openrum/cli 0.1.0"
git push origin cli-v0.1.0
```

Use `sourcemap-v0.1.0` for the library. The workflow refuses an existing npm version, publishes with provenance while the repository is public, and reads the version back from the registry (waiting up to 10 minutes, because a new version can take a few minutes to appear). A plain version publishes under `latest`; a prerelease such as `cli-v0.1.0-alpha.1` publishes under `next`.

The `openrum` command inside a checkout of this repository also forwards the local-stack commands to the Go tool, so a change to `cmd/openrum` flags needs no CLI release. A change to the list of forwarded commands (`devStackCommands` in `packages/cli/src/devstack.ts`) does.

## Deploy separately

An operator can install or upgrade the versioned Chart with environment-specific values:

```sh
helm upgrade --install openrum oci://ghcr.io/open-rum/charts/openrum \
  --version 0.1.1 \
  --namespace openrum --create-namespace \
  --values values.production.yaml \
  --wait --timeout 15m
```

Before production use, follow the [upgrade](upgrades.md), [backup and restore](backup-restore.md), and public [Kubernetes installation](/docs/self-hosting/kubernetes/) guides. The migration Job runs before application Pods roll, so publishing a package and deploying it are deliberately separate decisions. The live documentation follows the latest Netlify deployment of `main`, which runs on each product release by default.
