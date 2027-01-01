#!/bin/sh
# Keep the original command-line and Finder entry points on the same checks as CI.
set -eu
cd "$(dirname "$0")/.."
if [ "$#" -eq 0 ]; then
  exec make check
elif [ "$#" -eq 1 ] && [ "$1" = --install ]; then
  exec make install
fi
echo "Usage: sh task-island/release.sh [--install]" >&2
exit 2
