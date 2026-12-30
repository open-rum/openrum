# Railway Website: use repository root and select Static site with output directory dist.
FROM node:24-bookworm-slim AS build
WORKDIR /src

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc versions.json ./
COPY apps/site apps/site
COPY apps/web apps/web
COPY packages/browser-sdk packages/browser-sdk
COPY packages/protocol packages/protocol
COPY internal/catalog/testdata/catalog.golden.json internal/catalog/testdata/catalog.golden.json
COPY packages/design-tokens packages/design-tokens
COPY packages/ui packages/ui
COPY docs docs
COPY scripts/docs scripts/docs
COPY scripts/site/sync-screenshots.mjs scripts/site/screenshots.json scripts/site/

RUN corepack enable && pnpm --filter @openrum/site... --filter @openrum/web... --filter @openrum/browser... install --frozen-lockfile --no-runtime

ARG RAILWAY_GIT_COMMIT_SHA
RUN PUBLIC_COMMIT_SHA="${RAILWAY_GIT_COMMIT_SHA:-local}" pnpm run site:build

# Keep analytics out of regular site archives and self-hosted builds.
COPY deploy/railway/install-analytics.mjs deploy/railway/site-analytics.js ./
RUN node install-analytics.mjs apps/site/dist

FROM scratch
COPY --from=build /src/apps/site/dist /dist
