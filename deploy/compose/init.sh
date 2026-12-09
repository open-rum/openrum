#!/bin/sh
set -eu

# Zero-dependency POSIX initializer for single-host OpenRUM Docker deployments.
# Generates .env.production with local CSPRNG secrets (chmod 600) and validates
# the Compose configuration when Docker Compose is available.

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
  --force                    Overwrite an existing output file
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
FORCE=0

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
      FORCE=1
      shift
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

if [ -e "$OUTPUT" ] && [ "$FORCE" -ne 1 ]; then
  printf 'Error: %s already exists. Pass --force to overwrite it.\n' "$OUTPUT" >&2
  exit 1
fi

OUTPUT_DIR=$(dirname -- "$OUTPUT")
if [ ! -d "$OUTPUT_DIR" ]; then
  mkdir -p "$OUTPUT_DIR"
fi

POSTGRES_PASSWORD=$(generate_hex_24)
CLICKHOUSE_PASSWORD=$(generate_hex_24)
OPENRUM_MASTER_KEY=$(generate_base64_32)

umask 077
TMP_FILE="${OUTPUT}.tmp.$$"
trap 'rm -f "$TMP_FILE"' EXIT INT TERM

{
  printf '# Generated by OpenRUM init.sh. Keep this file chmod 600 and out of Git.\n'
  printf '# Back it up offline in encrypted form: POSTGRES_PASSWORD, CLICKHOUSE_PASSWORD,\n'
  printf '# and OPENRUM_MASTER_KEY are not stored in PostgreSQL.\n\n'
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

chmod 600 "$TMP_FILE"
mv -f "$TMP_FILE" "$OUTPUT"
chmod 600 "$OUTPUT"
trap - EXIT INT TERM

printf 'Wrote %s (chmod 600).\n' "$OUTPUT"

COMPOSE_VALIDATED=0
if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
  if [ -f "$SCRIPT_DIR/production.compose.yml" ]; then
    if [ "$PROXY" = "external" ] && [ -f "$SCRIPT_DIR/production.external-proxy.yml" ]; then
      docker compose --env-file "$OUTPUT" \
        -f "$SCRIPT_DIR/production.compose.yml" \
        -f "$SCRIPT_DIR/production.external-proxy.yml" \
        config --quiet
      COMPOSE_VALIDATED=1
    elif [ "$PROXY" = "caddy" ]; then
      docker compose --env-file "$OUTPUT" \
        -f "$SCRIPT_DIR/production.compose.yml" \
        config --quiet
      COMPOSE_VALIDATED=1
    fi
  fi
fi

if [ "$COMPOSE_VALIDATED" -eq 1 ]; then
  printf 'Docker Compose configuration verified.\n'
fi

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
  printf '  3. Open https://%s/setup to create the first administrator and configure optional SMTP or object storage.\n' "$DOMAIN"
else
  printf '  1. Ensure DNS for %s points to this host and TCP 80/443 (and UDP 443) are open.\n' "$DOMAIN"
  printf '  2. Start OpenRUM:\n'
  printf '     docker compose --env-file %s -f production.compose.yml up -d\n' "$DISPLAY_OUTPUT"
  printf '  3. Open https://%s/setup to create the first administrator and configure optional SMTP or object storage.\n' "$DOMAIN"
fi
printf '\nSecurity reminder:\n'
printf '  Back up %s offline in encrypted form now. OPENRUM_MASTER_KEY is never written to\n' "$DISPLAY_OUTPUT"
printf '  PostgreSQL; losing it makes Console-managed SMTP, object-storage, alert, and OAuth/LDAP secrets unreadable.\n'
