# Publishing an OpenRUM release

The tagged product release publishes an application image, an OCI Helm Chart, a versioned static documentation archive, and finally a GitHub Release. The operator decides when to install the Chart. Releases do not deploy the documentation website at `https://openrum.dev`; it is deployed from `main` by hand when needed; see [Public site deploys](#public-site-deploys).

Architecture diagrams are committed SVG assets edited directly. Preview and release workflows build from the committed asset; they do not start a headless browser or rerender the diagram. Browser E2E remains an opt-in job in the standalone CI workflow, not a release gate.

The Chart and release workflow are pinned to `ghcr.io/open-rum`. Before tagging, use the dry runs described below: **Publish release** and **Publish browser SDK** both validate everything without pushing an image, package or tag.

## One-time GitHub setup

1. Run the release workflow in the official `open-rum/openrum` repository. It deliberately will not publish from a fork.
2. Grant Actions package write access, and make the `ghcr.io/open-rum/openrum` and `ghcr.io/open-rum/charts/openrum` packages public before telling readers that they can install anonymously.
3. Configure the `public-release` GitHub Environment with required reviewers. The workflow names this environment, but GitHub will not require approval unless the repository configures protection rules.
4. Protect `v*` tags against updates and deletion in repository rulesets; a published tag must keep naming the same commit.
5. The documentation site is built by Netlify from `main` at `openrum.dev` only when someone deploys it by hand, never by a release; see [Public site deploys](#public-site-deploys). The release workflow attaches the tagged documentation archive to the GitHub Release.
6. If a tag ruleset restricts who can create `v*`, `browser-v*`, `sourcemap-v*` or `cli-v*` tags, allow the identity the releasing agent pushes with. Keep updates and deletion blocked.

## Release procedure

An agent prepares and publishes every release by following this section, on the owner's request. Ordinary pull requests never change a release version or push a tag. The owner decides when to release and approves the release preparation pull request; nothing is published until the agent pushes a tag after that pull request is merged. Do not run the Playwright end-to-end tests as part of a release; CI and the publish workflows are the release gates.

### Release units

`versions.json` at the repository root records the current version of each release unit. The public docs print these versions through `{versions.*}` placeholders, and CI fails when any file named below disagrees with it (`pnpm release:versions`, `scripts/release/check-versions.mjs`).

| Unit | `versions.json` key | Tag | Publish workflow | Published artifact |
| --- | --- | --- | --- | --- |
| Product | `openrum` | `vX.Y.Z` | `release.yml` | `ghcr.io/open-rum/openrum` image and the OCI Helm Chart |
| `@openrum/browser` | `browser` | `browser-vX.Y.Z` | `publish-sdk.yml` | npm package |
| `@openrum/sourcemap` | `sourcemap` | `sourcemap-vX.Y.Z` | `publish-tools.yml` | npm package |
| `@openrum/cli` | `cli` | `cli-vX.Y.Z` | `publish-tools.yml` | npm package |

### 1. Decide which units to release

Run `git fetch --tags origin` and `pnpm release:status`. It lists, for each unit, the commits on `main` since that unit's last tag that touched the unit's paths (`scripts/release/targets.mjs`):

- **Product**: `services`, `internal`, `apps/web`, `migrations`, `deploy/helm`, `Dockerfile`, `go.mod`, `go.sum`, `go.work`, `go.work.sum`, `packages/protocol`. The Console ships inside the image, so a Console change needs a Product release. `deploy/compose`, `packages/ui` and `packages/design-tokens` also reach users through the image or the release assets; count a user-visible change there for the Product.
- **`@openrum/browser`**: `packages/browser-sdk`, `packages/protocol`.
- **`@openrum/sourcemap`**: `packages/sourcemap`.
- **`@openrum/cli`**: `packages/cli`, `packages/sourcemap` (the CLI bundles the upload code at build time).

Read each listed commit rather than counting them. A unit needs a release when at least one of its commits changes what users get: a `feat`, `fix` or `perf`, or a breaking change. Commits that only touch tests, CI, docs, the public site (`apps/site`, which deploys on its own; see [Public site deploys](#public-site-deploys)) or internal refactors do not need one. The Conventional Commit type and scope of the pull request title are a hint (`api`, `ingest`, `console`, `helm` and `migrations` are Product; `browser` and `protocol` are `@openrum/browser`; `sourcemap` and `cli` are their packages), but the changed paths decide. A protocol change can need both a Product and a Browser SDK release. Release only the units that changed, unless the owner asks for more.

Tell the owner which units you propose to release, with the versions from the next step, before preparing the pull request.

### 2. Choose the versions

Versions follow SemVer. Before 1.0:

- A unit with at least one new feature or a breaking change bumps **minor** (`0.3.1` → `0.4.0`).
- A unit with only fixes, performance or other user-visible corrections bumps **patch** (`0.3.1` → `0.3.2`).
- The owner can name any version instead, including a prerelease such as `0.4.0-alpha.1`. Their choice wins.

After 1.0, a breaking change bumps major. Never reuse or move a version that has been tagged.

### 3. Open the release preparation pull request

Branch from the latest `main` and put every unit of this release into **one** pull request titled `chore(release): prepare <units and versions>`, for example `chore(release): prepare v0.4.0 and @openrum/browser 0.3.0`. Update `versions.json` and every file that names the current version of the released units (pull request #55 is an example):

| Unit | Files |
| --- | --- |
| Product | `versions.json` (`openrum`), `deploy/helm/openrum/Chart.yaml` (`version` and `appVersion`), `deploy/helm/openrum/values.yaml` (`image.tag`), `OPENRUM_IMAGE` in `deploy/compose/.env.production.example` |
| `@openrum/browser` | `versions.json` (`browser`), `packages/browser-sdk/package.json`, `SDK_VERSION` in `packages/browser-sdk/src/transport/sender.ts`, `OPENRUM_BROWSER_SDK_VERSION` in `packages/protocol/src/dsn.ts`, the constants in `services/api/internal/handlers/browser_sdk.go`, the CDN paths in `apps/web/src/features/onboarding/onboarding.test.tsx`, `README.md`, `README.zh-CN.md` and `packages/browser-sdk/README.md` |
| `@openrum/sourcemap`, `@openrum/cli` | `versions.json` (`sourcemap` or `cli`) and the package's `package.json` |

Lines outside `package.json` carry a `versions.json:<key>` comment, or sit between `versions.json:<key> start` and `versions.json:end`; `scripts/release/check-versions.mjs` lists the files. Find every one with `git grep -n 'versions.json:'`. Run `pnpm release:versions` before pushing; it fails on any version you missed. The public docs need no edit: they print `{versions.openrum}`, `{versions.browser}`, `{versions.sourcemap}` and `{versions.cli}` from `versions.json` (`apps/site/src/lib/versions.mjs`), and the generated Helm values page does the same for `image.tag`. Statements about a specific past version, such as "later than 0.2.0", stay literal.

For a Product release, also review `deploy/compose/upgrade.conf`, which the Compose bundle's `upgrade.sh` reads. Raise `MIN_FROM_VERSION` when a merged change cannot upgrade directly from older releases, and add `RENAMED_ENV`, `REMOVED_ENV` or `ACK` lines for settings and steps named in the upgrade notes. These changes belong in the pull requests that caused them; the release preparation pull request only confirms them.

Do not change anything else in this pull request. For a Product release, first merge a separate pull request that refreshes the built-in IP country database (it downloads DB-IP's current monthly Lite CSV; deployments never download anything): `go run ./internal/geo/ipdb/cmd/geoip-update`, then `go test ./internal/geo/...`.

### 4. Write the release notes

Write the release notes for each unit in the release preparation pull request's description, so the owner reviews them together with the version bump. Base them on the merged pull requests themselves (`git log <last tag>..origin/main -- <unit paths>`, then `gh pr view <number>` for the description and the diff), not only on their titles. Write each unit's notes in English, then the same content in Simplified Chinese:

```markdown
## OpenRUM v0.4.0

One or two sentences on what this release brings and whom it affects.

### Features
- What a user can now do, and where (#123)

### Fixes
- What was wrong and what happens now (#124)

### Performance
- What got faster or cheaper, with a number when the pull request measured one (#125)

### Upgrade notes
- New migrations and whether they are additive, new or changed Helm values, steps before or after `helm upgrade`, and the minimum version of the other side when the SDK and the Instance depend on each other.

---

## OpenRUM v0.4.0（中文）

（同样的摘要与分组：新功能、问题修复、性能、升级说明）
```

Leave out a group that has no entries, and leave out internal changes (tests, CI, refactors) unless users notice them. **Behaviour changes** an existing user would notice without doing anything, such as a filter that now matches more, a default that moved or a field that is now collected, belong at the top of the summary or under upgrade notes. When a Browser SDK feature needs a minimum Product version, or the reverse, say so in both units' notes, for example "`setRoute` needs OpenRUM 0.4.0 or later". Breaking changes go first, with upgrade and rollback steps; never rely on `helm rollback` to revert schema migrations.

### 5. Merge and tag

1. Wait until the pull request's CI is green. For a risky change, an additional dry run on the PR branch can catch build failures early. Only a rehearsal on the merged commit on `main` can supply Product artifacts for publication.
2. Merge only after the owner approves the versions and the notes. Squash and merge.
3. Update your clone with `git checkout main && git pull --ff-only`. For a Product release, immediately start **Publish release** on the merged commit with `gh workflow run release.yml --ref main -f version=v0.4.0` (substitute the planned tag). It can run alongside push CI and the npm checks. Confirm the rehearsal and push CI both succeeded on the commit you will tag with `gh run list --branch main --commit "$(git rev-parse HEAD)"`.
4. Push one annotated tag per unit from that commit, npm packages before the Product, because the documentation tells readers to `npm install @openrum/browser` and the package should exist before the Product release announces it:

   ```sh
   git tag -a browser-v0.3.0 -m "@openrum/browser 0.3.0"
   git push origin browser-v0.3.0
   # wait for Publish browser SDK to succeed, then
   git tag -a v0.4.0 -m "OpenRUM v0.4.0"
   git push origin v0.4.0
   ```

   Use the messages `@openrum/sourcemap X.Y.Z` and `@openrum/cli X.Y.Z` for the other packages. Never create a tag through the GitHub web Release UI, and never delete, move or republish an existing public version tag.

### 6. Watch the workflows and verify

1. Find each tag's run (`gh run list --repo open-rum/openrum --workflow release.yml --limit 3`, likewise `publish-sdk.yml` and `publish-tools.yml`) and follow it with `gh run watch <run-id> --repo open-rum/openrum`. Report the run links to the owner, and tell them when a run waits at **Review deployments** for `public-release` approval.
2. When a run fails, read its log (`gh run view <run-id> --log-failed`), fix the cause and rerun only the failed jobs (`gh run rerun <run-id> --failed`); see the troubleshooting notes in each publish section below. Use a new patch version when an artifact may already have been published with different contents.
3. Verify what was published:
   - Product: `docker manifest inspect ghcr.io/open-rum/openrum:0.4.0` (or `docker pull`), `helm show chart oci://ghcr.io/open-rum/charts/openrum --version 0.4.0`, and `gh release view v0.4.0` listing `openrum-compose-0.4.0.tar.gz` with `SHA256SUMS` (`upgrade.sh --to` refuses a bundle without its checksum).
   - npm packages: `npm view @openrum/browser@0.3.0 version` (likewise `@openrum/sourcemap`, `@openrum/cli`), and `npm view @openrum/browser dist-tags` to check `latest` or `next`.
4. Put the notes from the merged pull request on the GitHub Release, without the heading line, and confirm they appear:
   - Product: `release.yml` marks plain product versions as Latest and tags with a prerelease suffix as Pre-release. It generates notes after the artifacts exist. Replace them: `gh release edit v0.4.0 --notes-file notes-v0.4.0.md`.
   - npm packages: the publish workflows do not create a GitHub Release. After the package is on npm, create it: `gh release create browser-v0.3.0 --verify-tag --title "@openrum/browser 0.3.0" --prerelease --notes-file notes-browser-v0.3.0.md`.
   - Check the result with `gh release view <tag>`.
5. A release does not update `https://openrum.dev`. If the owner wants the public site to show the new versions, they (or you, on their request) run the **Deploy public site** workflow manually (`gh workflow run deploy-site.yml --repo open-rum/openrum`) or trigger a deploy in Netlify, then check that the site prints the new versions.

Report the tags, the run links, the published image, Chart and npm versions, and the GitHub Release links to the owner.

## Compatibility between the SDK and an Instance

The npm package and the Instance are upgraded by different people at different times, so both directions must keep working:

- An Instance must accept what the previous SDK sends. New fields in the envelope or in an automatic event's attributes are optional, and the server drops what it does not recognise rather than rejecting the Event.
- A new SDK sent to an older Instance must degrade quietly: a feature that needs the new server (a new attribute, a new config endpoint) does nothing there, and nothing errors.

The npm package is independent of the product, but the script an Instance serves at `/sdk/browser/X.Y.Z/` is built into its image, so Instances only serve a new SDK path after the next product release. When a release relies on a minimum version of the other side, write it in the release notes.

Keep the docs for unreleased features in review until the corresponding artifact is published. The current public docs site shows one current version; the versioned static archive preserves the exact docs built from each tag, but the site does not yet serve archived versions at separate URLs. In the default release deploy mode, a merged release preparation pull request changes the versions the site prints only when the site is next deployed, which happens after the Product release is published.

## Publish

This section describes what the Product publish workflow does once a tag is pushed in step 5 of the [Release procedure](#release-procedure).

A tag must come from a clone, not from the GitHub web interface. Before tagging:

1. `versions.json` and the version files already name the version (the merged release preparation pull request), and the `main` commit you are releasing has a green CI run (`gh run list --repo open-rum/openrum --branch main --limit 3`). CI on the PR runs the integration tests; run them locally with `bash scripts/test-integration.sh` against the development stack when the change touches queries or migrations.
2. The dry run of the workflow you are about to trigger passed on that commit. If anything landed or a day passed since the dry run, look at the latest CI on `main` again: the Go vulnerability scan fails as soon as a new advisory is published against the pinned Go version or a dependency, even with no code change. The fix is usually the patch release of Go in `go.mod`, `go.work` and the `Dockerfile` build stage.
3. Your clone is on that commit: `git checkout main && git pull`. Both release workflows refuse a tag that is not on `main`.

Do not create the tag through **Releases → Draft a new release**. That publishes a GitHub Release, and the workflow deliberately fails when a published release for the tag already exists.

Then create and push an immutable tag:

```sh
git tag -a v0.1.1 -m "OpenRUM v0.1.1"
git push origin v0.1.1
```

A Product-only version PR runs repository checks including version consistency, Helm and Compose tests, and the versioned site build. This shortcut requires exactly the four Product metadata files with only the expected replacements. Combined releases and other changes use normal path filtering. The full suite, including the vulnerability scan and database integration tests, always runs on pushes to `main`.

The Product rehearsal packages Helm, Compose and docs in parallel with a real amd64 and arm64 Docker build. It starts a shell in each image to check the executables and static assets. A concurrent job checks for a successful `ci.yml` push on that exact `main` commit, waiting for an active run. Without recent confirmation it runs the full CI workflow. A manual run never publishes to GHCR or GitHub Releases.

The tag workflow verifies ancestry and versions again. It accepts completed successful runs less than 24 hours old from this repository on `main` at the exact tag commit. It checks CI separately from the rehearsal. Both archives must belong to the same rehearsal attempt and version. A missing, expired or mismatched candidate triggers a fresh build of both archives. Only the tag workflow can publish, through the protected `public-release` environment. A failed download or checksum stops publication. Check existing artifacts before retrying. If the selected temporary files have expired, rerun the full tag workflow to repeat candidate selection. Temporary archives have two-day retention.

1. Verify the GitHub artifact SHA-256 digests before extraction and the package checksums after extraction. Copy the verified OCI archive to `ghcr.io/open-rum/openrum:0.1.1` with both architectures and attestations intact. Compare the registry index to the original index and inspect the published image.
2. Push `openrum-0.1.1.tgz` to `oci://ghcr.io/open-rum/charts`, then pull its metadata back.
3. Attach the static docs archive built from the same commit to the GitHub Release. The Netlify site is deployed manually from `main`, not from this archive.
4. Create the GitHub Release with the artifacts attached and generated notes, only after the artifacts have been published. The releasing agent then replaces the notes with the reviewed ones (step 6 of the [Release procedure](#release-procedure)).

The workflow does not deploy the public site; see [Public site deploys](#public-site-deploys).

Do not move or republish a public version tag. If publication fails partway through, inspect which versioned artifacts exist before retrying; use a new patch/prerelease version when their contents might differ. Publishing does not run `helm upgrade` against any cluster.

After the workflow finishes:

- Check the artifacts exist: `docker pull ghcr.io/open-rum/openrum:0.1.1` and `helm show chart oci://ghcr.io/open-rum/charts/openrum --version 0.1.1`.
- The first time, packages created by the workflow are private. Make `openrum` and `charts/openrum` public under the organization's **Packages** settings before telling anyone they can install anonymously.
- If a `public-release` reviewer is configured, the publish job waits at **Review deployments** until that person approves it.

The mutable Docker registry cache entry only stores intermediate build layers across release tags. It is not an installable product version and must not be used in Helm values.

## Public site deploys

The public site (`openrum.dev`) deploys only when someone triggers a deploy by hand, by default. No release deploys it, Product releases included. `scripts/site/netlify-ignore.sh` is the `build.ignore` command in `netlify.toml` and reads the Netlify environment variable `OPENRUM_SITE_DEPLOY_MODE`:

| Mode | Behavior |
| --- | --- |
| `release` (default, also when unset) | Manual deploys only. Netlify skips every Git-triggered build: pushes to `main`, deploy previews and branch deploys. Only build-hook builds and deploys started in the Netlify UI run. |
| `auto` | Netlify builds when a commit touches a site input (the paths listed in the script), as it did before manual-only deploys. |

Netlify always runs a build that a build hook triggers. Only the **Deploy public site** workflow (`deploy-site.yml`) calls the hook, and it runs only when started by hand (**Actions → Deploy public site → Run workflow**, or `gh workflow run deploy-site.yml --repo open-rum/openrum`). `release.yml` and the npm publish workflows never deploy the site. You can also start a deploy in Netlify under **Deploys → Trigger deploy**. Either way Netlify builds the current head of `main`, not a release tag.

One-time setup:

1. In Netlify, open **Site configuration → Build & deploy → Continuous deployment → Build hooks**, add a hook for the `main` branch (for example `GitHub manual deploy`), and copy its URL.
2. In GitHub, add the URL as the repository secret `NETLIFY_BUILD_HOOK_URL` (**Settings → Secrets and variables → Actions**). Without it, the **Deploy public site** workflow prints a notice instead of deploying the site.
3. Optional: in Netlify, under **Site configuration → Environment variables**, set `OPENRUM_SITE_DEPLOY_MODE` to `release` (Builds scope) to make the mode visible. Leaving it unset has the same effect.

To switch back to deploying on every site change, set `OPENRUM_SITE_DEPLOY_MODE=auto` in Netlify; no code change is needed. Set it back to `release`, or delete it, to return to manual-only deploys. A new value applies to the next build.

## Publish the browser SDK

`@openrum/browser` is versioned independently of the product, so an SDK fix does not need a Chart or image release. (`@openrum/sourcemap` and `@openrum/cli` are the other npm packages; see [below](#publish-the-cli-and-source-map-packages).)

One-time setup:

1. The `openrum` organization on npmjs.com owns the `@openrum` scope.
2. The package publishes through npm Trusted Publishing, so there is no npm token in GitHub. On npmjs.com open the package's **Settings → Trusted Publisher → GitHub Actions** and enter organization `open-rum`, repository `openrum`, workflow filename `publish-sdk.yml` and environment `public-release`, and tick **Allow npm publish** (without it npm only accepts staged publishing, which the workflow does not use). npm fixes these fields when the connection is created; to change one, delete the connection and create it again. The workflow needs `id-token: write`, which it already declares.
3. Run the workflow in the official `open-rum/openrum` repository; like the product release it will not publish from a fork.

To release, follow the [Release procedure](#release-procedure): after the release preparation pull request is merged, the pushed `browser-vX.Y.Z` tag starts the workflow, which publishes it. To validate first, use **Publish browser SDK → Run workflow** on the release preparation pull request's branch with a tag such as `browser-v0.1.1`. It checks the tag against the package version and that `repository.url` names this repository (npm rejects a provenance-signed upload otherwise), runs lint, type check, tests and the build, then packs the tarball and installs it into an empty project to import it and type-check against it. That last step is what catches a private workspace dependency leaking into the published package. A dry run never publishes.

Before pushing the tag, run the same pre-tag checks as for a product release (green `main`, clone on the latest `main`, no GitHub web Release), then push the tag:

```sh
git tag -a browser-v0.1.1 -m "@openrum/browser 0.1.1"
git push origin browser-v0.1.1
```

If **Publish to npm** fails with `ERR_PNPM_AUTH_TOKEN_EXCHANGE ... (status code 404)` followed by `E404 Not Found - PUT https://registry.npmjs.org/@openrum%2fbrowser`, npm did not accept the workflow's identity: the package has no Trusted Publisher, or one of its fields (organization, repository, workflow filename, environment) differs from this workflow. npm answers 404 rather than 403 here. Fix the connection on npmjs.com (delete and recreate it to change a field), then rerun only the failed job; the tag stays as it is: `gh run rerun <run-id> --failed --repo open-rum/openrum`.

The workflow refuses an existing npm version, publishes with provenance (only while the repository is public; npm cannot sign provenance for a private repository), and reads the version back from the registry (waiting up to 10 minutes, because a new version can take a few minutes to appear). A plain version publishes under `latest`; a prerelease such as `browser-v0.1.1-alpha.1` publishes under `next`, so `npm install @openrum/browser` never picks it up. npm does not allow republishing a version, so fix a bad release with a new patch version. When both are released together, push the SDK tag first: the documentation tells readers to `npm install @openrum/browser`, so the package should exist before the product release announces it. Verify with `npm view @openrum/browser@0.1.1 version`.

## Publish the CLI and Source Map packages

`@openrum/sourcemap` (the upload library and Vite plugin) and `@openrum/cli` (the `openrum` command) are versioned independently of the product and of the browser SDK. The CLI bundles the upload code at build time, so it does not depend on `@openrum/sourcemap` being published first, and each can be released alone. They publish through **Publish CLI and Source Map packages** (`publish-tools.yml`) on tags `sourcemap-vX.Y.Z` and `cli-vX.Y.Z`.

Bootstrapping a new package. Trusted Publishing is configured on the package's own npm page, so the package has to exist first:

1. From a scratch directory, publish a placeholder `0.0.0` under your own interactive `npm login` (it asks for your 2FA code): a `package.json` with just the name, `"version": "0.0.0"` and `"license": "MIT"`, then `npm publish --access public --tag placeholder`.
2. On npmjs.com open the package's **Settings → Trusted Publisher → GitHub Actions** and enter organization `open-rum`, repository `openrum`, workflow filename `publish-tools.yml` and environment `public-release`, and tick **Allow npm publish**.
3. Release the real first version through the workflow, so it carries provenance.

Do this once for each package. Afterwards, release it through the [Release procedure](#release-procedure); the pushed `cli-vX.Y.Z` or `sourcemap-vX.Y.Z` tag starts the workflow, which publishes it. For a dry run, use **Publish CLI and Source Map packages → Run workflow** on the release preparation pull request's branch with a tag such as `cli-v0.1.0`. It checks the tag against the package, type-checks, tests and builds it, then packs the tarball, installs it into an empty project and runs it the way a user would (imports for the library, the installed `openrum` bin for the CLI). A dry run never publishes.

Before pushing the tag, run the same pre-tag checks as for a product release (green `main`, clone on the latest `main`, no GitHub web Release), then push the tag:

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

Before production use, follow the [upgrade](upgrades.md), [backup and restore](backup-restore.md), and public [Kubernetes installation](/docs/getting-started/production-deployment/install/) guides. The migration Job runs before application Pods roll, so publishing a package and deploying it are deliberately separate decisions. The live documentation follows the latest Netlify deployment of `main`, which only happens when someone deploys it by hand.
