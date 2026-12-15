## Agent skills

### Issue tracker

Issues are tracked in GitHub Issues using the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Domain docs

This repository uses a single-context domain layout. See `docs/agents/domain.md`.

### Public documentation

Before changing public documentation or its presentation, read
`docs/agents/public-docs.md`. Prefer Astro and Starlight's native content components
and split long tutorials into task-focused pages with collapsible sidebar groups.

Every public page under `apps/site/src/content/docs/docs` must have a complete
Simplified Chinese counterpart at the same relative path under
`apps/site/src/content/docs/zh/docs`, and vice versa. Add or update both languages
in the same change. Chinese internal links use `/zh/docs/`; English links use
`/docs/`. Public applicability labels describe product stages or released versions,
never internal branch names such as `main`. The site content tests enforce path
parity, localized links, and this public-version boundary.

After changing the public site (`apps/site`, or the `docs/` sources it syncs), run
`pnpm run site:check` before committing and fix every new warning or hint it reports.
`astro check` fails on hints, and the build fails on any `[WARN]` line that
`scripts/site/build-without-warnings.mjs` does not explicitly allow.

### Console self-monitoring

The Console is an ordinary consumer of the published `@openrum/browser` package.
Initialize it with `init({ dsn })` and use the same public API and defaults as
any application. Keep product logic in `apps/web` and sampling settings on the
project. Do not import SDK internals, copy the SDK, add Console-specific SDK
behavior or override its configuration, caching, collection or delivery in the
Console. Report shared SDK limitations separately.

### Console UI

The Console (`apps/web`) uses daisyUI 5. Before changing any Console component, page style,
theme, colour, radius or spacing, read `docs/agents/console-ui.md` and load the `daisyui`
skill. The public site and docs keep `docs/design.md` and `packages/design-tokens`.

### Time-series charts

Before changing Console trend charts, aggregation intervals, point budgets,
missing buckets, chart axes, or related query/cache code, read
`docs/agents/time-series.md`. Use the shared approximately-30-point policy;
do not introduce page-specific density rules. This applies to both frontend
and backend work, not only the project overview.

### ClickHouse queries and rollups

Before adding or changing ClickHouse queries, schemas, or materialized views,
read `docs/agents/clickhouse-queries.md`. Serve overview, ranking, list, trend,
and facet queries from pre-aggregated rollup tables instead of scanning raw
`rum_events`; keep raw-table reads limited to single-entity drill-downs, samples,
and explicit event-level search fallbacks with strict sort-key pruning and limits.
Register every new rollup table in emergency cleanup, project deletion, and
retention lists.

### Rate limits

Before changing Ingest rate limits, Project limit settings, 429 behavior, or related documentation, read `docs/agents/rate-limits.md`.

### Alerts

Before changing alert rules, evaluation, delivery, notification channels, or the Alerts and Notification channels pages, read `docs/agents/alerts.md`.

### Storage pressure

Before changing ClickHouse capacity thresholds, emergency sampling, hard-stop behavior, or emergency cleanup, read `docs/agents/storage-pressure.md`.

### API header capture

Before changing which HTTP headers an API Request may carry, the capture rules or their Console page, the SDK's header reading, or how long stored headers live, read `docs/agents/api-capture.md`.

### Releases and commits

Before bumping versions, preparing a release, pushing release tags, or writing PR titles and release notes, read `docs/agents/releases.md`; release work follows the runbook in `docs/operations/releasing.md`. Never bump package or Chart versions in ordinary feature/fix PRs: an agent releases on the user's request by opening one release preparation PR that updates `versions.json` with every package and Chart version (CI fails when they disagree) and carries the bilingual release notes, then pushes annotated tags (`v*`, `browser-v*`, `sourcemap-v*`, `cli-v*`) after it is merged. Public docs print current versions only through `{versions.*}` placeholders. Push npm tags before the Product one, and merge or tag only with the user's go-ahead.

### Tests

Do not add Playwright end-to-end tests (`tests/e2e`) unless the user explicitly asks for them. Existing e2e specs stay as they are unless the user asks to change them.

Do not run Playwright e2e tests (`pnpm run test:e2e`, locally or by triggering CI) unless the user explicitly asks. Verify changes with unit, component and integration tests and the build and type checks instead. The CI e2e job stays opt-in (the `run-e2e` label or a manual run).

Write unit, component and integration tests for real regression risk, not as a mirror of JSX:

- **Test**: pure logic and edge cases (parsing, formatting, URL/query building, validation, state machines), permission/security/privacy boundaries, cross-layer contracts and failure recovery, and regression tests for real bugs.
- **Skip**: static layout, item ordering, copy/header/icon checks, plain prop-to-render assertions, simple one-line conditional links, and pass-through `onClick` callbacks that only verify React/library wiring. Let TypeScript and visual review cover those.

### PR screenshots

When a PR needs screenshots, commit them to the orphan `pr-assets` branch under
`pr-<number>/` and reference them in the PR description with links pinned to that commit's
SHA (`https://github.com/open-rum/openrum/blob/<sha>/pr-<number>/<file>.png?raw=true`).
Screenshots never go into `main`, and no PR gets a screenshot branch of its own. Only add to
`pr-assets`; never rewrite or delete it, so older links keep working.

### Local accounts and browser login

When local development, testing or screenshots need a signed-in Console and the agent has no account or the browser has no login, create one yourself instead of stopping to ask. Registration is closed and requires email verification, so use `go run ./tests/load/local-fixture` against the local dev environment; remove what it created with `go run ./tests/load/local-fixture revoke <project-id>` when done. Keep session tokens and passwords out of the repository, commits and logs. Never register on production or third-party services.
