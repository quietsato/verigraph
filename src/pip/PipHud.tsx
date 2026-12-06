import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowUpRight } from 'lucide-react';
import { isStaleMarkEvent, type GraphEvent } from '../domain/events.ts';
import { HYPOTHESIS_STATUSES, isAwaitingHuman, isNodeStale, nextActionStatus, type GraphNode, type HypothesisGraph } from '../domain/types.ts';
import type { EvidenceCounts, GraphStats } from '../graph/filter.ts';
import { summarizeEvent, formatEventTime } from '../components/eventSummary.ts';
import { listWaiting } from '../domain/waiting.ts';
import type { ProjectSummary } from '../domain/workspace.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { formatRelativeTime } from '../i18n/relativeTime.ts';
import type { WorkspaceTarget } from '../sse/workspaceTarget.ts';
import type { StreamConnection } from '../sse/useGraphStream.ts';
import { useTheme } from '../theme/ThemeContext.tsx';
import { applyDocumentTheme } from '../theme/theme.ts';
import { pickFocusNode } from './focusNode.ts';
import { MarkdownSummary } from '../components/MarkdownSummary.tsx';
import { IconButton } from '../components/IconButton.tsx';
import { HerdrAgentBadge } from '../components/HerdrAgentBadge.tsx';
import { WaitPill } from '../components/WaitPill.tsx';

const TONE: Record<StreamConnection, string> = {
  connected: 'ok',
  connecting: 'warn',
  reconnecting: 'warn',
  disconnected: 'error',
};

const RECENT_ROWS = 3;
/** Rows of other waiting investigations; the rest fold into "N more" so the card keeps its room. */
const WAITING_ROWS = 3;

interface PipHudProps {
  pipWindow: Window;
  title: string;
  graph: HypothesisGraph;
  stats: GraphStats;
  evidenceCounts: Record<string, EvidenceCounts>;
  events: readonly GraphEvent[];
  connection: StreamConnection;
  sessionCount: number;
  onJump: (nodeId: string) => void;
  /** Every project, to list the other investigations that wait on someone or have stalled. */
  projects: readonly ProjectSummary[];
  target: WorkspaceTarget | null;
  onSelect: (target: WorkspaceTarget) => void;
}

/** Newest write to the graph: the agent is likely stalled when this grows old. */
function lastWriteAt(graph: HypothesisGraph): string | null {
  let latest: string | null = null;
  for (const n of Object.values(graph.nodes)) if (latest === null || n.updatedAt > latest) latest = n.updatedAt;
  for (const e of Object.values(graph.edges)) if (latest === null || e.createdAt > latest) latest = e.createdAt;
  return latest;
}

/**
 * Glanceable status card rendered into the Document PiP window: is the
 * investigation moving, where does it stand, and what deserves a look.
 */
export function PipHud({
  pipWindow,
  title,
  graph,
  stats,
  evidenceCounts,
  events,
  connection,
  sessionCount,
  onJump,
  projects,
  target,
  onSelect,
}: PipHudProps) {
  const { t, locale, content } = useI18n();
  const { theme } = useTheme();

  useEffect(() => applyDocumentTheme(theme, pipWindow.document), [theme, pipWindow]);
  // Same rule as the tab title: the count of requests waiting on the user comes first.
  const awaitingCount = Object.values(graph.nodes).filter(isAwaitingHuman).length;
  useEffect(() => {
    pipWindow.document.title = awaitingCount > 0 ? `(${awaitingCount}) ${title}` : title;
  }, [title, awaitingCount, pipWindow]);

  // Timers of a background opener tab are throttled; the PiP window's are not.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = pipWindow.setInterval(() => setNow(Date.now()), 1000);
    return () => pipWindow.clearInterval(id);
  }, [pipWindow]);

  const focus = useMemo(() => pickFocusNode(graph, sessionCount > 0), [graph, sessionCount]);
  // Stale nodes leave the focus while the agent works, so keep them countable here.
  const staleCount = Object.values(graph.nodes).filter(isNodeStale).length;
  const lastWrite = lastWriteAt(graph);
  const focusEvidence = focus?.node.kind === 'hypothesis' ? evidenceCounts[focus.node.id] : undefined;
  const hypotheses = HYPOTHESIS_STATUSES.reduce((sum, s) => sum + stats.statuses[s], 0);
  // A stale mark is a side effect of the write that caused it, as in follow-latest.
  const recent = events.filter((e) => e.type !== 'snapshot' && !isStaleMarkEvent(e)).slice(0, RECENT_ROWS);

  const waiting = listWaiting(projects, now).filter(
    (w) => !(w.projectId === target?.projectId && w.investigation.id === target.investigationId),
  );

  // A click inside PiP carries user activation to the opener, so it may take focus.
  const jump = (id: string) => {
    window.focus();
    onJump(id);
  };

  return createPortal(
    <div className="pip-hud">
      {waiting.length > 0 && (
        <section className="ws-inbox pip-waiting" aria-label={t.pip.waiting}>
          <h3 className="ws-inbox-title">
            {t.pip.waiting}
            <span className="ws-inbox-count">{waiting.length}</span>
          </h3>
          <ul className="ws-inbox-list">
            {waiting.slice(0, WAITING_ROWS).map((w) => {
              const name = content(w.investigation.title);
              return (
                <li key={`${w.projectId}/${w.investigation.id}`}>
                  <button
                    type="button"
                    className="ws-inbox-row"
                    title={`${w.projectName} / ${name}`}
                    onClick={() => onSelect({ projectId: w.projectId, investigationId: w.investigation.id })}
                  >
                    <span className="ws-inbox-row-title">
                      <span className="pip-waiting-project">{w.projectName}</span> {name}
                    </span>
                    {w.kind !== 'next' && <HerdrAgentBadge investigation={w.investigation} />}
                    {w.kind === 'human' ? (
                      <span className="ws-awaiting-pill" aria-label={t.awaitingHuman.count(w.investigation.awaitingHumanCount ?? 0)}>
                        {w.investigation.awaitingHumanCount}
                      </span>
                    ) : (
                      <WaitPill kind={w.kind} since={w.since} now={Math.max(now, Date.parse(w.since))} compact />
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
          {waiting.length > WAITING_ROWS && <span className="pip-waiting-more">{t.pip.moreWaiting(waiting.length - WAITING_ROWS)}</span>}
        </section>
      )}

      <header className="pip-head">
        <span className={`conn-dot tone-${TONE[connection]}`} title={t.stream.connection[connection]} aria-hidden />
        <span className="pip-title" title={title}>
          {title}
        </span>
        {awaitingCount > 0 && (
          <span className="ws-awaiting-pill" aria-label={t.awaitingHuman.count(awaitingCount)}>
            {awaitingCount}
          </span>
        )}
        {sessionCount > 0 && <span className="pip-sessions">{t.sessions.count(sessionCount)}</span>}
        <IconButton className="header-icon-btn" label={t.pip.backToTab} onClick={() => window.focus()}>
          <ArrowUpRight />
        </IconButton>
      </header>

      <section className="pip-progress">
        <span className="status-distribution" role="img" aria-label={t.inspector.distribution}>
          {HYPOTHESIS_STATUSES.map((s) =>
            stats.statuses[s] > 0 ? (
              <span key={s} className={`status-segment status-${s}`} style={{ flexGrow: stats.statuses[s] / hypotheses }} />
            ) : null,
          )}
        </span>
        <span className="pip-counts">
          {HYPOTHESIS_STATUSES.filter((s) => stats.statuses[s] > 0)
            .map((s) => `${t.status[s]} ${stats.statuses[s]}`)
            .concat(staleCount > 0 ? [`${t.stale.badge} ${staleCount}`] : [])
            .join(' · ')}
        </span>
        <span className="pip-last-write">
          {lastWrite ? t.pip.lastWrite(formatRelativeTime(lastWrite, locale, Math.max(now, Date.parse(lastWrite)))) : t.pip.empty}
        </span>
      </section>

      {focus && (
        <button type="button" className={`pip-focus is-${focus.reason}`} onClick={() => jump(focus.node.id)}>
          <span className="pip-focus-reason">{t.pip.reason[focus.reason]}</span>
          <span className="pip-focus-meta">
            <b>{focus.node.id}</b> · {kindLabel(focus.node, t)}
            {statusLabel(focus.node, t) && ` · ${statusLabel(focus.node, t)}`}
            {isNodeStale(focus.node) && ` · ${t.stale.badge}`}
          </span>
          <span className="pip-focus-title">{content(focus.node.title)}</span>
          {focus.reason === 'human' && focus.node.awaitingHuman && (
            <MarkdownSummary text={focus.node.awaitingHuman.ask} variant="compact" plainRefs className="pip-focus-ask" />
          )}
          {focusEvidence && (
            <span className="pip-focus-evidence">
              +{focusEvidence.supports} / −{focusEvidence.refutes}
            </span>
          )}
        </button>
      )}

      {recent.length > 0 && (
        <ol className="pip-events" aria-label={t.pip.recent}>
          {recent.map((e) => {
            const { text, nodeId } = summarizeEvent(e, t, content);
            return (
              <li key={e.id}>
                <button type="button" disabled={!nodeId} onClick={() => nodeId && jump(nodeId)}>
                  <time>{formatEventTime(e.timestamp)}</time>
                  <span>{text}</span>
                </button>
              </li>
            );
          })}
        </ol>
      )}
    </div>,
    pipWindow.document.body,
  );
}

type Messages = ReturnType<typeof useI18n>['t'];


function kindLabel(node: GraphNode, t: Messages): string {
  return node.kind === 'hypothesis' && node.risk ? t.riskLabel : t.kind[node.kind];
}

function statusLabel(node: GraphNode, t: Messages): string | null {
  if (node.kind === 'hypothesis') return t.status[node.status];
  if (node.kind === 'next_action') return t.actionStatus[nextActionStatus(node)];
  return null;
}
