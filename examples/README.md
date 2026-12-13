# AVC Examples

Pipe any of these to `avc` to see the WebView in action:

```bash
avc --no-threshold < examples/code-refactor.json
./examples/review-plan.sh
./examples/claude-code-plan.sh
./examples/codex-review.sh
```

See [docs/agent-integrations.md](../docs/agent-integrations.md) for live `claude -p` and `codex exec` invocation patterns.

| File | Scenario | Language |
|------|----------|----------|
| `first-review.json` | Three-step documentation review, also used by `avc demo` | en |
| `execution-plan.json` | 7-step microservice refactor (split UserService, API Gateway, K8s) | zh |
| `code-refactor.json` | Migrate session-based auth to JWT with refresh tokens | en |
| `ci-cd-pipeline.json` | Set up GitHub Actions CI/CD for a Node.js project | en |
| `incident-response.json` | Investigate and recover from a production PostgreSQL outage | zh |
| `kubernetes-deploy.json` | Deploy a stateless service to Kubernetes with HPA and probes | ja |
| `data-migration.json` | Migrate user data from PostgreSQL to MongoDB Atlas | fr |
| `code-review-checklist.json` | Pre-merge review checklist for a feature PR | en |
| `graph-microservices.json` | E-commerce microservice architecture (12 nodes, 17 edges) — **graph view** | en |

### Runnable Agent & Shell Examples

- `review-plan.sh` — minimal POSIX wrapper around `avc --no-threshold` that preserves exit code `130` on cancellation.
- `claude-code-plan.sh` — Claude Code (`claude -p`) → `avc --no-threshold` → `jq` pipeline (defaults to offline replay of `code-refactor.json`; set `RUN_CLAUDE=1` for live mode).
- `codex-review.sh` — Codex CLI (`codex exec`) → `avc --no-threshold` → `jq` pipeline (defaults to offline replay of `graph-microservices.json`; set `RUN_CODEX=1` for live mode).

Most files use the `plan` schema (`data.steps[]`); `graph-microservices.json` uses the `graph` schema (`data.nodes[] + data.edges[]`). Use `--no-threshold` to require review even for short inputs.
