# Railway Website: use repository root and select Static site with output directory dist.
FROM node:24-bookworm-slim AS build
WORKDIR /src

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc versions.json ./
COPY apps/site apps/site
COPY packages/design-tokens packages/design-tokens
COPY packages/ui packages/ui
COPY docs docs
COPY scripts/docs scripts/docs

RUN corepack enable && pnpm --filter @openrum/site... install --frozen-lockfile --no-runtime

ARG RAILWAY_GIT_COMMIT_SHA
RUN PUBLIC_COMMIT_SHA="${RAILWAY_GIT_COMMIT_SHA:-local}" pnpm run site:build

FROM scratch
COPY --from=build /src/apps/site/dist /dist
