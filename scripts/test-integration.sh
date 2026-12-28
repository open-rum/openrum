#!/usr/bin/env bash
set -euo pipefail

repository_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$repository_root"

compose=(docker compose --env-file deploy/compose/.env.example -f deploy/compose/docker-compose.yml)
postgres_dsn="postgres://openrum:openrum_local_only@127.0.0.1:5433/openrum_test?sslmode=disable"
clickhouse_dsn="clickhouse://openrum:openrum_local_only@127.0.0.1:9000/openrum_test"
kafka_topic="openrum-integration-v1"

shard="all"
if [[ "${1:-}" == "--shard" ]]; then
  shard="${2:?expected shard name after --shard (all|postgres|query|handlers|pipeline)}"
  shift 2
fi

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

shard_for_package() {
  case "$1" in
    ./internal/auth|./internal/metadata|./internal/sourcemap|./tests/integration)
      printf 'postgres\n'
      ;;
    ./internal/migrate|./internal/query|./services/api/internal/mcp)
      printf 'query\n'
      ;;
    ./services/api/internal/handlers)
      printf 'handlers\n'
      ;;
    *)
      printf 'pipeline\n'
      ;;
  esac
}

integration_packages=()
if (($# > 0)); then
  integration_packages=("$@")
else
  while IFS= read -r pkg; do
    [[ -n "$pkg" ]] || continue
    if [[ "$shard" == "all" || "$(shard_for_package "$pkg")" == "$shard" ]]; then
      integration_packages+=("$pkg")
    fi
  done < <(discover_integration_packages | sort -u)
fi

if ((${#integration_packages[@]} == 0)); then
  echo "No integration test packages found for shard '$shard'." >&2
  exit 1
fi

services=()
need_clickhouse=0
need_kafka=0
migrate_target="all"

case "$shard" in
  all|pipeline)
    services=(postgres clickhouse kafka redis)
    need_clickhouse=1
    need_kafka=1
    migrate_target="all"
    ;;
  postgres)
    services=(postgres redis)
    migrate_target="postgres"
    ;;
  query|handlers)
    services=(postgres clickhouse redis)
    need_clickhouse=1
    migrate_target="all"
    ;;
  *)
    echo "Unknown integration shard: $shard (expected all, postgres, query, handlers, or pipeline)" >&2
    exit 1
    ;;
esac

# Guard against silently skipping a test if a package gains a new backing-service dependency.
verify_shard_dependencies() {
  local pkg dir forbidden
  local -a files
  shopt -s nullglob
  if ((need_clickhouse == 0)); then
    forbidden='TEST_(CLICKHOUSE_DSN|KAFKA_BROKERS|KAFKA_TOPIC)'
  elif ((need_kafka == 0)); then
    forbidden='TEST_(KAFKA_BROKERS|KAFKA_TOPIC)'
  else
    return 0
  fi

  for pkg in "${integration_packages[@]}"; do
    dir="${pkg#./}"
    files=("$dir"/*_test.go)
    if ((${#files[@]} > 0)) && grep -qE "$forbidden" "${files[@]}"; then
      echo "Package $pkg references a backing service ($forbidden) not started by shard '$shard'. Update shard_for_package in scripts/test-integration.sh." >&2
      exit 1
    fi
  done
}

verify_shard_dependencies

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

# Precompile migrate and selected integration test packages across all CPU cores
# while Docker pulls and starts the backing services, so the serial (-p=1)
# test execution hits a warm Go build cache instead of compiling one package at a time.
(
  go build -o "$tmp_dir/migrate" ./services/api/cmd/migrate
  go test -tags=integration -run='^$' "${integration_packages[@]}" >/dev/null
) &
prebuild_pid=$!

"${compose[@]}" up -d --wait "${services[@]}"

(
  if ! "${compose[@]}" exec -T postgres psql -U openrum -d postgres -tAc \
    "SELECT 1 FROM pg_database WHERE datname='openrum_test'" | tr -d '[:space:]' | grep -q '^1$'; then
    "${compose[@]}" exec -T postgres createdb -U openrum -O openrum openrum_test
  fi
) &
pg_init_pid=$!

ch_init_pid=""
if ((need_clickhouse == 1)); then
  (
    "${compose[@]}" exec -T clickhouse clickhouse-client \
      --host 127.0.0.1 --user openrum --password openrum_local_only \
      --query "CREATE DATABASE IF NOT EXISTS openrum_test"
  ) &
  ch_init_pid=$!
fi

kafka_init_pid=""
if ((need_kafka == 1)); then
  (
    "${compose[@]}" exec -T kafka /opt/kafka/bin/kafka-topics.sh \
      --bootstrap-server 127.0.0.1:19092 --create --if-not-exists \
      --topic "$kafka_topic" --partitions 12 --replication-factor 1 \
      --config min.insync.replicas=1
  ) &
  kafka_init_pid=$!
fi

wait "$pg_init_pid"
[[ -n "$ch_init_pid" ]] && wait "$ch_init_pid"
[[ -n "$kafka_init_pid" ]] && wait "$kafka_init_pid"

wait "$prebuild_pid"
prebuild_pid=""

if ((need_clickhouse == 1)); then
  POSTGRES_DSN="$postgres_dsn" CLICKHOUSE_DSN="$clickhouse_dsn" \
    "$tmp_dir/migrate" up "$migrate_target"
else
  POSTGRES_DSN="$postgres_dsn" \
    "$tmp_dir/migrate" up "$migrate_target"
fi

test_env=(
  "TEST_POSTGRES_DSN=$postgres_dsn"
  "TEST_REDIS_ADDR=127.0.0.1:6379"
)
if ((need_clickhouse == 1)); then
  test_env+=("TEST_CLICKHOUSE_DSN=$clickhouse_dsn")
fi
if ((need_kafka == 1)); then
  test_env+=(
    "TEST_KAFKA_BROKERS=127.0.0.1:9092"
    "TEST_KAFKA_TOPIC=$kafka_topic"
  )
fi

env "${test_env[@]}" go test -tags=integration -count=1 -p=1 "${integration_packages[@]}"
