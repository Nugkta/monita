#!/bin/sh
# Run every Swift suite, or select one by name (e.g. "quiet-ui").
set -eu
cd "$(dirname "$0")"
case $# in
  0) set -- tests/*-cases.swift ;;
  1)
    case "$1" in ''|*[!a-z0-9-]*) echo "Invalid suite name" >&2; exit 2 ;; esac
    set -- "tests/$1-cases.swift" ;;
  *) echo "Usage: sh test-swift.sh [suite]" >&2; exit 2 ;;
esac

work=$(mktemp -d "${TMPDIR:-/tmp}/monita-swift.XXXXXX")
trap 'rm -rf "$work"' EXIT
trap 'exit 1' HUP INT TERM
mkdir -p .cache/swift
target="$(uname -m)-apple-macos13.0"
for file in "$@"; do
  [ -f "$file" ] || { echo "No Swift suite found at $file" >&2; exit 1; }
  name=$(basename "$file" -cases.swift)
  echo "Checking Swift suite: $name"
  case "$name" in
    hover-expansion) set -- HoverExpansion.swift ;;
    panel-motion) set -- PanelMotion.swift ;;
    sound-effects) set -- LiveModel.swift SoundEffects.swift -framework AppKit ;;
    *) set -- LiveModel.swift ;;
  esac
  xcrun swiftc -parse-as-library -target "$target" -module-cache-path "$PWD/.cache/swift" \
    -framework Foundation -framework Combine "$@" "$file" -o "$work/$name"

  if [ "$name" = remote-bridge ]; then
    # Capture separately so a failed generator also fails the suite under /bin/sh.
    node ../monitor-probe/runtime/node_modules/esbuild/bin/esbuild tests/remote-bridge.ts \
      --bundle --platform=node --target=node22 --format=esm --log-level=warning --outfile="$work/remote.mjs"
    node --no-warnings "$work/remote.mjs" "$work" > "$work/events.ndjson"
    "$work/$name" < "$work/events.ndjson"
  else
    "$work/$name"
  fi
done
