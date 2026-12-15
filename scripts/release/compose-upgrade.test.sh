#!/usr/bin/env bash
# Exercise deploy/compose/upgrade.sh against Docker CLI and curl fixtures. The
# scenarios cover every pre-flight gate and execution path without a daemon.
set -euo pipefail

docker_fixture() {
  local env_file="" files="" external=false image tag
  printf '%s\n' "$*" >>"$FIXTURE_DIR/argv"
  case "$1" in
    ps)
      if [[ $* == *'project"}}\t{{'*config_files* ]]; then
        if [[ -n $LABELS ]]; then printf '%s\t%s\n' "$PS_PROJECT" "$LABELS"; fi
      elif [[ $* == *config_files* ]]; then
        printf '%s\n' "$LABELS"
      elif [[ $* == *--all* && -z $OPENRUM_ID ]]; then
        printf '%s' "$STOPPED_ID"
      else
        printf '%s' "$OPENRUM_ID"
      fi
      ;;
    inspect)
      if [[ $* == *Health* ]]; then
        echo "$HEALTH"
      elif [[ $* == *'json .Config.Env'* ]]; then
        [[ -z $INSPECT_FAIL ]] || return 1
        if [[ $RUNNING_KEY == absent ]]; then
          echo '["PATH=/usr/bin"]'
        else
          printf '["PATH=/usr/bin","OPENRUM_MASTER_KEY=%s"]\n' "$RUNNING_KEY"
        fi
      else
        printf 'PATH=/usr/bin\nOPENRUM_MASTER_KEY=%s\n' "$RUNNING_KEY"
      fi
      ;;
    compose)
      shift
      while (($#)); do
        case "$1" in
          --env-file) env_file=$2 && shift 2 ;;
          -p | --project-directory) shift 2 ;;
          -f)
            files+=" ${2##*/}"
            [[ $2 != */production.external-proxy.yml ]] || external=true
            shift 2
            ;;
          *) break ;;
        esac
      done
      printf 'compose%s :: %s\n' "$files" "$*" >>"$trace"
      image=$(sed -n 's/^OPENRUM_IMAGE=//p' "$env_file" | tr -d "\r\"'")
      tag=${image##*:}
      case "$*" in
        'config --environment') printf 'COMPOSE_PROJECT_NAME=openrum-production\nOPENRUM_IMAGE=%s\n' "$image" ;;
        'config --services')
          printf 'postgres\nclickhouse\nkafka\nredis\nopenrum\n'
          if [[ $external == false ]]; then echo edge; fi
          ;;
        'config --format json openrum')
          [[ -z $RENDER_FAIL ]] || return 1
          local key
          key=$(sed -n 's/^OPENRUM_MASTER_KEY=//p' "$env_file" | tr -d "\r\"'")
          printf '{"services":{"openrum":{"environment":{"OPENRUM_MASTER_KEY":"%s"}}}}\n' "${OVERRIDE_KEY-$key}"
          ;;
        'config --quiet')
          if [[ -n $CONFIG_FAIL_TAG && ${env_file##*/} == .env.production && $tag == "$CONFIG_FAIL_TAG" ]]; then return 1; fi
          ;;
        'pull --quiet') [[ -z $PULL_FAIL ]] ;;
        *version/current*)
          [[ -f $FIXTURE_DIR/running ]] || return 1
          printf '{"currentVersion":"%s"}\n' "$(cat "$FIXTURE_DIR/running")"
          ;;
        *health/ready*) [[ -z $READY_FAIL ]] ;;
        *kafka-configs.sh*)
          # An unset log.dirs reads null; the broker then writes to log.dir.
          printf '  log.dir=/tmp/kraft-combined-logs sensitive=false synonyms={DEFAULT_CONFIG:log.dir=/tmp/kraft-combined-logs}\n'
          printf '  log.dirs=%s sensitive=false synonyms={}\n' "$(cat "$FIXTURE_DIR/logdirs")"
          ;;
        *kafka-consumer-groups.sh*)
          echo 'GROUP TOPIC PARTITION CURRENT-OFFSET LOG-END-OFFSET LAG CONSUMER-ID HOST CLIENT-ID'
          printf 'openrum-consumer-v1 rum-events-v1 0 100 %s %s - - -\n' "$((100 + LAG))" "$LAG"
          printf 'openrum-consumer-v1 rum-events-v1 1 7 7 0 - - -\n'
          # Partitions that never received a message have no offsets at all.
          printf 'openrum-consumer-v1 rum-events-v1 2 - 0 - - - -\n'
          # A partition without any offsets cannot be measured.
          if [[ -n $UNKNOWN_OFFSETS ]]; then printf 'openrum-consumer-v1 rum-events-v1 3 - - - - - -\n'; fi
          printf 'openrum-consumer-v1 rum-events-v1 4 - %s - - - -\n' "$UNCOMMITTED"
          ;;
        *pg_isready*) ;;
        *pg_dump*)
          [[ -z $PG_DUMP_FAIL ]] || return 1
          printf 'PGDMP fixture archive\n'
          ;;
        'exec -T postgres pg_restore --list')
          [[ -n $(cat) ]] || return 1
          printf ';\n215; 1259 16386 TABLE public users openrum\n'
          ;;
        'up -d --wait --wait-timeout '*' --no-deps --force-recreate '*) ;;
        'up -d --wait --wait-timeout '*)
          [[ -z $UP_FAIL ]] || return 1
          printf '%s\n' "${REPORTED_VERSION:-v$tag}" >"$FIXTURE_DIR/running"
          echo /var/lib/kafka/data >"$FIXTURE_DIR/logdirs"
          ;;
        *)
          echo "Unexpected compose command: $*" >&2
          return 1
          ;;
      esac
      ;;
    *)
      echo "Unexpected docker command: $*" >&2
      return 1
      ;;
  esac
}

# Copies file:// downloads and answers every public health probe.
curl_fixture() {
  local output="" url=""
  while (($#)); do
    case "$1" in
      -o)
        output=$2
        shift 2
        ;;
      -*) shift ;;
      *)
        url=$1
        shift
        ;;
    esac
  done
  if [[ $url == file://* ]]; then cp "${url#file://}" "$output"; fi
}

# Stands in for the bundle's backup-production.sh in full backup mode.
backup_fixture() {
  local dir=${!#} image proxy=caddy volumes=(postgres-data clickhouse-data clickhouse-logs kafka-data redis-data)
  printf 'backup %s\n' "$*" >>"$trace"
  [[ -z $FULL_BACKUP_FAIL ]] || return 1
  if [[ $* == *production.external-proxy.yml* ]]; then proxy=external; else volumes+=(caddy-data caddy-config); fi
  image=$(sed -n 's/^OPENRUM_IMAGE=//p' "$(dirname "$0")/.env.production" | tr -d "\r\"'")
  mkdir -m 700 "$dir"
  printf 'OPENRUM_PROXY=%s\nOPENRUM_IMAGE=%s\nVOLUMES=%s\n' "$proxy" "$image" "${volumes[*]}" >"$dir/MANIFEST"
  for name in "${volumes[@]}"; do
    tar -czf "$dir/$name.tgz" -C "$dir" MANIFEST
  done
  (cd "$dir" && sha256sum MANIFEST ./*.tgz >SHA256SUMS)
}

case ${0##*/} in
  docker)
    docker_fixture "$@"
    exit
    ;;
  curl)
    curl_fixture "$@"
    exit
    ;;
  backup-production.sh)
    backup_fixture "$@"
    exit
    ;;
esac

test_dir=$(cd "$(dirname "$0")" && pwd)
test_script="$test_dir/compose-upgrade.test.sh"
compose_dir=$(cd "$test_dir/../../deploy/compose" && pwd)
sandbox=$(cd "$(mktemp -d)" && pwd -P)
trap 'rm -rf -- "$sandbox"' EXIT
mkdir "$sandbox/bin"
ln -s "$test_script" "$sandbox/bin/docker"
ln -s "$test_script" "$sandbox/bin/curl"
export PATH="$sandbox/bin:$PATH"
export OPENRUM_UPGRADE_POLL_SECONDS=0
export LABELS PS_PROJECT UNKNOWN_OFFSETS OPENRUM_ID HEALTH RUNNING_KEY LAG UNCOMMITTED CONFIG_FAIL_TAG PULL_FAIL READY_FAIL PG_DUMP_FAIL
export STOPPED_ID INSPECT_FAIL RENDER_FAIL
unset OVERRIDE_KEY
export UP_FAIL REPORTED_VERSION FULL_BACKUP_FAIL FIXTURE_DIR trace
unset COMPOSE_PROJECT_NAME OPENRUM_CLICKHOUSE_CONFIG CLICKHOUSE_TOPOLOGY OPENRUM_INSTALL_ID
unset OPENRUM_MASTER_KEY POSTGRES_PASSWORD CLICKHOUSE_PASSWORD

bundle_files=(production.compose.yml production.external-proxy.yml production.Caddyfile
  clickhouse/config.d/openrum-cluster.xml clickhouse/config.d/openrum-standalone.xml
  .env.production.example init.sh restore-production.sh README.md upgrade.sh)

fail() {
  echo "$*" >&2
  exit 1
}

# Writes an UPGRADE manifest for the bundle files present in $1.
write_manifest() {
  local dir=$1 version=$2 rel
  shift 2
  {
    printf 'FORMAT=1\nVERSION=%s\nIMAGE=ghcr.io/open-rum/openrum:%s\nMIN_FROM_VERSION=0.3.0\n' "$version" "$version"
    printf 'NOTES_URL=https://example.test/v%s\nUPGRADE_DOCS_URL=https://example.test/upgrades\n' "$version"
    for rel in "$@"; do printf '%s\n' "$rel"; done
    for rel in "${bundle_files[@]}" backup-production.sh; do
      [[ -f $dir/$rel ]] || continue
      printf 'FILE=%s  %s\n' "$(sha256sum "$dir/$rel" | awk '{print $1}')" "$rel"
    done
  } >"$dir/UPGRADE"
}

setup_case() {
  work=$(mktemp -d "$sandbox/case.XXXXXX")
  FIXTURE_DIR=$work
  install="$work/${1:-install}"
  bundle="$work/openrum-compose-0.3.2"
  override="$work/custom/override.yml"
  trace="$work/trace"
  mkdir -p "$install" "$bundle" "$work/custom"
  for rel in "${bundle_files[@]}"; do
    mkdir -p "$bundle/$(dirname "$rel")" "$install/$(dirname "$rel")"
    if [[ $rel == README.md ]]; then echo "Bundle 0.3.2" >"$bundle/$rel"; else cp -p "$compose_dir/$rel" "$bundle/$rel"; fi
    cp -p "$bundle/$rel" "$install/$rel"
  done
  echo "Bundle 0.3.1" >"$install/README.md"
  echo '# 0.3.1' >>"$install/production.compose.yml"
  ln -s "$test_script" "$bundle/backup-production.sh"
  cp "$compose_dir/backup-production.sh" "$install/backup-production.sh"
  write_manifest "$install" 0.3.1
  write_manifest "$bundle" 0.3.2
  echo 'services: {}' >"$override"
  cat >"$install/.env.production" <<EOF
# Generated by OpenRUM init.sh.
OPENRUM_DOMAIN=rum.example.com
OPENRUM_PROXY=caddy
OPENRUM_IMAGE=ghcr.io/open-rum/openrum:0.3.1
POSTGRES_PASSWORD=pg-secret
CLICKHOUSE_PASSWORD=ch-secret
OPENRUM_MASTER_KEY=master-secret
SHELL_PROBE=\$(touch "$work/env-was-sourced")
EOF
  chmod 600 "$install/.env.production"
  LABELS="$install/production.compose.yml,$override"
  OPENRUM_ID=openrum-container
  HEALTH=healthy
  STOPPED_ID=""
  INSPECT_FAIL=""
  RENDER_FAIL=""
  RUNNING_KEY=master-secret
  LAG=0
  UNCOMMITTED=0
  UNKNOWN_OFFSETS=""
  PS_PROJECT=openrum-production
  CONFIG_FAIL_TAG=""
  PULL_FAIL=""
  READY_FAIL=""
  PG_DUMP_FAIL=""
  UP_FAIL=""
  REPORTED_VERSION=""
  FULL_BACKUP_FAIL=""
  echo v0.3.1 >"$work/running"
  echo /var/lib/kafka/data >"$work/logdirs"
  : >"$trace"
  fingerprint >"$work/before"
}

# Every file in the deployment directory, upgrade state and backups included.
everything() {
  (cd "$install" && find . -type f | LC_ALL=C sort | while IFS= read -r file; do
    printf '%s %s\n' "$(sha256sum "$file" | awk '{print $1}')" "$file"
  done)
}

fingerprint() {
  (cd "$install" && find . \( -path ./.upgrade -o -path ./backups \) -prune -o -type f -print | LC_ALL=C sort |
    while IFS= read -r file; do printf '%s %s\n' "$(sha256sum "$file" | awk '{print $1}')" "$file"; done)
}

apply() { bash "$bundle/upgrade.sh" --install-dir "$install" "$@"; }
expect_failure() {
  local message=$1
  shift
  if "$@" >"$work/output" 2>&1 </dev/null; then
    cat "$work/output" >&2
    fail "Expected failure: $*"
  fi
  grep -Fq -- "$message" "$work/output" || {
    cat "$work/output" >&2
    fail "Missing diagnostic: $message"
  }
}
succeed() {
  "$@" >"$work/output" 2>&1 </dev/null || {
    cat "$work/output" >&2
    tail -n 5 "$trace" >&2
    fail "Expected success: $*"
  }
}
unchanged() {
  diff -u "$work/before" <(fingerprint) || fail "The deployment directory changed"
  if grep -Fq 'up -d' "$trace"; then fail "Containers were recreated"; fi
}
traced() { grep -Fq -- "$1" "$trace" || fail "Missing command: $1"; }
not_traced() { if grep -Fq -- "$1" "$trace"; then fail "Unexpected command: $1"; fi; }
backup_path() { find "$install/backups" -mindepth 1 -maxdepth 1 -type d; }
mode_of() { stat -c %a "$1" 2>/dev/null || stat -f %Lp "$1"; }

control_plane_upgrade() {
  succeed apply --yes
  grep -Fq 'Backup mode:    control-plane' "$work/output"
  grep -Fq 'OpenRUM 0.3.2 is running and healthy' "$work/output"
  # Only the image line changes and the file stays private.
  diff <(sed 's/^OPENRUM_IMAGE=.*//' "$work/before.env") <(sed 's/^OPENRUM_IMAGE=.*//' "$install/.env.production")
  grep -Fxq 'OPENRUM_IMAGE=ghcr.io/open-rum/openrum:0.3.2' "$install/.env.production"
  [[ $(mode_of "$install/.env.production") == 600 ]]
  [[ ! -e $work/env-was-sourced ]] || fail ".env.production was sourced"
  if grep -Fq 'master-secret' "$work/output" "$install/.upgrade/0.3.2/upgrade.log"; then fail "A secret was logged"; fi
  local backup
  backup=$(backup_path)
  grep -Fxq 'BACKUP_MODE=control-plane' "$backup/MANIFEST"
  grep -Fxq 'OPENRUM_IMAGE=ghcr.io/open-rum/openrum:0.3.1' "$backup/MANIFEST"
  grep -Fxq "COMPOSE_FILE=$override" "$backup/MANIFEST"
  [[ $(mode_of "$backup/postgres.dump") == 600 && $(mode_of "$backup/MANIFEST") == 600 ]]
  (cd "$backup" && sha256sum -c SHA256SUMS >/dev/null)
  not_traced ':: stop'
  not_traced 'backup '
  for rel in "${bundle_files[@]}"; do cmp -s "$bundle/$rel" "$install/$rel" || fail "$rel was not replaced"; done
  cmp -s "$bundle/UPGRADE" "$install/UPGRADE"
  [[ -x $install/upgrade.sh ]]
  grep -Fxq 'STAGE=done' "$install/.upgrade/0.3.2/STATE"
  # The running files, user override included, drive every step in order.
  traced 'compose production.compose.yml override.yml :: up -d --wait --wait-timeout 900'
  [[ $(grep -n 'pg_dump' "$trace" | cut -d: -f1) -lt $(grep -n ':: up -d' "$trace" | head -n 1 | cut -d: -f1) ]]
  traced ':: pull --quiet'
  not_traced 'force-recreate'
  grep -Fq 'v0.3.2' "$work/running"
}

full_backup_upgrade() {
  echo 'OPENRUM_HTTP_PORT=8090' >>"$install/.env.production"
  sed -i.bak 's/^OPENRUM_PROXY=caddy$/OPENRUM_PROXY=external/' "$install/.env.production"
  rm "$install/.env.production.bak"
  printf 'OPENRUM_CLICKHOUSE_CONFIG=openrum-standalone.xml\nCLICKHOUSE_TOPOLOGY=auto\nOPENRUM_INSTALL_ID=%048d\n' 1 >>"$install/.env.production"
  cp "$install/.env.production" "$work/standalone.env"
  LABELS="$install/production.compose.yml,$install/production.external-proxy.yml"
  succeed apply --yes --backup-mode full --backup-dir "$work/full-backup"
  diff <(sed '/^OPENRUM_IMAGE=/d' "$work/standalone.env") <(sed '/^OPENRUM_IMAGE=/d' "$install/.env.production")
  grep -Fq 'Backup mode:    full' "$work/output"
  traced "backup --compose-file $install/production.compose.yml --compose-file $install/production.external-proxy.yml $work/full-backup"
  not_traced 'pg_dump'
  grep -Fxq 'BACKUP_MODE=full' "$install/.upgrade/0.3.2/STATE"
  # The backup script read the deployment's settings through its own directory.
  grep -Fxq 'OPENRUM_IMAGE=ghcr.io/open-rum/openrum:0.3.1' "$work/full-backup/MANIFEST"
  traced 'compose production.compose.yml production.external-proxy.yml :: up -d --wait'
}

fetch_release() {
  cp "$compose_dir/upgrade.sh" "$install/upgrade.sh"
  write_manifest "$install" 0.3.1
  fingerprint >"$work/before"
  mkdir -p "$work/release/v0.3.2"
  tar -czf "$work/release/v0.3.2/openrum-compose-0.3.2.tar.gz" -C "$work" openrum-compose-0.3.2
  (cd "$work/release/v0.3.2" && sha256sum openrum-compose-0.3.2.tar.gz >SHA256SUMS)
  export OPENRUM_RELEASE_BASE_URL="file://$work/release"
  expect_failure 'Cannot download' bash "$install/upgrade.sh" --to 0.3.3 --yes
  echo "0000000000000000000000000000000000000000000000000000000000000000  openrum-compose-0.3.2.tar.gz" \
    >"$work/release/v0.3.2/SHA256SUMS"
  expect_failure 'Checksum mismatch' bash "$install/upgrade.sh" --to v0.3.2 --yes
  unchanged
  (cd "$work/release/v0.3.2" && sha256sum openrum-compose-0.3.2.tar.gz >SHA256SUMS)
  succeed bash "$install/upgrade.sh" --to v0.3.2 --yes
  grep -Fxq 'STAGE=done' "$install/.upgrade/0.3.2/STATE"
  [[ ! -e $install/.upgrade/lock ]] || fail "The lock was left behind"
  # An offline bundle without SHA256SUMS is applied with a warning.
  rm -rf "$install/.upgrade/0.3.2"
  echo v0.3.1 >"$work/running"
  sed -i.bak 's/openrum:0.3.2/openrum:0.3.1/' "$install/.env.production"
  rm "$install/.env.production.bak"
  rm -rf "$install/backups"
  cp "$work/release/v0.3.2/openrum-compose-0.3.2.tar.gz" "$work/offline.tar.gz"
  succeed bash "$install/upgrade.sh" --bundle "$work/offline.tar.gz" --yes
  grep -Fq 'integrity was not verified' "$work/output"
  unset OPENRUM_RELEASE_BASE_URL
}

version_gates() {
  echo v0.2.0 >"$work/running"
  sed -i.bak 's/openrum:0.3.1/openrum:0.2.0/' "$install/.env.production"
  expect_failure 'upgrades from 0.3.0 or later' apply --yes
  grep -Fq 'Upgrade to an intermediate release first' "$work/output"
  cp "$install/.env.production.bak" "$install/.env.production"
  rm "$install/.env.production.bak"
  echo v0.3.2 >"$work/running"
  expect_failure 'OPENRUM_IMAGE is 0.3.1 but OpenRUM 0.3.2 is running' apply --yes
  echo v0.4.0 >"$work/running"
  sed -i.bak 's/openrum:0.3.1/openrum:0.4.0/' "$install/.env.production"
  expect_failure 'Downgrades are not supported' apply --yes
  cp "$install/.env.production.bak" "$install/.env.production"
  echo development >"$work/running"
  expect_failure 'development build' apply --yes
  echo v0.3.1 >"$work/running"
  sed -i.bak 's|^OPENRUM_IMAGE=.*|OPENRUM_IMAGE=openrum-production:local|' "$install/.env.production"
  expect_failure 'not an OpenRUM release image' apply --yes
  printf 'OPENRUM_IMAGE=ghcr.io/open-rum/openrum:0.3.1\n' >>"$install/.env.production"
  expect_failure 'exactly one OPENRUM_IMAGE line' apply --yes
  cp "$install/.env.production.bak" "$install/.env.production"
  rm "$install/.env.production.bak"
  touch "$work/custom/production.build.yml"
  LABELS="$install/production.compose.yml,$work/custom/production.build.yml"
  expect_failure 'builds OpenRUM from source' apply --yes
  LABELS="$work/custom/production.compose.yml"
  cp "$install/production.compose.yml" "$work/custom/production.compose.yml"
  expect_failure 'Run the upgrade for the directory the stack was started from' apply --yes
  LABELS="$install/production.compose.yml"
  OPENRUM_ID=""
  expect_failure 'OpenRUM is not running' apply --yes
  OPENRUM_ID=openrum-container
  HEALTH=unhealthy
  expect_failure 'not healthy' apply --yes
  HEALTH=healthy
  expect_failure 'Confirmation needed' apply
  fingerprint >"$work/before"
  unchanged
  [[ ! -d $install/backups ]] || fail "A gate left a backup behind"
  echo v0.3.2 >"$work/running"
  sed -i.bak 's/openrum:0.3.1/openrum:0.3.2/' "$install/.env.production"
  rm "$install/.env.production.bak"
  succeed apply --yes
  grep -Fq 'already running. Nothing to do' "$work/output"
}

master_key_gates() {
  local option message='OPENRUM_MASTER_KEY is missing or differs'
  for option in --check --yes; do
    RUNNING_KEY=wrong-secret expect_failure "$message" apply "$option"
    OVERRIDE_KEY=wrong-override expect_failure "$message" apply "$option"
    OVERRIDE_KEY="" expect_failure "$message" apply "$option"
    INSPECT_FAIL=1 expect_failure 'Cannot verify OPENRUM_MASTER_KEY' apply "$option"
    RENDER_FAIL=1 expect_failure 'Cannot verify OPENRUM_MASTER_KEY' apply "$option"
    OPENRUM_ID=$'one\ntwo' expect_failure 'Multiple openrum containers' apply "$option"
    if grep -Eq 'wrong-secret|master-secret|wrong-override' "$trace" "$work/argv" "$install/.upgrade/0.3.2/upgrade.log"; then
      fail "A master key reached a command or log"
    fi
  done
  RUNNING_KEY=wrong-secret expect_failure "$message" bash -x "$bundle/upgrade.sh" --install-dir "$install" --yes
  if grep -Eq 'master-secret|wrong-secret' "$work/output"; then fail "A master key was printed"; fi
  unchanged
  not_traced ':: pull'
  not_traced 'pg_dump'
  # A matching override can supply a key. Legacy containers can have no key.
  sed -i.bak '/^OPENRUM_MASTER_KEY=/d' "$install/.env.production"
  expect_failure "$message" apply --check
  OVERRIDE_KEY=master-secret succeed apply --check
  RUNNING_KEY=absent succeed apply --check
  RUNNING_KEY="" succeed apply --check
  # A separately completed rotation already has the same key on both sides.
  printf 'OPENRUM_MASTER_KEY="rotated-secret"\n' >>"$install/.env.production"
  RUNNING_KEY=rotated-secret succeed apply --yes
}

environment_gates() {
  OPENRUM_CLICKHOUSE_CONFIG=openrum-standalone.xml expect_failure 'Conflicting OPENRUM_CLICKHOUSE_CONFIG' apply --yes
  OPENRUM_MASTER_KEY=unexpected expect_failure 'Conflicting OPENRUM_MASTER_KEY' apply --yes
  if grep -Fq unexpected "$work/output"; then fail "Shell override leaked"; fi
  sed -i.bak '/^CLICKHOUSE_PASSWORD=/d; s/^OPENRUM_DOMAIN=.*/OPENRUM_DOMAIN=/' "$install/.env.production"
  expect_failure 'needs these settings in .env.production: CLICKHOUSE_PASSWORD OPENRUM_DOMAIN' apply --yes
  grep -Fq 'Do not re-run init.sh' "$work/output"
  cp "$install/.env.production.bak" "$install/.env.production"
  # shellcheck disable=SC2016 # A literal Compose interpolation.
  echo 'other: ${CUSTOM_REQUIRED:?set it}' >"$override"
  expect_failure 'CUSTOM_REQUIRED' apply --yes
  echo 'services: {}' >"$override"
  sed -i.bak 's/^OPENRUM_MASTER_KEY=.*/OPENRUM_MASTER_KEY=/' "$install/.env.production"
  expect_failure 'OPENRUM_MASTER_KEY is missing or differs' apply --yes
  RUNNING_KEY=""
  cp "$install/.env.production.bak" "$install/.env.production"
  rm "$install/.env.production.bak"
  printf 'OLD_SMTP_HOST=mail.example.com\n' >>"$install/.env.production"
  write_manifest "$bundle" 0.3.2 RENAMED_ENV=OLD_SMTP_HOST:SMTP_HOST
  expect_failure 'OLD_SMTP_HOST -> SMTP_HOST' apply --yes
  write_manifest "$bundle" 0.3.2 REMOVED_ENV=OLD_SMTP_HOST
  fingerprint >"$work/before"
  : >"$trace"
  succeed apply --yes --check
  grep -Fq 'no longer reads: OLD_SMTP_HOST' "$work/output"
  grep -Fq 'Pre-flight checks passed.' "$work/output"
  unchanged
  # A dry run must not refresh any image on the host.
  not_traced ':: pull'
  not_traced 'pg_dump'
  PULL_FAIL=1
  expect_failure 'Cannot pull the images' apply --yes
  unchanged
}

drift_and_recreate() {
  echo '# local edit' >>"$install/production.Caddyfile"
  fingerprint >"$work/before"
  expect_failure 'edited locally: production.Caddyfile' apply --yes
  unchanged
  echo '<!-- tuned -->' >>"$bundle/clickhouse/config.d/openrum-cluster.xml"
  echo '# new' >>"$bundle/production.Caddyfile"
  write_manifest "$bundle" 0.3.2
  succeed apply --yes --overwrite-modified
  grep -Fq '# local edit' "$install/.upgrade/0.3.2/prev/production.Caddyfile"
  traced 'up -d --wait --wait-timeout 900 --no-deps --force-recreate clickhouse'
  traced 'up -d --wait --wait-timeout 900 --no-deps --force-recreate edge'
  [[ $(grep -n 'force-recreate clickhouse' "$trace" | cut -d: -f1) -lt $(grep -n 'force-recreate edge' "$trace" | cut -d: -f1) ]]
}

legacy_install() {
  rm "$install/UPGRADE"
  printf 'OPENRUM_IMAGE="registry.example.com/mirror/openrum:0.3.1"\r\n' >"$work/image-line"
  sed -i.bak '/^OPENRUM_IMAGE=/d' "$install/.env.production"
  rm "$install/.env.production.bak"
  cat "$work/image-line" >>"$install/.env.production"
  succeed apply --yes --wait-timeout 60
  grep -Fq 'no UPGRADE manifest' "$work/output"
  # The mirror, the quotes and the CRLF line ending are kept.
  grep -Fxq "$(printf 'OPENRUM_IMAGE="registry.example.com/mirror/openrum:0.3.2"\r')" "$install/.env.production"
  traced 'up -d --wait --wait-timeout 60'
  [[ ! -e $install/.upgrade/0.3.2/prev/UPGRADE ]]
}

kafka_gates() {
  echo null >"$work/logdirs"
  expect_failure 'Kafka keeps its log in /tmp/kraft-combined-logs' apply --yes
  if grep -Fq 'log in null' "$work/output"; then fail "null was read as a log directory"; fi
  echo /tmp/kraft-combined-logs >"$work/logdirs"
  expect_failure 'Pause incoming writes' apply --yes
  LAG=5
  expect_failure 'lag is still 5' apply --yes --ingress-paused --drain-timeout 0
  unchanged
  LAG=0
  succeed apply --yes --ingress-paused --backup-mode full
  traced 'backup --compose-file'
  traced '--allow-ephemeral-kafka'
  [[ $(cat "$work/logdirs") == /var/lib/kafka/data ]]
}

unknown_offsets() {
  # A partition reporting neither LAG nor LOG-END-OFFSET stops both Kafka paths.
  UNKNOWN_OFFSETS=1
  expect_failure 'neither LAG nor LOG-END-OFFSET' apply --yes
  echo /tmp/kraft-combined-logs >"$work/logdirs"
  expect_failure 'neither LAG nor LOG-END-OFFSET' apply --yes --ingress-paused --drain-timeout 0
  unchanged
}

empty_partitions() {
  # Partition 2 holds no messages and must not count as backlog.
  echo /tmp/kraft-combined-logs >"$work/logdirs"
  succeed apply --yes --ingress-paused --drain-timeout 0
  grep -Fxq 'STAGE=done' "$install/.upgrade/0.3.2/STATE"
}

uncommitted_backlog() {
  # A partition with messages but no committed offset still has a backlog.
  echo /tmp/kraft-combined-logs >"$work/logdirs"
  UNCOMMITTED=40
  expect_failure 'lag is still 40' apply --yes --ingress-paused --drain-timeout 0
  unchanged
}

lag_warning() {
  LAG=250000
  expect_failure 'Confirmation needed' apply --drain-timeout 0
  unchanged
  succeed apply --yes --drain-timeout 0
  grep -Fq 'consumer lag is 250000' "$work/output"
}

backup_failures() {
  PG_DUMP_FAIL=1
  expect_failure 'pg_dump failed' apply --yes
  grep -Fq 'no partial backup was kept' "$work/output"
  [[ -z $(backup_path) ]] || fail "A failed online backup was kept"
  unchanged
  PG_DUMP_FAIL=""
  FULL_BACKUP_FAIL=1
  expect_failure 'The backup failed' apply --yes --backup-mode full
  unchanged
}

restore_after_rejected_files() {
  CONFIG_FAIL_TAG=0.3.2
  expect_failure 'rejects the updated deployment files' apply --yes
  grep -Fq 'Restored the previous deployment files' "$work/output"
  unchanged
  grep -Fxq 'STAGE=restored' "$install/.upgrade/0.3.2/STATE"
  # A restored attempt starts over instead of resuming.
  CONFIG_FAIL_TAG=""
  sleep 1
  succeed apply --yes
  [[ $(find "$install/backups" -mindepth 1 -maxdepth 1 -type d | wc -l) -eq 2 ]]
}

resume_after_failed_start() {
  UP_FAIL=1
  expect_failure 'did not finish' apply --yes
  grep -Fq 'Resume:' "$work/output"
  grep -Fxq 'STAGE=applied' "$install/.upgrade/0.3.2/STATE"
  grep -Fxq 'OPENRUM_IMAGE=ghcr.io/open-rum/openrum:0.3.2' "$install/.env.production"
  UP_FAIL=""
  rm "$work/running"
  LABELS=""
  OPENRUM_ID=""
  expect_failure 'Cannot verify OPENRUM_MASTER_KEY' apply --yes
  STOPPED_ID=previous
  RUNNING_KEY=wrong-secret expect_failure 'OPENRUM_MASTER_KEY is missing or differs' apply --check
  INSPECT_FAIL=1 expect_failure 'Cannot verify OPENRUM_MASTER_KEY' apply --yes
  succeed apply --yes
  grep -Fq 'Resuming the interrupted upgrade from 0.3.1' "$work/output"
  [[ $(grep -c 'pg_dump' "$trace") -eq 1 ]] || fail "The resumed upgrade took a second backup"
  # The resumed run keeps the original Compose files, override included.
  traced 'compose production.compose.yml override.yml :: up -d --wait --wait-timeout 900'
  grep -Fxq 'STAGE=done' "$install/.upgrade/0.3.2/STATE"
}

verification_failures() {
  REPORTED_VERSION=v0.3.1
  expect_failure "reports version 'v0.3.1', not 0.3.2" apply --yes
  REPORTED_VERSION=""
  READY_FAIL=1
  expect_failure '/health/ready does not answer' apply --yes
  grep -Fq 'Rollback:' "$work/output"
}

rollback_control_plane() {
  succeed apply --yes
  cp "$install/.env.production" "$work/upgraded.env"
  if printf 'no\n' | bash "$install/upgrade.sh" --rollback >"$work/output" 2>&1; then fail "Rollback ran without confirmation"; fi
  cmp -s "$work/upgraded.env" "$install/.env.production"
  printf 'ROLLBACK\n' | bash "$install/upgrade.sh" --rollback >"$work/output" 2>&1 || {
    cat "$work/output" >&2
    fail "Rollback failed"
  }
  diff -u "$work/before" <(fingerprint)
  grep -Fq 'does not roll back ClickHouse' "$work/output"
  grep -Fq 'If uncertain, do not run these commands' "$work/output"
  grep -Fq 'dropdb' "$work/output"
  grep -Fq 'pg_restore' "$work/output"
  grep -Fq 'stop openrum edge' "$work/output"
  # The printed commands name the project even though COMPOSE_PROJECT_NAME is unset.
  grep -Fq "docker compose --env-file $install/.env.production -p openrum-production -f $install/production.compose.yml -f $override stop" "$work/output"
  if grep -Fq 'down -v' "$work/output"; then fail "Control-plane rollback suggested deleting volumes"; fi
  grep -Fxq 'STAGE=rolled-back' "$install/.upgrade/0.3.2/STATE"
}

rollback_check_and_missing_backup() {
  # Without an upgrade, a rollback check creates nothing.
  expect_failure 'No upgrade to roll back' bash "$install/upgrade.sh" --rollback --check
  [[ ! -e $install/.upgrade ]] || fail "A rollback check created .upgrade"
  succeed apply --yes
  everything >"$work/upgraded"
  succeed bash "$install/upgrade.sh" --rollback --check
  grep -Fq 'Check only: no files were changed' "$work/output"
  grep -Fq -- '-p openrum-production' "$work/output"
  diff -u "$work/upgraded" <(everything) || fail "A rollback check changed the deployment"
  # A missing backup stops the rollback before it restores anything.
  rm -rf "$(backup_path)"
  everything >"$work/upgraded"
  if printf 'ROLLBACK\n' | bash "$install/upgrade.sh" --rollback >"$work/output" 2>&1; then fail "Rolled back without a backup"; fi
  grep -Fq 'is missing. No files were changed.' "$work/output"
  diff -u "$work/upgraded" <(everything) || fail "A refused rollback changed the deployment"
}

rollback_full() {
  succeed apply --yes --backup-mode full --backup-dir "$work/full-backup"
  printf 'ROLLBACK\n' | bash "$install/upgrade.sh" --rollback >"$work/output" 2>&1 || {
    cat "$work/output" >&2
    fail "Rollback failed"
  }
  diff -u "$work/before" <(fingerprint)
  grep -Fq "docker compose --env-file $install/.env.production -p openrum-production -f $install/production.compose.yml -f $override down -v" "$work/output"
  grep -Fq "env COMPOSE_PROJECT_NAME=openrum-production bash $install/.upgrade/0.3.2/tools/restore-production.sh --compose-file $install/production.compose.yml --compose-file $override $work/full-backup" "$work/output"
  grep -Fq "$install/production.compose.yml -f $override up -d --wait" "$work/output"
  grep -Fq 'docker image inspect alpine:3.24' "$work/output"
  grep -Fq 'only restores the volumes; it does not start anything' "$work/output"
  if grep -Fq 'brings the stack up' "$work/output"; then fail "The rollback claims the restore starts the stack"; fi
  [[ -L $install/.upgrade/0.3.2/tools/.env.production ]]
}

# Runs a rollback that must be refused and leave every file as it was.
refused_rollback() {
  local message=$1
  shift
  everything >"$work/upgraded"
  if printf 'ROLLBACK\n' | bash "$install/upgrade.sh" --rollback "$@" >"$work/output" 2>&1; then
    cat "$work/output" >&2
    fail "Rollback was not refused"
  fi
  grep -Fq -- "$message" "$work/output" || {
    cat "$work/output" >&2
    fail "Missing diagnostic: $message"
  }
  grep -Fq 'No files were changed.' "$work/output"
  if grep -Fq 'down -v' "$work/output" || grep -Fq dropdb "$work/output"; then fail "A refused rollback printed restore commands"; fi
  diff -u "$work/upgraded" <(everything) || fail "A refused rollback changed the deployment"
}

rollback_verifies_control_plane_backup() {
  succeed apply --yes
  local backup
  backup=$(backup_path)
  cp "$backup/postgres.dump" "$work/dump"
  echo tampered >>"$backup/postgres.dump"
  refused_rollback 'does not match its SHA256SUMS'
  printf 'not a dump\n' >"$backup/postgres.dump"
  (cd "$backup" && sha256sum MANIFEST postgres.dump >SHA256SUMS)
  refused_rollback 'not a PostgreSQL custom-format dump'
  cp "$work/dump" "$backup/postgres.dump"
  (cd "$backup" && sha256sum MANIFEST >SHA256SUMS)
  refused_rollback 'does not cover postgres.dump'
  rm "$backup/SHA256SUMS"
  refused_rollback 'has no SHA256SUMS or MANIFEST'
}

rewrite_sums() {
  (cd "$1" && shift && sha256sum "$@" >SHA256SUMS)
}

rollback_strict_checksums() {
  succeed apply --yes
  local backup sums
  backup=$(backup_path)
  sums=$(cat "$backup/SHA256SUMS")
  # A second line for postgres.dump, even a matching one, is refused.
  printf '%s\n%s\n' "$sums" "$(grep 'postgres.dump' <<<"$sums")" >"$backup/SHA256SUMS"
  refused_rollback 'lists postgres.dump more than once'
  printf '%s\nnot a checksum line\n' "$sums" >"$backup/SHA256SUMS"
  refused_rollback 'has a malformed line'
  echo extra >"$backup/notes.txt"
  rewrite_sums "$backup" MANIFEST postgres.dump notes.txt
  refused_rollback 'lists notes.txt, which this backup should not contain'
  rm "$backup/notes.txt"
  printf '%s\n' "$sums" | sed 's/^[0-9a-f]\{64\}  \(.*postgres.dump\)$/0000000000000000000000000000000000000000000000000000000000000000  \1/' >"$backup/SHA256SUMS"
  refused_rollback 'postgres.dump does not match its SHA256SUMS line'
  printf '%s\n' "$sums" >"$backup/SHA256SUMS"
  succeed bash "$install/upgrade.sh" --rollback --check
}

# Rewrites the full backup's MANIFEST and SHA256SUMS so only the MANIFEST check fails.
full_manifest() {
  printf '%s\n' "$@" >"$work/full-backup/MANIFEST"
  (cd "$work/full-backup" && sha256sum MANIFEST ./*.tgz >SHA256SUMS)
}

rollback_verifies_full_backup() {
  succeed apply --yes --backup-mode full --backup-dir "$work/full-backup"
  local core='postgres-data clickhouse-data clickhouse-logs kafka-data redis-data'
  cp "$work/full-backup/MANIFEST" "$work/full-manifest"
  grep -Fxq 'OPENRUM_PROXY=caddy' "$work/full-manifest"
  # Every archive is on disk; only MANIFEST is wrong in each case.
  full_manifest "VOLUMES=$core caddy-data caddy-config"
  refused_rollback 'has no single OPENRUM_PROXY'
  full_manifest 'OPENRUM_PROXY=haproxy' "VOLUMES=$core caddy-data caddy-config"
  refused_rollback "Invalid proxy mode 'haproxy'"
  full_manifest 'OPENRUM_PROXY=caddy' 'VOLUMES=redis-data caddy-data caddy-config'
  refused_rollback 'does not list the required volume postgres-data'
  full_manifest 'OPENRUM_PROXY=caddy' "VOLUMES=$core"
  refused_rollback 'does not list the required volume caddy-data'
  full_manifest 'OPENRUM_PROXY=caddy' "VOLUMES=$core caddy-data caddy-data caddy-config"
  refused_rollback 'Invalid or duplicate volume caddy-data'
  full_manifest 'OPENRUM_PROXY=caddy'
  refused_rollback 'has no single VOLUMES list'
  cp "$work/full-manifest" "$work/full-backup/MANIFEST"
  (cd "$work/full-backup" && sha256sum MANIFEST ./*.tgz >SHA256SUMS)
  cp "$work/full-backup/SHA256SUMS" "$work/sums"
  # A NUL byte that line reads would drop still refuses the backup.
  { head -n 1 "$work/sums" && printf '\000' && tail -n +2 "$work/sums"; } >"$work/full-backup/SHA256SUMS"
  refused_rollback 'contains NUL bytes'
  cp "$work/sums" "$work/full-backup/SHA256SUMS"
  mv "$work/full-backup/redis-data.tgz" "$work/redis-data.tgz"
  (cd "$work/full-backup" && sha256sum MANIFEST ./*.tgz >SHA256SUMS)
  refused_rollback 'does not cover redis-data.tgz'
  cp "$work/sums" "$work/full-backup/SHA256SUMS"
  { cat "$work/redis-data.tgz" && echo truncated-copy; } >"$work/full-backup/redis-data.tgz"
  refused_rollback 'does not match its SHA256SUMS'
  mv "$work/redis-data.tgz" "$work/full-backup/redis-data.tgz"
  printf 'ROLLBACK\n' | bash "$install/upgrade.sh" --rollback >"$work/output" 2>&1 || fail "A verified full backup was refused"
}

rollback_project_detection() {
  # The deployment path has a space, as container labels then do too.
  setup_case "my install"
  succeed apply --yes
  # --project may only repeat the project the upgrade recorded.
  refused_rollback 'not other-stack. Drop --project' --project other-stack
  succeed bash "$install/upgrade.sh" --rollback --check --project openrum-production
  # A STATE written before PROJECT existed takes the project from the running stack.
  sed -i.bak '/^PROJECT=/d' "$install/.upgrade/0.3.2/STATE"
  rm "$install/.upgrade/0.3.2/STATE.bak"
  PS_PROJECT=custom-stack
  succeed bash "$install/upgrade.sh" --rollback --check
  grep -Fq -- '-p custom-stack -f' "$work/output"
  # Without containers or settings naming it, the project is never guessed.
  LABELS=""
  refused_rollback 'Re-run with --project <name>'
  succeed bash "$install/upgrade.sh" --rollback --check --project my-stack
  grep -Fq -- '-p my-stack -f' "$work/output"
  printf 'COMPOSE_PROJECT_NAME=from-env\n' >>"$install/.env.production"
  succeed bash "$install/upgrade.sh" --rollback --check
  grep -Fq -- '-p from-env -f' "$work/output"
}

refuse_bad_bundles() {
  echo tampered >>"$bundle/production.compose.yml"
  expect_failure 'does not match its checksum' apply --yes
  write_manifest "$bundle" 0.3.2
  sed -i.bak 's/^FORMAT=1$/FORMAT=2/' "$bundle/UPGRADE"
  expect_failure 'Unsupported UPGRADE manifest format' apply --yes
  write_manifest "$bundle" 0.3.2
  expect_failure 'not 0.3.3' apply --yes --expect-version 0.3.3
  mkdir -p "$install/.upgrade/lock" && echo $$ >"$install/.upgrade/lock/pid"
  expect_failure "Another upgrade (PID $$)" apply --yes
  rm -rf "$install/.upgrade/lock"
  expect_failure 'Usage:' apply --unknown
  expect_failure 'control-plane or full' apply --backup-mode volumes
  unchanged
}

for scenario in control_plane_upgrade full_backup_upgrade fetch_release version_gates master_key_gates environment_gates \
  drift_and_recreate legacy_install kafka_gates unknown_offsets empty_partitions uncommitted_backlog lag_warning \
  backup_failures restore_after_rejected_files resume_after_failed_start verification_failures rollback_control_plane \
  rollback_full rollback_check_and_missing_backup rollback_verifies_control_plane_backup rollback_strict_checksums \
  rollback_verifies_full_backup \
  rollback_project_detection refuse_bad_bundles; do
  setup_case
  cp "$install/.env.production" "$work/before.env"
  "$scenario"
  echo "Passed $scenario"
done
