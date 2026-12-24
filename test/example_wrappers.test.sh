#!/bin/sh
# Offline smoke test for the wrappers in examples/*.sh. AVC_BIN points at a
# temporary stub, so no window, external CLI, credentials or API call is needed.
#
# Usage: ./test/example_wrappers.test.sh
set -eu

root=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# Never take the live `claude -p` / `codex exec` paths.
unset RUN_CLAUDE RUN_CODEX

# The stub records its arguments and stdin. It exits with $STUB_EXIT and, like
# avc, prints the reviewed JSON only on success.
cat > "$tmp/avc" <<'STUB'
#!/bin/sh
printf '%s\n' "$@" > "$STUB_DIR/args"
cat > "$STUB_DIR/stdin"
if [ "$STUB_EXIT" -eq 0 ]; then
  cat "$STUB_DIR/reviewed.json"
fi
exit "$STUB_EXIT"
STUB
chmod +x "$tmp/avc"

# The marker is not in any example file, so finding it on a wrapper's stdout
# proves that the reviewed JSON was used and not the original input. It is in
# both the title and the step label because the wrappers print different fields.
marker='edited by the reviewer'
cat > "$tmp/reviewed.json" <<JSON
{
  "view": "plan",
  "title": "$marker",
  "data": {
    "steps": [{ "id": 1, "label": "$marker", "status": "pending" }],
    "nodes": [],
    "edges": []
  }
}
JSON

failures=0
fail() {
  printf 'FAIL: %s\n' "$1" >&2
  failures=$((failures + 1))
}

# check <wrapper> <input example> <exit code of the stub>
check() {
  name="$1 (avc exits $3)"
  rm -f "$tmp/args" "$tmp/stdin"

  code=0
  AVC_BIN="$tmp/avc" STUB_DIR="$tmp" STUB_EXIT="$3" \
    "$root/examples/$1" > "$tmp/stdout" 2> "$tmp/stderr" < /dev/null || code=$?

  if [ "$code" -ne "$3" ]; then
    fail "$name: exited with $code"
    cat "$tmp/stderr" >&2
  fi

  if [ ! -f "$tmp/args" ]; then
    fail "$name: did not call AVC_BIN"
    return
  fi
  if ! grep -qx -e '--no-threshold' "$tmp/args"; then
    fail "$name: did not pass --no-threshold"
  fi

  # CI validates every examples/*.json, so matching the example also means the
  # wrapper sent valid JSON. $(...) ignores differences in trailing newlines.
  if [ ! -s "$tmp/stdin" ] ||
    [ "$(cat "$tmp/stdin")" != "$(cat "$root/examples/$2")" ]; then
    fail "$name: did not send examples/$2 to avc"
  fi

  if [ "$3" -eq 0 ]; then
    if ! grep -qF "$marker" "$tmp/stdout"; then
      fail "$name: did not print the reviewed result"
    fi
  elif [ -s "$tmp/stdout" ]; then
    fail "$name: printed to stdout after a cancelled review"
  fi
}

for stub_exit in 130 0; do
  check review-plan.sh first-review.json "$stub_exit"
  check claude-code-plan.sh code-refactor.json "$stub_exit"
  check codex-review.sh graph-microservices.json "$stub_exit"
done

if [ "$failures" -ne 0 ]; then
  printf '%s wrapper check(s) failed.\n' "$failures" >&2
  exit 1
fi
printf '%s\n' 'All example wrappers passed.'
