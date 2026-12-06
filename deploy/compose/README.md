# Local OpenRUM Compose Stack

For production deployments, do **not** use `docker-compose.yml`. Use either:

- [Kubernetes / Helm (recommended)](https://openrum.netlify.app/docs/getting-started/production-deployment/)
- [Single-host Docker production](https://openrum.netlify.app/docs/self-hosting/docker-production/) (`production.compose.yml`, see also [configuration](https://openrum.netlify.app/docs/self-hosting/docker-configuration/) and [operations](https://openrum.netlify.app/docs/self-hosting/docker-operations/))

## Quick local start

`docker-compose.yml` starts the full local evaluation stack (Console, API, Ingest, Consumer, Worker, PostgreSQL, ClickHouse, Kafka, Redis) and runs migrations on startup:

```sh
docker compose --env-file deploy/compose/.env.example -f deploy/compose/docker-compose.yml up -d --build
docker compose --env-file deploy/compose/.env.example -f deploy/compose/docker-compose.yml ps
```

Open `http://127.0.0.1:4173` and complete first-time owner registration on `/setup`.

Default host ports: Console `4173`, Ingest `8081` (`INGEST_PORT`), PostgreSQL `5433`, ClickHouse HTTP/native `8123`/`9000`, Kafka `9092`, and Redis `6379`. Copy `.env.example` to an untracked `.env` to override ports or configure optional object storage.

Stop containers without deleting data:

```sh
docker compose --env-file deploy/compose/.env.example -f deploy/compose/docker-compose.yml down
```

For source development (`pnpm openrum dev`), Vite hot reload, and troubleshooting, see [Local development](https://openrum.netlify.app/docs/getting-started/local-development/) and [Troubleshooting](https://openrum.netlify.app/docs/self-hosting/troubleshooting/).
