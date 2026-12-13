#!/bin/sh
# End-to-end Claude Code -> AVC -> execution example.
#
# By default, this script replays a pre-generated Claude Code plan JSON
# (`examples/code-refactor.json`) so it runs offline with no API charges.
# Set RUN_CLAUDE=1 to have Claude Code (`claude -p`) generate fresh AVC JSON
# from a live prompt, then open AVC for human review before running anything.
#
# Usage:
#   ./examples/claude-code-plan.sh
#   AVC_BIN=./avc ./examples/claude-code-plan.sh
#   RUN_CLAUDE=1 ./examples/claude-code-plan.sh
set -eu

here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
avc_bin=${AVC_BIN:-avc}

if [ "${RUN_CLAUDE:-0}" = "1" ]; then
  if ! command -v claude >/dev/null 2>&1; then
    printf '%s\n' 'claude CLI not found in PATH.' >&2
    exit 1
  fi
  prompt='Output ONLY raw JSON (no markdown fences) matching AVC schema {"view":"plan","title":"...","editable":true,"data":{"steps":[{"id":1,"label":"...","status":"pending"}]}} for migrating session auth to JWT in 4 steps.'
  plan_json=$(claude -p --output-format text "$prompt")
else
  plan_json=$(cat "$here/code-refactor.json")
fi

# Pipe the plan into AVC and capture human edits.
# Keep --no-threshold when human approval is mandatory regardless of length.
set +e
approved=$(printf '%s\n' "$plan_json" | "$avc_bin" --no-threshold)
code=$?
set -e

if [ "$code" -eq 130 ]; then
  printf '%s\n' 'Human cancelled plan review (exit 130). Aborting without changes.' >&2
  exit 130
elif [ "$code" -ne 0 ]; then
  printf 'AVC exited with code %s\n' "$code" >&2
  exit "$code"
fi

printf '%s\n' 'Approved steps (excluding skipped items):'
if command -v jq >/dev/null 2>&1; then
  printf '%s\n' "$approved" | jq -r '.data.steps[] | select(.skipped != true) | "- [\(.id)] \(.label)"'
else
  printf '%s\n' "$approved"
fi
