# Local OpenRUM Compose Stack

For production deployments, do **not** use `docker-compose.yml`. Use either:

- [Kubernetes / Helm (recommended)](https://openrum.dev/docs/getting-started/production-deployment/)
- [Single-host Docker production](https://openrum.dev/docs/self-hosting/docker-production/) (`production.compose.yml`, see also [configuration](https://openrum.dev/docs/self-hosting/docker-configuration/) and [operations](https://openrum.dev/docs/self-hosting/docker-operations/))

## Quick local start

`docker-compose.yml` starts the local evaluation stack — one All-in-One Go backend (`openrum`, running `/app/openrum-server` with automatic startup migrations), the separate Console web container (`web`), and the four backing dependencies (PostgreSQL, ClickHouse, Kafka, Redis):

```sh
docker compose --env-file deploy/compose/.env.example -f deploy/compose/docker-compose.yml up -d --build
docker compose --env-file deploy/compose/.env.example -f deploy/compose/docker-compose.yml ps
```

Open `http://127.0.0.1:4173` and complete first-time owner registration on `/setup`. The example PostgreSQL and ClickHouse credentials cannot sign you in. Startup creates no test accounts or sample events. The built-in **OpenRUM Console** project records actual Console visits after setup.

Default host ports: Console `4173` (`CONSOLE_PORT`), All-in-One backend `8080` (`OPENRUM_PORT`), PostgreSQL `5433`, ClickHouse HTTP/native `8123`/`9000`, Kafka `9092`, and Redis `6379`. Copy `.env.example` to an untracked `.env` to override ports or configure optional object storage.

Stop containers without deleting data:

```sh
docker compose --env-file deploy/compose/.env.example -f deploy/compose/docker-compose.yml down
```

For source development (`pnpm openrum dev`), Vite hot reload, and troubleshooting, see [Local development](https://openrum.dev/docs/getting-started/local-development/) and [Troubleshooting](https://openrum.dev/docs/self-hosting/troubleshooting/).
