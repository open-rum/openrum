#!/bin/sh
set -eu

# Fresh-install POSIX initializer for single-host OpenRUM Docker deployments.
# Generates .env.production with local CSPRNG secrets (chmod 600) and validates
# the target Docker Compose project before publishing the file.

SCRIPT_DIR=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)

usage() {
  cat <<'EOF'
Usage: ./init.sh [options]

Generate .env.production for single-host OpenRUM production Docker Compose.

Options:
  --domain <hostname>        Public DNS hostname without scheme (e.g. rum.example.com)
  --proxy <caddy|external>   Reverse-proxy mode: caddy (default) or external
  --image <image:tag>        Application image (defaults to .env.production.example)
  --output <path>            Output env file path (default: ./.env.production)
  --http-port <port>         Loopback port for external proxy mode (default: 8080)
  --trusted-proxies <cidrs>  Comma-separated external proxy CIDRs/IPs
  Set OPENRUM_CLICKHOUSE_CONFIG=openrum-cluster.xml to opt into embedded Keeper.
  -h, --help                 Show this help message
EOF
}

default_image() {
  example_file="$SCRIPT_DIR/.env.production.example"
  if [ -f "$example_file" ]; then
    parsed=$(sed -n 's/^OPENRUM_IMAGE=//p' "$example_file" | head -n 1 | tr -d '\r')
    if [ -n "$parsed" ]; then
      printf '%s\n' "$parsed"
      return 0
    fi
  fi
  printf '%s\n' "ghcr.io/open-rum/openrum:0.2.0"
}

is_safe_env_value() {
  case "$1" in
    *[!A-Za-z0-9._:/,@+-]* | '')
      return 1
      ;;
  esac
  return 0
}

validate_domain() {
  case "$1" in
    '' | *://* | */* | *:* | *[[:space:]]* | *'#'* | *'$'* | *'"'* | *"'"*)
      return 1
      ;;
    *[!A-Za-z0-9.-]*)
      return 1
      ;;
    -* | *- | .* | *.)
      return 1
      ;;
  esac
  return 0
}

generate_hex_24() {
  if command -v openssl >/dev/null 2>&1; then
    val=$(openssl rand -hex 24 | tr -d '\r\n')
  elif [ -r /dev/urandom ] && command -v od >/dev/null 2>&1; then
    val=$(od -An -tx1 -N 24 /dev/urandom | tr -d ' \t\r\n')
  else
    printf 'Error: neither openssl nor /dev/urandom with od is available to generate random secrets.\n' >&2
    exit 1
  fi
  if [ "${#val}" -ne 48 ]; then
    printf 'Error: failed to generate 24-byte hex secret.\n' >&2
    exit 1
  fi
  printf '%s' "$val"
}

generate_base64_32() {
  if command -v openssl >/dev/null 2>&1; then
    val=$(openssl rand -base64 32 | tr -d '\r\n')
  elif [ -r /dev/urandom ] && command -v base64 >/dev/null 2>&1; then
    val=$(dd if=/dev/urandom bs=32 count=1 2>/dev/null | base64 | tr -d '\r\n')
  else
    printf 'Error: neither openssl nor /dev/urandom with base64 is available to generate OPENRUM_MASTER_KEY.\n' >&2
    exit 1
  fi
  if [ "${#val}" -ne 44 ]; then
    printf 'Error: failed to generate 32-byte base64 master key.\n' >&2
    exit 1
  fi
  printf '%s' "$val"
}

DOMAIN=""
PROXY=""
PROXY_SET=0
IMAGE=""
OUTPUT="$SCRIPT_DIR/.env.production"
HTTP_PORT=""
TRUSTED_PROXIES=""
fail() {
  printf 'Error: %s\n' "$1" >&2
  exit 1
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --domain)
      [ "$#" -ge 2 ] || { printf 'Error: --domain requires a value.\n' >&2; exit 2; }
      DOMAIN="$2"
      shift 2
      ;;
    --domain=*)
      DOMAIN="${1#*=}"
      shift
      ;;
    --proxy)
      [ "$#" -ge 2 ] || { printf 'Error: --proxy requires a value.\n' >&2; exit 2; }
      PROXY="$2"
      PROXY_SET=1
      shift 2
      ;;
    --proxy=*)
      PROXY="${1#*=}"
      PROXY_SET=1
      shift
      ;;
    --image)
      [ "$#" -ge 2 ] || { printf 'Error: --image requires a value.\n' >&2; exit 2; }
      IMAGE="$2"
      shift 2
      ;;
    --image=*)
      IMAGE="${1#*=}"
      shift
      ;;
    --output)
      [ "$#" -ge 2 ] || { printf 'Error: --output requires a value.\n' >&2; exit 2; }
      OUTPUT="$2"
      shift 2
      ;;
    --output=*)
      OUTPUT="${1#*=}"
      shift
      ;;
    --http-port)
      [ "$#" -ge 2 ] || { printf 'Error: --http-port requires a value.\n' >&2; exit 2; }
      HTTP_PORT="$2"
      shift 2
      ;;
    --http-port=*)
      HTTP_PORT="${1#*=}"
      shift
      ;;
    --trusted-proxies)
      [ "$#" -ge 2 ] || { printf 'Error: --trusted-proxies requires a value.\n' >&2; exit 2; }
      TRUSTED_PROXIES="$2"
      shift 2
      ;;
    --trusted-proxies=*)
      TRUSTED_PROXIES="${1#*=}"
      shift
      ;;
    --force)
      fail "--force is no longer supported. Preserve the original .env.production and master key."
      ;;
    -h | --help)
      usage
      exit 0
      ;;
    *)
      printf 'Error: unknown option: %s\n' "$1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

if [ -z "$DOMAIN" ]; then
  if [ -t 0 ]; then
    printf 'Public domain for OpenRUM (e.g. rum.example.com): '
    IFS= read -r DOMAIN || true
    if [ "$PROXY_SET" -eq 0 ]; then
      printf 'Reverse proxy mode:\n'
      printf '  1) Bundled Caddy with automatic HTTPS on ports 80/443 [default]\n'
      printf '  2) External reverse proxy (publish openrum on 127.0.0.1:8080)\n'
      printf 'Select [1/2]: '
      IFS= read -r proxy_choice || true
      case "$proxy_choice" in
        2 | external) PROXY="external" ;;
        '' | 1 | caddy) PROXY="caddy" ;;
        *)
          printf 'Error: invalid proxy selection %s (expected 1 or 2).\n' "$proxy_choice" >&2
          exit 2
          ;;
      esac
    fi
  else
    printf 'Error: --domain is required in non-interactive mode.\n' >&2
    usage >&2
    exit 2
  fi
fi

if [ -z "$PROXY" ]; then
  PROXY="caddy"
fi

if [ "$PROXY" != "caddy" ] && [ "$PROXY" != "external" ]; then
  printf 'Error: --proxy must be "caddy" or "external" (got %s).\n' "$PROXY" >&2
  exit 2
fi

if ! validate_domain "$DOMAIN"; then
  printf 'Error: invalid domain %s. Pass a plain hostname without http(s):// or path (e.g. rum.example.com).\n' "$DOMAIN" >&2
  exit 2
fi

if [ -z "$IMAGE" ]; then
  IMAGE=$(default_image)
fi
if ! is_safe_env_value "$IMAGE"; then
  printf 'Error: invalid --image value: %s\n' "$IMAGE" >&2
  exit 2
fi

if [ -n "$HTTP_PORT" ]; then
  case "$HTTP_PORT" in
    *[!0-9]*)
      printf 'Error: --http-port must be an integer between 1 and 65535.\n' >&2
      exit 2
      ;;
  esac
  if [ "$HTTP_PORT" -lt 1 ] || [ "$HTTP_PORT" -gt 65535 ]; then
    printf 'Error: --http-port must be an integer between 1 and 65535.\n' >&2
    exit 2
  fi
fi

if [ -n "$TRUSTED_PROXIES" ] && ! is_safe_env_value "$TRUSTED_PROXIES"; then
  printf 'Error: invalid --trusted-proxies value: %s\n' "$TRUSTED_PROXIES" >&2
  exit 2
fi

OUTPUT_DIR=$(dirname -- "$OUTPUT")
for file in "$OUTPUT" "$OUTPUT_DIR/.env.production" "$SCRIPT_DIR/.env.production" "$SCRIPT_DIR/.upgrade"; do
  if [ -e "$file" ] || [ -L "$file" ]; then
    fail "$file already exists. For upgrades or restores use the original env file, never init.sh."
  fi
done

# Shell overrides take precedence over --env-file. Do not generate credentials
# that differ from those used by the first start.
if [ -n "${POSTGRES_PASSWORD+x}${CLICKHOUSE_PASSWORD+x}${OPENRUM_MASTER_KEY+x}${OPENRUM_INSTALL_ID+x}" ]; then
  fail "Existing credentials or installation ID in environment. Use the original env file or a clean shell."
fi
[ -n "${OPENRUM_CLICKHOUSE_CONFIG-unset}" ] || fail "Unset an empty OPENRUM_CLICKHOUSE_CONFIG before running init.sh."
topology=${CLICKHOUSE_TOPOLOGY:-auto}
xml=${OPENRUM_CLICKHOUSE_CONFIG:-openrum-standalone.xml}
if [ "$topology" = replicated ] && [ -z "${OPENRUM_CLICKHOUSE_CONFIG:-}" ]; then
  xml=openrum-cluster.xml
fi
case "$xml:$topology" in
  openrum-standalone.xml:auto | openrum-standalone.xml:standalone | openrum-cluster.xml:auto | openrum-cluster.xml:replicated) ;;
  *) fail "Incompatible single-host OPENRUM_CLICKHOUSE_CONFIG and CLICKHOUSE_TOPOLOGY." ;;
esac
[ -r "$SCRIPT_DIR/clickhouse/config.d/$xml" ] || fail "Missing ClickHouse configuration $xml."

if [ ! -d "$OUTPUT_DIR" ]; then
  mkdir -p "$OUTPUT_DIR"
fi

INSTALL_ID=$(generate_hex_24)
POSTGRES_PASSWORD=$(generate_hex_24)
CLICKHOUSE_PASSWORD=$(generate_hex_24)
OPENRUM_MASTER_KEY=$(generate_base64_32)

umask 077
TMP_FILE=$(mktemp "${OUTPUT}.tmp.XXXXXXXX")
trap 'rm -f "$TMP_FILE"' EXIT
trap 'exit 1' INT TERM HUP

{
  printf '# Generated by OpenRUM init.sh. Keep this file chmod 600 and out of Git.\n'
  printf '# Back it up offline in encrypted form: POSTGRES_PASSWORD, CLICKHOUSE_PASSWORD,\n'
  printf '# and OPENRUM_MASTER_KEY are not stored in PostgreSQL.\n\n'
  if [ -n "${COMPOSE_PROJECT_NAME:-}" ]; then
    case "$COMPOSE_PROJECT_NAME" in
      [-_]* | *[!a-z0-9_-]*) fail "Invalid COMPOSE_PROJECT_NAME." ;;
    esac
    printf 'COMPOSE_PROJECT_NAME=%s\n' "$COMPOSE_PROJECT_NAME"
  fi
  printf 'OPENRUM_INSTALL_ID=%s\n' "$INSTALL_ID"
  printf 'OPENRUM_CLICKHOUSE_CONFIG=%s\n' "$xml"
  printf 'CLICKHOUSE_TOPOLOGY=%s\n' "$topology"
  printf 'OPENRUM_DOMAIN=%s\n' "$DOMAIN"
  printf 'OPENRUM_PROXY=%s\n' "$PROXY"
  printf 'OPENRUM_IMAGE=%s\n' "$IMAGE"
  printf 'POSTGRES_PASSWORD=%s\n' "$POSTGRES_PASSWORD"
  printf 'CLICKHOUSE_PASSWORD=%s\n' "$CLICKHOUSE_PASSWORD"
  printf 'OPENRUM_MASTER_KEY=%s\n' "$OPENRUM_MASTER_KEY"
  if [ -n "$HTTP_PORT" ]; then
    printf 'OPENRUM_HTTP_PORT=%s\n' "$HTTP_PORT"
  fi
  if [ -n "$TRUSTED_PROXIES" ]; then
    printf 'INGEST_TRUSTED_PROXIES=%s\n' "$TRUSTED_PROXIES"
  fi
} > "$TMP_FILE"

# Inspect the same rendered project and engine volume names as the printed
# startup command. Never log the rendered configuration (it contains secrets).
set -- docker compose --env-file "$TMP_FILE" -f "$SCRIPT_DIR/production.compose.yml"
if [ "$PROXY" = external ]; then
  set -- "$@" -f "$SCRIPT_DIR/production.external-proxy.yml"
fi
# Include the bundled edge volumes even in external proxy mode.
config=$("$@" --profile '*' config) || fail "Cannot resolve the target Docker Compose configuration."
project=$(printf '%s\n' "$config" | sed -n 's/^name: //p')
[ "$project" = "${COMPOSE_PROJECT_NAME:-openrum-production}" ] || fail "Unexpected Compose project. Check COMPOSE_PROJECT_NAME."
volume_names=$(printf '%s\n' "$config" | awk '
  /^[^ ]/ { volumes = ($0 == "volumes:") }
  volumes && /^  [^ ]/ { key = $1; sub(/:$/, "", key) }
  volumes && /^    name: / { name = $2; gsub(/^"|"$/, "", name); print key, name }
')
containers=$(docker ps -aq --filter "label=com.docker.compose.project=$project") || fail "Cannot inspect Docker containers."
owned=$(docker volume ls -q --filter "label=com.docker.compose.project=$project") || fail "Cannot inspect project volumes."
existing=$(docker volume ls -q) || fail "Cannot list Docker volumes."
conflict="Project $project already has containers or volumes. Recover the original .env.production and master key."
[ -z "$containers$owned" ] || fail "$conflict"
for key in postgres-data clickhouse-data clickhouse-logs kafka-data redis-data caddy-data caddy-config; do
  name=$(printf '%s\n' "$volume_names" | awk -v key="$key" '$1 == key {print $2}')
  case "$name" in
    '' | *[!a-zA-Z0-9_.-]*) fail "Cannot resolve Compose volume $key." ;;
  esac
  match=$(printf '%s\n' "$existing" | awk -v name="$name" '$0 == name {print name}')
  [ -z "$match" ] || fail "$conflict"
done

# A concurrent init must never replace the first writer's credentials.
chmod 600 "$TMP_FILE"
ln "$TMP_FILE" "$OUTPUT" || fail "Cannot create $OUTPUT exclusively."
printf 'Docker Compose configuration verified. Wrote %s (chmod 600).\n' "$OUTPUT"

DISPLAY_OUTPUT="$OUTPUT"
if [ "$OUTPUT" = "$SCRIPT_DIR/.env.production" ]; then
  DISPLAY_OUTPUT=".env.production"
fi

printf '\nNext steps:\n'
if [ "$PROXY" = "external" ]; then
  PORT_DISPLAY="${HTTP_PORT:-8080}"
  printf '  1. Start OpenRUM behind your external reverse proxy:\n'
  printf '     docker compose --env-file %s -f production.compose.yml -f production.external-proxy.yml up -d\n' "$DISPLAY_OUTPUT"
  printf '  2. Point your external Nginx/Caddy/LB for https://%s to http://127.0.0.1:%s\n' "$DOMAIN" "$PORT_DISPLAY"
  printf '     (forward Host, X-Forwarded-Proto, X-Forwarded-For, and allow 16 MiB bodies on /api/).\n'
else
  printf '  1. Ensure DNS for %s points to this host and TCP 80/443 (and UDP 443) are open.\n' "$DOMAIN"
  printf '  2. Start OpenRUM:\n'
  printf '     docker compose --env-file %s -f production.compose.yml up -d\n' "$DISPLAY_OUTPUT"
fi
printf '  3. Open https://%s. The setup or login page confirms installation.\n' "$DOMAIN"
printf 'First use: restrict access until you have created the first administrator.\n'
printf '\nSecurity reminder:\n'
printf '  Back up %s offline in encrypted form now. OPENRUM_MASTER_KEY is never written to\n' "$DISPLAY_OUTPUT"
printf '  PostgreSQL; losing it makes Console-managed SMTP, object-storage, alert, and OAuth/LDAP secrets unreadable.\n'
