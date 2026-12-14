#!/usr/bin/env bash
set -euo pipefail
archive="oci-archive:${1:?expected an OCI archive}"
skopeo inspect --raw "$archive" | jq -e '
  [.manifests[].platform | select(.os == "linux") | .architecture] | sort == ["amd64","arm64"]'
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
for arch in amd64 arm64; do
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
  '
done
