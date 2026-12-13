#!/bin/sh
# Fails when openapi.json breaks clients of the given base commit within a compatibility range.
# Usage: scripts/check-api-breaking.sh <base-ref>   (needs jq and oasdiff on PATH, or OASDIFF=path)
set -eu
base_ref=$1
base=$(mktemp)
trap 'rm -f "$base"' EXIT
if ! git show "$base_ref:openapi.json" > "$base" 2>/dev/null; then
  echo "The base has no openapi.json; nothing to compare."
  exit 0
fi
major() { jq -r '.info.version | split(".")[0] | tonumber' "$1"; }
minor() { jq -r '.info.version | split(".")[1] | tonumber' "$1"; }
base_major=$(major "$base")
new_major=$(major openapi.json)
if [ "$new_major" -gt "$base_major" ]; then
  echo "The major version was raised; breaking changes are allowed."
  exit 0
fi
if [ "$base_major" -eq 0 ] && [ "$new_major" -eq 0 ] &&
   [ "$(minor openapi.json)" -gt "$(minor "$base")" ]; then
  echo "The minor version was raised within 0.x; breaking changes are allowed."
  exit 0
fi
"${OASDIFF:-oasdiff}" breaking "$base" openapi.json --fail-on ERR
