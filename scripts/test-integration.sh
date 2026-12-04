#!/usr/bin/env bash
set -euo pipefail

repository_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$repository_root"

compose=(docker compose --env-file deploy/compose/.env.example -f deploy/compose/docker-compose.yml)
postgres_dsn="postgres://openrum:openrum_local_only@127.0.0.1:5433/openrum_test?sslmode=disable"
clickhouse_dsn="clickhouse://openrum:openrum_local_only@127.0.0.1:9000/openrum_test"
kafka_topic="openrum-integration-v1"

discover_integration_packages() {
  local dir rel
  local -a files
  shopt -s nullglob
  while IFS= read -r dir; do
    [[ -n "$dir" ]] || continue
    files=("$dir"/*_test.go)
    if ((${#files[@]} > 0)) && grep -qE '(//go:build[[:space:]]+integration|\+build[[:space:]]+integration|TEST_(POSTGRES_DSN|CLICKHOUSE_DSN|KAFKA_BROKERS|KAFKA_TOPIC|REDIS_ADDR))' "${files[@]}"; then
      rel="${dir#"$repository_root"/}"
      if [[ "$rel" == "$dir" ]]; then
        printf '.\n'
      else
        printf './%s\n' "$rel"
      fi
    fi
  done < <(go list -tags=integration -f '{{if or .TestGoFiles .XTestGoFiles}}{{.Dir}}{{end}}' ./...)
}

integration_packages=()
if (($# > 0)); then
  integration_packages=("$@")
else
  while IFS= read -r pkg; do
    [[ -n "$pkg" ]] && integration_packages+=("$pkg")
  done < <(discover_integration_packages | sort -u)
fi

if ((${#integration_packages[@]} == 0)); then
  echo "No integration test packages found." >&2
  exit 1
fi

tmp_dir="$(mktemp -d)"
prebuild_pid=""
cleanup() {
  if [[ -n "$prebuild_pid" ]] && kill -0 "$prebuild_pid" 2>/dev/null; then
    kill "$prebuild_pid" 2>/dev/null || true
    wait "$prebuild_pid" 2>/dev/null || true
  fi
  rm -rf "$tmp_dir"
}
trap cleanup EXIT

# Precompile migrate and all integration test packages across all CPU cores
# while Docker pulls and starts the backing services, so the serial (-p=1)
# test execution hits a warm Go build cache instead of compiling one package at a time.
(
  go build -o "$tmp_dir/migrate" ./services/api/cmd/migrate
  go test -tags=integration -run='^$' "${integration_packages[@]}" >/dev/null
) &
prebuild_pid=$!

"${compose[@]}" up -d --wait postgres clickhouse kafka redis

(
  if ! "${compose[@]}" exec -T postgres psql -U openrum -d postgres -tAc \
    "SELECT 1 FROM pg_database WHERE datname='openrum_test'" | tr -d '[:space:]' | grep -q '^1$'; then
    "${compose[@]}" exec -T postgres createdb -U openrum -O openrum openrum_test
  fi
) &
pg_init_pid=$!

(
  "${compose[@]}" exec -T clickhouse clickhouse-client \
    --host 127.0.0.1 --user openrum --password openrum_local_only \
    --query "CREATE DATABASE IF NOT EXISTS openrum_test"
) &
ch_init_pid=$!

(
  "${compose[@]}" exec -T kafka /opt/kafka/bin/kafka-topics.sh \
    --bootstrap-server 127.0.0.1:19092 --create --if-not-exists \
    --topic "$kafka_topic" --partitions 12 --replication-factor 1 \
    --config min.insync.replicas=1
) &
kafka_init_pid=$!

wait "$pg_init_pid"
wait "$ch_init_pid"
wait "$kafka_init_pid"

wait "$prebuild_pid"
prebuild_pid=""

POSTGRES_DSN="$postgres_dsn" CLICKHOUSE_DSN="$clickhouse_dsn" \
  "$tmp_dir/migrate" up all

TEST_POSTGRES_DSN="$postgres_dsn" \
TEST_CLICKHOUSE_DSN="$clickhouse_dsn" \
TEST_KAFKA_BROKERS="127.0.0.1:9092" \
TEST_KAFKA_TOPIC="$kafka_topic" \
TEST_REDIS_ADDR="127.0.0.1:6379" \
  go test -tags=integration -count=1 -p=1 "${integration_packages[@]}"
