# Integrating AVC with Claude Code and OpenAI Codex CLI

AVC works over standard Unix `stdin` / `stdout` and exit codes (`0` = confirmed/pass-through, `130` = cancelled, `1` = invalid input). This guide shows concrete ways to wire AVC into **Claude Code** and **OpenAI Codex CLI**.

---

## 1. Install the Skill Once

Install AVC's bundled `SKILL.md` for your agent(s) without cloning the repo:

```bash
avc install-skill claude codex
```

That writes:
- `~/.claude/skills/avc/SKILL.md` for Claude Code
- `~/.codex/skills/avc/SKILL.md` for Codex CLI

*(Or run `avc install-skill` with no arguments to auto-detect `~/.codex`, `~/.claude`, `~/.gemini`, `~/.copilot`.)*

---

## 2. Claude Code Integration

### Interactive session

Once the skill is installed (or with `CLAUDE.md` in your repo), prompt Claude Code normally:

```bash
claude "Propose a 5-step plan to split auth into a separate package. Before editing files, pipe the plan to avc --no-threshold and follow only non-skipped steps."
```

### Non-interactive (`claude -p`) with explicit Bash allowlist

Allow `avc` in `--allowedTools` so Claude Code can open the review window and read your edited JSON back from stdout:

```bash
claude -p \
  --allowedTools "Bash(avc *)" \
  "Generate a 4-step database migration plan as AVC JSON, pipe it through avc --no-threshold, and summarize the human-approved steps. Abort if avc exits 130."
```

### Wrapper script (offline-ready + live mode)

See [`examples/claude-code-plan.sh`](../examples/claude-code-plan.sh):

```bash
# Offline test with a sample refactor plan
AVC_BIN=./avc ./examples/claude-code-plan.sh

# Live mode using `claude -p`
RUN_CLAUDE=1 ./examples/claude-code-plan.sh
```

---

## 3. OpenAI Codex CLI Integration

### Interactive session

With `AGENTS.md` in your repo root (or `~/.codex/skills/avc/SKILL.md` installed), Codex knows the AVC JSON schema and exit codes:

```bash
codex "Design the microservice topology for billing + webhooks as an AVC graph JSON, pipe it through avc --no-threshold, and wait for confirmation."
```

> **macOS sandbox note:** Opening a native WKWebView window requires access to the macOS WindowServer. When Codex runs inside a restricted sandbox, approve host execution for the `avc` pipe command (or run outside the sandbox when testing GUI popups).

### Non-interactive (`codex exec`) wrapper

See [`examples/codex-review.sh`](../examples/codex-review.sh):

```bash
# Offline test with the 12-node microservices graph
AVC_BIN=./avc ./examples/codex-review.sh

# Live mode using `codex exec`
RUN_CODEX=1 ./examples/codex-review.sh
```

---

## 4. Handling Confirmation vs. Cancellation in Agent Scripts

Always preserve exit code `130` so an agent never interprets a closed/cancelled window as approval:

```bash
set +e
APPROVED=$(printf '%s\n' "$PLAN_JSON" | avc --no-threshold)
STATUS=$?
set -e

if [ "$STATUS" -eq 130 ]; then
  echo "Review cancelled by human — stopping." >&2
  exit 130
elif [ "$STATUS" -ne 0 ]; then
  echo "avc failed (exit $STATUS)" >&2
  exit "$STATUS"
fi

# Consume only steps the human kept active
printf '%s\n' "$APPROVED" | jq -r '.data.steps[] | select(.skipped != true) | .label'
```
