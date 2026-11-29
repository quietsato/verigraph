---
name: verigraph
description: Record a root-cause investigation as a live hypothesis DAG in Verigraph (symptoms -> hypotheses -> evidence, with status and confidence). Use when doing incident investigation, root-cause analysis, or debugging a complex bug with several competing hypotheses, so a human can watch the reasoning update in the browser.
---

# Verigraph: investigation as a hypothesis DAG

Verigraph shows an investigation as a DAG at `http://localhost:5173`. Every change you make appears live in open browser tabs. Your job is to keep the graph an honest record of what you observed, what you suspect, what you checked, and what you concluded.

## When to use

- Incident response and root-cause analysis (latency spikes, error bursts, outages).
- Debugging where two or more explanations are plausible and need to be ruled in or out.
- Any investigation the user wants to follow or review visually.

Skip it for single-step fixes with one obvious cause.

## Boundary

You only record investigation content: symptoms, hypotheses, evidence, edges between them, and hypothesis status, confidence, summary, query, snippet and references. Never try to manage streaming, SSE connections, demo playback or the browser. Those are not exposed and the UI updates by itself.

## Modeling rules

Node kinds:

- **symptom** (`S1`, `S2`, ...): an observed problem. Set `severity` (`low` | `medium` | `high` | `critical`) and `source`.
- **hypothesis** (`H1`, ...): a candidate cause, with `status` and `confidence` (0..100, default 50).
- **evidence** (`E1`, ...): a concrete check result. Put the exact command or query in `query` and the raw output excerpt in `snippet`.

Every node kind also accepts `references`: an array of `{ "title": "...", "url": "https://..." }` (optional `faviconUrl`). They appear as clickable source cards in the node's 出典 / References section.

Edges always point downstream into a hypothesis:

| relation   | source     | target     | meaning                              |
| ---------- | ---------- | ---------- | ------------------------------------ |
| `suggests` | symptom    | hypothesis | this symptom makes the cause plausible |
| `derives`  | hypothesis | hypothesis | a more specific sub-hypothesis       |
| `supports` | evidence   | hypothesis | evidence in favour                   |
| `refutes`  | evidence   | hypothesis | evidence against                     |

The graph must stay acyclic. An edge that would close a cycle is rejected with `CYCLE_DETECTED` and a `cyclePath` such as `["H3","H1","H3"]`. Re-think the direction instead of retrying.

Model the real shape of the problem:

- **Converging causes.** When several symptoms share one explanation, create one hypothesis with several `links` (`S1 suggests`, `S2 suggests`). When a sub-cause refines two parent hypotheses, give it two `derives` links.
- **Cross-cutting evidence.** One evidence node can support one hypothesis and refute another in the same call via `evaluations`. Do not duplicate evidence per hypothesis.
- Create a hypothesis together with its links and evidence together with its evaluations in one call, so the graph never shows orphans.

Status lifecycle:

```
pending -> investigating -> validated | invalidated | inconclusive
```

- Move a hypothesis to `investigating` when you start checking it.
- After each piece of evidence, adjust `confidence` and write a one-line `summary` of the current reasoning.
- Conclude with `validated` (high confidence, e.g. 85-100), `invalidated` (low, e.g. 0-15) or `inconclusive`, and a `summary` stating why.
- Use `update_node` to refine `query` / `snippet` / `title` / `references` without changing status.

Typical flow: reset (only when starting a new investigation the user asked for) -> add symptoms -> add competing hypotheses linked to symptoms -> mark one `investigating` -> add evidence with evaluations and cited `references` -> update status/confidence -> repeat -> leave one or more `validated` root causes with clear summaries and the sources that prove them.

## Cite primary sources (always)

A finding nobody can verify is a guess. Whenever you assert, support, refute, validate or invalidate something, attach the primary sources you actually opened in `references`, so a human can check the claim in one click.

- **What counts:** official docs for the setting or behaviour you rely on, the dashboard panel or log query URL you read, the PR or commit that introduced the change, the runbook you followed, the vendor status page, the issue tracker ticket or alert.
- **Verify before citing.** Only cite URLs you opened or that a tool returned in this session, and check that they say what you claim. Never invent or guess URLs; if no source exists yet, leave `references` empty rather than padding it.
- **Descriptive titles.** Name the source and what it shows: `"PostgreSQL docs: pg_stat_activity view"`, `"PR #1234: retry payment capture"`, `"Grafana: checkout p99 09:00-09:30 UTC"`. Not `"link"` or a bare URL.
- **Deep links.** Prefer a doc anchor, a dashboard with its time range, or a commit hash over a home page.
- **On verdicts.** When moving a hypothesis to `validated` or `invalidated`, pass `references` with the sources that settled it. On `update_hypothesis_status` and `update_node`, `references` replaces the whole list, so include the ones to keep.
- Only `http:` and `https:` URLs are accepted; anything else is rejected with `INVALID_REFERENCE`.

## Interface 1: MCP tools (preferred)

Tools: `verigraph_get_graph`, `verigraph_reset_graph`, `verigraph_add_symptom`, `verigraph_add_hypothesis`, `verigraph_add_evidence`, `verigraph_update_hypothesis_status`, `verigraph_update_node`, `verigraph_link_nodes`, `verigraph_unlink_nodes`.

Verigraph must be running (`npm run dev`). Streamable HTTP endpoint: `http://localhost:5173/mcp`.

Claude Code:

```bash
claude mcp add --transport http verigraph http://localhost:5173/mcp
# or stdio bridge
claude mcp add verigraph -- node /path/to/verigraph/scripts/verigraph-mcp.mjs
```

Generic `mcp_config.json` / `.mcp.json` (Cursor, Antigravity, ...):

```json
{
  "mcpServers": {
    "verigraph": {
      "command": "node",
      "args": ["/path/to/verigraph/scripts/verigraph-mcp.mjs"],
      "env": { "VERIGRAPH_URL": "http://127.0.0.1:5173" }
    }
  }
}
```

Example calls:

```json
{"name":"verigraph_add_hypothesis","arguments":{"title":"DB connection pool exhausted","links":[{"fromNodeId":"S1","relation":"suggests"},{"fromNodeId":"S2","relation":"suggests"}]}}
{"name":"verigraph_add_evidence","arguments":{"title":"Pool wait p99 = 3.8s","query":"histogram_quantile(0.99, rate(db_pool_wait_seconds_bucket[5m]))","snippet":"3.81","references":[{"title":"HikariCP README: frequently used settings","url":"https://github.com/brettwooldridge/HikariCP#frequently-used"}],"evaluations":[{"hypothesisId":"H1","relation":"supports"},{"hypothesisId":"H2","relation":"refutes"}]}}
{"name":"verigraph_update_hypothesis_status","arguments":{"id":"H1","status":"validated","confidence":92,"summary":"Pool saturated during every spike; raising max_connections removed the latency.","references":[{"title":"PostgreSQL docs: pg_stat_activity view","url":"https://www.postgresql.org/docs/current/monitoring-stats.html#MONITORING-PG-STAT-ACTIVITY-VIEW"}]}}
```

Errors come back as `isError: true` with `{ "error": { "code", "message", ... } }`. Read the code (`CYCLE_DETECTED`, `INVALID_EDGE_ENDPOINTS`, `NODE_NOT_FOUND`, `DUPLICATE_EDGE`, `INVALID_REFERENCE`, `INVALID_REQUEST`, ...) and fix the call.

## Interface 2: CLI or HTTP (fallback)

```bash
node scripts/verigraph-cli.mjs get
node scripts/verigraph-cli.mjs add-symptom --title "p99 latency 4s on /checkout" --severity high --source Grafana
node scripts/verigraph-cli.mjs add-hypothesis --title "DB pool exhausted" --from S1:suggests,S2:suggests
node scripts/verigraph-cli.mjs add-evidence --title "Pool wait histogram" --supports H1 --refutes H2 \
  --ref "HikariCP README: frequently used settings=https://github.com/brettwooldridge/HikariCP#frequently-used"
node scripts/verigraph-cli.mjs set-status --id H1 --status validated --confidence 92 --summary "..." \
  --ref "PostgreSQL docs: pg_stat_activity view=https://www.postgresql.org/docs/current/monitoring-stats.html#MONITORING-PG-STAT-ACTIVITY-VIEW"
node scripts/verigraph-cli.mjs update-node --id E1 --json @/tmp/e1.json   # multi-line query/snippet
node scripts/verigraph-cli.mjs link --source H1 --target H3 --relation derives
node scripts/verigraph-cli.mjs unlink --id H1-derives-H3
```

`--ref "Title=https://..."` is repeatable on `add-symptom`, `add-hypothesis`, `add-evidence`, `set-status` and `update-node`. `--json '<object>'` (or `--json -` for stdin, `--json @file`) passes any request body, including `references` with `faviconUrl`, which avoids shell-escaping multi-line queries and snippets. Set `VERIGRAPH_URL` if Verigraph is not on port 5173.

Direct HTTP: `GET /api/graph`, `POST /api/graph/reset`, `POST /api/graph/symptoms`, `POST /api/graph/hypotheses`, `POST /api/graph/evidence`, `PATCH /api/graph/hypotheses/:id/status`, `PATCH /api/graph/nodes/:id`, `POST /api/graph/edges`, `DELETE /api/graph/edges/:id`. Bodies use the same fields as the MCP tools. Cycles return `409`, other validation errors `400`.
