#!/bin/bash
# Host JVM only. Pass the published Android AAR, core JAR, Kotlin stdlib and org.json JAR.
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT
unzip -p "$1" classes.jar > "$out/sdk.jar"
cp="$out:$out/sdk.jar:$2:$3:$4"
javac -d "$out" -cp "$cp" "$root"/native/android/src/main/java/dev/openrum/rn/{MainThreadWatchdog,ReportWriter}.java "$root/test/android/Recovery.java"
if java -ea -cp "$cp" dev.openrum.rn.Recovery "$out/queue" crash; then
    echo "Expected uncaught exception" >&2
    exit 1
fi
java -ea -cp "$cp" dev.openrum.rn.Recovery "$out/queue" verify
