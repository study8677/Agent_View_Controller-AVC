#!/bin/sh
# Use AVC_BIN=./avc for a local build. No step is executed.
set -eu
here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
if result=$("${AVC_BIN:-avc}" --no-threshold < "$here/first-review.json"); then
  printf '%s\n' "$result"
else
  code=$?
  if [ "$code" -eq 130 ]; then
    printf '%s\n' 'Review cancelled.' >&2
  fi
  exit "$code"
fi
