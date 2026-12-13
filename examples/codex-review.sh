#!/bin/sh
# End-to-end OpenAI Codex CLI -> AVC -> execution example.
#
# By default, this script uses `examples/graph-microservices.json` so you can
# verify the Codex review pipeline offline without API usage.
# Set RUN_CODEX=1 to ask `codex exec` for a fresh AVC plan/graph JSON, then
# pipe it to `avc --no-threshold` for human review.
#
# Usage:
#   ./examples/codex-review.sh
#   AVC_BIN=./avc ./examples/codex-review.sh
#   RUN_CODEX=1 ./examples/codex-review.sh
set -eu

here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
avc_bin=${AVC_BIN:-avc}

if [ "${RUN_CODEX:-0}" = "1" ]; then
  if ! command -v codex >/dev/null 2>&1; then
    printf '%s\n' 'codex CLI not found in PATH.' >&2
    exit 1
  fi
  tmp_out=$(mktemp)
  trap 'rm -f "$tmp_out"' EXIT INT TERM
  codex exec --output-last-message "$tmp_out" \
    'Output ONLY valid JSON (no markdown fences) matching AVC schema {"view":"graph","title":"Service Topology","editable":true,"data":{"nodes":[{"id":"api","label":"API Gateway","type":"gateway"}],"edges":[]}} with 4 nodes and 3 edges.'
  review_json=$(cat "$tmp_out")
else
  review_json=$(cat "$here/graph-microservices.json")
fi

# Open native WebView for human topology / plan edits.
set +e
approved=$(printf '%s\n' "$review_json" | "$avc_bin" --no-threshold)
code=$?
set -e

if [ "$code" -eq 130 ]; then
  printf '%s\n' 'Human cancelled review (exit 130). No actions executed.' >&2
  exit 130
elif [ "$code" -ne 0 ]; then
  printf 'AVC exited with code %s\n' "$code" >&2
  exit "$code"
fi

printf '%s\n' 'Human-approved architecture JSON:'
if command -v jq >/dev/null 2>&1; then
  printf '%s\n' "$approved" | jq '{view, title, nodes: (.data.nodes | length), edges: (.data.edges | length)}'
else
  printf '%s\n' "$approved"
fi
