#!/usr/bin/env bash
set -euo pipefail

target_arch=""
if [[ "${1:-}" == "--arch" ]]; then
  target_arch="${2:?expected architecture after --arch}"
  shift 2
fi

archive="oci-archive:${1:?expected an OCI archive}"

if [[ -n "$target_arch" ]]; then
  case "$target_arch" in
    amd64|arm64) ;;
    *)
      echo "Unsupported architecture: $target_arch" >&2
      exit 1
      ;;
  esac
  arches=("$target_arch")
  skopeo inspect --raw "$archive" | jq -e --arg arch "$target_arch" '
    if .manifests then
      [.manifests[].platform | select(.os == "linux") | .architecture] | index($arch) != null
    else
      true
    end'
else
  arches=(amd64 arm64)
  skopeo inspect --raw "$archive" | jq -e '
    [.manifests[].platform | select(.os == "linux") | .architecture] | sort == ["amd64","arm64"]'
fi

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
for arch in "${arches[@]}"; do
  image="openrum-verify:$arch"
  skopeo --override-os linux --override-arch "$arch" copy "$archive" "docker-archive:$work/$arch.tar:$image"
  docker load -i "$work/$arch.tar"
  test "$(docker image inspect "$image" --format '{{.Architecture}}')" = "$arch"
  docker run --rm --network none --platform "linux/$arch" --entrypoint /bin/sh "$image" -ec '
    for executable in openrum-server api ingest consumer worker migrate web; do
      test -x "/app/$executable"
    done
    test -s /app/public/index.html
    test -s /app/sdk/index.iife.js
    test -s /app/sdk/replay.iife.js
  '
done
