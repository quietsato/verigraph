import { FEEDBACK_NOTES_SHOWN, INSPECT_METRICS, type KpiDay, type KpiPrevious, type KpiReport, type LaunchFailureReason, type LaunchOutcome } from '../src/sse/protocol.ts';
import { askKind } from '../src/domain/askKind.ts';
import { collectAsks, type InvariantCheckLine, type Line, type StructureDiffLine } from './answerDrafter.ts';
import { countMetric } from './loopInspector.ts';
import { closedByAgent, listRequestHistory, wasAnswered } from '../src/domain/requestHistory.ts';
import { eventLogLines } from './answerMetric.ts';
import type { PrGateRecord } from '../src/domain/prGate.ts';
import { answeredRequest, pickedOptions, type GraphNode } from '../src/domain/types.ts';
import { isHumanActor } from '../src/domain/workspace.ts';
import type { WorkspaceRegistry } from './workspaceRegistry.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

const quantile = (sorted: readonly number[], q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!;
const median = (values: number[]) => (values.length === 0 ? null : quantile(values.sort((a, b) => a - b), 0.5));

/** The steward's KPIs for one project over the last `days` days, or since the first record when `days` is absent. */
export function computeKpis(registry: WorkspaceRegistry, lines: readonly Line[], projectId: string, now: Date, days?: number): KpiReport {
  const answers = registry
    .listInvestigations(projectId)
    .flatMap((inv) => collectAsks(inv.id, registry.readHistory(projectId, inv.id)))
    .flatMap((a) => (a.answer ? [{ at: a.answer.at, minutes: (Date.parse(a.answer.at) - Date.parse(a.requestedAt)) / 60_000 }] : []));
  const own = lines.filter((l) => l.projectId === projectId);
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const first = Math.min(today, ...answers.map((a) => Date.parse(a.at)), ...own.map((l) => Date.parse(l.at)));
  const span = days ?? Math.ceil((today - first) / DAY_MS) + 1;
  const from = new Date(today - (span - 1) * DAY_MS).toISOString();
  const daily = new Map<string, KpiDay & { minutes: number[]; updated: number; viewed: number }>();
  for (let i = 0; i < span; i += 1) {
    const day = new Date(today - (span - 1 - i) * DAY_MS).toISOString().slice(0, 10);
    daily.set(day, { day, answered: 0, medianMinutes: null, tokens: 0, sinceViewedRate: null, uiUse: { 'node-history': 0, 'events-split': 0, 'new-investigation': 0, 'event-cause': 0, 'event-diff': 0, 'event-milestones': 0, 'event-oldest': 0, 'row-moved': 0, 'markdown-export': 0, 'writer-cost': 0, 'answer-focus': 0, 'canvas-memo': 0, 'node-memo': 0, 'memo-mention': 0, 'markdown-reply': 0, 'markdown-diff': 0, 'inbox-row': 0, 'draft-bar': 0, 'row-pin': 0, 'sidebar-filter': 0, 'label-filter': 0, 'status-filter': 0, 'header-new-investigation': 0, 'kpi-section': 0, 'kpi-delta': 0, 'kpi-note': 0 }, oneClickRate: null, minutes: [], updated: 0, viewed: 0, sinceUpdated: 0, created: 0, streamBytes: 0, streamHours: 0 });
  }
  const minutes: number[] = [];
  for (const a of answers) {
    const d = daily.get(a.at.slice(0, 10));
    if (!d || a.at < from) continue;
    d.answered += 1;
    d.minutes.push(a.minutes);
    minutes.push(a.minutes);
  }
  // The metrics read from the event logs are counted beside the recorded lines.
  const counted = [...own, ...eventLogLines(registry, projectId, now.toISOString())];
  const report: KpiReport = { days: span, answered: minutes.length, answerMinutes: null, tokens: 0, costUsd: 0, draftTokens: 0, draftMaxTokens: 0, modelTokens: 0, sinceReview: { updated: 0, viewed: 0, reviews: 0, lists: 0 }, uiUse: { 'node-history': { open: 0, use: 0 }, 'events-split': { open: 0, use: 0 }, 'new-investigation': { open: 0, use: 0 }, 'event-cause': { open: 0, use: 0 }, 'event-diff': { open: 0, use: 0 }, 'event-milestones': { open: 0, use: 0 }, 'event-oldest': { open: 0, use: 0 }, 'row-moved': { open: 0, use: 0 }, 'markdown-export': { open: 0, use: 0 }, 'writer-cost': { open: 0, use: 0 }, 'answer-focus': { open: 0, use: 0 }, 'canvas-memo': { open: 0, use: 0 }, 'node-memo': { open: 0, use: 0 }, 'memo-mention': { open: 0, use: 0 }, 'markdown-reply': { open: 0, use: 0 }, 'markdown-diff': { open: 0, use: 0 }, 'inbox-row': { open: 0, use: 0 }, 'draft-bar': { open: 0, use: 0 }, 'row-pin': { open: 0, use: 0 }, 'sidebar-filter': { open: 0, use: 0 }, 'label-filter': { open: 0, use: 0 }, 'status-filter': { open: 0, use: 0 }, 'header-new-investigation': { open: 0, use: 0 }, 'kpi-section': { open: 0, use: 0 }, 'kpi-delta': { open: 0, use: 0 }, 'kpi-note': { open: 0, use: 0 } }, kpiSections: {}, markdownDiff: { chars: 0, fullChars: 0 }, askMarks: { marks: 0, ended: 0, endedUnseen: 0 }, proxyAnswers: { answered: 0, overturned: 0, unreviewed: 0 }, requestResults: { closed: 0, recorded: 0, released: 0, releasedEmpty: 0 }, questions: { answered: 0, freshEvidence: 0, withWrite: 0, overwritten: 0, settled: 0, sentBack: 0, waiting: 0, settleMinutes: null, reasked: 0, oldestWaitingMinutes: null }, workspaceStream: { bytes: 0, hours: 0, patchHours: 0 }, graphStream: { bytes: 0, hours: 0 }, http: { raw: 0, sent: 0, notModified: 0 }, toolCalls: { graphReads: 0, graphMedianBytes: null, graphMaxBytes: null, requests: 0, callsPerRequest: null, presetsSent: 0, presetsFromHook: 0, changeReads: 0, changeMedianBytes: null, fullMedianBytes: null, fullAfterSince: 0 }, multiPick: { answered: 0, several: 0 }, leftovers: { appeared: 0, gone: 0, goneMinutes: null, seen: 0 }, processes: { linkedKb: 0, totalKb: 0, reads: 0 }, singlePick: { answered: 0, textOnly: 0 }, prGate: { passed: 0, blocked: 0, missed: 0 }, structureDiff: { runs: 0, outcomes: {}, pasted: 0, medianMs: null }, invariants: { checked: 0, warned: 0, blocked: 0, overridden: 0, medianMs: null, byCode: {}, retracted: 0, selfCorrection: { triggered: 0, resolved: 0, oneTurn: 0, medianWrites: null } }, audit: { runs: 0, judged: 0, doubtful: 0, violation: 0, tokens: 0, costUsd: 0 }, kpiWatch: { runs: 0, flagged: 0, changes: [], memos: 0, acted: 0, opened: [], launched: 0, settled: 0, tokens: null }, nextStepAsks: { asked: 0, repeated: 0 }, inspections: { runs: 0, triggers: [], inspected: 0, opened: 0, acted: 0, tokens: 0 }, launches: { created: 0, started: 0, blocked: 0, failed: 0, recovered: 0, custom: 0, reasons: {}, quickTasks: 0 }, journeys: { reads: 0, agentWrites: 0, humanWrites: 0, inspections: 0, investigations: 0 }, feedback: { votes: { 'since-list': { good: 0, bad: 0 } }, notes: [] }, metrics: Object.fromEntries(INSPECT_METRICS.map((m) => [m, countMetric(m, counted, projectId, from, new Date(now.getTime() + 1).toISOString())])) as KpiReport['metrics'], daily: [], byKind: {} };
  for (const inv of registry.listInvestigations(projectId)) {
    const graph = registry.getInvestigation(projectId, inv.id)?.store.getGraph();
    for (const node of Object.values(graph?.nodes ?? {})) {
      if (node.kind === 'evidence' && node.retracted && node.retractedAt && node.retractedAt >= from) report.invariants.retracted += 1;
    }
  }
  const invariantDurations: number[] = [];
  const settleMinutes: number[] = [];
  const toolLines = own.flatMap((l) => (l.type === 'tool' ? [l] : []));
  const graphLines = toolLines.filter((l) => l.tool === 'verigraph_get_graph' && !l.error && l.at >= from);
  const graphBytes = graphLines.map((l) => l.bytes);
  const changeBytes = graphLines.filter((l) => l.outline === 'changes').map((l) => l.bytes);
  // A request sent before calls were first recorded would count its calls short.
  const firstCall = toolLines[0]?.at;
  const callsPerRequest: number[] = [];
  const invariantLines: InvariantCheckLine[] = [];
  const lastWarning = new Map<string, string | undefined>();
  // Each investigation the new investigation form created, once however often its agent was retried.
  const created = new Map<string, { day: string; started: boolean; blocked?: boolean; custom: boolean; reason?: LaunchFailureReason; recovered: boolean }>();
  const isStart = (outcome: LaunchOutcome) => outcome === 'ok' || outcome === 'blocked';
  const asks = new Map<string, string>();
  // The agent each investigation was last asked about its next step, until a turn came.
  const asked = new Map<string, string>();
  const diffRuns: StructureDiffLine[] = [];
  // Evidence details across the project, to tell which structure-diff images were pasted into one.
  const details: string[] = [];
  // When each process tree left behind showed up, to time how long it stayed.
  const appearedAt = new Map<string, string>();
  const goneMinutes: number[] = [];
  for (const line of own) {
    if (line.type === 'draft') asks.set(line.key, line.ask);
    if (line.type === 'leftover' && line.key) {
      const since = appearedAt.get(line.key);
      // A restart writes "appear" again for a tree still running; the first one is when it showed up.
      if (line.event === 'appear') {
        if (since !== undefined) continue;
        appearedAt.set(line.key, line.at);
      } else if (line.event === 'gone' && since !== undefined) {
        appearedAt.delete(line.key);
        if (line.at >= from) goneMinutes.push((Date.parse(line.at) - Date.parse(since)) / 60_000);
      }
    }
    if (line.type === 'next-step-ask') {
      if (line.conversationId !== null && line.at >= from) {
        report.nextStepAsks.asked += 1;
        if (asked.get(line.investigationId) === line.conversationId) report.nextStepAsks.repeated += 1;
      }
      if (line.conversationId === null) asked.delete(line.investigationId);
      else asked.set(line.investigationId, line.conversationId);
    }
    if (line.at < from) continue;
    if (line.type === 'usage') {
      report.tokens += line.tokens;
      report.costUsd += line.costUsd;
      if (line.by === 'draft') {
        report.draftTokens += line.tokens;
        report.draftMaxTokens = Math.max(report.draftMaxTokens, line.tokens);
      }
      if (line.by === 'inspect') report.inspections.tokens += line.tokens;
      if (line.by === 'model') report.modelTokens += line.tokens;
      if (line.by === 'audit') {
        report.audit.tokens += line.tokens;
        report.audit.costUsd += line.costUsd;
      }
      const d = daily.get(line.at.slice(0, 10));
      if (d) d.tokens += line.tokens;
    } else if (line.type === 'since') {
      report.sinceReview.updated += line.updated;
      report.sinceReview.viewed += line.viewed;
      report.sinceReview.reviews += 1;
      if (line.list) report.sinceReview.lists += 1;
      const d = daily.get(line.at.slice(0, 10));
      if (d) {
        d.updated += line.updated;
        d.viewed += line.viewed;
      }
    } else if (line.type === 'processes') {
      report.processes.linkedKb += line.linkedKb;
      report.processes.totalKb += line.totalKb;
      report.processes.reads += 1;
    } else if (line.type === 'leftover') {
      if (line.event === 'appear') report.leftovers.appeared += 1;
      else if (line.event === 'gone') report.leftovers.gone += 1;
      else report.leftovers.seen += 1;
    } else if (line.type === 'ui') {
      report.uiUse[line.variant][line.action] += 1;
      if (line.section && line.action === 'use') report.kpiSections[line.section] = (report.kpiSections[line.section] ?? 0) + 1;
      if (line.chars !== undefined && line.fullChars !== undefined) {
        report.markdownDiff.chars += line.chars;
        report.markdownDiff.fullChars += line.fullChars;
      }
      const d = daily.get(line.at.slice(0, 10));
      if (d && line.action === 'use') d.uiUse[line.variant] += 1;
    } else if (line.type === 'feedback') {
      // A feature the code no longer knows stays in the file; it is left out instead of failing the report.
      const votes = report.feedback.votes[line.feature];
      if (!votes) continue;
      if (line.vote) votes[line.vote] += 1;
      else if (line.note) {
        report.feedback.notes.unshift({ feature: line.feature, at: line.at, text: line.note });
        if (report.feedback.notes.length > FEEDBACK_NOTES_SHOWN) report.feedback.notes.pop();
      }
    } else if (line.type === 'asks-seen') {
      report.askMarks.marks += 1;
    } else if (line.type === 'inspection') {
      if (!line.error) report.inspections.inspected += 1;
      if (line.investigationId) report.inspections.opened += 1;
      if (line.journeys) report.journeys.inspections += 1;
    } else if (line.type === 'inspection-outcome') {
      // Only what the user settled is counted: the verdict of an inspection they have yet to answer stays out of every figure.
      if (line.final === 'fix' || line.final === 'remove') report.inspections.acted += 1;
    } else if (line.type === 'journey') {
      report.journeys[line.action === 'read' ? 'reads' : line.by === 'agent' ? 'agentWrites' : 'humanWrites'] += 1;
    } else if (line.type === 'invariant') {
      report.invariants.checked += 1;
      // Writes that keep meeting the same warnings in one investigation count once, until the set of warnings changes.
      const where = `${line.projectId}/${line.investigationId}`;
      const warning = line.outcome === 'warned' ? [...new Set(line.codes)].sort().join(' ') : undefined;
      if (warning !== undefined && lastWarning.get(where) !== warning) report.invariants.warned += 1;
      lastWarning.set(where, warning);
      if (line.outcome === 'blocked') report.invariants.blocked += 1;
      else if (line.outcome === 'overridden') report.invariants.overridden += 1;
      // Count write checks where each rule fired as an error or warning, excluding human-override passes
      // so a blocked -> overridden sequence is not double-counted.
      if (line.outcome !== 'overridden') {
        for (const code of new Set(line.codes ?? [])) {
          report.invariants.byCode[code] = Object.hasOwn(report.invariants.byCode, code)
            ? report.invariants.byCode[code]! + 1
            : 1;
        }
      }
      if (Number.isFinite(line.durationMs) && line.durationMs >= 0) invariantDurations.push(line.durationMs);
      invariantLines.push(line);
    } else if (line.type === 'audit') {
      report.audit.runs += 1;
      report.audit.judged += line.judged;
      report.audit.doubtful += line.doubtful;
      report.audit.violation += line.violation;
    } else if (line.type === 'structure-diff') {
      report.structureDiff.runs += 1;
      report.structureDiff.outcomes[line.outcome] = (report.structureDiff.outcomes[line.outcome] ?? 0) + 1;
      diffRuns.push(line);
    } else if (line.type === 'launch') {
      if (line.via === 'quick-task') {
        if (isStart(line.outcome)) report.launches.quickTasks += 1;
      } else if (line.via === 'create') {
        const c = created.get(line.investigationId) ?? { day: line.at.slice(0, 10), started: false, custom: false, recovered: false };
        created.set(line.investigationId, c);
        if (isStart(line.outcome)) {
          c.started = true;
          c.blocked = line.outcome === 'blocked';
          c.custom ||= !!line.custom;
        } else if (line.outcome !== 'skipped') c.reason = line.outcome;
      } else {
        const c = created.get(line.investigationId);
        if (c && !c.started && c.reason && isStart(line.outcome)) c.recovered = true;
      }
    } else if (line.type === 'kpi-watch') {
      report.kpiWatch.runs += 1;
      if (line.changes.length > 0) report.kpiWatch.flagged += 1;
      if (line.memo) {
        report.kpiWatch.memos += 1;
        const memo = registry.getInvestigation(projectId, line.memo.investigationId)?.store.getGraph().memos?.[line.memo.id];
        if (memo?.resolution?.nodeIds.length) report.kpiWatch.acted += 1;
      }
      // A retried start names an investigation already counted.
      if (line.opened && !report.kpiWatch.opened.includes(line.opened.investigationId)) report.kpiWatch.opened.push(line.opened.investigationId);
      if (line.opened?.launched) report.kpiWatch.launched += 1;
      report.kpiWatch.changes.unshift(...line.changes.map((c) => ({ ...c, at: line.at })));
    } else if (line.type === 'inspect') {
      report.inspections.runs += 1;
      report.inspections.triggers.unshift(...line.triggers.map((t) => ({ ...t, at: line.at })));
    } else if (line.type === 'match' && line.first !== undefined) {
      const k = (report.byKind[askKind(asks.get(line.key) ?? '')] ??= { draft: 0, first: 0, compared: 0 });
      if (line.match) k.draft += 1;
      if (line.first) k.first += 1;
      k.compared += 1;
    }
  }
  // A question ended unseen when the reader had marked before it was asked, did not mark while it was open,
  // and neither answered nor closed it: an agent answered in their place, withdrew it or asked another.
  const marks = own.flatMap((l) => (l.type === 'asks-seen' ? [l.at] : []));
  for (const inv of registry.listInvestigations(projectId)) {
    const history = registry.readHistory(projectId, inv.id);
    // One decision per report: a later event on the same report only adds the misses the user flagged.
    const gates = new Map<string, PrGateRecord>();
    for (const event of history) {
      const node = (event.payload as { node?: GraphNode }).node;
      if (node?.prGate && node.prGate.at >= from) gates.set(`${node.id} ${node.prGate.at}`, node.prGate);
    }
    for (const gate of gates.values()) {
      // A stop with no claims is a question about the checks, not a PR the gate held back.
      if (gate.decision === 'stop') report.prGate.blocked += gate.claims.length ? 1 : 0;
      else {
        report.prGate.passed += 1;
        if (gate.misses?.length) report.prGate.missed += 1;
      }
    }
    const nodes = registry.getInvestigation(projectId, inv.id)?.store.getGraph().nodes ?? {};
    for (const node of Object.values(nodes)) if (node.kind === 'evidence' && node.detail) details.push(node.detail);
    for (const node of Object.values(nodes)) {
      const waiting = answeredRequest(node);
      if (!waiting) continue;
      report.questions.waiting += 1;
      const age = (now.getTime() - Date.parse(waiting.answer.answeredAt)) / 60_000;
      report.questions.oldestWaitingMinutes = Math.max(report.questions.oldestWaitingMinutes ?? 0, age);
    }
    const requests = listRequestHistory(history);
    const calls = toolLines.filter((l) => l.investigationId === inv.id);
    for (const r of requests) {
      // The agent's work on a request the user sent ends with its first answer, or when it clears a plain request.
      // ponytail: counts every agent's calls in the investigation, so agents working side by side inflate it; count only the answering session's if that matters.
      const done = r.turn === 'agent' && !r.draft && isHumanActor(r.requestedBy) ? (r.answers?.[0]?.answeredAt ?? (closedByAgent(r) ? r.endedAt : undefined)) : undefined;
      if (done && done >= from && firstCall !== undefined && firstCall <= r.requestedAt) {
        callsPerRequest.push(calls.filter((l) => l.at >= r.requestedAt && l.at <= done).length);
      }
      if (r.question) {
        const q = report.questions;
        if (wasAnswered(r) && r.answers![0]!.answeredAt >= from) {
          q.answered += 1;
          if (r.answers!.at(-1)!.nodeIds.some((id) => (nodes[id]?.createdAt ?? '') >= r.requestedAt)) q.freshEvidence += 1;
          if (r.answers!.at(-1)!.withWrite) q.withWrite += 1;
        }
        if (r.endedAt && r.endedAt >= from) {
          if (r.settled) {
            q.settled += 1;
            settleMinutes.push((Date.parse(r.endedAt) - Date.parse(r.answers!.at(-1)!.answeredAt)) / 60_000);
            // The user sent the node another question after settling it: the answer did not settle the point after all.
            if (requests.some((o) => o.question && !o.draft && o.nodeId === r.nodeId && o.requestedAt > r.endedAt!)) q.reasked += 1;
          }
          if (r.sentBack) q.sentBack += 1;
          // A request the app or an agent made in place of the user's question.
          if (r.replaced && !isHumanActor(r.endedBy)) q.overwritten += 1;
        }
        continue;
      }
      if (r.turn === 'agent') {
        // One the user withdrew or replaced has no result to leave.
        if (!closedByAgent(r) || r.endedAt! < from) continue;
        report.requestResults.closed += 1;
        if (r.result) report.requestResults.recorded += 1;
        // A held request the agent closes without writing anything was likely stale by the time it was sent.
        if (r.released) {
          report.requestResults.released += 1;
          if (!r.result?.nodeIds.length) report.requestResults.releasedEmpty += 1;
        }
        continue;
      }
      const own = r.response;
      if (own?.outcome === 'respond' && !own.draft && isHumanActor(own.respondedBy) && own.respondedAt >= from && (r.options?.length ?? 0) >= 2) {
        const picked = pickedOptions(own).length;
        if (r.multiSelect) {
          if (picked > 0) report.multiPick.answered += 1;
          if (picked > 1) report.multiPick.several += 1;
        } else {
          // Many text-only answers suggest the agents leave multiSelect off questions whose choices are not exclusive.
          report.singlePick.answered += 1;
          if (picked === 0) report.singlePick.textOnly += 1;
        }
      }
      // A proxy answer is counted by when it was given, whether it still stands or the user's answer now carries it.
      const proxy = r.response?.proxy ? r.response : r.response?.overturns;
      if (proxy && proxy.respondedAt >= from) {
        report.proxyAnswers.answered += 1;
        if (r.response!.overturns) report.proxyAnswers.overturned += 1;
        else if (!proxy.proxy!.kept) report.proxyAnswers.unreviewed += 1;
      }
      if (!r.endedAt || r.endedAt < from || !marks.some((at) => at < r.requestedAt)) continue;
      report.askMarks.ended += 1;
      if (isHumanActor(r.response?.respondedBy) || isHumanActor(r.endedBy)) continue;
      if (!marks.some((at) => at >= r.requestedAt && at <= r.endedAt!)) report.askMarks.endedUnseen += 1;
    }
  }
  // An investigation counts once it names a journey that exists, anywhere in its nodes.
  const ids = new Set(registry.listJourneys(projectId).items.map((j) => j.id));
  if (ids.size > 0) {
    report.journeys.investigations = registry.listInvestigations(projectId).filter((inv) =>
      Object.values(registry.getInvestigation(projectId, inv.id)?.store.getGraph().nodes ?? {}).some((node) =>
        [node.title, node.summary, node.detail].some((text) => (text?.match(/\bJ\d+\b/g) ?? []).some((id) => ids.has(id))),
      ),
    ).length;
  }
  const l = report.launches;
  for (const c of created.values()) {
    l.created += 1;
    if (c.started) {
      l.started += 1;
      if (c.blocked) l.blocked += 1;
      if (c.custom) l.custom += 1;
    } else if (c.reason) {
      l.failed += 1;
      l.reasons[c.reason] = (l.reasons[c.reason] ?? 0) + 1;
      if (c.recovered) l.recovered += 1;
    }
  }
  for (const [day, d] of daily) {
    const cs = [...created.values()].filter((c) => c.day === day);
    d.created = cs.length;
    if (cs.length) d.oneClickRate = cs.filter((c) => c.started).length / cs.length;
  }
  report.questions.settleMinutes = median(settleMinutes);
  // The workspace stream carries every project, so its lines count in each project's report.
  for (const l of lines) {
    if (l.type !== 'http' || l.at < from) continue;
    report.http.raw += l.raw;
    report.http.sent += l.sent;
    report.http.notModified += l.notModified;
  }
  for (const l of lines) {
    if (l.type !== 'stream' || l.at < from || (l.stream === 'graph' && l.projectId !== projectId)) continue;
    const hours = l.ms / 3_600_000;
    if (l.stream === 'graph') {
      report.graphStream.bytes += l.bytes;
      report.graphStream.hours += hours;
      const d = daily.get(l.at.slice(0, 10));
      if (d) {
        d.streamBytes += l.bytes;
        d.streamHours += hours;
      }
      continue;
    }
    report.workspaceStream.bytes += l.bytes;
    report.workspaceStream.hours += hours;
    if (l.patch) report.workspaceStream.patchHours += hours;
  }
  report.toolCalls = {
    graphReads: graphBytes.length,
    graphMedianBytes: median(graphBytes),
    graphMaxBytes: graphBytes.length ? graphBytes.reduce((a, b) => Math.max(a, b)) : null,
    requests: callsPerRequest.length,
    callsPerRequest: median(callsPerRequest),
    presetsSent: toolLines.filter((l) => l.presets === 'sent' && l.at >= from).length,
    presetsFromHook: toolLines.filter((l) => l.presets === 'hook' && l.at >= from).length,
    changeReads: changeBytes.length,
    changeMedianBytes: median(changeBytes),
    fullMedianBytes: median(graphLines.filter((l) => l.outline !== 'changes').map((l) => l.bytes)),
    fullAfterSince: graphLines.filter((l) => l.outline === 'full').length,
  };
  if (invariantDurations.length > 0) {
    report.invariants.medianMs = median(invariantDurations);
  }
  if (invariantLines.length > 0) {
    // Parse ISO timestamps numerically so mixed fractional seconds (e.g. `.123Z` vs `Z`) sort accurately.
    invariantLines.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    const openEpisodes = new Map<string, number>();
    const resolutionWrites: number[] = [];
    const sc = report.invariants.selfCorrection;
    for (const line of invariantLines) {
      const key = `${line.projectId}/${line.investigationId}`;
      const isHuman = line.by === 'human';
      const hasError = line.outcome === 'warned' || line.outcome === 'blocked';
      const writes = openEpisodes.get(key);
      if (hasError) {
        if (writes === undefined) {
          if (!isHuman) {
            sc.triggered += 1;
            openEpisodes.set(key, 0);
          }
        } else if (!isHuman) {
          openEpisodes.set(key, writes + 1);
        }
      } else if (writes !== undefined) {
        // Because invariant validation evaluates the whole graph, an agent write only reaches `ok`
        // once all graph errors are resolved; human writes/overrides close the episode without counting
        // as agent self-correction.
        if (line.outcome === 'ok' && !isHuman) {
          const steps = writes + 1;
          sc.resolved += 1;
          if (steps === 1) sc.oneTurn += 1;
          resolutionWrites.push(steps);
        }
        openEpisodes.delete(key);
      }
    }
    sc.medianWrites = resolutionWrites.length > 0 ? median(resolutionWrites) : null;
  }
  if (minutes.length > 0) {
    const sorted = minutes.sort((a, b) => a - b);
    report.answerMinutes = { median: quantile(sorted, 0.5), p90: quantile(sorted, 0.9) };
  }
  report.daily = [...daily.values()].map(({ minutes: m, updated, viewed, ...d }) => ({ ...d, medianMinutes: median(m), sinceViewedRate: updated ? viewed / updated : null, sinceUpdated: updated }));
  for (const id of report.kpiWatch.opened) {
    const runtime = registry.getInvestigation(projectId, id);
    if (runtime && (runtime.meta.status !== 'active' || Object.values(runtime.store.getGraph().nodes).some((n) => n.kind === 'conclusion'))) report.kpiWatch.settled += 1;
  }
  const drawn = diffRuns.filter((l) => l.outcome === 'drawn');
  report.structureDiff.pasted = drawn.filter((l) => l.images.some((url) => details.some((d) => d.includes(url)))).length;
  report.structureDiff.medianMs = median(drawn.map((l) => l.ms));
  report.leftovers.goneMinutes = median(goneMinutes);
  return report;
}

/** The previous period's counts behind the rate tiles: `wide` covers twice the days `current` does, ending at the same time. */
export function previousCounts(wide: KpiReport, current: KpiReport): KpiPrevious {
  const minus = <T extends Record<string, number>>(a: T, b: T): T => Object.fromEntries(Object.keys(b).map((key) => [key, a[key]! - b[key]!])) as T;
  return {
    sinceReview: minus({ updated: wide.sinceReview.updated, viewed: wide.sinceReview.viewed }, { updated: current.sinceReview.updated, viewed: current.sinceReview.viewed }),
    questions: minus(
      { answered: wide.questions.answered, freshEvidence: wide.questions.freshEvidence, settled: wide.questions.settled, sentBack: wide.questions.sentBack },
      { answered: current.questions.answered, freshEvidence: current.questions.freshEvidence, settled: current.questions.settled, sentBack: current.questions.sentBack },
    ),
    requestResults: minus(wide.requestResults, current.requestResults),
  };
}
