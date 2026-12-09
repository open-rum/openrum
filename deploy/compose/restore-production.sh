#!/usr/bin/env bash
set -euo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
backup_dir=""
proxy_arg=""
files=()

usage() {
  echo "Usage: $0 [--compose-file FILE ...] [--proxy external|caddy] /absolute/existing-backup-directory" >&2
  exit 2
}

die() {
  echo "Error: $*" >&2
  exit 1
}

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

# Compose renders explicit engine names even for custom named volumes. Read
# only the normalized top-level volumes map, without logging resolved secrets.
read_volume_names() {
  "${compose[@]}" "$@" | awk '
    /^[^ ]/ { volumes = ($0 == "volumes:") }
    volumes && /^  [^ ]/ { key = $1; sub(/:$/, "", key) }
    volumes && /^    name: / { name = $2; gsub(/^"|"$/, "", name); print key, name }
  '
}

volume_name() {
  local name
  name=$(awk -v key="$1" '$1 == key {print $2}' <<<"$volume_names")
  [[ $name =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]*$ ]] || die "Missing or invalid Compose volume $1."
  printf '%s\n' "$name"
}

while (($#)); do
  case "$1" in
    --compose-file)
      [[ -n ${2:-} && $2 != -* ]] || usage
      files+=("$2")
      shift 2
      ;;
    --proxy)
      [[ ${2:-} == external || ${2:-} == caddy ]] || usage
      [[ -z $proxy_arg || $proxy_arg == "$2" ]] || usage
      proxy_arg=$2
      shift 2
      ;;
    -*) usage ;;
    *)
      [[ -z $backup_dir && $1 == /* ]] || usage
      backup_dir=$1
      shift
      ;;
  esac
done
[[ -n $backup_dir && -d $backup_dir ]] || usage

# Keep the checksum and manifest parsers data-only, including on legacy backups.
(cd "$backup_dir" && sha256sum -c SHA256SUMS)
require_checksum() {
  awk -v file="$1" 'length($1) == 64 && $1 ~ /^[[:xdigit:]]+$/ && substr($0,65,2) ~ /^ [ *]$/ {
    name = substr($0,67); sub(/^\.\//, "", name)
    if (name == file) found++
  } END { exit found != 1 }' "$backup_dir/SHA256SUMS" || die "Missing or duplicate checksum for $1."
}

manifest="$backup_dir/MANIFEST"
source_mode=""
source_log_dirs=""
if [[ -f $manifest ]]; then
  require_checksum MANIFEST
  source_mode=$(sed -n 's/^OPENRUM_PROXY=//p' "$manifest")
  [[ $source_mode == external || $source_mode == caddy ]] || die "Invalid MANIFEST proxy mode."
  source_log_dirs=$(sed -n 's/^KAFKA_LOG_DIRS=//p' "$manifest")
  [[ $source_log_dirs != *$'\n'* ]] || die "Ambiguous KAFKA_LOG_DIRS in MANIFEST."
  fallback=("$source_mode")
  while IFS= read -r entry; do
    [[ $entry == COMPOSE_FILE=* ]] || continue
    file=${entry#*=}
    [[ -n $file && $file != */* && $file != . && $file != .. ]] || die "Invalid Compose basename in MANIFEST."
    fallback+=("$script_dir/$file")
  done <"$manifest"
  volume_list=$(sed -n 's/^VOLUMES=//p' "$manifest")
  [[ -n $volume_list && $volume_list != *$'\n'* ]] || die "Invalid MANIFEST volume list."
  read -r -a volumes <<<"$volume_list"
else
  fallback=(external)
  if [[ -f $backup_dir/caddy-data.tgz ]]; then fallback=(caddy); fi
  volumes=()
  for archive in "$backup_dir"/*.tgz; do
    [[ -f $archive ]] || die "No volume archives in $backup_dir."
    name=${archive##*/}
    volumes+=("${name%.tgz}")
  done
fi

resolve_compose "${fallback[@]}"
[[ -z $source_mode || $source_mode == "$proxy_mode" || $proxy_arg == "$proxy_mode" ]] ||
  die "Backup uses $source_mode, target uses $proxy_mode. Pass --proxy $proxy_mode to confirm the change."
containers=$("${compose[@]}" ps -aq)
[[ -z $containers ]] || die "Refusing to restore: target Compose containers already exist."
project=$("${compose[@]}" config --environment | sed -n 's/^COMPOSE_PROJECT_NAME=//p')
[[ -n $project ]] || die "Cannot determine the target Compose project."
# Include profiled volumes when an operator confirms a switch away from Caddy.
volume_names=$(read_volume_names --profile '*' config)
engine_names=()
seen=" "
for name in "${volumes[@]}"; do
  [[ $name =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]*$ && $seen != *" $name "* ]] || die "Invalid or duplicate volume: $name"
  seen+="$name "
  require_checksum "$name.tgz"
  [[ -f $backup_dir/$name.tgz ]] || die "Missing archive $name.tgz."
  engine_name=$(volume_name "$name")
  engine_names+=("$engine_name")
  if docker volume inspect "$engine_name" >/dev/null 2>&1; then
    die "Refusing to restore: $engine_name already exists."
  fi
done
for name in postgres-data clickhouse-data clickhouse-logs kafka-data redis-data; do
  [[ $seen == *" $name "* ]] || die "Missing required volume $name."
done

has_meta=$(tar -tzf "$backup_dir/kafka-data.tgz" | awk '/^(\.\/)?meta\.properties$/ { found = 1 } END { print found+0 }')
if [[ -n $source_log_dirs && $source_log_dirs != /var/lib/kafka/data ]]; then
  echo "WARNING: the source broker used ephemeral storage ($source_log_dirs). The live Kafka backlog is missing." >&2
elif [[ $has_meta != 1 ]]; then
  [[ ! -f $manifest ]] || die "Invalid kafka-data.tgz: MANIFEST backup is missing ./meta.properties."
  echo "WARNING: legacy kafka-data.tgz has no meta.properties. This backup contains no Kafka backlog." >&2
fi
docker pull alpine:3.24 >/dev/null

# Docker volume create can return an existing volume. Mark ownership so two
# restores racing on a fresh host cannot write or roll back each other's data.
restore_id="$$-$RANDOM-$(date +%s)"
owner_label=net.openrum.restore
attempted=()
restore_owner() {
  docker volume inspect --format "{{index .Labels \"$owner_label\"}}" "$1"
}
rollback() {
  local status=$? volume
  if ((status != 0 && ${#attempted[@]})); then
    for volume in "${attempted[@]}"; do
      if [[ $(restore_owner "$volume") == "$restore_id" ]]; then
        docker volume rm "$volume" >/dev/null || echo "Could not remove incomplete volume $volume." >&2
      fi
    done
  fi
  exit "$status"
}
trap rollback EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

for i in "${!volumes[@]}"; do
  name=${volumes[i]}
  engine_name=${engine_names[i]}
  attempted+=("$engine_name")
  docker volume create --label "$owner_label=$restore_id" \
    --label "com.docker.compose.project=$project" \
    --label "com.docker.compose.volume=$name" "$engine_name" >/dev/null
  owner=$(restore_owner "$engine_name")
  [[ $owner == "$restore_id" ]] || die "Volume $engine_name was created by another process."
  docker run --rm -i --mount "type=volume,src=$engine_name,dst=/data" \
    alpine:3.24 tar -xzf - -C /data <"$backup_dir/$name.tgz"
done
trap - EXIT INT TERM
echo "Volumes restored. Verify .env.production and the application image before starting:"
printf ' %q' "${compose[@]}" up -d --wait
printf '\n'
