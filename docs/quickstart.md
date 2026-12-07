# OpenRUM Alpha quickstart

> Looking for the full documentation? See [Local development](https://openrum.netlify.app/docs/getting-started/local-development/), [Troubleshooting](https://openrum.netlify.app/docs/self-hosting/troubleshooting/), and [Self-hosting overview](https://openrum.netlify.app/docs/self-hosting/overview/).

## Prerequisites

- Docker Engine or Docker Desktop with Compose v2
- At least 8 GB memory available to Docker
- Free host ports `4173` (Console), `8080` (All-in-One backend), `5433`, `8123`, `9000`, `9092` and `6379`

## Start

From the repository root, run:

```sh
docker compose --env-file deploy/compose/.env.example -f deploy/compose/docker-compose.yml up -d --build
```

If you are developing from source rather than evaluating, use `pnpm openrum dev` (or `pnpm openrum up`) instead; see [Local development](https://openrum.netlify.app/docs/getting-started/local-development/).

Wait until `docker compose --env-file deploy/compose/.env.example -f deploy/compose/docker-compose.yml ps` shows the long-running services as healthy, then open `http://127.0.0.1:4173` and complete first-time owner registration on `/setup`.

## Verify the product journey

After signing in and creating a Project, either generate test traffic with the floating flask button (**Generate test data**) at the bottom-right of the local Console, or connect `examples/react-vite` using the DSN from **Project settings → Onboarding**.

Stop or reset the local stack:

- Stop without deleting data: `docker compose --env-file deploy/compose/.env.example -f deploy/compose/docker-compose.yml down`
- Wipe local volumes: add `--volumes` only when you intentionally want a fresh start.

This local stack uses example credentials, a single Kafka broker, and single-node ClickHouse. Never use it in production. For port overrides, optional object storage, and troubleshooting, see [Local development](https://openrum.netlify.app/docs/getting-started/local-development/) and [Troubleshooting](https://openrum.netlify.app/docs/self-hosting/troubleshooting/).
