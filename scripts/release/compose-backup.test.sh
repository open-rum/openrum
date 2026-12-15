#!/usr/bin/env bash
# Exercise the released script entry points with a Docker CLI fixture. Archives
# and checksums are real; these tests do not start containers or need a daemon.
set -euo pipefail

docker_fixture() {
  local files="" env_file="" mode=caddy name mount owner="" arg
  case "$1" in
    ps)
      printf '%s\n' "$LABELS"
      ;;
    compose)
      shift
      while (($#)); do
        case "$1" in
          --env-file) env_file=$2; shift 2 ;;
          -p | --profile) shift 2 ;;
          -f)
            files+="${2}"$'\n'
            [[ $2 != */production.external-proxy.yml ]] || mode=external
            shift 2
            ;;
          *) break ;;
        esac
      done
      if [[ $* == 'config --environment' ]]; then
        printf 'COMPOSE_PROJECT_NAME=fixture\nOPENRUM_IMAGE=fixture/image:1\n'
        sed -n -e '/^OPENRUM_INSTALL_ID=/p' -e '/^OPENRUM_CLICKHOUSE_CONFIG=/p' -e '/^CLICKHOUSE_TOPOLOGY=/p' "$env_file"
        return
      fi
      [[ $files == "$EXPECTED_FILES" ]] || {
        echo "Unexpected -f list: $files" >&2
        return 1
      }
      printf 'compose %s\n' "$*" >>"$trace"
      case "$*" in
        'config --services')
          printf 'openrum\nkafka\n'
          if [[ $mode == caddy ]]; then echo edge; fi
          ;;
        config)
          echo 'volumes:'
          for name in postgres-data clickhouse-data clickhouse-logs kafka-data redis-data caddy-data caddy-config; do
            printf '  %s:\n    name: "engine_%s"\n' "$name" "$name"
          done
          ;;
        'exec -T kafka '*kafka-configs.sh*) printf '  log.dirs=%s sensitive=false synonyms={}\n' "$KAFKA_DIR" ;;
        'exec -T kafka '*kafka-get-offsets.sh*) printf '%s\n' "$OFFSETS" ;;
        'ps -q kafka') echo broker-id ;;
        'ps -aq') printf '%s' "$EXISTING_CONTAINER" ;;
        stop | 'up -d --wait') ;;
        *)
          echo "Unexpected compose command: $*" >&2
          return 1
          ;;
      esac
      ;;
    volume)
      name=${!#}
      printf 'volume %s %s\n' "$2" "$name" >>"$trace"
      case "$2" in
        inspect)
          [[ -f $work/engine/$name ]] || return 1
          if [[ $3 == --format ]]; then cat "$work/engine/$name"; fi
          ;;
        create)
          for arg in "$@"; do
            if [[ $arg == net.openrum.restore=* ]]; then owner=${arg#*=}; fi
          done
          if [[ $name == "$RACE_VOLUME" ]]; then owner=another-restore; fi
          if [[ ! -e $work/engine/$name ]]; then printf '%s' "$owner" >"$work/engine/$name"; fi
          ;;
        rm) rm "$work/engine/$name" ;;
        *) return 1 ;;
      esac
      ;;
    inspect) printf '%s\n' "$KAFKA_VOLUME" ;;
    image)
      [[ $* == "image inspect --format {{.Id}} alpine:3.24" && -e $work/cached ]] || return 1
      printf 'sha256:%064d\n' 42
      ;;
    pull)
      printf '%s\n' "$*" >>"$trace"
      [[ $* == 'pull alpine:3.24' && -e $work/online ]] || return 1
      touch "$work/cached"
      ;;
    run)
      [[ $* == *--pull=never* && $* == *"$(printf 'sha256:%064d' 42) tar "* ]] || return 1
      shift
      while [[ $1 != --mount ]]; do shift; done
      mount=${2#*src=engine_}
      name=${mount%%,*}
      printf 'archive %s\n' "$name" >>"$trace"
      [[ $name != "$FAIL_ARCHIVE" ]] || return 1
      if [[ $2 == *,readonly ]]; then
        tar -czf - -C "$work/source/$name" .
      else
        mkdir -p "$work/restored/$name"
        tar -xzf - -C "$work/restored/$name"
      fi
      ;;
    *)
      echo "Unexpected docker command: $*" >&2
      return 1
      ;;
  esac
}

if [[ ${0##*/} == docker ]]; then
  docker_fixture "$@"
  exit
fi

test_dir=$(cd "$(dirname "$0")" && pwd)
sandbox=$(mktemp -d)
trap 'rm -rf -- "$sandbox"' EXIT
mkdir "$sandbox/bin"
ln -s "$test_dir/compose-backup.test.sh" "$sandbox/bin/docker"
export PATH="$sandbox/bin:$PATH"
export LABELS EXPECTED_FILES KAFKA_DIR KAFKA_VOLUME OFFSETS EXISTING_CONTAINER FAIL_ARCHIVE work trace
export RACE_VOLUME
unset COMPOSE_PROJECT_NAME OPENRUM_CLICKHOUSE_CONFIG CLICKHOUSE_TOPOLOGY OPENRUM_INSTALL_ID
unset OPENRUM_MASTER_KEY POSTGRES_PASSWORD CLICKHOUSE_PASSWORD
required=(postgres-data clickhouse-data clickhouse-logs kafka-data redis-data)

setup_case() {
  work=$(mktemp -d "$sandbox/case.XXXXXX")
  bundle="$work/bundle with spaces"
  mkdir -p "$work/engine" "$bundle"
  cp "$test_dir"/../../deploy/compose/{backup,restore}-production.sh "$bundle/"
  base="$bundle/production.compose.yml"
  external="$bundle/production.external-proxy.yml"
  custom="$bundle/local override.yml"
  touch "$base" "$external" "$custom"
  printf 'OPENRUM_PROXY=caddy\n' >"$bundle/.env.production"
  # Any attempt to source the env file fails this test.
  printf 'touch "%s"\n' "$work/env-was-sourced" >>"$bundle/.env.production"
  LABELS=""
  expected_files "$base"
  KAFKA_DIR=/var/lib/kafka/data
  KAFKA_VOLUME=engine_kafka-data
  OFFSETS=$'rum-events-v1:0:19\nrum-events-v1:1:0\nrum-events-v1.dlq:0:2'
  EXISTING_CONTAINER=""
  FAIL_ARCHIVE=""
  RACE_VOLUME=""
  trace="$work/commands"
  : >"$trace"
  touch "$work/cached"
  archive="$work/snapshot"
  for name in "${required[@]}" caddy-data caddy-config; do
    mkdir -p "$work/source/$name"
    touch "$work/engine/engine_$name"
  done
  kafka="$work/source/kafka-data"
  mkdir "$kafka/__cluster_metadata-0" "$kafka/rum-events-v1-10"
  touch "$kafka/meta.properties" "$work/source/postgres-data/sentinel"
}

expected_files() {
  EXPECTED_FILES=""
  local file
  for file in "$@"; do EXPECTED_FILES+="$file"$'\n'; done
}

backup() { bash "$bundle/backup-production.sh" "$@" "$archive"; }
restore() { bash "$bundle/restore-production.sh" "$@" "$archive"; }
fresh_target() { rm -f "$work/engine/"*; }
fail() {
  echo "$*" >&2
  exit 1
}
expect_failure() {
  local message=$1
  shift
  if "$@" >"$work/output" 2>&1; then fail "Expected failure: $*"; fi
  [[ -z $message ]] || grep -Fq -- "$message" "$work/output" || {
    cat "$work/output" >&2
    fail "Missing diagnostic: $message"
  }
}
before_stop() {
  if grep -Fxq 'compose stop' "$trace"; then fail "Stopped before preflight completed"; fi
  [[ ! -e $archive ]] || fail "Incomplete backup directory survived"
}
checksums() { (cd "$archive" && sha256sum -c SHA256SUMS >/dev/null); }

offline_helper() {
  backup
  fresh_target
  restore
  if grep -q '^pull ' "$trace"; then fail "A cached helper triggered a registry request"; fi
  [[ -f $work/restored/postgres-data/sentinel ]]
}

missing_helper() {
  rm "$work/cached"
  expect_failure 'Cannot pull alpine:3.24' backup
  before_stop
  touch "$work/online"
  backup
  checksums
  fresh_target
  rm "$work/cached" "$work/online"
  expect_failure 'Cannot pull alpine:3.24' restore
  if grep -q '^volume create' "$trace"; then fail "Created a volume before acquiring the helper"; fi
  touch "$work/online"
  restore
  [[ $(grep -Fxc 'pull alpine:3.24' "$trace") == 4 ]]
}

labels_and_manifest() {
  sed -i.bak 's/=caddy/=external/' "$bundle/.env.production"
  LABELS="$base,$external,$custom"
  expected_files "$base" "$external" "$custom"
  backup
  checksums
  [[ -n $(find "$archive/MANIFEST" -perm 0600) && ! -e $archive/caddy-data.tgz ]]
  [[ ! -e $work/env-was-sourced ]]
  grep -Fx 'OPENRUM_PROXY=external' "$archive/MANIFEST"
  grep -Fx 'OPENRUM_IMAGE=fixture/image:1' "$archive/MANIFEST"
  grep -Fx "VOLUMES=${required[*]}" "$archive/MANIFEST"
  grep -Eq '^BACKUP_TIME=[[:digit:]-]+T[[:digit:]:]+Z$' "$archive/MANIFEST"
  diff -u <(printf '%s\n' "${base##*/}" "${external##*/}" "${custom##*/}") \
    <(sed -n 's/^COMPOSE_FILE=//p' "$archive/MANIFEST")
  diff -u <(printf '%s\n' "$OFFSETS") <(sed -n 's/^KAFKA_END_OFFSET=//p' "$archive/MANIFEST")
  grep -Fx 'compose stop' "$trace"
  grep -Fx 'compose up -d --wait' "$trace"
  grep -Eq '  (\./)?MANIFEST$' "$archive/SHA256SUMS"
  fresh_target
  LABELS=""
  : >"$bundle/.env.production"
  mv "$custom" "$work/renamed.yml"
  expect_failure 'Repeat --compose-file' restore
  expected_files "$base" "$external" "$work/renamed.yml"
  restore --compose-file "$base" --compose-file "$external" --compose-file "$work/renamed.yml"
  fresh_target
  mv "$work/renamed.yml" "$custom"
  expected_files "$base" "$external" "$custom"
  EXISTING_CONTAINER=stopped-container
  expect_failure 'containers already exist' restore
  EXISTING_CONTAINER=""
  restore >"$work/start"
  grep -Fq "$(printf '%q' "$custom") up -d --wait" "$work/start"
  [[ -f $work/restored/postgres-data/sentinel && ! -e $work/engine/engine_caddy-data ]]
}

confirm_mode_change() {
  backup
  [[ -f $archive/caddy-config.tgz && -f $archive/caddy-data.tgz ]]
  fresh_target
  printf 'OPENRUM_PROXY=external\n' >"$bundle/.env.production"
  expected_files "$base" "$external"
  expect_failure 'Pass --proxy external' restore
  [[ -z $(ls -A "$work/engine") ]]
  restore --proxy external
  [[ -f $work/engine/engine_caddy-config && -f $work/engine/engine_caddy-data ]]
}

proxy_with_live_overrides() {
  LABELS="$base,$external,$custom"
  expected_files "$base" "$external" "$custom"
  expect_failure 'proxy setting is caddy' backup --proxy caddy
  before_stop
  backup --proxy external
  diff -u <(printf '%s\n' "${base##*/}" "${external##*/}" "${custom##*/}") \
    <(sed -n 's/^COMPOSE_FILE=//p' "$archive/MANIFEST")
  grep -Fxq 'compose stop' "$trace"
  grep -Fxq 'compose up -d --wait' "$trace"

  EXISTING_CONTAINER=live-openrum
  expect_failure 'proxy setting is caddy' restore --proxy caddy
  expect_failure 'containers already exist' restore --proxy external
  grep -Fxq 'compose ps -aq' "$trace"
}

refuse_ambiguous_inputs() {
  expect_failure 'Usage:' backup --proxy invalid
  expect_failure 'Usage:' bash "$bundle/restore-production.sh" --compose-file
  expect_failure 'Usage:' restore --allow-ephemeral-kafka
  expect_failure 'Usage:' backup --proxy caddy --proxy external
  LABELS="$base,$external"
  expected_files "$base" "$external"
  expect_failure 'proxy setting is caddy' backup
  before_stop
  LABELS="$base"$'\n'"$custom"
  expect_failure 'Ambiguous Compose file labels' backup
  LABELS=""
  : >"$bundle/.env.production"
  expect_failure 'Cannot determine Compose files' backup
  before_stop
  # Explicit files take priority over both saved settings.
  LABELS="$base"
  printf 'OPENRUM_PROXY=caddy\n' >"$bundle/.env.production"
  expected_files "$base" "$external" "$custom"
  backup --compose-file "$base" --compose-file "$external" --compose-file "$custom"
  [[ ! -e $archive/caddy-config.tgz ]]
}

backup_preflight() {
  rm "$work/engine/engine_redis-data"
  expect_failure '' backup
  before_stop
  touch "$work/engine/engine_redis-data"
  KAFKA_VOLUME=old_kafka_volume
  expect_failure 'does not mount' backup
  before_stop
  KAFKA_VOLUME=engine_kafka-data
  KAFKA_DIR=/tmp/kraft-combined-logs
  rm "$kafka/meta.properties"
  rmdir "$kafka/__cluster_metadata-0" "$kafka/rum-events-v1-10"
  expect_failure 'Migrate the backlog' backup
  before_stop
  OFFSETS=""
  expect_failure 'partition end offset' backup --allow-ephemeral-kafka
  before_stop
  OFFSETS=rum-events-v1:0:21
  backup --allow-ephemeral-kafka >"$work/output" 2>&1
  grep -Fq 'backlog will be lost' "$work/output"
  checksums
  grep -Fxq "KAFKA_LOG_DIRS=$KAFKA_DIR" "$archive/MANIFEST"
  [[ $(tar -tzf "$archive/kafka-data.tgz") == ./ ]]
  fresh_target
  restore >"$work/output" 2>&1
  grep -Fq 'Kafka backlog is missing' "$work/output"
  [[ -z $(ls -A "$work/restored/kafka-data") && -f $work/restored/postgres-data/sentinel ]]

  # The same empty archive is invalid for a broker that used persistent logs.
  fresh_target
  sed -i.bak 's|^KAFKA_LOG_DIRS=.*|KAFKA_LOG_DIRS=/var/lib/kafka/data|' "$archive/MANIFEST"
  (cd "$archive" && sha256sum MANIFEST ./*.tgz >SHA256SUMS)
  expect_failure 'missing ./meta.properties' restore
  [[ -z $(ls -A "$work/engine") ]]
}

reject_incomplete_archives() {
  local entry
  for entry in meta.properties __cluster_metadata-0 rum-events-v1-10; do
    mv "$kafka/$entry" "$kafka/$entry.bak"
    : >"$trace"
    expect_failure 'Invalid kafka-data.tgz' backup --allow-ephemeral-kafka
    grep -Fxq 'compose up -d --wait' "$trace"
    [[ ! -e $archive ]]
    mv "$kafka/$entry.bak" "$kafka/$entry"
  done
  FAIL_ARCHIVE=clickhouse-data
  : >"$trace"
  expect_failure '' backup
  grep -Fxq 'compose stop' "$trace"
  grep -Fxq 'compose up -d --wait' "$trace"
  [[ ! -e $archive ]]
}

legacy_restore() {
  : >"$bundle/.env.production"
  expected_files "$base" "$external"
  mkdir "$archive"
  rm "$kafka/meta.properties"
  for name in "${required[@]}"; do
    tar -czf "$archive/$name.tgz" -C "$work/source/$name" .
  done
  (cd "$archive" && sha256sum ./*.tgz >SHA256SUMS)
  fresh_target
  rm "$archive/redis-data.tgz"
  (cd "$archive" && sha256sum ./*.tgz >SHA256SUMS)
  expect_failure 'Missing required volume redis-data' restore
  tar -czf "$archive/redis-data.tgz" -C "$work/source/redis-data" .
  (cd "$archive" && sha256sum ./*.tgz >SHA256SUMS)
  restore >"$work/output" 2>&1
  grep -Fq 'contains no Kafka backlog' "$work/output"
  [[ -f $work/engine/engine_kafka-data && ! -e $work/engine/engine_caddy-config ]]
  fresh_target
  for name in caddy-data caddy-config; do tar -czf "$archive/$name.tgz" -C "$work/source/$name" .; done
  (cd "$archive" && sha256sum ./*.tgz >SHA256SUMS)
  expected_files "$base"
  restore >"$work/output" 2>&1
  [[ -f $work/engine/engine_caddy-data && -f $work/engine/engine_caddy-config ]]
}

protect_restore_target() {
  backup
  fresh_target
  touch "$work/engine/engine_redis-data"
  expect_failure 'already exists' restore
  [[ ! -e $work/engine/engine_postgres-data ]]
  fresh_target
  FAIL_ARCHIVE=redis-data
  expect_failure '' restore
  [[ -z $(ls -A "$work/engine") ]] || fail "Failed restore left partial volumes"
  FAIL_ARCHIVE=""
  RACE_VOLUME=engine_clickhouse-data
  expect_failure 'created by another process' restore
  [[ $(cat "$work/engine/$RACE_VOLUME") == another-restore && ! -e $work/engine/engine_postgres-data ]]
  RACE_VOLUME=""
  fresh_target
  cp "$archive/SHA256SUMS" "$work/sums"
  sed '/MANIFEST$/d' "$work/sums" >"$archive/SHA256SUMS"
  expect_failure 'checksum for MANIFEST' restore
  sed '/postgres-data\.tgz$/d' "$work/sums" >"$archive/SHA256SUMS"
  expect_failure 'checksum for postgres-data.tgz' restore
  cp "$work/sums" "$archive/SHA256SUMS"
  echo 'tamper' >>"$archive/MANIFEST"
  expect_failure 'MANIFEST' restore
  [[ -z $(ls -A "$work/engine") ]]
}

restore_identity() {
  local env_file="$bundle/.env.production"
  printf 'OPENRUM_INSTALL_ID=%048d\nOPENRUM_CLICKHOUSE_CONFIG=openrum-standalone.xml\nCLICKHOUSE_TOPOLOGY=auto\n' 1 >>"$env_file"
  backup
  checksums
  grep -Fxq 'CLICKHOUSE_LAYOUT=openrum-standalone.xml:auto' "$archive/MANIFEST"
  fresh_target
  OPENRUM_CLICKHOUSE_CONFIG=openrum-cluster.xml expect_failure 'Conflicting OPENRUM_CLICKHOUSE_CONFIG' restore
  OPENRUM_MASTER_KEY=unexpected expect_failure 'Conflicting OPENRUM_MASTER_KEY' restore
  cp "$env_file" "$work/original"
  sed 's/0001$/0002/' "$work/original" >"$env_file"
  expect_failure 'Installation mismatch' restore
  sed '/^OPENRUM_CLICKHOUSE_CONFIG=/d' "$work/original" >"$env_file"
  expect_failure 'layout mismatch' restore
  sed 's/TOPOLOGY=auto/TOPOLOGY=replicated/' "$work/original" >"$env_file"
  expect_failure 'layout mismatch' restore
  [[ -z $(ls -A "$work/engine") ]]
  cp "$work/original" "$env_file"
  restore
  fresh_target
  sed -i.bak '/^OPENRUM_INSTALL_ID=/d; /^CLICKHOUSE_LAYOUT=/d' "$archive/MANIFEST"
  (cd "$archive" && sha256sum MANIFEST ./*.tgz >SHA256SUMS)
  expect_failure 'Installation mismatch' restore
  [[ -z $(ls -A "$work/engine") ]]
}

for scenario in offline_helper missing_helper restore_identity labels_and_manifest confirm_mode_change proxy_with_live_overrides refuse_ambiguous_inputs backup_preflight \
  reject_incomplete_archives legacy_restore protect_restore_target; do
  setup_case
  "$scenario"
  echo "Passed $scenario"
done
