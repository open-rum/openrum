# OpenRUM Alpha quickstart

> Looking for the full documentation? See [Local development](https://openrum.dev/docs/getting-started/local-development/), [Troubleshooting](https://openrum.dev/docs/self-hosting/troubleshooting/), and [Self-hosting overview](https://openrum.dev/docs/self-hosting/overview/).

This runs OpenRUM locally from a clone of this repository, the same way as the README Quickstart.

## Prerequisites

- Node.js 24 and pnpm 11.11, enabled through Corepack
- Go 1.26 (see `go.mod` for the exact toolchain)
- Docker Engine or Docker Desktop with Compose v2, running, with at least 8 GB memory available to Docker
- Free host ports `4173` (Console), `8080` (backend), `5433`, `8123`, `9000`, `9092` and `6379`
- macOS or Linux; on Windows, use WSL

## Start

From the repository root, run:

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm openrum dev
```

`pnpm openrum dev` starts PostgreSQL, ClickHouse, Kafka and Redis in Docker, runs the backend and the Console from source on the host, and returns once they answer. `pnpm openrum status` shows what is running and what is not ready yet. Then open `http://127.0.0.1:4173` and complete first-time owner registration on `/setup`.

Local startup creates no test accounts or sample events. The example PostgreSQL and ClickHouse passwords cannot sign you in. After setup, the built-in **OpenRUM Console** project records real Console visits.

## Verify the product journey

After signing in and creating a Project, either generate test traffic with the floating flask button (**Generate test data**) at the bottom-right of the Console, or connect `examples/react-vite` using the DSN from **Project settings → Onboarding**.

Stop or reset the local stack:

- Stop without deleting data: `pnpm openrum stop`
- Remove containers but keep data: `pnpm openrum down`
- Wipe every local database: `pnpm openrum reset`, only when you intentionally want a fresh start.

`pnpm openrum up` runs the same stack fully in containers from a locally built image instead; it does not include the test-data generator, which exists only in `dev`.

## Troubleshooting

- **Port occupied:** `openrum` names the process holding the port and stops. Free the port, or override it in `deploy/compose/.env` (copy `deploy/compose/.env.example` first), for example `CONSOLE_PORT`, `OPENRUM_PORT` or `POSTGRES_PORT`. Both `dev` and `up` follow the same values; if you change `CONSOLE_PORT`, open the Console on the new port.
- **A service is not ready:** run `pnpm openrum status`, then `pnpm openrum logs <service>`. Host processes write to `.openrum/log/openrum.log` and `.openrum/log/web.log`.
- **Login fails:** open the Console at exactly `http://127.0.0.1:4173`, which must match `PUBLIC_BASE_URL`.

This local stack uses example database passwords, a single Kafka broker and single-node ClickHouse. For production, deploy with [Single-node deployment (Docker Compose)](https://openrum.dev/docs/self-hosting/docker-production/) or [Distributed deployment (Kubernetes + Helm)](https://openrum.dev/docs/getting-started/production-deployment/). For port overrides, optional object storage, and more troubleshooting, see [Local development](https://openrum.dev/docs/getting-started/local-development/) and [Troubleshooting](https://openrum.dev/docs/self-hosting/troubleshooting/).
