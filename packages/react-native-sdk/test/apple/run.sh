#!/bin/bash
# Usage: bash test/apple/run.sh /path/to/openrum-ios
set -euo pipefail
queue="$1/Sources/OpenRUMCore/Storage/FileEventQueue.swift"
root="$(cd "$(dirname "$0")/../.." && pwd)"
out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT
scope="openrum-test-$(uuidgen)"
swiftc -O -module-name OpenRUMQueue -emit-library -static -emit-module "$queue" \
  -emit-module-path "$out/OpenRUMQueue.swiftmodule" -o "$out/libOpenRUMQueue.a"
clang -O2 -fobjc-arc -Wall -Werror -c "$root/native/ios/CrashMarker.m" -o "$out/marker.o"
swiftc -O -I "$out" -L "$out" -lOpenRUMQueue -import-objc-header "$root/native/ios/CrashMarker.h" \
  "$out/marker.o" "$root/native/ios/ReportStore.swift" "$root/test/apple/main.swift" -o "$out/check"
for mode in signal exception disabled; do
  if "$out/check" "$scope" "$mode" 2>"$out/$mode.log"; then exit 1; fi
  if [[ "$mode" == disabled ]]; then
    "$out/check" "$scope" verify-disabled
  else
    "$out/check" "$scope" verify "ios.$mode"
  fi
  echo "Passed $mode"
done
