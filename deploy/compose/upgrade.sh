#!/usr/bin/env bash
# Upgrades a single-host OpenRUM Docker Compose deployment in place.
#
# From the deployment directory (the one holding .env.production):
#   ./upgrade.sh --to 0.3.3
#   ./upgrade.sh --bundle /path/to/openrum-compose-0.3.3.tar.gz
# From an unpacked bundle, for a deployment that has no upgrade.sh yet:
#   ./openrum-compose-0.3.3/upgrade.sh --install-dir /opt/openrum
#
# An installed copy only downloads and verifies the target bundle, then hands
# over to the target release's own upgrade.sh, which owns every check and step.
set +x # Never trace environment values, including under bash -x.
set -euo pipefail

self_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# resolve_compose reads the deployment directory from script_dir.
script_dir=$self_dir

kafka_data_dir=/var/lib/kafka/data
consumer_group=openrum-consumer-v1
event_topic=rum-events-v1
release_base=${OPENRUM_RELEASE_BASE_URL:-https://github.com/open-rum/openrum/releases/download}
docs_url=https://openrum.dev/docs/self-hosting/docker-operations/#upgrades
poll_seconds=${OPENRUM_UPGRADE_POLL_SECONDS:-5}
semver_pattern='^[0-9]+\.[0-9]+\.[0-9]+$'

to=""
bundle_arg=""
install_arg=""
expect_version=""
backup_arg=""
backup_mode=control-plane
check_only=false
assume_yes=false
rollback=false
ingress_paused=false
overwrite_modified=false
wait_timeout=900
max_lag=100000
drain_timeout=120
proxy_arg=""
project_arg=""
files=()
passthrough=()

usage() {
  cat <<'EOF'
Usage:
  ./upgrade.sh --to VERSION [options]          Download, verify and apply a release
  ./upgrade.sh --bundle FILE.tar.gz [options]  Apply a downloaded release bundle
  NEW_BUNDLE/upgrade.sh --install-dir DIR [options]
                                               Apply an unpacked bundle to DIR
  ./upgrade.sh --rollback                      Restore the files from before the last upgrade

Options:
  --check                 Preflight only (writes .upgrade/, no image pull or restart)
  --yes                   Do not ask for confirmation
  --backup-mode MODE      control-plane (default): online pg_dump of PostgreSQL only
                          full: stop the stack and archive the designated Compose volumes
  --backup-dir DIR        Absolute path for the pre-upgrade backup (must not exist)
  --wait-timeout SECONDS  Time allowed for containers to become healthy (default 900)
  --max-kafka-lag N       Consumer lag that needs a confirmation (default 100000)
  --drain-timeout SECONDS Time to wait for the lag to drain (default 120)
  --ingress-paused        Confirm that incoming writes are paused (needed when Kafka
                          stores its log outside the data volume)
  --overwrite-modified    Replace bundle files that were edited locally
  --compose-file FILE     Compose files of the running stack, in order (repeatable)
  --proxy caddy|external  Proxy mode when the running stack cannot be inspected
  --project NAME          Compose project for the --rollback commands, when it cannot
                          be detected
  -h, --help              Show this help
EOF
}

usage_error() {
  usage >&2
  exit 2
}

die() {
  echo "Error: $*" >&2
  exit 1
}

warn() {
  echo "Warning: $*" >&2
  log_line "WARNING $*"
}

log_file=""
log_line() {
  if [[ -n $log_file ]]; then printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >>"$log_file"; fi
}

step() {
  echo "==> $*" >&2
  log_line "$*"
}

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  else
    shasum -a 256 "$1" | awk '{print $1}'
  fi
}

normalize_version() {
  local version=${1#v}
  [[ $version =~ $semver_pattern ]] || return 1
  printf '%s\n' "$version"
}

version_key() {
  local major minor patch
  IFS=. read -r major minor patch <<<"$1"
  printf '%06d%06d%06d\n' "$((10#$major))" "$((10#$minor))" "$((10#$patch))"
}

version_lt() {
  [[ $(version_key "$1") < $(version_key "$2") ]]
}

manifest_value() {
  sed -n "s/^$2=//p" "$1" | tr -d '\r'
}

manifest_files() {
  sed -n 's/^FILE=[0-9a-f]\{64\}  //p' "$1"
}

manifest_hash() {
  awk -v rel="$2" 'index($0, "FILE=") == 1 && substr($0, 72) == rel { print substr($0, 6, 64) }' "$1"
}

confirm() {
  local answer
  if [[ $assume_yes == true ]]; then return 0; fi
  [[ -t 0 ]] || die "Confirmation needed. Re-run in a terminal or pass --yes."
  read -r -p "$1 [y/N] " answer
  [[ $answer == y || $answer == Y || $answer == yes ]]
}

abs_path() {
  local path=$1
  [[ $path == /* ]] || path="$PWD/$path"
  if [[ -d $path ]]; then
    (cd "$path" && pwd -P)
  else
    printf '%s/%s\n' "$(cd "$(dirname "$path")" && pwd -P)" "${path##*/}"
  fi
}

while (($#)); do
  case "$1" in
    --to)
      [[ -n ${2:-} && $2 != -* ]] || usage_error
      to=$(normalize_version "$2") || die "--to expects a release version such as 0.3.3."
      shift 2
      ;;
    --bundle)
      [[ -n ${2:-} && $2 != -* ]] || usage_error
      bundle_arg=$2
      shift 2
      ;;
    --install-dir)
      [[ -n ${2:-} && $2 != -* ]] || usage_error
      install_arg=$2
      shift 2
      ;;
    --expect-version)
      [[ -n ${2:-} && $2 != -* ]] || usage_error
      expect_version=$(normalize_version "$2") || usage_error
      shift 2
      ;;
    --backup-mode)
      [[ ${2:-} == control-plane || ${2:-} == full ]] || die "--backup-mode expects control-plane or full."
      backup_mode=$2
      passthrough+=("$1" "$2")
      shift 2
      ;;
    --backup-dir)
      [[ ${2:-} == /* ]] || die "--backup-dir expects an absolute path."
      backup_arg=$2
      passthrough+=("$1" "$2")
      shift 2
      ;;
    --wait-timeout | --max-kafka-lag | --drain-timeout)
      [[ ${2:-} =~ ^[0-9]+$ ]] || die "$1 expects a whole number."
      case "$1" in
        --wait-timeout) wait_timeout=$2 ;;
        --max-kafka-lag) max_lag=$2 ;;
        --drain-timeout) drain_timeout=$2 ;;
      esac
      passthrough+=("$1" "$2")
      shift 2
      ;;
    --compose-file)
      [[ -n ${2:-} && $2 != -* ]] || usage_error
      files+=("$2")
      passthrough+=("$1" "$2")
      shift 2
      ;;
    --proxy)
      [[ ${2:-} == external || ${2:-} == caddy ]] || usage_error
      [[ -z $proxy_arg || $proxy_arg == "$2" ]] || usage_error
      proxy_arg=$2
      passthrough+=("$1" "$2")
      shift 2
      ;;
    --check | --yes | --ingress-paused | --overwrite-modified)
      case "$1" in
        --check) check_only=true ;;
        --yes) assume_yes=true ;;
        --ingress-paused) ingress_paused=true ;;
        --overwrite-modified) overwrite_modified=true ;;
      esac
      passthrough+=("$1")
      shift
      ;;
    --rollback)
      rollback=true
      shift
      ;;
    --project)
      [[ ${2:-} =~ ^[a-z0-9][a-z0-9_-]*$ ]] || die "--project expects a Compose project name."
      project_arg=$2
      shift 2
      ;;
    -h | --help)
      usage
      exit 0
      ;;
    *) usage_error ;;
  esac
done

# The release ships these scripts independently. Keep compose resolution identical
# in backup-production.sh, restore-production.sh and upgrade.sh.
resolve_compose() {
  local env_file="$script_dir/.env.production" mode="$proxy_arg" env_setting="" labels="" file
  local fallback_mode=$1 project
  shift
  compose=(docker compose --env-file "$env_file")
  if [[ -n ${COMPOSE_PROJECT_NAME:-} ]]; then compose+=(-p "$COMPOSE_PROJECT_NAME"); fi
  if [[ ${#files[@]} -eq 0 ]]; then
    if [[ -z $mode ]]; then
      [[ -r $env_file ]] || die "Cannot read $env_file."
      # Never evaluate shell code from the operator's env file.
      env_setting=$(grep '^OPENRUM_PROXY=' "$env_file" || [[ $? -eq 1 ]])
      env_setting=${env_setting%$'\r'}
      case "$env_setting" in
        OPENRUM_PROXY=caddy | OPENRUM_PROXY=external) mode=${env_setting#*=} ;;
        '') ;;
        *) die "Invalid or ambiguous OPENRUM_PROXY. Specify --proxy or --compose-file." ;;
      esac
    fi
    project=$("${compose[@]}" -f "$script_dir/production.compose.yml" config --environment | sed -n 's/^COMPOSE_PROJECT_NAME=//p')
    [[ -n $project ]] || die "Cannot determine the production Compose project."
    labels=$(docker ps --filter "label=com.docker.compose.project=$project" \
      --filter label=com.docker.compose.service=openrum \
      --format '{{.Label "com.docker.compose.project.config_files"}}' | sort -u)
    if [[ -n $labels ]]; then
      [[ $labels != *$'\n'* && $labels != ,* && $labels != *, && $labels != *,,* ]] ||
        die "Ambiguous Compose file labels. Specify --compose-file for each file."
      IFS=, read -r -a files <<<"$labels"
    elif [[ -z $proxy_arg && -n $fallback_mode ]] && [[ -z $mode || $mode == "$fallback_mode" ]]; then
      # A fresh restore target can replay the backup's mode and file order.
      mode=$fallback_mode
      for file in "$@"; do
        [[ -f $file ]] || die "Missing archived Compose file $file. Repeat --compose-file for the files on this host."
        files+=("$file")
      done
    fi
  fi
  if [[ ${#files[@]} -eq 0 ]]; then
    [[ -n $mode ]] || die "Cannot determine Compose files. Specify --proxy or repeat --compose-file."
    files=("$script_dir/production.compose.yml")
    if [[ $mode == external ]]; then files+=("$script_dir/production.external-proxy.yml"); fi
  fi
  for file in "${files[@]}"; do
    [[ $file != *$'\n'* ]] || die "Unsupported newline in Compose filename."
    [[ $file == /* ]] || file="$PWD/$file"
    compose+=(-f "$file")
  done
  services=$("${compose[@]}" config --services)
  proxy_mode=external
  if grep -Fxq edge <<<"$services"; then proxy_mode=caddy; fi
  [[ -z $mode || $mode == "$proxy_mode" ]] ||
    die "Compose services select $proxy_mode but the proxy setting is $mode. Specify matching --compose-file or --proxy options."
}

# ---------------------------------------------------------------------------
# Locking and the per-version work directory
# ---------------------------------------------------------------------------

acquire_lock() {
  local lock="$upgrade_root/lock" owner=""
  if mkdir "$lock" 2>/dev/null; then
    echo $$ >"$lock/pid"
    return
  fi
  owner=$(cat "$lock/pid" 2>/dev/null || true)
  [[ $owner != "$$" ]] || return 0
  if [[ -n $owner ]] && kill -0 "$owner" 2>/dev/null; then
    die "Another upgrade (PID $owner) is running in $install_dir."
  fi
  warn "Removing a stale upgrade lock left by PID ${owner:-unknown}."
  rm -rf -- "$lock"
  mkdir "$lock"
  echo $$ >"$lock/pid"
}

release_lock() {
  local lock="$upgrade_root/lock"
  if [[ -n ${upgrade_root:-} && $(cat "$lock/pid" 2>/dev/null || true) == "$$" ]]; then rm -rf -- "$lock"; fi
}

# Sets install_dir, env_file and upgrade_root. Pass "existing" to leave the
# deployment directory untouched when .upgrade is missing.
prepare_install_dir() {
  install_dir=$(abs_path "$1")
  [[ -d $install_dir ]] || die "Deployment directory $install_dir does not exist."
  env_file="$install_dir/.env.production"
  [[ -f $env_file && -r $env_file ]] ||
    die "No readable .env.production in $install_dir. Run upgrade.sh from the deployment directory or pass --install-dir."
  # Shell exports override --env-file, even on a legacy installation where an
  # absent XML setting must keep the bundled cluster configuration.
  local key
  for key in OPENRUM_CLICKHOUSE_CONFIG CLICKHOUSE_TOPOLOGY OPENRUM_INSTALL_ID OPENRUM_MASTER_KEY POSTGRES_PASSWORD CLICKHOUSE_PASSWORD; do
    if [[ -n ${!key+x} && "$(grep "^$key=" "$env_file" || true)" != "$key=${!key}" ]]; then
      die "Conflicting $key in the shell. Unset it and use the original .env.production."
    fi
  done
  upgrade_root="$install_dir/.upgrade"
  if [[ ${2:-} == existing ]]; then
    [[ -d $upgrade_root ]] || die "No upgrade to roll back in $install_dir."
    return
  fi
  (umask 077 && mkdir -p "$upgrade_root")
  chmod 700 "$upgrade_root"
}

# ---------------------------------------------------------------------------
# Fetch mode: download and verify a bundle, then run its upgrade.sh
# ---------------------------------------------------------------------------

download() {
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL --retry 3 -o "$2" "$1"
  elif command -v wget >/dev/null 2>&1; then
    wget -q -O "$2" "$1"
  else
    die "Install curl or wget, or download the bundle and pass --bundle."
  fi
}

verify_checksum() {
  local name expected
  name=${1##*/}
  expected=$(awk -v name="$name" '$2 == name || $2 == "*" name || $2 == "./" name { print $1 }' "$2")
  [[ $expected =~ ^[0-9a-f]{64}$ ]] || die "SHA256SUMS has no single entry for $name."
  [[ $(sha256_of "$1") == "$expected" ]] || die "Checksum mismatch for $name. Download it again."
}

fetch_and_handover() {
  local fetch_dir tarball name top version
  fetch_dir=$(mktemp -d "$upgrade_root/fetch.XXXXXX")
  trap 'rm -rf -- "$fetch_dir"; release_lock' EXIT
  if [[ -n $bundle_arg ]]; then
    tarball=$(abs_path "$bundle_arg")
    [[ -f $tarball ]] || die "Bundle $bundle_arg does not exist."
    if [[ -f $(dirname "$tarball")/SHA256SUMS ]]; then
      verify_checksum "$tarball" "$(dirname "$tarball")/SHA256SUMS"
    else
      warn "No SHA256SUMS next to ${tarball##*/}; its integrity was not verified."
    fi
  else
    name="openrum-compose-$to.tar.gz"
    step "Downloading OpenRUM $to"
    download "$release_base/v$to/$name" "$fetch_dir/$name" || die "Cannot download $release_base/v$to/$name."
    download "$release_base/v$to/SHA256SUMS" "$fetch_dir/SHA256SUMS" || die "Cannot download SHA256SUMS for $to."
    verify_checksum "$fetch_dir/$name" "$fetch_dir/SHA256SUMS"
    tarball="$fetch_dir/$name"
  fi
  tar -tzf "$tarball" >"$fetch_dir/listing" || die "${tarball##*/} is not a readable .tar.gz bundle."
  if grep -Eq '^/|(^|/)\.\.(/|$)' "$fetch_dir/listing"; then die "The bundle contains unsafe paths."; fi
  top=$(sed 's|^\./||; s|/.*||' "$fetch_dir/listing" | sort -u)
  [[ $top =~ ^openrum-compose-[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "Unexpected bundle layout in ${tarball##*/}."
  mkdir "$fetch_dir/unpacked"
  tar -xzf "$tarball" -C "$fetch_dir/unpacked"
  [[ -f $fetch_dir/unpacked/$top/upgrade.sh && -f $fetch_dir/unpacked/$top/UPGRADE ]] ||
    die "This bundle predates upgrade.sh. Follow the manual upgrade guide: $docs_url"
  version=$(manifest_value "$fetch_dir/unpacked/$top/UPGRADE" VERSION)
  version=$(normalize_version "$version") || die "The bundle UPGRADE manifest has no valid VERSION."
  [[ -z $to || $to == "$version" ]] || die "The bundle contains OpenRUM $version, not $to."
  (umask 077 && mkdir -p "$upgrade_root/$version")
  rm -rf -- "$upgrade_root/$version/bundle"
  mv "$fetch_dir/unpacked/$top" "$upgrade_root/$version/bundle"
  rm -rf -- "$fetch_dir"
  trap - EXIT
  # The lock belongs to this PID, which exec keeps.
  exec bash "$upgrade_root/$version/bundle/upgrade.sh" --install-dir "$install_dir" \
    --expect-version "$version" ${passthrough[@]+"${passthrough[@]}"}
}

# ---------------------------------------------------------------------------
# .env.production helpers. Values are read with grep, never sourced or logged.
# ---------------------------------------------------------------------------

env_value() {
  local line
  line=$(grep "^$1=" "$env_file" | tail -n 1 || true)
  line=${line#*=}
  line=${line%$'\r'}
  if [[ $line == \"*\" || $line == \'*\' ]]; then line=${line:1:${#line}-2}; fi
  printf '%s' "$line"
}

env_has_value() {
  [[ -n $(env_value "$1") ]]
}

# Rewrites only the OPENRUM_IMAGE line; comments, quoting and CRLF stay as they are.
write_env_with_image() {
  awk -v image="$3" -v sq="'" '
    index($0, "OPENRUM_IMAGE=") == 1 {
      cr = sub(/\r$/, "")
      quote = substr($0, 15, 1)
      if (quote != "\"" && quote != sq) quote = ""
      printf "OPENRUM_IMAGE=%s%s%s%s\n", quote, image, quote, (cr ? "\r" : "")
      next
    }
    { print }
  ' "$1" >"$2"
}

owner_of() {
  stat -c %u:%g "$1" 2>/dev/null || stat -f %u:%g "$1"
}

replace_env_image() {
  local tmp="$env_file.upgrade.$$"
  (umask 077 && write_env_with_image "$env_file" "$tmp" "$1")
  chmod 600 "$tmp"
  if [[ $(id -u) -eq 0 ]]; then chown "$(owner_of "$env_file")" "$tmp"; fi
  mv -f "$tmp" "$env_file"
}

# ---------------------------------------------------------------------------
# Running stack helpers
# ---------------------------------------------------------------------------

compose_project() {
  "${compose[@]}" config --environment | sed -n 's/^COMPOSE_PROJECT_NAME=//p'
}

openrum_container() {
  local name=$1
  shift
  docker ps "$@" --filter "label=com.docker.compose.project=$name" \
    --filter label=com.docker.compose.service=openrum --format '{{.ID}}'
}

running_version() {
  local body
  body=$("${compose[@]}" exec -T openrum wget -qO- http://127.0.0.1:8080/api/v1/system/version/current 2>/dev/null || true)
  sed -n 's/.*"currentVersion"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' <<<"$body"
}

# Prints the broker's log directory. Kafka reports an unset log.dirs as null and
# then writes to log.dir, so a null value never stands for a path.
kafka_log_dirs() {
  local described
  described=$("${compose[@]}" exec -T kafka /opt/kafka/bin/kafka-configs.sh --bootstrap-server kafka:19092 \
    --describe --entity-type brokers --all) || return 1
  awk '
    match($0, /^[[:space:]]*log\.dirs?=/) {
      key = substr($0, RSTART, RLENGTH); sub(/^[[:space:]]*/, "", key); sub(/=$/, "", key)
      value = substr($0, RSTART + RLENGTH); sub(/ sensitive=.*/, "", value)
      if (value != "" && value != "null") found[key] = value
    }
    END {
      if ("log.dirs" in found) print found["log.dirs"]
      else if ("log.dir" in found) print found["log.dir"]
    }
  ' <<<"$described"
}

# Prints "<total lag> <partitions with unknown offsets>" for the event topic, or
# nothing if the consumer group cannot be described. A partition without a committed
# offset counts its whole log (LOG-END-OFFSET), so an empty partition counts as zero.
# A partition whose LAG and LOG-END-OFFSET are both unknown is counted separately and
# always stops the upgrade.
kafka_lag() {
  local described
  described=$("${compose[@]}" exec -T kafka /opt/kafka/bin/kafka-consumer-groups.sh \
    --bootstrap-server kafka:19092 --describe --group "$consumer_group" 2>/dev/null) || return 0
  awk -v topic="$event_topic" '
    $2 != topic { next }
    { seen++ }
    $6 ~ /^[0-9]+$/ { lag += $6; next }
    $5 ~ /^[0-9]+$/ { lag += $5; next }
    { unknown++ }
    END { if (seen) print lag + 0, unknown + 0 }
  ' <<<"$described"
}

# Waits up to drain_timeout seconds for the lag to reach the limit. Prints the last
# reading and fails when it stays above the limit or cannot be read.
# A reading of "unknown" or "unknown-offsets" is final: waiting does not change it.
wait_for_lag() {
  local limit=$1 deadline reading lag unknown
  deadline=$(($(date +%s) + drain_timeout))
  while :; do
    reading=$(kafka_lag)
    if [[ -z $reading ]]; then
      echo unknown
      return 1
    fi
    read -r lag unknown <<<"$reading"
    if ((unknown > 0)); then
      echo unknown-offsets
      return 1
    fi
    if ((lag <= limit)); then
      echo "$lag"
      return 0
    fi
    if (($(date +%s) >= deadline)); then
      echo "$lag"
      return 1
    fi
    sleep "$poll_seconds"
  done
}

# ---------------------------------------------------------------------------
# Snapshot of the deployment files, restored on early failure or --rollback
# ---------------------------------------------------------------------------

take_snapshot() {
  local prev="$workdir/prev" rel
  [[ ! -f $prev/.complete ]] || return 0
  rm -rf -- "$prev"
  (umask 077 && mkdir -p "$prev")
  for rel in "${managed[@]}" UPGRADE; do
    if [[ -f $install_dir/$rel ]]; then
      mkdir -p "$prev/$(dirname "$rel")"
      cp -p "$install_dir/$rel" "$prev/$rel"
    fi
  done
  cp -p "$env_file" "$prev/.env.production"
  : >"$prev/.complete"
}

restore_snapshot() {
  local prev=$1 rel
  [[ -f $prev/.complete ]] || return 1
  while IFS= read -r -d '' rel; do
    rel=${rel#"$prev/"}
    [[ $rel != .complete ]] || continue
    mkdir -p "$install_dir/$(dirname "$rel")"
    cp -p "$prev/$rel" "$install_dir/$rel.restore.$$"
    mv -f "$install_dir/$rel.restore.$$" "$install_dir/$rel"
  done < <(find "$prev" -type f -print0)
  # A deployment without an UPGRADE manifest stays without one.
  if [[ ! -f $prev/UPGRADE ]]; then rm -f -- "$install_dir/UPGRADE"; fi
}

install_file() {
  local source="$bundle_dir/$1" target="$install_dir/$1"
  mkdir -p "$(dirname "$target")"
  cp "$source" "$target.upgrade.$$"
  if [[ -x $source ]]; then chmod 755 "$target.upgrade.$$"; else chmod 644 "$target.upgrade.$$"; fi
  mv -f "$target.upgrade.$$" "$target"
}

write_state() {
  local stage=$1 file
  {
    printf 'FROM=%s\nTO=%s\nSTAGE=%s\nBACKUP_MODE=%s\nBACKUP_DIR=%s\n' "$from" "$target" "$stage" "$backup_mode" "$backup_dir"
    printf 'PROJECT=%s\n' "$project"
    for file in "${files[@]}"; do printf 'COMPOSE_FILE=%s\n' "$file"; done
  } >"$workdir/STATE.tmp"
  mv -f "$workdir/STATE.tmp" "$workdir/STATE"
}

shell_quote() {
  local out="" arg
  for arg in "$@"; do out+="$(printf '%q' "$arg") "; done
  printf '%s\n' "${out% }"
}

# Writes SHA256SUMS in the sha256sum format for the named files of a directory.
write_sums() {
  local dir=$1 name
  shift
  for name in "$@"; do printf '%s  %s\n' "$(sha256_of "$dir/$name")" "$name"; done >"$dir/SHA256SUMS"
  chmod 600 "$dir/SHA256SUMS"
}

# Dumps the PostgreSQL control plane (users, projects, keys, settings, alert rules)
# while every service keeps running.
backup_control_plane() {
  local dump="$backup_dir/postgres.dump" file
  (umask 077 && mkdir "$backup_dir")
  created_backup=true
  # shellcheck disable=SC2016 # Expanded by the shell inside the postgres container.
  "${compose[@]}" exec -T postgres sh -c 'exec pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' >"$dump" ||
    die "pg_dump failed."
  chmod 600 "$dump"
  [[ -s $dump ]] || die "pg_dump wrote an empty archive."
  "${compose[@]}" exec -T postgres pg_restore --list <"$dump" >"$backup_dir/.contents" ||
    die "pg_restore cannot read the new archive."
  grep -q ' TABLE ' "$backup_dir/.contents" || die "The PostgreSQL archive contains no tables."
  rm -f -- "$backup_dir/.contents"
  {
    printf 'BACKUP_TIME=%s\nBACKUP_MODE=control-plane\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    printf 'VERSION=%s\nOPENRUM_IMAGE=%s\nOPENRUM_PROXY=%s\n' "$from" "$current_image" "$proxy_mode"
    for file in "${files[@]}"; do printf 'COMPOSE_FILE=%s\n' "$file"; done
  } >"$backup_dir/MANIFEST"
  chmod 600 "$backup_dir/MANIFEST"
  write_sums "$backup_dir" MANIFEST postgres.dump
}

# ---------------------------------------------------------------------------
# --rollback
# ---------------------------------------------------------------------------

run_rollback() {
  local state="" candidate version="" best="" from_version backup mode stage answer compose_files=() tools project
  for candidate in "$upgrade_root"/*/STATE; do
    [[ -f $candidate ]] || continue
    stage=$(manifest_value "$candidate" STAGE)
    [[ $stage == applying || $stage == applied || $stage == "done" ]] || continue
    version=$(manifest_value "$candidate" TO)
    if [[ -z $best ]] || version_lt "$best" "$version"; then
      best=$version
      state=$candidate
    fi
  done
  [[ -n $state ]] || die "No upgrade to roll back in $install_dir."
  workdir=$(dirname "$state")
  tools="$workdir/tools"
  from_version=$(manifest_value "$state" FROM)
  backup=$(manifest_value "$state" BACKUP_DIR)
  mode=$(manifest_value "$state" BACKUP_MODE)
  while IFS= read -r candidate; do compose_files+=("$candidate"); done < <(manifest_value "$state" COMPOSE_FILE)
  ((${#compose_files[@]} > 0)) || die "$state lists no Compose files."
  [[ -f $workdir/prev/.complete ]] || die "The file snapshot in $workdir/prev is incomplete."
  # Check the backup before touching any file, so a rollback never leaves the
  # deployment without a way back to its data.
  verify_backup "$backup" "$mode"
  if [[ $mode != control-plane ]]; then
    [[ -f $tools/restore-production.sh ]] || die "The restore script for this upgrade is missing from $tools. No files were changed."
  fi
  # Name the project explicitly so the printed commands only reach this stack.
  # --project only fills in a record written before the project was stored.
  project=$(manifest_value "$state" PROJECT)
  if [[ -n $project && -n $project_arg && $project_arg != "$project" ]]; then
    die "This upgrade ran on the Compose project $project, not $project_arg. Drop --project. No files were changed."
  fi
  project=${project:-$project_arg}
  if [[ -z $project ]]; then project=$(detect_project "${compose_files[0]}"); fi
  [[ $project =~ ^[a-z0-9][a-z0-9_-]*$ ]] ||
    die "Cannot determine the Compose project of this deployment. Re-run with --project <name> (the project shown by docker compose ls). No files were changed."

  cat >&2 <<EOF
This restores the deployment files and .env.production of OpenRUM $from_version
from $workdir/prev.
This cannot undo database migrations. Pause writes, preserve current data and
check which migrations ran before choosing a recovery plan.
Pre-upgrade $mode backup: $backup.
EOF
  if [[ $check_only == true ]]; then
    echo "Check only: no files were changed. After the rollback, these commands restore the backup:" >&2
    print_restore_commands >&2
    return
  fi
  read -r -p "Type ROLLBACK to restore the previous files: " answer || true
  [[ $answer == ROLLBACK ]] || die "Rollback cancelled."
  restore_snapshot "$workdir/prev"
  sed 's/^STAGE=.*/STAGE=rolled-back/' "$state" >"$state.tmp"
  mv -f "$state.tmp" "$state"
  if [[ $mode != control-plane ]]; then ln -sfn "$env_file" "$tools/.env.production"; fi
  echo "Restored the OpenRUM $from_version files. The containers and data were not touched."
  echo
  print_restore_commands
}

# Checks a pre-upgrade backup completely before a rollback relies on it. Every
# file the restore needs must appear on exactly one well-formed SHA256SUMS line and
# match it, and SHA256SUMS may list nothing else.
verify_backup() {
  local dir=$1 mode=$2 refusal="No files were changed." name proxy line digest listed=" " expected=" "
  local sum_pattern='^([0-9a-f]{64}) [ *](\./)?([A-Za-z0-9][A-Za-z0-9._-]*)$'
  local required=(postgres-data clickhouse-data clickhouse-logs kafka-data redis-data) volumes=()
  [[ -n $dir && -d $dir ]] || die "The pre-upgrade backup ${dir:-(none)} is missing. $refusal"
  [[ -f $dir/SHA256SUMS && -f $dir/MANIFEST ]] ||
    die "The pre-upgrade backup $dir has no SHA256SUMS or MANIFEST. $refusal"
  if [[ $mode == control-plane ]]; then
    expected+="MANIFEST postgres.dump "
  else
    # Mirror restore-production.sh: MANIFEST names one valid proxy mode and one
    # volume list, and that list holds every core volume. A bundled Caddy backup
    # also lists both Caddy volumes, which the restore would otherwise skip.
    [[ $(grep -c '^OPENRUM_PROXY=' "$dir/MANIFEST") == 1 ]] || die "$dir/MANIFEST has no single OPENRUM_PROXY. $refusal"
    proxy=$(manifest_value "$dir/MANIFEST" OPENRUM_PROXY)
    [[ $proxy == caddy || $proxy == external ]] || die "Invalid proxy mode '$proxy' in $dir/MANIFEST. $refusal"
    [[ $(grep -c '^VOLUMES=' "$dir/MANIFEST") == 1 ]] || die "$dir/MANIFEST has no single VOLUMES list. $refusal"
    read -r -a volumes <<<"$(manifest_value "$dir/MANIFEST" VOLUMES)"
    if [[ $proxy == caddy ]]; then required+=(caddy-data caddy-config); fi
    expected+="MANIFEST "
    for name in ${volumes[@]+"${volumes[@]}"}; do
      [[ $name =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]*$ && $expected != *" $name.tgz "* ]] ||
        die "Invalid or duplicate volume $name in $dir/MANIFEST. $refusal"
      expected+="$name.tgz "
    done
    for name in "${required[@]}"; do
      [[ $expected == *" $name.tgz "* ]] || die "$dir/MANIFEST does not list the required volume $name. $refusal"
    done
  fi
  # Bash drops NUL bytes when it reads lines, so check the raw bytes first.
  # shellcheck disable=SC2094 # Both commands only read the file.
  tr -d '\000' <"$dir/SHA256SUMS" | cmp -s - "$dir/SHA256SUMS" ||
    die "SHA256SUMS in $dir contains NUL bytes. $refusal"
  while IFS= read -r line || [[ -n $line ]]; do
    line=${line%$'\r'}
    [[ $line =~ $sum_pattern ]] || die "SHA256SUMS in $dir has a malformed line: $line. $refusal"
    digest=${BASH_REMATCH[1]}
    name=${BASH_REMATCH[3]}
    [[ $expected == *" $name "* ]] || die "SHA256SUMS in $dir lists $name, which this backup should not contain. $refusal"
    [[ $listed != *" $name "* ]] || die "SHA256SUMS in $dir lists $name more than once. $refusal"
    listed+="$name "
    [[ -f $dir/$name && -s $dir/$name ]] || die "$dir is missing $name or it is empty. $refusal"
    [[ $(sha256_of "$dir/$name") == "$digest" ]] || die "$dir/$name does not match its SHA256SUMS line. $refusal"
  done <"$dir/SHA256SUMS"
  for name in $expected; do
    [[ $listed == *" $name "* ]] || die "SHA256SUMS in $dir does not cover $name, or the file is missing. $refusal"
  done
  # Let the checksum tool verify the whole file too, as restore-production.sh does.
  if command -v sha256sum >/dev/null 2>&1; then
    (cd "$dir" && sha256sum -c --quiet SHA256SUMS) >/dev/null 2>&1
  else
    (cd "$dir" && shasum -a 256 -c --quiet SHA256SUMS) >/dev/null 2>&1
  fi || die "$dir does not match its SHA256SUMS. $refusal"
  if [[ $mode == control-plane ]]; then
    [[ $(head -c 5 "$dir/postgres.dump") == PGDMP ]] ||
      die "$dir/postgres.dump is not a PostgreSQL custom-format dump. $refusal"
  fi
}

# Prints the project of the running stack started from this Compose file, from
# COMPOSE_PROJECT_NAME, .env.production or the containers' labels. Prints nothing
# rather than guess.
detect_project() {
  local target name line project label file found="" files_of_project=()
  target=$(abs_path "$1")
  if [[ -n ${COMPOSE_PROJECT_NAME:-} ]]; then
    printf '%s\n' "$COMPOSE_PROJECT_NAME"
    return
  fi
  name=$(env_value COMPOSE_PROJECT_NAME)
  if [[ -n $name ]]; then
    printf '%s\n' "$name"
    return
  fi
  # A tab separates the fields because deployment paths may contain spaces.
  while IFS= read -r line; do
    project=${line%%$'\t'*}
    label=${line#*$'\t'}
    [[ -n $project && $line == *$'\t'* ]] || continue
    IFS=, read -r -a files_of_project <<<"$label"
    for file in ${files_of_project[@]+"${files_of_project[@]}"}; do
      [[ -f $file && $(abs_path "$file") == "$target" ]] || continue
      [[ -z $found || $found == "$project" ]] || return 0
      found=$project
    done
  done < <(docker ps -a --format '{{.Label "com.docker.compose.project"}}\t{{.Label "com.docker.compose.project.config_files"}}' 2>/dev/null || true)
  if [[ -n $found ]]; then printf '%s\n' "$found"; fi
}

# Prints the commands that restore the backup of the rollback in run_rollback.
print_restore_commands() {
  local stack=(docker compose --env-file "$env_file" -p "$project") app=(openrum) file
  local restore=(env "COMPOSE_PROJECT_NAME=$project" bash "$tools/restore-production.sh")
  for file in "${compose_files[@]}"; do
    stack+=(-f "$file")
    restore+=(--compose-file "$file")
  done
  restore+=("$backup")
  if [[ $mode == control-plane ]]; then
    if grep -Fxq edge <<<"$("${stack[@]}" config --services 2>/dev/null || true)"; then app+=(edge); fi
    cat <<EOF
This backup restores PostgreSQL only. It does not roll back ClickHouse, Kafka
or Redis. Verify that OpenRUM $from_version and the restored PostgreSQL data are
compatible with their current state. If uncertain, do not run these commands.
Fix forward or restore a consistent pre-upgrade backup on a separate host.

The second command DELETES the current PostgreSQL database. All PostgreSQL
changes since the dump will be lost. First verify the archive with
(cd $(printf '%q' "$backup") && sha256sum -c SHA256SUMS):

  $(shell_quote "${stack[@]}") stop ${app[*]}
  $(shell_quote "${stack[@]}") exec -T postgres sh -c 'dropdb -U "\$POSTGRES_USER" --force "\$POSTGRES_DB" && createdb -U "\$POSTGRES_USER" "\$POSTGRES_DB"'
  $(shell_quote "${stack[@]}") exec -T postgres sh -c 'pg_restore -U "\$POSTGRES_USER" -d "\$POSTGRES_DB" --exit-on-error' < $(printf '%q' "$backup/postgres.dump")
  $(shell_quote "${stack[@]}") up -d --wait
EOF
  else
    cat <<EOF
Prefer restoring on a separate, empty host. Before any in-place restore, verify
the backup, preserve all current data and make sure the restore helper is available:
  docker image inspect alpine:3.24 >/dev/null || docker pull alpine:3.24

STOP if any check fails. The next command DELETES ALL volumes of project $project.
Only continue if you accept losing all changes since the backup:

  $(shell_quote "${stack[@]}") down -v
  $(shell_quote "${restore[@]}")
  $(shell_quote "${stack[@]}") up -d --wait

The restore script only restores the volumes; it does not start anything. Check
.env.production (OPENRUM_IMAGE should name OpenRUM $from_version) before the last
command starts the stack.
EOF
  fi
}

# ---------------------------------------------------------------------------
# Apply mode
# ---------------------------------------------------------------------------

stage=preflight
on_exit() {
  local status=$?
  trap - EXIT
  rm -f -- "${candidate_env:-}"
  if ((status != 0)); then
    case $stage in
      preflight)
        echo "No changes were made to the deployment." >&2
        ;;
      backup)
        echo "The backup failed, so the upgrade stopped before changing any file." >&2
        if [[ $backup_mode == full ]]; then
          echo "Check that the stack is running: $(shell_quote "${compose[@]}") ps" >&2
        else
          if [[ ${created_backup:-false} == true ]]; then rm -rf -- "$backup_dir"; fi
          echo "OpenRUM $from kept running; no partial backup was kept." >&2
        fi
        ;;
      files)
        if restore_snapshot "$workdir/prev"; then
          sed 's/^STAGE=.*/STAGE=restored/' "$workdir/STATE" >"$workdir/STATE.tmp" 2>/dev/null &&
            mv -f "$workdir/STATE.tmp" "$workdir/STATE"
          echo "Restored the previous deployment files. OpenRUM $from keeps running." >&2
        else
          echo "Could not restore the previous files automatically. They are in $workdir/prev." >&2
        fi
        ;;
      start | verify)
        cat >&2 <<EOF

The upgrade to OpenRUM $target did not finish. The new files are in place and
database migrations may already have run.
  Logs:     $(shell_quote "${compose[@]}") logs --tail=200 openrum
  Status:   $(shell_quote "${compose[@]}") ps -a
  Resume:   after fixing the cause, run the same upgrade command again.
  Rollback: $(shell_quote bash "$install_dir/upgrade.sh") --rollback --check
            (preview only; verify migration compatibility and recovery from
            $backup_dir before restoring anything)
EOF
        ;;
    esac
  fi
  release_lock
  exit "$status"
}

load_manifest() {
  manifest="$bundle_dir/UPGRADE"
  [[ -f $manifest ]] || die "$bundle_dir has no UPGRADE manifest."
  [[ $(manifest_value "$manifest" FORMAT) == 1 ]] || die "Unsupported UPGRADE manifest format. Use the upgrade.sh from the same bundle."
  target=$(normalize_version "$(manifest_value "$manifest" VERSION)") || die "Invalid VERSION in $manifest."
  min_from=$(normalize_version "$(manifest_value "$manifest" MIN_FROM_VERSION)") || die "Invalid MIN_FROM_VERSION in $manifest."
  notes_url=$(manifest_value "$manifest" NOTES_URL)
  upgrade_docs=$(manifest_value "$manifest" UPGRADE_DOCS_URL)
  [[ -z $expect_version || $expect_version == "$target" ]] || die "The bundle contains OpenRUM $target, not $expect_version."
  managed=()
  local rel expected
  while IFS= read -r rel; do
    [[ $rel != /* && $rel != *..* && -n $rel ]] || die "Invalid file entry in $manifest."
    [[ -f $bundle_dir/$rel ]] || die "The bundle is incomplete: $rel is missing."
    expected=$(manifest_hash "$manifest" "$rel")
    [[ $(sha256_of "$bundle_dir/$rel") == "$expected" ]] || die "The bundle file $rel does not match its checksum."
    managed+=("$rel")
  done < <(manifest_files "$manifest")
  ((${#managed[@]} > 0)) || die "The UPGRADE manifest lists no files."
}

# Maps a running Compose file to the file the new release ships in its place.
new_compose_file() {
  local file=$1 rel
  for rel in "${managed[@]}"; do
    if [[ $file == "$install_dir/$rel" ]]; then
      printf '%s\n' "$bundle_dir/$rel"
      return
    fi
  done
  printf '%s\n' "$file"
}

check_compose_files() {
  local file name
  files_abs=()
  for file in "${files[@]}"; do
    [[ -f $file ]] || die "Compose file $file does not exist."
    files_abs+=("$(abs_path "$file")")
  done
  [[ ${files_abs[0]} == "$install_dir/production.compose.yml" ]] ||
    die "The running stack uses ${files_abs[0]}, not $install_dir/production.compose.yml. Run the upgrade for the directory the stack was started from."
  for file in "${files_abs[@]}"; do
    name=${file##*/}
    case "$name" in
      production.build.yml)
        die "This deployment builds OpenRUM from source. Follow the source build upgrade guide: $docs_url"
        ;;
      production.compose.yml | production.external-proxy.yml)
        [[ $file == "$install_dir/$name" ]] || die "$file is outside $install_dir."
        ;;
    esac
  done
  files=("${files_abs[@]}")
  compose_new=(docker compose --env-file "$candidate_env")
  if [[ -n ${COMPOSE_PROJECT_NAME:-} ]]; then compose_new+=(-p "$COMPOSE_PROJECT_NAME"); fi
  compose_new+=(--project-directory "$install_dir")
  new_files=()
  for file in "${files[@]}"; do
    file=$(new_compose_file "$file")
    [[ -f $file ]] || die "OpenRUM $target no longer ships ${file##*/}. Read the release notes: $notes_url"
    new_files+=("$file")
    compose_new+=(-f "$file")
  done
}

check_image() {
  local count image repository tag
  count=$(grep -c '^OPENRUM_IMAGE=' "$env_file" || true)
  [[ $count == 1 ]] || die ".env.production must contain exactly one OPENRUM_IMAGE line (found $count)."
  image=$(env_value OPENRUM_IMAGE)
  [[ $image != *@* ]] || die "OPENRUM_IMAGE is pinned by digest. Set a version tag before upgrading."
  repository=${image%:*}
  tag=${image##*:}
  [[ $repository != "$image" && $tag != */* ]] || die "OPENRUM_IMAGE=$image has no version tag."
  [[ ${repository##*/} == openrum ]] ||
    die "OPENRUM_IMAGE=$image is not an OpenRUM release image. Source builds follow the manual guide: $docs_url"
  image_tag=$(normalize_version "$tag") || die "OPENRUM_IMAGE tag $tag is not a release version."
  current_image=$image
  new_image="$repository:$target"
}

check_versions() {
  local running
  running=$(running_version)
  if [[ $resume == true ]]; then
    [[ $image_tag == "$from" || $image_tag == "$target" ]] ||
      die "OPENRUM_IMAGE was changed to $image_tag after the interrupted upgrade from $from to $target."
    return
  fi
  [[ -n $running ]] || die "Cannot read the running version from the openrum container."
  from=$(normalize_version "$running") ||
    die "The running OpenRUM reports version $running, a development build. Follow the manual guide: $docs_url"
  [[ $image_tag == "$from" ]] ||
    die "OPENRUM_IMAGE is $image_tag but OpenRUM $from is running. Finish or undo the earlier change first."
  if [[ $from == "$target" ]]; then
    echo "OpenRUM $target is already running. Nothing to do."
    exit 0
  fi
  if version_lt "$target" "$from"; then
    die "OpenRUM $from is newer than $target. Downgrades are not supported; restore a pre-upgrade backup instead."
  fi
  if version_lt "$from" "$min_from"; then
    die "OpenRUM $target upgrades from $min_from or later, and $from is running. Upgrade to an intermediate release first.
  Release notes: $notes_url
  Upgrade guide: $upgrade_docs"
  fi
  local from_major from_minor from_patch to_major to_minor to_patch
  IFS=. read -r from_major from_minor from_patch <<<"$from"
  IFS=. read -r to_major to_minor to_patch <<<"$target"
  if [[ $from_major != "$to_major" || $from_minor != "$to_minor" ]] || ((to_patch - from_patch > 1)); then
    skipping=true
  fi
}

# Lists the bundle files that differ from the copies in $1.
compute_changes() {
  local rel
  changed=()
  for rel in "${managed[@]}"; do
    if [[ ! -f $1/$rel || $(sha256_of "$1/$rel") != $(sha256_of "$bundle_dir/$rel") ]]; then
      changed+=("$rel")
    fi
  done
}

check_drift() {
  local installed="$install_dir/UPGRADE" rel expected
  modified=()
  legacy=false
  if [[ ! -f $installed ]]; then
    legacy=true
    return
  fi
  while IFS= read -r rel; do
    [[ -f $install_dir/$rel ]] || continue
    expected=$(manifest_hash "$installed" "$rel")
    [[ $(sha256_of "$install_dir/$rel") == "$expected" ]] || modified+=("$rel")
  done < <(manifest_files "$installed")
  if ((${#modified[@]} > 0)) && [[ $overwrite_modified != true ]]; then
    die "These bundle files were edited locally: ${modified[*]}
Move the changes into a separate Compose override file, then re-run with
--overwrite-modified. The edited copies are saved under $workdir/prev before they are replaced."
  fi
}

example_keys() {
  sed -n 's/^#\{0,1\} \{0,1\}\([A-Z][A-Z0-9_]*\)=.*/\1/p' "$1" | sort -u
}

# Lists the variables the Compose files require with ${VAR:?message}.
required_settings() {
  local file
  for file in "$@"; do
    # shellcheck disable=SC2016 # Matches the literal ${ of Compose interpolation.
    grep -o '\${[A-Za-z_][A-Za-z0-9_]*:?' "$file" || true
  done | sed 's/^\${//; s/:?$//' | sort -u
}

# Docker emits the original environment as one JSON line. Compare it with the
# rendered service (including overrides), never putting secrets in argv or logs.
check_master_key() {
  command -v python3 >/dev/null || die "Install Python 3 to verify OPENRUM_MASTER_KEY before upgrading."
  {
    docker inspect --format '{{json .Config.Env}}' "$openrum_id" 2>/dev/null &&
      "${compose_new[@]}" config --format json openrum 2>/dev/null
  } | python3 -I -c '
import json, sys
name = "OPENRUM_MASTER_KEY"
env = json.loads(sys.stdin.readline())
target = json.load(sys.stdin)["services"]["openrum"]["environment"]
if not isinstance(env, list) or not isinstance(target, dict):
    sys.exit(1)
keys = [v.split("=", 1)[1] for v in env if v.startswith(name + "=")]
if len(keys) > 1:
    sys.exit(1)
if keys and keys[0] and keys[0] != target.get(name):
    sys.exit(3)
' 2>/dev/null || {
    if [[ $? == 3 ]]; then
      die "The target OPENRUM_MASTER_KEY is missing or differs from the existing container.
Restore the original key and check Compose overrides. Complete any key rotation separately before upgrading."
    fi
    die "Cannot verify OPENRUM_MASTER_KEY. Check the original container and target Compose configuration."
  }
}

check_env() {
  local var missing=() renamed=() removed=() pair old new ack
  while IFS= read -r var; do
    env_has_value "$var" || missing+=("$var")
  done < <(required_settings "${new_files[@]}")
  if ((${#missing[@]} > 0)); then
    die "OpenRUM $target needs these settings in .env.production: ${missing[*]}
Add them by hand (see .env.production.example in the bundle) and run the upgrade again.
Do not re-run init.sh: it would replace the existing passwords and master key."
  fi
  while IFS= read -r pair; do
    [[ -n $pair ]] || continue
    old=${pair%%:*}
    new=${pair#*:}
    if env_has_value "$old" && ! env_has_value "$new"; then renamed+=("$old -> $new"); fi
  done < <(manifest_value "$manifest" RENAMED_ENV)
  if ((${#renamed[@]} > 0)); then
    die "OpenRUM $target renamed these settings. Rename them in .env.production: ${renamed[*]}"
  fi
  while IFS= read -r var; do
    if [[ -n $var ]] && env_has_value "$var"; then removed+=("$var"); fi
  done < <(manifest_value "$manifest" REMOVED_ENV)
  if ((${#removed[@]} > 0)); then warn "OpenRUM $target no longer reads: ${removed[*]}"; fi
  check_master_key
  # Settings this release adds to .env.production.example, for information only.
  new_settings=""
  if [[ -f $previous_dir/.env.production.example && -f $bundle_dir/.env.production.example ]]; then
    new_settings=$(comm -13 <(example_keys "$previous_dir/.env.production.example") \
      <(example_keys "$bundle_dir/.env.production.example") | tr '\n' ' ')
  fi
  acks=()
  while IFS= read -r ack; do [[ -z $ack ]] || acks+=("$ack"); done < <(manifest_value "$manifest" ACK)
}

check_kafka() {
  local reading unknown_offsets_message
  unknown_offsets_message="Kafka reports neither LAG nor LOG-END-OFFSET for some $event_topic partitions, so the
backlog cannot be measured. Check the broker with:
  $(shell_quote "${compose[@]}") exec -T kafka /opt/kafka/bin/kafka-consumer-groups.sh --bootstrap-server kafka:19092 --describe --group $consumer_group"
  log_dirs=$(kafka_log_dirs) || die "Cannot read the Kafka broker configuration."
  [[ -n $log_dirs && $log_dirs != *$'\n'* ]] || die "Cannot determine the running Kafka broker's log.dirs."
  if [[ $log_dirs != "$kafka_data_dir" ]]; then
    [[ $ingress_paused == true ]] || die "Kafka keeps its log in $log_dirs, outside the data volume, so a backup cannot
include the event backlog. Pause incoming writes at your proxy or firewall, then re-run
with --ingress-paused. The upgrade waits for zero consumer lag before stopping services."
    step "Waiting for Kafka consumer lag to reach zero"
    if ! reading=$(wait_for_lag 0); then
      [[ $reading != unknown-offsets ]] || die "$unknown_offsets_message"
      die "Kafka consumer lag is still $reading. Check that incoming writes are paused."
    fi
    return
  fi
  if ! reading=$(wait_for_lag "$max_lag"); then
    [[ $reading != unknown-offsets ]] || die "$unknown_offsets_message"
    if [[ $reading == unknown ]]; then
      warn "Cannot read the consumer lag of $consumer_group."
    else
      warn "Kafka consumer lag is $reading. These events stay in Kafka and are processed after the upgrade."
      if [[ $check_only != true ]]; then confirm "Continue with this lag?" || die "Upgrade cancelled."; fi
    fi
  fi
}

print_plan() {
  local rel recreate=()
  for rel in ${changed[@]+"${changed[@]}"}; do
    case "$rel" in
      clickhouse/config.d/*) recreate_clickhouse=true ;;
      production.Caddyfile) if [[ $proxy_mode == caddy ]]; then recreate_edge=true; fi ;;
    esac
  done
  for rel in ${acks[@]+"${acks[@]}"}; do
    if [[ $rel == clickhouse-restart ]]; then recreate_clickhouse=true; fi
  done
  if [[ $recreate_clickhouse == true ]]; then recreate+=(clickhouse); fi
  if [[ $recreate_edge == true ]]; then recreate+=(edge); fi
  cat >&2 <<EOF

OpenRUM upgrade plan
  Version:        $from -> $target$([[ $resume == true ]] && echo " (resuming)")
  Image:          $current_image -> $new_image
  Deployment:     $install_dir (proxy: $proxy_mode)
  Compose files:  ${files[*]}
  Backup:         $backup_dir$([[ $resume == true ]] && echo " (already taken)")
  Backup mode:    $backup_mode
  Updated files:  ${changed[*]:-none}
  Recreated:      ${recreate[*]:-none}
EOF
  if ((${#acks[@]} > 0)); then echo "  Attention:      ${acks[*]}" >&2; fi
  if [[ -n $new_settings ]]; then echo "  New optional settings in .env.production.example: $new_settings" >&2; fi
  if [[ $legacy == true ]]; then
    echo "  This deployment has no UPGRADE manifest, so local edits to bundle files cannot be detected; the current copies are saved first." >&2
  fi
  if [[ $skipping == true ]]; then
    echo "  This skips releases. Read every release note between $from and $target: https://github.com/open-rum/openrum/releases" >&2
  fi
  echo "  Release notes:  $notes_url" >&2
  if [[ $backup_mode == control-plane ]]; then
    cat >&2 <<EOF
The backup is an online pg_dump of PostgreSQL (users, projects, keys, settings and
alert rules); services keep running. ClickHouse, Kafka and Redis data are not copied,
so use --backup-mode full when you need a complete recovery point. OpenRUM is briefly
unavailable while the new containers start and migrations run.
EOF
  else
    echo "The stack stops during the full backup and again while new containers start and migrations run." >&2
  fi
}

run_apply() {
  local rel reading free
  bundle_dir=$(abs_path "$self_dir")
  prepare_install_dir "$install_arg"
  [[ $bundle_dir != "$install_dir" ]] || die "Run ./upgrade.sh --to VERSION in the deployment directory instead."
  script_dir=$install_dir
  load_manifest
  workdir="$upgrade_root/$target"
  (umask 077 && mkdir -p "$workdir")
  chmod 700 "$workdir"
  log_file="$workdir/upgrade.log"
  acquire_lock
  trap on_exit EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM
  step "Pre-flight checks for OpenRUM $target"

  resume=false
  local state="$workdir/STATE" state_stage=""
  if [[ -f $state ]]; then state_stage=$(manifest_value "$state" STAGE); fi
  if [[ $state_stage == applying || $state_stage == applied ]]; then
    resume=true
    from=$(manifest_value "$state" FROM)
    backup_dir=$(manifest_value "$state" BACKUP_DIR)
    backup_mode=$(manifest_value "$state" BACKUP_MODE)
    [[ -f $backup_dir/SHA256SUMS ]] || die "The backup $backup_dir of the interrupted upgrade is missing."
    if ((${#files[@]} == 0)); then
      while IFS= read -r rel; do files+=("$rel"); done < <(manifest_value "$state" COMPOSE_FILE)
    fi
    step "Resuming the interrupted upgrade from $from"
  fi

  candidate_env="$workdir/env.candidate"
  resolve_compose ""
  project=$(compose_project)
  [[ -n $project ]] || die "Cannot determine the production Compose project."
  openrum_id=$(openrum_container "$project")
  if [[ -z $openrum_id && $resume == true ]]; then
    # An interrupted recreate may leave only a stopped container.
    openrum_id=$(openrum_container "$project" --all)
    [[ -n $openrum_id ]] || die "Cannot verify OPENRUM_MASTER_KEY without the original container. Check the interrupted deployment before retrying."
  fi
  [[ $openrum_id != *$'\n'* ]] || die "Multiple openrum containers found. Identify the original deployment before upgrading."
  if [[ $resume != true ]]; then
    [[ -n $openrum_id ]] || die "OpenRUM is not running. Start the current version and make it healthy before upgrading."
    [[ $(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$openrum_id") == healthy ]] ||
      die "The openrum container is not healthy. Fix the current deployment before upgrading."
  fi
  skipping=false
  recreate_clickhouse=false
  recreate_edge=false
  check_image
  check_versions
  if [[ $resume != true ]]; then
    backup_dir=${backup_arg:-"$install_dir/backups/pre-upgrade-$from-to-$target-$(date -u +%Y%m%dT%H%M%SZ)"}
    [[ ! -e $backup_dir && ! -L $backup_dir ]] || die "The backup directory $backup_dir already exists."
  fi
  (umask 077 && write_env_with_image "$env_file" "$candidate_env" "$new_image")
  check_compose_files
  if [[ $resume == true ]]; then
    previous_dir="$workdir/prev"
    [[ -f $previous_dir/.complete ]] || previous_dir=$install_dir
    legacy=false
  else
    previous_dir=$install_dir
    check_drift
  fi
  compute_changes "$previous_dir"
  check_env
  "${compose_new[@]}" config --quiet >/dev/null || die "Docker Compose rejects the OpenRUM $target configuration with your settings."
  if [[ $resume != true ]]; then
    check_kafka
    if [[ $backup_mode == control-plane ]]; then
      # shellcheck disable=SC2016 # Expanded by the shell inside the postgres container.
      "${compose[@]}" exec -T postgres sh -c 'exec pg_isready -q -U "$POSTGRES_USER" -d "$POSTGRES_DB"' ||
        die "PostgreSQL is not ready for an online backup."
    fi
  fi
  if [[ $resume != true ]]; then
    free=$(df -Pk "$(dirname "$backup_dir")" 2>/dev/null | awk 'NR == 2 { printf "%.1f GiB", $4 / 1048576 }' || true)
    if [[ -n $free ]]; then step "Free space for the backup: $free"; fi
  fi
  print_plan
  if [[ $check_only == true ]]; then
    echo "Pre-flight checks passed. Work files written under .upgrade/. No deployment files changed or images pulled." >&2
    exit 0
  fi
  confirm "Upgrade OpenRUM from $from to $target?" || die "Upgrade cancelled."
  step "Pulling the OpenRUM $target images (the stack keeps running)"
  "${compose_new[@]}" pull --quiet || die "Cannot pull the images for OpenRUM $target. Check registry access and try again."

  # Keep the new release's backup and restore scripts next to this upgrade. They
  # read .env.production from their own directory.
  (umask 077 && mkdir -p "$workdir/tools")
  cp "$bundle_dir/backup-production.sh" "$bundle_dir/restore-production.sh" "$workdir/tools/"
  chmod 700 "$workdir/tools"/*.sh
  ln -sfn "$env_file" "$workdir/tools/.env.production"

  if [[ $resume != true ]]; then
    stage=backup
    step "Backing up to $backup_dir ($backup_mode)"
    (umask 077 && mkdir -p "$(dirname "$backup_dir")")
    if [[ $backup_mode == control-plane ]]; then
      backup_control_plane
    else
      local backup_args=()
      for rel in "${files[@]}"; do backup_args+=(--compose-file "$rel"); done
      if [[ $log_dirs != "$kafka_data_dir" ]]; then backup_args+=(--allow-ephemeral-kafka); fi
      bash "$workdir/tools/backup-production.sh" "${backup_args[@]}" "$backup_dir"
    fi
    [[ -f $backup_dir/SHA256SUMS && -f $backup_dir/MANIFEST ]] || die "The backup in $backup_dir is incomplete."
    [[ $(manifest_value "$backup_dir/MANIFEST" OPENRUM_IMAGE) == "$current_image" ]] ||
      die "The backup MANIFEST does not record $current_image."
  fi

  stage=files
  step "Replacing the deployment files"
  take_snapshot
  write_state applying
  for rel in "${managed[@]}"; do install_file "$rel"; done
  replace_env_image "$new_image"
  "${compose[@]}" config --quiet >/dev/null || die "Docker Compose rejects the updated deployment files."
  write_state applied

  stage=start
  if [[ $recreate_clickhouse == true ]]; then
    step "Recreating ClickHouse for its new server settings"
    "${compose[@]}" up -d --wait --wait-timeout "$wait_timeout" --no-deps --force-recreate clickhouse
  fi
  step "Starting OpenRUM $target and running migrations"
  "${compose[@]}" up -d --wait --wait-timeout "$wait_timeout"
  if [[ $recreate_edge == true ]]; then
    step "Recreating Caddy for its new configuration"
    "${compose[@]}" up -d --wait --wait-timeout "$wait_timeout" --no-deps --force-recreate edge
  fi

  stage=verify
  step "Verifying OpenRUM $target"
  "${compose[@]}" exec -T openrum wget -qO- http://127.0.0.1:8080/health/ready >/dev/null ||
    die "/health/ready does not answer inside the openrum container."
  reading=$(running_version)
  [[ $(normalize_version "$reading" || true) == "$target" ]] || die "The openrum container reports version '$reading', not $target."
  reading=$(kafka_log_dirs || true)
  [[ $reading == "$kafka_data_dir" ]] || die "Kafka still writes to '$reading' instead of $kafka_data_dir."
  if command -v curl >/dev/null 2>&1; then
    local public_url port
    if [[ $proxy_mode == caddy ]]; then
      public_url="https://$(env_value OPENRUM_DOMAIN)/health/ready"
    else
      port=$(env_value OPENRUM_HTTP_PORT)
      public_url="http://127.0.0.1:${port:-8080}/health/ready"
    fi
    curl -fsS --max-time 10 -o /dev/null "$public_url" ||
      warn "$public_url did not answer from this host. Check it from outside, through your DNS and proxy."
  fi

  cp "$manifest" "$install_dir/UPGRADE.upgrade.$$"
  mv -f "$install_dir/UPGRADE.upgrade.$$" "$install_dir/UPGRADE"
  write_state "done"
  rm -f -- "$workdir/tools/.env.production"
  stage="done"
  cat <<EOF

OpenRUM $target is running and healthy (upgraded from $from).
Pre-upgrade backup: $backup_dir
Encrypt it and copy it off this host together with .env.production.
Upgrade log: $log_file
EOF
}

if [[ $rollback == true ]]; then
  prepare_install_dir "${install_arg:-$self_dir}" existing
  if [[ $check_only != true ]]; then
    acquire_lock
    trap release_lock EXIT
  fi
  run_rollback
elif [[ -n $to || -n $bundle_arg ]]; then
  prepare_install_dir "${install_arg:-$self_dir}"
  acquire_lock
  fetch_and_handover
elif [[ -n $install_arg ]]; then
  run_apply
else
  usage_error
fi
