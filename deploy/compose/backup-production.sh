#!/usr/bin/env bash
set -euo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
backup_dir=""
proxy_arg=""
files=()
allow_ephemeral=false

usage() {
  echo "Usage: $0 [--compose-file FILE ...] [--proxy external|caddy] [--allow-ephemeral-kafka] /absolute/new-backup-directory" >&2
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
    --allow-ephemeral-kafka)
      allow_ephemeral=true
      shift
      ;;
    -*) usage ;;
    *)
      [[ -z $backup_dir && $1 == /* ]] || usage
      backup_dir=$1
      shift
      ;;
  esac
done
[[ -n $backup_dir && ! -e $backup_dir && ! -L $backup_dir ]] || usage
# Shell exports override --env-file, even on a legacy installation where an
# absent XML setting must keep the bundled cluster configuration.
for key in OPENRUM_CLICKHOUSE_CONFIG CLICKHOUSE_TOPOLOGY OPENRUM_INSTALL_ID OPENRUM_MASTER_KEY POSTGRES_PASSWORD CLICKHOUSE_PASSWORD; do
  if [[ -n ${!key+x} && "$(grep "^$key=" "$script_dir/.env.production" || true)" != "$key=${!key}" ]]; then
    die "Conflicting $key in the shell. Unset it and use the original .env.production."
  fi
done
resolve_compose ""

volumes=(postgres-data clickhouse-data clickhouse-logs kafka-data redis-data)
if [[ $proxy_mode == caddy ]]; then volumes+=(caddy-data caddy-config); fi
volume_names=$(read_volume_names config)
for name in "${volumes[@]}"; do
  engine_name=$(volume_name "$name")
  docker volume inspect "$engine_name" >/dev/null
done

kafka_id=$("${compose[@]}" ps -q kafka)
[[ -n $kafka_id ]] || die "The Kafka broker must be running before backup."
kafka_volume=$(volume_name kafka-data)
mounted_volume=$(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/var/lib/kafka/data"}}{{.Name}}{{end}}{{end}}' "$kafka_id")
[[ $mounted_volume == "$kafka_volume" ]] || die "The running Kafka container does not mount $kafka_volume at /var/lib/kafka/data."

kafka=("${compose[@]}" exec -T kafka)
bootstrap=(--bootstrap-server kafka:19092)
broker_configs=$("${kafka[@]}" /opt/kafka/bin/kafka-configs.sh "${bootstrap[@]}" --describe --entity-type brokers --all)
log_dirs=$(sed -n 's/^[[:space:]]*log\.dirs=\(.*\) sensitive=.*/\1/p' <<<"$broker_configs")
[[ -n $log_dirs && $log_dirs != *$'\n'* ]] || die "Cannot determine the running Kafka broker's log.dirs."
if [[ $log_dirs != /var/lib/kafka/data ]]; then
  if [[ $allow_ephemeral == false ]]; then
    die "Kafka log.dirs=$log_dirs. Migrate the backlog to /var/lib/kafka/data before upgrading, or explicitly pass --allow-ephemeral-kafka."
  fi
  echo "WARNING: Kafka log.dirs=$log_dirs is outside the bundled volume. The live backlog will be lost on restore." >&2
fi
offsets=$("${kafka[@]}" /opt/kafka/bin/kafka-get-offsets.sh "${bootstrap[@]}" --time latest)
while IFS= read -r offset; do
  [[ $offset =~ ^[a-zA-Z0-9._-]+:[0-9]+:[0-9]+$ ]] || die "Invalid Kafka partition end offset: $offset"
done <<<"$offsets"
grep -Eq '^rum-events-v1:[0-9]+:[0-9]+$' <<<"$offsets" || die "No partition end offsets for rum-events-v1."

settings=$("${compose[@]}" config --environment | grep -E '^(OPENRUM_IMAGE|COMPOSE_PROJECT_NAME|OPENRUM_CLICKHOUSE_CONFIG|CLICKHOUSE_TOPOLOGY|OPENRUM_INSTALL_ID)=')
install_id=$(sed -n 's/^OPENRUM_INSTALL_ID=//p' <<<"$settings")
xml=$(sed -n 's/^OPENRUM_CLICKHOUSE_CONFIG=//p' <<<"$settings")
topology=$(sed -n 's/^CLICKHOUSE_TOPOLOGY=//p' <<<"$settings")
[[ -z $install_id || $install_id =~ ^[a-f0-9]{48}$ ]] || die "Invalid OPENRUM_INSTALL_ID."
layout="${xml:-openrum-cluster.xml}:${topology:-auto}"
[[ $layout =~ ^[a-zA-Z0-9_.-]+:[a-zA-Z0-9_-]+$ ]] || die "Invalid ClickHouse configuration."
image=$(sed -n 's/^OPENRUM_IMAGE=//p' <<<"$settings")
[[ -n $image ]] || die "Cannot determine OPENRUM_IMAGE."
# Resolve the exact helper before stopping the stack or creating any volumes.
# Use its immutable local ID throughout, even if the tag changes during the run.
helper=alpine:3.24
if ! helper_id=$(docker image inspect --format '{{.Id}}' "$helper" 2>/dev/null); then
  docker pull "$helper" >/dev/null ||
    die "Cannot pull $helper. Load a trusted copy of $helper into this Docker context and retry."
  helper_id=$(docker image inspect --format '{{.Id}}' "$helper") || die "Cannot inspect $helper after pulling it."
fi
[[ $helper_id =~ ^sha256:[0-9a-f]{64}$ ]] || die "Cannot identify the local $helper image."
umask 077
mkdir -m 700 "$backup_dir"

resume_needed=false
cleanup() {
  local status=$?
  trap - EXIT
  if [[ $resume_needed == true ]]; then
    "${compose[@]}" up -d --wait || status=1
  fi
  if ((status != 0)); then rm -rf -- "$backup_dir"; fi
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

{
  printf 'BACKUP_TIME=%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  printf 'OPENRUM_PROXY=%s\nOPENRUM_IMAGE=%s\n' "$proxy_mode" "$image"
  printf 'OPENRUM_INSTALL_ID=%s\nCLICKHOUSE_LAYOUT=%s\n' "$install_id" "$layout"
  for file in "${files[@]}"; do printf 'COMPOSE_FILE=%s\n' "${file##*/}"; done
  printf 'VOLUMES=%s\nKAFKA_LOG_DIRS=%s\n' "${volumes[*]}" "$log_dirs"
  while IFS= read -r offset; do printf 'KAFKA_END_OFFSET=%s\n' "$offset"; done <<<"$offsets"
} >"$backup_dir/MANIFEST"
chmod 600 "$backup_dir/MANIFEST"

resume_needed=true
"${compose[@]}" stop
for name in "${volumes[@]}"; do
  engine_name=$(volume_name "$name")
  docker run --rm --pull=never --mount "type=volume,src=$engine_name,dst=/data,readonly" \
    "$helper_id" tar -czf - -C /data . >"$backup_dir/$name.tgz"
done
"${compose[@]}" up -d --wait
resume_needed=false

# Consume the entire tar stream so a truncated archive also fails with pipefail.
(
  cd "$backup_dir"
  if [[ $log_dirs == /var/lib/kafka/data ]]; then
    tar -tzf kafka-data.tgz | awk '
      $0 == "./meta.properties" { meta = 1 }
      $0 == "./__cluster_metadata-0/" { cluster = 1 }
      /^\.\/rum-events-v1-[0-9]+\/$/ { partition = 1 }
      END { exit !(meta && cluster && partition) }
    ' || die "Invalid kafka-data.tgz: expected ./meta.properties, ./__cluster_metadata-0/ and a ./rum-events-v1-<partition>/ directory."
  else
    tar -tzf kafka-data.tgz >/dev/null
  fi
  sha256sum MANIFEST ./*.tgz >SHA256SUMS
)
echo "Backup created at $backup_dir. Encrypt and copy it off-host, together with .env.production."
