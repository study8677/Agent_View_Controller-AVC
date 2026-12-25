<p align="center">
  <strong>🎉 Featured in <a href="https://www.ruanyifeng.com/blog/2026/05/weekly-issue-397.html">Ruan Yifeng's Weekly (Issue #397)</a> — huge thanks for the shoutout! 🙏</strong>
</p>

<p align="center">
  <h1 align="center">👁️ AVC — Agent View Controller</h1>
  <p align="center">
    <strong>Review an agent’s plan before it runs</strong><br/>
    <em>JSON in · interactive review · edited JSON out</em>
  </p>
  <p align="center">
    <strong>🇬🇧 English</strong> · <a href="./README_CN.md">🇨🇳 中文</a>
  </p>
  <p align="center">
    <sub><em>More README translations welcome — see CONTRIBUTING.</em></sub>
  </p>
</p>

---

## Quick Start

Review a plan or dependency graph from the terminal. Reorder steps, edit a label or skip an item in the window. Confirm to send the revised JSON to stdout. AVC never executes the steps.

### Try a review on macOS

The [Homebrew formula](https://github.com/study8677/homebrew-tap/blob/main/Formula/avc.rb) installs pre-built macOS binaries for Apple silicon or Intel. Run this from any directory, without cloning the repository.

```bash
brew install study8677/tap/avc
avc --version
avc demo            # Open an interactive plan without stdin
avc demo graph      # Open an interactive dependency graph
```

Or pipe JSON directly:

```bash
printf '%s\n' '{"view":"plan","title":"Review docs","editable":true,"data":{"steps":[{"id":1,"label":"Check the install command","status":"pending"},{"id":2,"label":"Add a screenshot","status":"pending"}]}}' | avc --no-threshold
```

Click **Skip** on the second step, then **Confirm**. Look for `"skipped":true` on that step in the returned JSON. Cancel or close the window to exit with code `130` and no output.

**Keep `--no-threshold` when you need human confirmation.** By default, input at or below 3,000 tokens passes through unchanged with exit code `0`. A successful default invocation alone cannot establish that anyone reviewed the plan.

<p align="center">
  <img src="docs/avc-demo.gif" width="720" alt="30-second interactive walkthrough of avc demo and avc demo graph" />
</p>

<p align="center">
  <img src="docs/plan-view-demo-en.png" width="600" alt="An editable list of steps in AVC" />
</p>

### Build from source (optional)

On macOS, use Go 1.25.6 or newer and the Xcode Command Line Tools.

```bash
git clone https://github.com/study8677/Agent_View_Controller-AVC.git
cd Agent_View_Controller-AVC
CGO_ENABLED=1 go build -o avc .
./avc demo --print    # Print sample input without opening a window
```

Run `AVC_BIN=./avc ./examples/review-plan.sh` to try the [script that preserves cancellation](examples/review-plan.sh). The alternative [source installer](install.sh) also installs agent skills and may overwrite existing AVC skill files.

## Usage Examples

### Example 1: Database Migration Plan

```bash
echo '{
  "view": "plan",
  "title": "Database Migration v3 → v4",
  "editable": true,
  "data": {
    "steps": [
      {"id": 1, "label": "Backup production database", "status": "pending"},
      {"id": 2, "label": "Run migration scripts on staging", "status": "pending"},
      {"id": 3, "label": "Verify data integrity checks", "status": "pending"},
      {"id": 4, "label": "Switch DNS to maintenance page", "status": "pending"},
      {"id": 5, "label": "Execute production migration", "status": "pending"},
      {"id": 6, "label": "Run smoke tests", "status": "pending"},
      {"id": 7, "label": "Remove maintenance page", "status": "pending"}
    ]
  }
}' | avc --no-threshold
```

> 💡 Human can reorder steps (e.g., move smoke tests before DNS switch), skip backup if already done, or add a "Notify team on Slack" step.

### Example 2: API Refactoring Plan

```bash
echo '{
  "view": "plan",
  "title": "REST → GraphQL Migration",
  "editable": true,
  "data": {
    "steps": [
      {"id": 1, "label": "Set up GraphQL server with Apollo", "status": "pending"},
      {"id": 2, "label": "Define schema types for User, Post, Comment", "status": "pending"},
      {"id": 3, "label": "Implement resolvers with existing service layer", "status": "pending"},
      {"id": 4, "label": "Add authentication middleware", "status": "pending"},
      {"id": 5, "label": "Set up DataLoader for N+1 prevention", "status": "pending"},
      {"id": 6, "label": "Write integration tests", "status": "pending"},
      {"id": 7, "label": "Deploy with REST fallback route", "status": "pending"},
      {"id": 8, "label": "Deprecate REST endpoints", "status": "pending"}
    ]
  }
}' | avc --no-threshold
```

### Example 3: Capture and Use the Result

```bash
# From the cloned repository, with avc and jq on PATH
if RESULT=$(avc --no-threshold < examples/execution-plan.json); then
  echo "✅ Human approved:"
  printf '%s\n' "$RESULT" | jq '.data.steps[] | select(.skipped != true) | .label'
  # Agent proceeds to execute only the approved, non-skipped steps
else
  printf 'Review stopped (exit %s)\n' "$?" >&2
fi
```

### More examples

The [example index](examples/README.md) lists nine JSON inputs across the plan and graph views. Run these from the repository root.

```bash
avc --no-threshold < examples/incident-response.json
avc --no-threshold < examples/graph-microservices.json
```

## Supported Views

| View Type | Description | Interaction | Status |
|-----------|-------------|-------------|--------|
| `plan` | Execution plans / step lists | Drag to reorder, edit, skip, add/delete | ✅ Ready |
| `graph` | Architecture topology / dependency map | Drag nodes, connect/disconnect edges, edit labels, keyboard nav | ✅ Ready |
| `diff` | Code diff review | Accept/reject per line | 🚧 Planned |
| `table` | Data tables | Edit cells, sort columns | 🚧 Planned |

## JSON Schema

### Plan input (`view: "plan"`)

```json
{
  "view": "plan",
  "title": "Microservice Refactor Plan",
  "lang": "en",
  "editable": true,
  "token_count": 4500,
  "data": {
    "steps": [
      { "id": 1, "label": "Extract UserService", "status": "pending" },
      { "id": 2, "label": "Create API Gateway", "status": "pending" },
      { "id": 3, "label": "Configure service discovery", "status": "pending" }
    ]
  },
  "actions": ["confirm", "cancel"]
}
```

### Graph input (`view: "graph"`)

```json
{
  "view": "graph",
  "title": "Minimal Microservice Graph",
  "lang": "en",
  "editable": true,
  "token_count": 4500,
  "data": {
    "nodes": [
      { "id": "gateway", "label": "API Gateway", "type": "gateway", "x": 800, "y": 120 },
      { "id": "auth", "label": "Auth Service", "type": "service", "x": 400, "y": 280 }
    ],
    "edges": [
      { "from": "gateway", "to": "auth", "label": "REST" }
    ]
  },
  "actions": ["confirm", "cancel"]
}
```

In `data.edges`, `from` and `to` reference node `id` values from `data.nodes`. See [`examples/graph-microservices.json`](examples/graph-microservices.json) for a full graph example.

> Notes:
> - `token_count` is optional. If omitted, AVC estimates from byte length.
> - `lang` is optional (default `"en"`). Set it to localize UI chrome — see the next section for all 7 supported languages.

## 🌍 UI Languages

AVC's WebView UI (buttons, status bar, tooltips) is translated into **7 languages**. Set the top-level `lang` field on your JSON input to pick one:

| `lang` | Language    | Confirm button | Cancel button | Status: "pending" |
|--------|-------------|----------------|---------------|-------------------|
| `en`   | English     | Confirm        | Cancel        | pending           |
| `zh`   | 中文         | 确认执行        | 取消           | 待执行             |
| `ja`   | 日本語       | 実行を確定      | キャンセル      | 保留中             |
| `ko`   | 한국어       | 실행 확인       | 취소          | 대기 중             |
| `es`   | Español     | Confirmar      | Cancelar      | pendiente         |
| `fr`   | Français    | Confirmer      | Annuler       | en attente        |
| `de`   | Deutsch     | Bestätigen     | Abbrechen     | ausstehend        |

Example — render the UI in Japanese:

```json
{
  "view": "plan",
  "title": "ユーザー認証のリファクタリング",
  "lang": "ja",
  "editable": true,
  "data": {
    "steps": [
      { "id": 1, "label": "認証ミドルウェアを抽出", "status": "pending" },
      { "id": 2, "label": "JWT サービスを作成", "status": "pending" },
      { "id": 3, "label": "ルートハンドラーを更新", "status": "pending" }
    ]
  }
}
```

> The `lang` field defaults to `"en"` and only affects UI chrome (buttons, status labels, tooltips). It does **not** translate your step content — keep `label` text in whatever language matches your audience.

## 🎚️ Token Threshold

AVC has a built-in **smart filter**: only when the content exceeds a token threshold (default: **3000 tokens**) will the WebView window pop up. Short content passes through directly without interrupting the human.

### How It Works

```
stdin JSON ──→ AVC reads ──→ Check token count
                              │
                   ≤ 3K token │ > 3K token
                      ↓               ↓
              Output to stdout    Pop up WebView
              (pass-through)      Interactive review
```

- If the JSON contains a `token_count` field → use that value
- For a missing or zero count, estimate ASCII and multibyte text separately
- If token count ≤ threshold → pass-through (exit code `0`, original JSON on stdout)

### CLI Options

```bash
# Always show WebView (bypass threshold)
echo '<json>' | avc --no-threshold

# Set a custom threshold
echo '<json>' | avc --threshold=5000
```

### Include Token Count in JSON (Recommended)

For accurate control, have the Agent include `token_count` in the JSON:

```json
{
  "view": "plan",
  "title": "Your Plan",
  "token_count": 4500,
  "data": { "steps": [...] }
}
```


## Using AVC with AI Agents

AVC is **agent-agnostic** — it works with any AI coding agent that can execute shell commands.

### ⭐ Method 1: Install as a Skill (Recommended)

The easiest way. Install AVC's bundled `SKILL.md` directly into your agent's skills directory — works globally across all projects:

```bash
# Auto-detect installed agents (~/.codex, ~/.claude, ~/.gemini, ~/.copilot)
avc install-skill

# Or specify agents explicitly
avc install-skill claude codex
```

Once installed, the agent **automatically knows** when and how to use AVC. No per-project configuration needed.

### Method 2: Real CLI Invocations & Per-Project Config

See [docs/agent-integrations.md](docs/agent-integrations.md) for complete end-to-end recipes.

### With OpenAI Codex CLI

Add the included `AGENTS.md` to your project root (already provided in this repo), or install the skill with `avc install-skill codex`:

```bash
# Interactive Codex session
codex "Design the billing + webhook microservice topology as AVC graph JSON, pipe it through avc --no-threshold, and wait for confirmation."

# Non-interactive script wrapper (offline replay by default; RUN_CODEX=1 for live `codex exec`)
./examples/codex-review.sh
```

> Note: Inside Codex's sandbox on macOS, approve host execution when `avc` opens the native WKWebView window.

### With Claude Code

Install the skill (`avc install-skill claude`) or add an AVC rule to your project's `CLAUDE.md`, then invoke Claude Code with `Bash(avc *)` allowed:

```bash
# Non-interactive Claude Code invocation piping a plan through AVC
claude -p \
  --allowedTools "Bash(avc *)" \
  "Generate a 4-step database migration plan as AVC JSON, pipe it to avc --no-threshold, and summarize only non-skipped steps. Abort if avc exits 130."

# Runnable wrapper (offline replay by default; RUN_CLAUDE=1 for live `claude -p`)
./examples/claude-code-plan.sh
```

### With Cursor (AI IDE)

In Cursor's terminal, AVC works as a standard Unix pipe tool. Configure via `.cursorrules`:

```markdown
## Visual Planning

When generating multi-step plans, use `avc` for visual human review:
1. Construct plan as JSON with view:"plan" schema
2. Run: echo '<json>' | avc --no-threshold
3. Read stdout for the human-approved plan
4. Execute the approved steps
```

### With Any Agent

The pattern is universal — **any** tool that can:
1. Write JSON to a process's stdin
2. Read the process's stdout
3. Wait for the process to exit

...can use AVC. It's just a Unix pipe.

## Design Philosophy

| Principle | Description |
|-----------|-------------|
| **Agent is CPU, AVC is Display** | Agents do the thinking. AVC does the showing. |
| **Agent-agnostic** | Works with Codex, Claude, Gemini, Cursor, or any CLI tool |
| **Unix Philosophy** | stdin in, stdout out. Compose with any pipe |
| **Zero Dependencies** | Single binary. Uses system-native WebView |
| **< 100ms Startup** | Native binary, no Node.js / npm overhead |

## Tech Stack

- **Go** + [webview/webview_go](https://github.com/webview/webview_go) — system-native WebView bindings
- **Vanilla JS** — embedded via `go:embed`, zero frontend dependencies

## Platform Support

| Platform | WebView Backend | Status |
|----------|-----------------|--------|
| **macOS**   | WKWebView      | ✅ Verified in CI |
| **Linux**   | WebKitGTK      | ⚠ Should work — not yet tested. Reports welcome. |
| **Windows** | WebView2       | ⚠ Should work — not yet tested. Reports welcome. |

> If you successfully run AVC on Linux or Windows, please open an issue or PR
> so we can mark the platform as verified.

## Architecture

```
        ┌──────────┐     stdin      ┌──────────┐     render     ┌──────────┐
        │ AI Agent │ ──── JSON ───→ │   AVC    │ ────────────→  │ WebView  │
        │ (Codex,  │                │ (3MB Go  │                │ (Native  │
        │  Claude, │ ←── JSON ────  │  Binary) │ ←── confirm ─  │  Window) │
        │  Cursor) │     stdout     └──────────┘     callback   └──────────┘
        └──────────┘                                              ↕ Human
```

## Roadmap

AVC's vision is to become the **universal visual layer** for all CLI agents. Every type of structured data an agent produces should have a beautiful, interactive view.

### Phase 1 — Foundations ✅

| View | What Agent Outputs | What Human Sees | Status |
|------|--------------------|-----------------|--------|
| `plan` | Steps with order & status | Draggable step list with edit/skip/delete | ✅ Done |

### Phase 2 — Core Views 🚧

| View | What Agent Outputs | What Human Sees |
|------|--------------------|------------------|
| `graph` | Nodes + edges (services, modules) | Interactive topology — drag nodes, edit labels, add/remove connections |
| `diff` | File paths + hunks | Side-by-side diff with per-line Accept / Reject / Edit |
| `table` | Rows + columns | Sortable, filterable, editable data grid |

### Phase 3 — Rich Visual Content 🔮

| View | What Agent Outputs | What Human Sees |
|------|--------------------|------------------|
| `tree` | File/directory structure | Interactive file tree — rename, move, create, delete |
| `timeline` | Events with timestamps | Gantt-chart-style timeline — drag to adjust scheduling |
| `kanban` | Cards with columns | Kanban board — drag cards between columns |
| `form` | Fields + validation rules | Multi-step wizard form — fill in configs, select options |
| `mindmap` | Hierarchical ideas | Expandable mind map — restructure by dragging branches |

### Phase 4 — Advanced Visualization 🌟

| View | What Agent Outputs | What Human Sees |
|------|--------------------|------------------|
| `metrics` | Numbers + time series | Live dashboard with charts and gauges |
| `flow` | Pipeline stages + conditions | CI/CD flow diagram — reorder stages, toggle gates |
| `compare` | Multiple options with pros/cons | Side-by-side comparison cards — vote & rank |
| `3d-graph` | Complex dependency graphs | 3D force-directed graph — rotate, zoom, filter |

> **The goal**: Any structured JSON → one `| avc` → instant visual interaction. No more reading walls of terminal text.

## Contributing

Contributions welcome! We especially need help with:

- **New view types** — Pick any from the roadmap above and implement it
- **UI polish** — Animations, themes, accessibility
- **Platform verification** — Linux (WebKitGTK) and Windows (WebView2) are unverified;
  successful runs (or fixes) would let us turn ⚠ into ✅
- **Agent integration examples** — Show how AVC works with different agents

## License

Apache 2.0
