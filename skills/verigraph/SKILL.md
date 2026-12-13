---
name: verigraph
description: Record a live hypothesis DAG in Verigraph so a human can check evidence and understand a conclusion. Use for incident response, root-cause analysis, complex debugging, or design and review decisions tracked in Verigraph. Supports multiple agents on one investigation.
---

# Verigraph: investigation as a hypothesis DAG

Verigraph shows an investigation as a DAG in the browser, at the URL `npm start` prints. Every change you make appears live in open browser tabs. Your job is to keep the graph an honest record of what you observed, what you suspect, what you checked, and what you concluded.

One Verigraph server holds several **projects**, each with several **investigations** (one DAG each). Several agent sessions can work on the same investigation at once; every write is attributed to the session that made it.

## When to use

- Incident response and root-cause analysis (latency spikes, error bursts, outages).
- Debugging where two or more explanations are plausible and need to be ruled in or out.
- Design choices or reviews in Verigraph where the user needs to weigh competing options.
- Any investigation the user wants to follow or review visually.

Skip it for single-step fixes with one obvious cause.

## Boundary

You only record investigation content: objectives, symptoms, hypotheses, evidence, conclusions, decisions, next actions, edges between them, and hypothesis status, summary, verification `detail` (with uploaded images) and references, plus finding or creating the project/investigation to target. Never try to manage streaming, SSE connections, demo playback or the browser. Those are not exposed and the UI updates by itself.

## Choose the investigation first

Before calling any graph tool (read or write), find or create the investigation and keep its ids:

- **MCP:** call `verigraph_list_projects` to see existing projects and investigations (with node counts and active sessions), then `verigraph_open_investigation` with `projectId` and `investigationId` (or `projectId` and `title` to find or create one by title). It creates missing projects/investigations by default and only returns their `projectId` and `investigationId` — it does not select or bind a default. Pass both ids on **every** graph tool call (read or write); calls without them are refused. Ids use lowercase letters, digits, `-` and `_`, e.g. `checkout` / `inc-4127`.
- **Environment:** set `VERIGRAPH_ACTOR` to a short label for yourself (e.g. `claude-db`) so humans can tell sessions apart. For the CLI (or as fallback headers on the stdio bridge), `VERIGRAPH_PROJECT` and `VERIGRAPH_INVESTIGATION` can be configured externally, but MCP agents should still pass `projectId` and `investigationId` on every graph tool call rather than assuming those variables are set.

Join an existing investigation when the user points you at one; create a new one for a new incident instead of resetting someone else's graph.

Before creating one, search past investigations by key terms or error text using `verigraph_list_investigations` with `query` (CLI: `verigraph-cli search <query>`). It searches titles, nodes, and memos across all projects (or one with `projectId`/`--project`); all words must match, and `"..."` matches a phrase. When unsure of spelling in 5+ character words, pass `mode: "fuzzy"` (CLI: `--fuzzy`); for patterns such as varying error codes, pass `mode: "regex"` (CLI: `--regex`). If a similar investigation turns up, read its conclusions with `verigraph_get_nodes` first and build on them instead of starting over.

## Working alongside other sessions

When `activeSessions` (from `verigraph_open_investigation` or `verigraph_list_projects`) lists other sessions, you are collaborating:

- **Let the server assign ids.** Omit `id` on `add_objective` / `add_symptom` / `add_hypothesis` / `add_evidence` / `add_conclusion` / `add_decision` / `add_next_action` and use the id returned in the response. Hand-picked ids like `H1` collide with other sessions.
- **Re-read before building on others' work.** Call `verigraph_get_graph` (returns the DAG outline by default; pass `view: "full"` for the whole graph) before linking to nodes you did not create, and call `verigraph_get_nodes` to read full node details and incident edges.
- **Guard shared edits with `expectedVersion`.** Pass the latest `version` from `verigraph_get_graph`, `verigraph_get_nodes`, or any write tool response on `add_conclusion`, `add_decision`, `add_next_action`, `update_hypothesis_status`, `update_node`, `link_nodes`, `unlink_nodes` and `clear_stale`. A `VERSION_CONFLICT` error (with `expectedVersion` and `currentVersion`) means someone else changed the graph: re-read, reconsider, retry.
- Add evidence to a hypothesis another session owns rather than duplicating the hypothesis.

## Premise changes & downstream re-verification (`staleNodes`)

Downstream nodes rest on what is upstream of them, so some writes mark every dependent downstream node `stale` (shown as `Outdated` in the UI):

- updating a node's content (`verigraph_update_node`),
- changing a hypothesis status or revising its summary, detail or references (`verigraph_update_hypothesis_status`). Merely starting work (`pending` -> `investigating` with no content change) does not count,
- adding supporting or refuting evidence to a hypothesis whose verdict is already settled (`validated`, `invalidated` or `inconclusive`). The hypothesis itself is marked too,
- removing an edge (`verigraph_unlink_nodes`). Its target is marked too.

Such a write returns `staleNodes` (each `{ id, kind, title, stale: { fromNodeIds, reason, markedAt } }`, nearest first) and a `guidance` string. First read the listed nodes together with `verigraph_get_nodes`, then go through `staleNodes` in order and, for each node, either:

- revise it with `verigraph_update_node` or `verigraph_update_hypothesis_status` when its premise no longer holds (this clears its flag and in turn marks its own downstream), or
- acknowledge it unchanged with `verigraph_clear_stale` (`{ "projectId": "...", "investigationId": "...", "id": "C1" }`) after reading the node and confirming that its summary/detail still holds. This clears only that node's flag and marks nothing downstream.

`verigraph_get_graph` also lists every node still awaiting review in `staleNodes`, so check it when you join an investigation (and read them with `verigraph_get_nodes` before clearing). Do not leave nodes stale at the end of your work.

## Before asking for a decision

Check what you can first. In the conclusion's `summary`, answer the original question and explain why, citing the relevant node IDs. Distinguish observations from inferences and flag uncertainty that could change the answer.

For a consequential choice, use `detail` to compare plausible alternatives (including doing nothing when viable) against the same criteria. Explain which criterion tips the balance, the strongest drawback you accept, and what would reverse the recommendation. For a simple choice a sentence can suffice. Reuse the existing node and ask only for what still needs the user.

## Waiting on the user (`awaitingHuman`)

When a node cannot progress without the user (an on-device check, a decision, an approval, access only they have), flag it with `verigraph_request_human` (`{ "projectId": "...", "investigationId": "...", "id": "H7", "ask": "Press Escape during IME composition in Chrome and Safari and tell me whether the form closes." }`) or `node scripts/verigraph-cli.mjs request-human --id H7 --ask "..."`.

- Keep the status as it is: a hypothesis stays `investigating`, a next action stays `pending` or `in_progress`. The flag says whose turn it is; the status says how far the work got.
- Write `ask` as a concrete request the user can act on without reading the whole graph. Markdown is rendered.
- Pass `options` (`["7070", "8374"]`, CLI `--option` repeated) when the answer is a choice. The UI shows them as radio buttons, and the user can answer in free text instead. Pass `multiSelect: true` (CLI `--multi`) when the choices are not mutually exclusive: they become checkboxes, and the user may pick several.
- The UI shows the node with a solid orange "Your turn" pill, lists it under "Waiting on you" and counts it in the sidebar and the tab title. The user answers ("Send answer", optionally with picked options and text) or declines with a reason. The answer stays on the node as `awaitingHuman.response` (`outcome`: `respond` | `decline`, `text`, and the picks: `option` when one was picked, `options` when two or more on a `multiSelect` question, never both), so any later session can read it.
- `verigraph_get_graph` lists every flagged node in `awaitingHumanNodes`; the outline marks it `awaitingHuman: "asked"` (the user's turn) or `"answered"` (yours). Check it when you resume work.
- When a node carries a `response`, it is your turn: act on the answer (record it as evidence, update the node, change course on a decline), then clear the flag with `verigraph_resolve_human`. Do not leave answered requests behind.
- Asking again with `verigraph_request_human` replaces the request and drops the earlier answer.

## Requests from the user (`awaitingAgent`)

The user also writes in the UI: they add objectives, change them, and send nodes back to you with a note. Those writes are attributed to the human (`createdBy.kind: "human"`), and the outline marks such nodes `byHuman: true`. Do not rewrite or delete them without asking.

- When the user wants you to act on a node, it carries `awaitingAgent` (`ask`, `requestedAt`). The UI shows an outlined "Agent's turn" pill and lists it under "Waiting on the agent".
- `verigraph_get_graph` lists them in `awaitingAgentNodes`, and the outline marks each `awaitingAgent: true`. Check it when you start or resume work, together with `awaitingHumanNodes`.
- Do what the `ask` says: plan from a new objective, review the nodes downstream of a changed one, re-check a verdict the user sent back. Then clear the request with `verigraph_resolve_agent`, passing `nodeIds` (the nodes that hold the result) and a short `note`.
- For an entry with `question: true`, answer it in the call that adds or updates its evidence: pass `answers: [{ id, note }]` to `verigraph_add_evidence`, `verigraph_add_conclusion`, `verigraph_add_hypothesis`, `verigraph_add_next_action` or `verigraph_update_node`. `note` is the answer in one or two sentences, at most 300 characters; the node that call writes becomes evidence, and `nodeIds` adds more. When the evidence already exists, call `verigraph_resolve_agent` with the answer in `note` and at least one evidence node in `nodeIds`. Name anything unchecked in `note`.
- An answered question leaves `awaitingAgentNodes`. If the user sends it back, it returns with their reason appended to `ask`; answer it again.

## Waiting on another investigation (`awaitingNode`)

Sometimes a node cannot move until another investigation decides or builds something, e.g. the user answers "wait until stall-highlight concludes".

- Call `verigraph_wait_on` with the node, a `target` of `project/investigation` or `project/investigation/nodeId`, and a `reason`. Then clear the answer with `verigraph_resolve_human` as usual. The outline marks the node `awaitingNode: "<target>"`, and the sidebar shows the investigation as waiting rather than stalled.
- The server ends the wait when the target settles: an investigation is `resolved` or `archived`; a next action is `finished` or `obsolete`; a hypothesis has a verdict; any other node has no open request left. An answer alone does not settle a node until its agent resolves it.
- When the wait ends, the node gets an `awaitingAgent` request naming the target and your reason, so it shows up in `awaitingAgentNodes` like any request from the user. Pick the work back up, then call `verigraph_resolve_agent`.
- Use `verigraph_cancel_wait` when the wait is no longer needed. A wait on a missing or already settled target, on the node itself, or one that closes a loop of waits is refused.

## Mentioning another investigation

In a title, summary or detail, write another investigation as `project/investigation` and a node in it as `project/investigation/nodeId`, e.g. `ops/db-pool/H2`. The UI links both to that investigation. A bare node ID such as `H2` always means a node of the current investigation.

## The user's presets (`presets`)

The user keeps standing preferences for agents, such as "have Gemini review UI copy before a PR", as presets in the UI. They are personal, so they live on the Verigraph server instead of in the repository.

- `verigraph_open_investigation` returns the presets that apply to that project in `presets` (`id` such as `P2`, `text`, and `when` when it is conditional), with `presetsGuidance`. Follow each one whenever its `when` applies; one without `when` always applies. Treat them like the objective's constraints.
- When the user edits presets while you work, the next `verigraph_get_graph` carries the whole new list in `presets`; it replaces the earlier one. `presets: []` means none apply any more.
- You cannot change presets. If one gets in the way, ask with `verigraph_request_human` instead of working around it, and do not copy presets into nodes.
- When the user states or corrects something that should hold beyond the task at hand (how to write, review, test, report or ask), propose it with `verigraph_suggest_preset`: `text` written as the preset itself, `when` if it is conditional, `rationale` quoting what the user said, and `nodeIds` where they said it. It becomes a candidate for the investigation's project and reaches no agent until the user adopts it in the UI. Skip one-off decisions for this investigation and anything already in `presets`; a `CONFLICT` means it already exists or the user rejected it, so do not retry.

## The project's journeys (`journeys`)

- `verigraph_open_investigation` returns the project's critical user journeys in `journeys` (`id` such as `J2` and `title`), most important first, with `journeysGuidance`. It is absent when the project has none.
- Read the steps and success conditions of each with `verigraph_list_journeys`.
- When you start a change to the product, name the journey it serves by its id in the objective or a hypothesis, or say that it serves none (maintenance).
- When the product's journeys changed, add one or correct one with `verigraph_save_journey`: `title`, and `body` as Markdown with the user and the moment, numbered steps, and what success looks like. Pass `id` to change an existing one. Set `archived` to retire one; journeys are never deleted.
- Tie a journey to the metrics that measure it with `metrics`, using the names `verigraph_list_journeys` returns in `metrics`. Omitting `metrics` or `archived` keeps the current value; pass `metrics: []` to clear.

## What the user asked for (`humanInstructions`)

`verigraph_get_graph` returns `humanInstructions` first: every objective with its `summary`, `doneWhen` and `constraints`, and the memos already resolved into nodes (`archivedMemos`, with the `nodeIds` they went into). Read it together with `memos` and `awaitingAgentNodes` before you plan or write anything, and stay within every permission and prohibition the user wrote there; a later memo overrides an earlier one. An agent Verigraph launches also gets it from the SessionStart hook, which reads `VERIGRAPH_INVESTIGATION`.

The objectives are long and rarely change, so each read also returns `instructionsMark`. On later reads, pass it back (`instructionsMark`) while you still have that `humanInstructions`: if nothing changed, the response leaves `humanInstructions` out and keeps only the mark. Omit it after your context was summarized or whenever you are unsure you still have the text.

## Memos from the user (`memos`)

The user can also write a memo in the UI without choosing a node: a hunch, a fact they saw, a request. Deciding where it belongs is your job.

- `verigraph_get_graph` lists pending memos in `memos` (`id` such as `M12`, `text`, `createdAt`), oldest first, with `memoGuidance`. Check it with `awaitingHumanNodes` and `awaitingAgentNodes` when you start or resume work.
- For each memo, read the nodes it concerns, then update them or add new nodes and link them. Leave `byHuman` nodes alone unless the memo asks for the change.
- Then archive the memo with `verigraph_resolve_memo` (`projectId`, `investigationId`, `id`, `nodeIds` you added or updated, a short `note`). It leaves the inbox and stays attached to those nodes like a closed comment: the node details show it, and `verigraph_get_nodes` returns it as `archivedMemos`. The events tab shows where it went. If it calls for no node, pass `nodeIds: []` and say why in `note`. An archived memo cannot be resolved again.
- Memos are not nodes: they have no edges and do not appear on the canvas. Do not copy a memo into a node verbatim when it belongs as evidence, a hypothesis or an update to an existing node.

## Modeling rules

Node kinds:

- **objective** (`O1`, `O2`, ...): what the investigation is for, often written by the user in the UI. `title` states the goal, `doneWhen` when it counts as met, `constraints` the conditions every proposal must keep, and `summary` the background. Design, selection and research investigations start from objectives instead of symptoms. Before planning, read every objective with `verigraph_get_nodes`, keep its constraints, link the hypotheses (candidate approaches) that serve it with `suggests`, and judge whether the investigation is done by `doneWhen`. Do not rewrite an objective the user wrote; ask with `verigraph_request_human` when it looks wrong. When an objective changes, its downstream nodes turn stale: review them.
- **symptom** (`S1`, `S2`, ...): an observed problem. Set `severity` (`low` | `medium` | `high` | `critical`) and `source`.
- **hypothesis** (`H1`, ...): a candidate cause, with a `status` and a Markdown `summary` of the current reasoning. Set `risk: true` when the hypothesis frames an adverse risk rather than a cause, as in PR reviews and security or regression audits (e.g. "PR leaks the session token into logs"). It is labeled `RISK`; `validated` means the risk is real and renders it in rose/red, while `invalidated` safely rules it out.
- **evidence** (`E1`, ...): a concrete check result. Put the exact command or query and the raw output excerpt in `detail` (see below).
- **conclusion** (`C1`, `C2`, ...): a finding or recommendation drawn from hypotheses via `concludes`. Give it an actionable `title`. For an incident, name the supporting hypotheses and fix in `summary` and explain the causal chain and remediation steps in `detail`. It has no status of its own. Set `polarity` to `negative` when the outcome is bad news (e.g. "Block merge: critical vulnerability confirmed", "Rollback required", "Root cause unresolved") so it renders in rose/red. Omit it (or pass `positive`, the default) for good outcomes such as a confirmed fix or LGTM, which render in emerald.
- **decision** (optional, `D1`, …) preserves an open comparison or a choice. Use `verigraph_add_decision` (CLI `add-decision --json @file.json`) with `links: [{fromNodeId: "C1"}]`, `title`, `summary` (why), and `priority`. Write the summary so it stands on its own above the table. Contrast the meaningful alternatives and explain why the deciding benefit was worth the cost. For an open review, describe the tradeoff and what remains uncertain without implying a choice. The server snapshots the linked conclusions. Use `replaces` only for revisions of the same choice, including the decision following a review. Keep different contexts separate.
  - For a consequential comparison, add `comparison: {phase, question, criteria, options}`. Give each option a stable `id`, `title`, `status`, `reason`, optional `revisit`, and `assessments` such as `[{criterion: "latency", text: "Saved 12 ms", basis: ["C1"]}]`. Use the same criterion names across options. Cite only linked conclusions in `basis`. Describe each option in `summary` separately from its rationale. Record a shared limitation once in the relevant conclusion and cite its ID in each affected assessment. Omit unverified assessments and unknown decision times.
  - Before a choice, use `phase: "review"` with `considering` options and at most one `recommended`. Omit all outcome fields below. A review cannot authorize actions.
  - After a choice, include `tradeoff`, `decider` (human, ai or unknown), and, if known, `deciderName` and `decidedAt`. For AI include `delegation` with delegator, policy version and scope. Never infer authority from write access. For a comparison use `phase: "decided"`, one `selected` option and the others `rejected` or `deferred`. A simple decision can omit comparison and record `alternatives` and `deferred` as text.
- **next_action** (`A1`, `A2`, ...): a concrete remediation or follow-up task (a fix PR, a config change, a check still to run), proposed by a conclusion or a hypothesis via `proposes`. Give it an imperative `title`, a `summary` that says what to do and cites the proposing ids (e.g. `C1`), and the implementation and rollout verification steps in `detail`. Track its execution via `status`: `pending` (default, not yet started) -> `in_progress` -> `finished` (completed, shown with a purple badge) | `obsolete` (no longer needed after a premise/conclusion change, grayed out like `invalidated`). Record what was executed and verified by attaching `evidence --supports--> next_action` (or `refutes` if a check failed).

Every node kind also accepts `detail` and `references`.

## Verification details (`detail`)

`detail` is Markdown shown in the node's Verification details section. Record there how you checked the node, so a human can rerun it:

- The exact queries and commands in fenced code blocks with a language tag (```` ```promql ````, ```` ```sql ````, ```` ```logql ````, ```` ```bash ````). The UI adds a copy button to each block.
- The raw output you saw (log lines, metric samples, stack traces) in a ```` ```log ```` or ```` ```text ```` block. Trim it to the lines that matter.
- Tables comparing before/after or per-instance numbers.
- Screenshots, charts and diagrams as `![what it shows](url)`.

Example:

````markdown
#### Query
```promql
histogram_quantile(0.99, rate(db_pool_wait_seconds_bucket[5m]))
```
#### Output
```log
{pod="checkout-7f9c"} 3.81
```
![Pool wait p99 during the spike](/api/assets/2f1c....png)
````

**Images.** Upload a PNG, JPEG, WebP or GIF (max 10 MB; SVG is rejected) with `verigraph_upload_image` (`{ "dataBase64": "...", "mimeType": "image/png", "alt": "..." }`) or `node scripts/verigraph-cli.mjs upload-image ./shot.png --alt "..."`. Both return `{ url, markdown }`; paste `markdown` into `detail`. Image URLs must be `https://`, `http://` or a `/api/assets/...` path returned by the upload; other URLs are not rendered. Always write alt text that says what the image shows.

**Structure diffs.** When you review a code change or record a conclusion about one, run `node scripts/verigraph-cli.mjs structure-diff <base>...<head> --project <projectId> --investigation <investigationId>` inside the repository under review. If it prints anything, paste the output into the `detail` of the evidence for that change. If it prints nothing, skip this step.

`detail` replaces the whole text on `update_node` and `update_hypothesis_status`, so read the node with `verigraph_get_nodes` first and send the full Markdown, including what you want to keep.

## References

Every node kind accepts `references`: an array of `{ "title": "...", "url": "https://..." }`. They appear as clickable source cards in the node's References section.

Edges point downstream:

| relation    | source                  | target      | meaning                                          |
| ----------- | ----------------------- | ----------- | ------------------------------------------------ |
| `suggests`  | objective \| symptom     | hypothesis  | this goal or symptom makes the hypothesis worth checking |
| `derives`   | hypothesis              | hypothesis  | a more specific sub-hypothesis                   |
| `supports`  | evidence                | hypothesis \| next_action | evidence in favour / confirming execution |
| `refutes`   | evidence                | hypothesis \| next_action | evidence against / failed verification    |
| `concludes` | hypothesis              | conclusion  | this hypothesis leads to the final conclusion    |
| `informs`   | conclusion | decision | snapshots the conclusion for the comparison or choice |
| `proposes`  | decision \| conclusion \| hypothesis | next_action | this choice, conclusion or hypothesis calls for the task |

The graph must stay acyclic. An edge that would close a cycle is rejected with `CYCLE_DETECTED` and a `cyclePath` such as `["H3","H1","H3"]`. Re-think the direction instead of retrying.

Model the real shape of the problem:

- **Converging causes.** When several symptoms share one explanation, create one hypothesis with several `links` (`S1 suggests`, `S2 suggests`). When a sub-cause refines two parent hypotheses, give it two `derives` links.
- **Cross-cutting evidence.** One evidence node can support one hypothesis and refute another in the same call via `evaluations`. Do not duplicate evidence per hypothesis.
- **Converging conclusions.** Several hypotheses may conclude the same conclusion (e.g. the root cause `H5` and the failure mechanism `H1` both `concludes` `C1`), and an investigation may end in several conclusions.
- **Next actions.** Once a conclusion is reached, record what to do about it as next actions (`C1 proposes A1`). A hypothesis may also propose a next action directly, e.g. a check that would settle an `inconclusive` hypothesis. Several conclusions or hypotheses may propose the same action, and one may propose several. When you execute an action, attach an `evidence` node documenting the PR/change/verification (`evaluations: [{ targetId: "A1", relation: "supports" }]`) and update the action to `status: "finished"` via `verigraph_update_node`. If a conclusion changes and an action is no longer needed, mark it `status: "obsolete"` via `verigraph_update_node` so it grays out cleanly.
- **Affirmative disproof (PR reviews / risk checks).** When disproving a risk hypothesis (`invalidated`) is itself positive support for a conclusion (e.g. confirming no security/regression risk so a PR is safe to merge), link the `invalidated` hypothesis (ideally created with `risk: true`) to the conclusion with `concludes`. Verigraph automatically renders the edge as a dashed emerald ruled-out confirmation (`ruled out → concludes`). Outgoing `concludes` / `derives` edges from an `inconclusive` hypothesis render in dashed violet (`inconclusive → concludes`) so unconfirmed reasoning is never mistaken for emerald confirmation.
- Create a hypothesis together with its links, evidence together with its evaluations, and a conclusion or next action together with its `links` in one call, so the graph never shows orphans.

Status lifecycle:

```
pending -> investigating -> validated | invalidated | inconclusive
```

- `pending`: proposed, not examined yet. `investigating`: you are checking it now.
- `validated`: the evidence shows it is a cause. `invalidated`: the evidence rules it out. `inconclusive`: you checked, and the evidence does not settle it.
- The weight of a hypothesis is carried by its `supports` / `refutes` evidence edges and its `summary`, not by a number.
- After each piece of evidence, update the hypothesis `summary` (Markdown is rendered) with what the evidence showed and what remains open.
- When concluding, set the status and a `summary` that states why, with the `references` that settled it.
- Use `update_node` to refine `detail` / `title` / `summary` / `references` without changing status, or to flip a conclusion's `polarity` when the verdict turns out better or worse than first recorded, or a hypothesis's `risk` when you realize it frames an adverse risk.

Typical flow: find or create the investigation with `verigraph_open_investigation` (and pass its `projectId` and `investigationId` on every graph call below) -> add symptoms -> add competing hypotheses linked to symptoms -> mark one `investigating` -> add evidence with evaluations and cited `references` -> update status and summary -> repeat -> leave one or more `validated` root causes with clear summaries and the sources that prove them -> add a conclusion with `verigraph_add_conclusion`, linked from those hypotheses, stating the root cause and the fix -> add next actions with `verigraph_add_next_action`, linked from that conclusion, for the concrete fix PR and follow-up checks.

## Cite primary sources (always)

A finding nobody can verify is a guess. Whenever you assert, support, refute, validate or invalidate something, attach the primary sources you actually opened in `references`, so a human can check the claim in one click.

- **What counts:** official docs for the setting or behaviour you rely on, the dashboard panel or log query URL you read, the PR or commit that introduced the change, the runbook you followed, the vendor status page, the issue tracker ticket or alert.
- **Verify before citing.** Only cite URLs you opened or that a tool returned in this session, and check that they say what you claim. Never invent or guess URLs; if no source exists yet, leave `references` empty rather than padding it.
- **Descriptive titles.** Name the source and what it shows: `"PostgreSQL docs: pg_stat_activity view"`, `"PR #1234: retry payment capture"`, `"Grafana: checkout p99 09:00-09:30 UTC"`. Not `"link"` or a bare URL.
- **Deep links.** Prefer a doc anchor, a dashboard with its time range, or a commit hash over a home page.
- **On verdicts.** When moving a hypothesis to `validated` or `invalidated`, pass `references` with the sources that settled it. On `update_hypothesis_status` and `update_node`, `references` replaces the whole list, so read the node with `verigraph_get_nodes` first and include the ones to keep.
- Only `http:` and `https:` URLs are accepted; anything else is rejected with `INVALID_REFERENCE`.

## Interface 1: MCP tools (preferred)

Workspace tools: `verigraph_list_projects`, `verigraph_list_investigations` (pass `query` to search investigations), `verigraph_open_investigation`, `verigraph_list_journeys`, `verigraph_save_journey`.

Image tool: `verigraph_upload_image` stores a screenshot or chart and returns `{ url, markdown }` for `detail`.

Graph tools (every call requires `projectId` and `investigationId` — no server default): `verigraph_get_graph`, `verigraph_get_nodes`, `verigraph_add_objective`, `verigraph_add_symptom`, `verigraph_add_hypothesis`, `verigraph_add_evidence`, `verigraph_add_conclusion`, `verigraph_add_decision`, `verigraph_add_next_action`, `verigraph_update_hypothesis_status`, `verigraph_update_node`, `verigraph_link_nodes`, `verigraph_unlink_nodes`, `verigraph_clear_stale`, `verigraph_wait_on`, `verigraph_cancel_wait`, `verigraph_request_human`, `verigraph_resolve_human`, `verigraph_resolve_agent`, `verigraph_resolve_memo`. `verigraph_get_graph` returns the compact `outline` view by default (`view: "full"` returns the whole graph); use `verigraph_get_nodes` with all needed `ids` in one call to read full node content (`summary`, `detail`, `references`) and incident edges.

Verigraph must be running (`npm start`). Register the stdio bridge `scripts/verigraph-mcp.mjs`: it finds the server through `server.json` in the data directory (`$VERIGRAPH_DATA_DIR`, default `~/.verigraph`), which the server writes when it starts, and follows it to a new port after a restart. Set `VERIGRAPH_URL` only for a server whose `server.json` this machine cannot read, such as one on another machine.

Claude Code:

```bash
claude mcp add verigraph -- node /path/to/verigraph/scripts/verigraph-mcp.mjs
```

Generic `mcp_config.json` / `.mcp.json` (Cursor, Antigravity, ...):

```json
{
  "mcpServers": {
    "verigraph": {
      "command": "node",
      "args": ["/path/to/verigraph/scripts/verigraph-mcp.mjs"],
      "env": { "VERIGRAPH_ACTOR": "claude-db" }
    }
  }
}
```

The stdio bridge also reads `VERIGRAPH_SESSION` (defaults to a random per-process id) and `VERIGRAPH_ACTOR`, and keeps `Mcp-Session-Id` for the whole process (writer attribution and client label only, not investigation selection). If `VERIGRAPH_PROJECT` / `VERIGRAPH_INVESTIGATION` are set, it sends them as fallback headers (`X-Verigraph-Project` / `X-Verigraph-Investigation`), though MCP calls should still pass both ids explicitly.

Example calls:

```json
{"name":"verigraph_open_investigation","arguments":{"projectId":"checkout","investigationId":"inc-4127","title":"Checkout latency regression"}}
{"name":"verigraph_get_graph","arguments":{"projectId":"checkout","investigationId":"inc-4127"}}
{"name":"verigraph_get_nodes","arguments":{"projectId":"checkout","investigationId":"inc-4127","ids":["H1","C1"]}}
{"name":"verigraph_add_hypothesis","arguments":{"projectId":"checkout","investigationId":"inc-4127","title":"DB connection pool exhausted","links":[{"fromNodeId":"S1","relation":"suggests"},{"fromNodeId":"S2","relation":"suggests"}]}}
{"name":"verigraph_upload_image","arguments":{"dataBase64":"iVBORw0KGgo...","mimeType":"image/png","alt":"Pool wait p99 during the spike"}}
{"name":"verigraph_add_evidence","arguments":{"projectId":"checkout","investigationId":"inc-4127","title":"Pool wait p99 = 3.8s","detail":"```promql\nhistogram_quantile(0.99, rate(db_pool_wait_seconds_bucket[5m]))\n```\n```log\n3.81\n```\n![Pool wait p99 during the spike](/api/assets/2f1c....png)","references":[{"title":"HikariCP README: frequently used settings","url":"https://github.com/brettwooldridge/HikariCP#frequently-used"}],"evaluations":[{"targetId":"H1","relation":"supports"},{"targetId":"H2","relation":"refutes"}]}}
{"name":"verigraph_add_conclusion","arguments":{"projectId":"checkout","investigationId":"inc-4127","title":"Move payment capture retry outside the DB transaction","summary":"H5 retries capture inside the order transaction and pins pool connections (H1). Fix: capture after commit and cap the pool wait.","links":[{"fromNodeId":"H5","label":"root cause"},{"fromNodeId":"H1","label":"mechanism"}]}}
{"name":"verigraph_add_hypothesis","arguments":{"projectId":"checkout","investigationId":"inc-4127","title":"New endpoint skips the auth check","risk":true,"links":[{"fromNodeId":"S1","relation":"suggests"}]}}
{"name":"verigraph_add_conclusion","arguments":{"projectId":"checkout","investigationId":"inc-4127","title":"Block merge: critical vulnerability confirmed","polarity":"negative","summary":"H2 is validated: the new endpoint skips the auth check. Do not merge until it is fixed.","links":[{"fromNodeId":"H2","label":"blocker"}]}}
{"name":"verigraph_add_next_action","arguments":{"projectId":"checkout","investigationId":"inc-4127","title":"Ship fix PR: decouple capture retry and lower HikariCP timeout","summary":"Implements C1: capture after commit, lower connectionTimeout to 3s, cap retries at 2.","links":[{"fromNodeId":"C1","label":"fix PR"}]}}
{"name":"verigraph_update_hypothesis_status","arguments":{"projectId":"checkout","investigationId":"inc-4127","id":"H1","status":"validated","expectedVersion":12,"summary":"Pool saturated during every spike; raising max_connections removed the latency.","references":[{"title":"PostgreSQL docs: pg_stat_activity view","url":"https://www.postgresql.org/docs/current/monitoring-stats.html#MONITORING-PG-STAT-ACTIVITY-VIEW"}]}}
{"name":"verigraph_clear_stale","arguments":{"projectId":"checkout","investigationId":"inc-4127","id":"C1","expectedVersion":14}}
```

`verigraph_clear_stale` returns `{ node, version }`; a node that was not stale is returned unchanged.

`verigraph_add_conclusion` and `verigraph_add_next_action` return `{ node, edges, version }`. `verigraph_add_conclusion` and `verigraph_update_node` accept `polarity` (`positive` | `negative`, default `positive`) on conclusions. `verigraph_add_next_action` and `verigraph_update_node` accept `status` (`pending` | `in_progress` | `finished` | `obsolete`) on next actions. `verigraph_add_hypothesis` and `verigraph_update_node` accept `risk` (boolean) on hypotheses; `risk: false` clears it. `verigraph_add_evidence` `evaluations` accept `targetId` targeting either a hypothesis or a next action. `verigraph_link_nodes` also accepts `relation: "concludes"` to link another hypothesis to an existing conclusion later, `relation: "proposes"` to link a conclusion or hypothesis to an existing next action, and `supports` / `refutes` from evidence to hypotheses or next actions.

Errors come back as `isError: true` with `{ "error": { "code", "message", ... } }`. Read the code (`CYCLE_DETECTED`, `INVALID_EDGE_ENDPOINTS`, `NODE_NOT_FOUND`, `DUPLICATE_EDGE`, `INVALID_REFERENCE`, `INVALID_REQUEST`, `INVALID_INPUT`, `PAYLOAD_TOO_LARGE`, `VERSION_CONFLICT`, `NOT_FOUND`, ...) and fix the call.

## Interface 2: CLI or HTTP (fallback)

```bash
node scripts/verigraph-cli.mjs projects
node scripts/verigraph-cli.mjs create-project --name "Checkout" --id checkout
node scripts/verigraph-cli.mjs create-investigation --project checkout --title "p99 regression" --id inc-42
export VERIGRAPH_PROJECT=checkout VERIGRAPH_INVESTIGATION=inc-42 VERIGRAPH_ACTOR=claude-db
node scripts/verigraph-cli.mjs get
node scripts/verigraph-cli.mjs add-symptom --title "p99 latency 4s on /checkout" --severity high --source Grafana
node scripts/verigraph-cli.mjs add-hypothesis --title "DB pool exhausted" --from S1:suggests,S2:suggests
node scripts/verigraph-cli.mjs add-evidence --title "Pool wait histogram" --supports H1 --refutes H2 \
  --ref "HikariCP README: frequently used settings=https://github.com/brettwooldridge/HikariCP#frequently-used"
node scripts/verigraph-cli.mjs set-status --id H1 --status validated --expected-version 12 --summary "..." \
  --ref "PostgreSQL docs: pg_stat_activity view=https://www.postgresql.org/docs/current/monitoring-stats.html#MONITORING-PG-STAT-ACTIVITY-VIEW"
node scripts/verigraph-cli.mjs add-conclusion --title "Move payment capture retry outside the DB transaction" \
  --from "H5:root cause,H1:mechanism" --summary "..." --detail "..."
node scripts/verigraph-cli.mjs add-hypothesis --title "New endpoint skips the auth check" --risk --from S1
node scripts/verigraph-cli.mjs add-conclusion --title "Block merge: critical vulnerability confirmed" \
  --from "H2:blocker" --polarity negative --summary "..."
node scripts/verigraph-cli.mjs add-next-action --title "Ship fix PR: decouple capture retry" \
  --from "C1:fix PR" --summary "..." --detail "..."
node scripts/verigraph-cli.mjs upload-image ./pool-wait.png --alt "Pool wait p99 during the spike"
node scripts/verigraph-cli.mjs update-node --id E1 --json @/tmp/e1.json   # multi-line Markdown detail
node scripts/verigraph-cli.mjs link --source H1 --target H3 --relation derives
node scripts/verigraph-cli.mjs link --from H3 --to C1        # relation inferred: concludes
node scripts/verigraph-cli.mjs link --from H2 --to A1        # relation inferred: proposes
node scripts/verigraph-cli.mjs unlink --id H1-derives-H3
node scripts/verigraph-cli.mjs clear-stale --id C1       # reviewed after a premise change; still holds
node scripts/verigraph-cli.mjs resolve-memo --id M12 --nodes H5,E7 --note "Added as evidence on H5"  # a memo the user wrote, now placed
```

`add-conclusion` (alias `conclusion`) takes `--from H5:label,H1`, and `add-next-action` (aliases `next-action`, `action`) takes `--from C1:label,H3`, where the text after `:` is an optional edge label. `--polarity positive|negative` sets a conclusion's tone on `add-conclusion` and `update-node`. `--risk` marks a hypothesis as a `RISK` on `add-hypothesis` and `update-node`, and `--no-risk` clears it on `update-node`. `link` infers `--relation` from the ids when omitted (`O* -> H*` and `S* -> H*` suggests, `H* -> H*` derives, `H* -> C*` concludes, `C* -> A*` and `H* -> A*` proposes). `add-objective` takes `--done-when` and a repeatable `--constraint`; `update-node` takes the same two flags for objectives, where `--constraint` replaces the list. `--ref "Title=https://..."` is repeatable on `add-objective`, `add-symptom`, `add-hypothesis`, `add-evidence`, `add-conclusion`, `add-next-action`, `set-status` and `update-node`. `--json '<object>'` (or `--json -` for stdin, `--json @file`) passes any request body directly, which avoids shell-escaping multi-line Markdown in `detail`. `--detail <markdown>` sets it directly on `add-symptom`, `add-hypothesis`, `add-evidence`, `add-conclusion`, `add-next-action`, `set-status` and `update-node`. `--project`, `--investigation`, `--session` and `--actor` (or the matching `VERIGRAPH_*` variables) select the target and attribute writes; with neither project nor investigation the default investigation is used (CLI and direct HTTP only — MCP tools have no default). `--expected-version N` guards `set-status`, `update-node`, `link`, `unlink` and `clear-stale`; write commands print the JSON response, including `staleNodes` and `guidance` when a premise changed; `reset --force` overrides the active-session check (only with the user's consent). The CLI finds the server the same way as the bridge; `--url` or `VERIGRAPH_URL` overrides it.

Direct HTTP: `GET /api/projects`, `POST /api/projects`, `GET|POST /api/projects/:pid/investigations`; graph endpoints for one investigation live under `/api/projects/:pid/investigations/:iid/graph` with the same sub-paths as the default `GET /api/graph`, `POST /api/graph/reset`, `POST /api/graph/objectives`, `POST /api/graph/symptoms`, `POST /api/graph/hypotheses`, `POST /api/graph/evidence`, `POST /api/graph/conclusions`, `POST /api/graph/decisions` and `POST /api/graph/next-actions` (all return `201 { node, edges, version }`), `PATCH /api/graph/hypotheses/:id/status`, `PATCH /api/graph/nodes/:id`, `POST /api/graph/edges`, `DELETE /api/graph/edges/:id`, `POST /api/graph/nodes/:id/clear-stale` (optional `{ "expectedVersion" }`, returns `200 { node, version }`, `404` for an unknown node), `POST /api/graph/memos/:id/resolve` (`{ "nodeIds", "note" }`, `404` for an unknown memo). Bodies use the same fields as the MCP tools. Images: `POST /api/assets` with a raw image body (`Content-Type: image/png`, optional `?alt=`) or JSON `{ "dataBase64", "mimeType", "alt" }` returns `201 { id, url, mimeType, bytes, markdown }`; `GET /api/assets/:filename` serves it. Send `X-Verigraph-Session` / `X-Verigraph-Actor` headers to attribute writes. Cycles, version conflicts and refused resets return `409`, missing projects/investigations `404`, other validation errors `400`.
