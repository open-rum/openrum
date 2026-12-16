#!/bin/sh
# Fresh single-host install with an HTTPS endpoint. See https://openrum.dev/docs/self-hosting/docker-production/
# Parse the entire block before running anything when piped into sh.
{
set -eu
umask 077
export LC_ALL=C
unset CDPATH

fail() {
  printf 'Error: %s\n' "$*" >&2
  exit 1
}

# This is a tested artifact pin, independent of the site's release label.
# versions.json advances BEFORE publication. Update this pair only AFTER testing
# a published Compose bundle, including GitHub pre-releases.
verified_version=0.4.3
verified_sha=fa695b38907fe15d958acdc7c2c8cd9dc643176322317611100afeabdc4937b9
version=$verified_version
domain=
mode=
trusted=
start=yes
dir=
while [ "$#" -gt 0 ]; do
  case "$1" in
    -h|--help)
      echo "Usage: sh install.sh [--mode caddy|external|local] [--domain rum.example.com] [--trusted-proxies IPs] [--install-dir DIR] [--version X.Y.Z] [--no-start]"
      echo "--no-start prepares the directory and prints the startup command without starting containers."
      echo "New deployments only. Defaults to ./openrum-compose-VERSION and verified release v$verified_version."
      exit 0 ;;
    --no-start) start=no; shift ;;
    --mode|--trusted-proxies|--domain|--install-dir|--version)
      [ -n "${2:-}" ] || fail "$1 requires a value."
      case "$1" in
        --mode) mode=$2 ;;
        --trusted-proxies) trusted=$2 ;;
        --domain) domain=$2 ;;
        --install-dir) dir=$2 ;;
        --version) version=${2#v} ;;
      esac
      shift 2 ;;
    *) fail "Unknown option $1. See --help." ;;
  esac
done

if [ -z "$mode$domain" ]; then
  printf 'HTTPS endpoint: 1) Bundled Caddy  2) Existing proxy  3) Local HTTPS (mkcert + Caddy)\nSelect [1]: ' >&2
  IFS= read -r choice </dev/tty || fail "Use an interactive terminal or pass --mode."
  case "$choice" in
    1|'') mode=caddy ;;
    2) mode=external ;;
    3) mode=local ;;
    *) fail "Choose 1, 2 or 3." ;;
  esac
fi
mode=${mode:-caddy}
case "$mode" in
  caddy) proxy=caddy ;;
  external) proxy=external ;;
  local)
    [ -z "$domain" ] || fail "Local HTTPS uses rum.localhost."
    domain=rum.localhost
    proxy=external ;;
  *) fail "Unknown mode." ;;
esac
if [ -z "$domain" ]; then
  printf 'Domain (e.g. rum.example.com): ' >&2
  IFS= read -r domain </dev/tty || fail "Use an interactive terminal or pass --domain."
  if [ "$mode" = external ] && [ -z "$trusted" ]; then
    printf 'Trusted proxy IPs/CIDRs, comma-separated (Enter to trust none): ' >&2
    IFS= read -r trusted </dev/tty || fail "Cannot read proxy addresses."
  fi
fi
if [ -n "$trusted" ]; then
  [ "$mode" = external ] || fail "Trusted proxies require external mode."
  case "$trusted" in *[!0-9a-fA-F:.,/]*) fail "Expected comma-separated IPs or CIDRs." ;; esac
fi
case "$domain" in *[!a-zA-Z0-9.-]*) fail "Expected a DNS hostname." ;; esac

awk -v host="$domain" 'BEGIN {
  n = split(host, labels, ".")
  if (n < 2 || length(host) > 253 || labels[n] !~ /[a-zA-Z]/) exit 1
  for (i = 1; i <= n; i++)
    if (length(labels[i]) > 63 || labels[i] !~ /^[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?$/) exit 1
}' || fail "Pass --domain with your DNS hostname only, e.g. rum.example.com."

# Older bundles lack the standalone default and existing-volume checks.
case "$version" in ''|*[!0-9.]*) fail "Expected a published version X.Y.Z." ;; esac
printf '%s\n' "$version" | awk -F. '
  NF != 3 { exit 1 }
  { for (i=1; i<=3; i++) if ($i !~ /^(0|[1-9][0-9]*)$/) exit 1 }
  $1 == 0 && ($2 < 4 || ($2 == 4 && $3 < 2)) { exit 1 }
' || fail "Expected a published version X.Y.Z with fresh-install checks (0.4.2 or newer)."

bundle=openrum-compose-$version
dir=${dir:-$bundle}
while [ "$dir" != / ] && [ "${dir%/}" != "$dir" ]; do dir=${dir%/}; done
case "$dir" in /*) ;; *) dir=$PWD/$dir ;; esac
[ ! -e "$dir" ] && [ ! -L "$dir" ] ||
  fail "$dir exists. For an existing deployment keep the original .env.production and use the upgrade or restore guide."

# Shell variables take precedence over --env-file. Do not let a stale shell
# change the published image, domain, or topology without persisting it.
[ -z "${INGEST_TRUSTED_PROXIES+x}${OPENRUM_HTTP_PORT+x}${OPENRUM_IMAGE+x}${OPENRUM_DOMAIN+x}${OPENRUM_PROXY+x}${OPENRUM_PULL_POLICY+x}${OPENRUM_CLICKHOUSE_CONFIG+x}${CLICKHOUSE_TOPOLOGY+x}${OPENRUM_AUTO_MIGRATE+x}" ] ||
  fail "Unset image, domain, proxy, migration and ClickHouse overrides. Unset HTTP port and trusted proxy overrides too."
for tool in curl tar docker mktemp; do
  command -v "$tool" >/dev/null || fail "Missing $tool."
done
if command -v sha256sum >/dev/null; then
  checksum() { sha256sum "$1"; }
elif command -v shasum >/dev/null; then
  checksum() { shasum -a 256 "$1"; }
else
  fail "Install sha256sum or shasum."
fi
docker info >/dev/null || fail "Check Docker daemon access for this user."
docker compose up --help | grep -q -- '--wait-timeout' ||
  fail "Use a current Docker Compose plugin with up --wait --wait-timeout."

printf 'Installing OpenRUM v%s in %s. Restrict access until the first administrator is created.\n' "$version" "$dir"
tmp=$(mktemp -d "$dir.tmp.XXXXXXXX") || fail "Choose a writable parent directory with --install-dir."
trap 'rm -rf "$tmp"' EXIT
trap 'exit 1' INT TERM HUP
base=https://github.com/open-rum/openrum/releases/download/v$version
download() {
  curl -q -fsSL --proto '=https' --connect-timeout 15 --max-time 180 -o "$tmp/$1" "$base/$1" ||
    fail "Cannot download $1 for v$version. Check GitHub connectivity and published release assets."
}
archive=$bundle.tar.gz
download SHA256SUMS
download "$archive"
expected=$(awk -v file="$archive" '
  $2 == file {
    if (NF != 2 || length($1) != 64 || $1 ~ /[^0-9a-f]/) exit 1
    count++; print $1
  }
  END { if (count != 1) exit 1 }
' "$tmp/SHA256SUMS") || fail "Expected exactly one valid SHA256SUMS entry for $archive."
actual=$(checksum "$tmp/$archive") || fail "Cannot calculate SHA-256 for $archive."
[ "${actual%% *}" = "$expected" ] || fail "SHA-256 mismatch for $archive. Aborting before extraction."
[ "$version" != "$verified_version" ] || [ "$expected" = "$verified_sha" ] ||
  fail "Release checksum differs from the tested artifact. Aborting before extraction."

# The bind-mounted ClickHouse XML must remain readable by the container user.
(umask 022; tar -xzf "$tmp/$archive" -C "$tmp" "$bundle") || fail "Cannot unpack $archive."
cd "$tmp/$bundle"
grep -Fxq "VERSION=$version" UPGRADE && grep -Fxq "IMAGE=ghcr.io/open-rum/openrum:$version" UPGRADE ||
  fail "Unexpected release manifest."
sh ./init.sh --domain "$domain" --proxy "$proxy" --trusted-proxies "$trusted" --image "ghcr.io/open-rum/openrum:$version" >/dev/null ||
  fail "Initialization stopped before startup. Resolve the error above. Never regenerate credentials for existing data."

# Reserve the path exclusively even if another installer ran during download.
mkdir "$dir" || fail "Cannot create $dir exclusively. No services started."
mv .env.production .env.production.example ./* "$dir/"
cd "$dir"
printf 'Back up %s/.env.production offline in encrypted form. Keep the master key and Docker volumes.\n' "$dir"
set -- docker compose --env-file .env.production -f production.compose.yml
if [ "$proxy" = external ]; then
  set -- "$@" -f production.external-proxy.yml
  printf 'OpenRUM uses http://127.0.0.1:8080. Configure your HTTPS proxy for %s.\n' "$domain"
fi
if [ "$start" = no ]; then
  printf 'Prepared %s for %s. No containers started. After reviewing .env.production, run in that directory:\n  %s up -d --wait --wait-timeout 300\n' "$dir" "https://$domain" "$*"
  exit 0
fi
if ! "$@" up -d --wait --wait-timeout 300; then
  cat >&2 <<EOF
Startup failed or timed out. Services may still be running. Keep access restricted.
Keep $dir and its .env.production. Do not rerun installation.
In that directory inspect status and logs, then retry after correcting the problem:
  $* ps -a
  $* logs --tail=100
  $* up -d --wait --wait-timeout 300
EOF
  exit 1
fi

if [ "$mode" = local ]; then
  echo "Finish local TLS with mkcert and Caddy: https://openrum.dev/docs/self-hosting/docker-production/#local-https"
fi
cat <<EOF
Compose services are ready. Verify trusted HTTPS and the setup page at https://$domain/
Keep access restricted and create the first administrator at https://$domain/setup
If you see sign-in instead, verify instance ownership before continuing.
EOF
}
