import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { ArrowLeftRight, BellRing, CheckCheck, ChevronRight, CircleCheck, CirclePlus, Hand, Hourglass, MessageSquareMore, MessageSquareReply, Pin, Send } from 'lucide-react';
import { askChangesSince, openAsksOf, type AskChanges, type SeenAsks } from '../domain/askChanges.ts';
import { displayStatus, isArchived, type InvestigationSummary, type ProjectSummary } from '../domain/workspace.ts';
import { waitingOn } from '../domain/waiting.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { loadCollapsedInboxSections, loadPinnedInvestigations, loadSeenAsks, saveCollapsedInboxSections, savePinnedInvestigations, saveSeenAsks } from '../layout/panelPrefs.ts';
import { postJson } from '../sse/http.ts';
import { ASKS_SEEN_API_PATH, type AsksSeenRequest } from '../sse/protocol.ts';
import type { WorkspaceActions, WorkspacesResult } from '../sse/useWorkspaces.ts';
import { HerdrAgentBadge, StopStateIcon, isStalled } from './HerdrAgentBadge.tsx';
import { isPokeable, useInvestigationRow, type InvestigationHandlers } from './InvestigationRow.tsx';
import { AwaitingCount, WaitPill, useMinuteClock } from './WaitPill.tsx';
import { IconButton } from './IconButton.tsx';

// One copy of the pins for every list that shows investigations, so a pin set from the header inbox shows in the sidebar at once.
let pinnedKeysCache: readonly string[] | undefined;
const pinListeners = new Set<() => void>();
const subscribePins = (listener: () => void) => {
  pinListeners.add(listener);
  return () => void pinListeners.delete(listener);
};
const readPins = () => (pinnedKeysCache ??= loadPinnedInvestigations());
const togglePinned = (key: string) => {
  const prev = readPins();
  pinnedKeysCache = prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key];
  savePinnedInvestigations(pinnedKeysCache);
  for (const listener of pinListeners) listener();
};

// One copy of the seen questions too, so marking as seen in the header inbox clears the marks in the sidebar. `null`: not read yet.
let seenAsksCache: SeenAsks | undefined | null = null;
const seenListeners = new Set<() => void>();
const subscribeSeen = (listener: () => void) => {
  seenListeners.add(listener);
  return () => void seenListeners.delete(listener);
};
const readSeen = () => (seenAsksCache === null ? (seenAsksCache = loadSeenAsks()) : seenAsksCache);
/** Records `seen` as the open questions the reader has seen. */
export const markAsksSeen = (seen: SeenAsks) => {
  seenAsksCache = seen;
  saveSeenAsks(seen);
  for (const listener of seenListeners) listener();
};

/** Marks for the questions of a row the reader has not seen: asked anew, and asked in place of one they saw. */
function AskChangeMarks({ changes }: { changes: AskChanges | undefined }) {
  const { t } = useI18n();
  if (!changes) return null;
  return (
    <>
      {changes.added > 0 && (
        <span className="ws-ask-mark since-added" role="img" aria-label={t.awaitingHuman.newAsks(changes.added)} title={t.awaitingHuman.newAsks(changes.added)}>
          <CirclePlus className="icon-xs" strokeWidth={2.5} aria-hidden />
        </span>
      )}
      {changes.replaced > 0 && (
        <span className="ws-ask-mark since-updated" role="img" aria-label={t.awaitingHuman.replacedAsks(changes.replaced)} title={t.awaitingHuman.replacedAsks(changes.replaced)}>
          <ArrowLeftRight className="icon-xs" strokeWidth={2.5} aria-hidden />
        </span>
      )}
    </>
  );
}

/** The pins and the row handlers shared by the sidebar and the header inbox, so their menus act the same. */
export function useInvestigationHandlers(workspaces: WorkspacesResult, afterNavigate: () => void) {
  const { snapshot, actions } = workspaces;
  const pinnedKeys = useSyncExternalStore(subscribePins, readPins, readPins);
  const handlersFor = (p: ProjectSummary, inv: InvestigationSummary): InvestigationHandlers => ({
    pinned: pinnedKeys.includes(investigationKey(p.id, inv.id)),
    onTogglePin: () => togglePinned(investigationKey(p.id, inv.id)),
    onSelect: () => {
      actions.select({ projectId: p.id, investigationId: inv.id });
      afterNavigate();
    },
    onOpenWaitTarget: (ref) => selectWaitRef(actions, ref, afterNavigate),
    onStatus: (status) => actions.updateInvestigation(p.id, inv.id, { status }),
    onRename: (title) => actions.updateInvestigation(p.id, inv.id, { title }),
    linkableAgents: snapshot?.linkableAgents,
    onAssign: (assignee) => actions.updateInvestigation(p.id, inv.id, { assignee }),
    onStewardOptOut: (stewardOptOut) => actions.updateInvestigation(p.id, inv.id, { stewardOptOut }),
  });
  return { pinnedKeys, handlersFor };
}

/** Key of a pinned investigation in localStorage. Ids cannot contain `/`, so it is unambiguous. */
const investigationKey = (projectId: string, investigationId: string) => `${projectId}/${investigationId}`;

type InboxEntry = { project: ProjectSummary; investigation: InvestigationSummary };

/**
 * What is waiting, across every project: first what waits on the user, then
 * what an agent settled without asking, which no wait covers and the tree
 * sorts below the work in progress, then answers the agent has not picked up
 * yet, oldest first. The list below stays
 * quiet, so these are the only badges in the sidebar.
 */
export function Inbox({
  projects,
  pinnedKeys,
  currentProjectId,
  currentInvestigationId,
  handlersFor,
  empty = null,
}: {
  projects: readonly ProjectSummary[];
  pinnedKeys: readonly string[];
  currentProjectId: string | null;
  currentInvestigationId: string | null;
  handlersFor: (project: ProjectSummary, investigation: InvestigationSummary) => InvestigationHandlers;
  /** Shown in place of the sections when none has a row. */
  empty?: ReactNode;
}) {
  const { t, content } = useI18n();
  const now = useMinuteClock();
  const [collapsed, setCollapsed] = useState<readonly string[]>(loadCollapsedInboxSections);
  const seenAsks = useSyncExternalStore(subscribeSeen, readSeen, readSeen);
  // A first visit has nothing to compare with: the questions open now count as seen.
  useEffect(() => {
    if (seenAsks === undefined && projects.length > 0) markAsksSeen(openAsksOf(projects));
  }, [seenAsks, projects]);
  const askChanges = seenAsks ? askChangesSince(projects, seenAsks) : new Map<string, AskChanges>();
  const setSectionOpen = (key: string, open: boolean) =>
    setCollapsed((prev) => {
      if (prev.includes(key) !== open) return prev;
      const next = open ? prev.filter((k) => k !== key) : [...prev, key];
      saveCollapsedInboxSections(next);
      return next;
    });
  const yourTurn: InboxEntry[] = [];
  const inReview: InboxEntry[] = [];
  const agentTurn: InboxEntry[] = [];
  const unsent: InboxEntry[] = [];
  const stalled: (InboxEntry & { since: string })[] = [];
  const nextStep: (InboxEntry & { since: string })[] = [];
  const pinned = new Map<string, InboxEntry>();
  const stoppedEntries: InboxEntry[] = [];
  for (const project of projects) {
    for (const investigation of project.investigations) {
      if (isArchived(project, investigation)) continue;
      if (investigation.stopped) stoppedEntries.push({ project, investigation });
      if ((investigation.awaitingHumanCount ?? 0) > 0) yourTurn.push({ project, investigation });
      if (displayStatus(investigation) === 'done') inReview.push({ project, investigation });
      if (investigation.agentTurnSince) agentTurn.push({ project, investigation });
      if ((investigation.draftCount ?? 0) > 0) unsent.push({ project, investigation });
      const waiting = waitingOn(investigation, now);
      if (waiting?.kind === 'stalled') stalled.push({ project, investigation, since: waiting.since });
      if (waiting?.kind === 'next') nextStep.push({ project, investigation, since: waiting.since });
      const key = investigationKey(project.id, investigation.id);
      if (pinnedKeys.includes(key)) pinned.set(key, { project, investigation });
    }
  }
  // Newest first: the one that just finished is the one to notice.
  inReview.sort((a, b) => b.investigation.updatedAt.localeCompare(a.investigation.updatedAt));
  agentTurn.sort((a, b) => a.investigation.agentTurnSince!.localeCompare(b.investigation.agentTurnSince!));
  stalled.sort((a, b) => a.since.localeCompare(b.since));
  nextStep.sort((a, b) => a.since.localeCompare(b.since));
  const since = new Map([...stalled, ...nextStep].map((e) => [e.investigation, e.since]));
  // Pin order, not tree order: the user decides what comes first.
  const pinnedEntries = pinnedKeys.flatMap((key) => pinned.get(key) ?? []);
  if (yourTurn.length + inReview.length + unsent.length + agentTurn.length + nextStep.length + stalled.length + stoppedEntries.length + pinnedEntries.length === 0) return empty;

  // The icons match the node pills: a hand for the user's turn, a reply for the agent's, an ellipsis for the next step, an hourglass for a stall.
  const section = (
    key: string,
    title: string,
    icon: ReactNode,
    entries: InboxEntry[],
    badge: (inv: InvestigationSummary, project: ProjectSummary) => ReactNode,
    action?: ReactNode,
  ) =>
    entries.length > 0 && (
      <details
        className="ws-inbox-section"
        aria-label={title}
        open={!collapsed.includes(key)}
        onToggle={(e) => setSectionOpen(key, e.currentTarget.open)}
      >
        <summary className="ws-inbox-summary">
          <ChevronRight className="ws-tree-chevron icon-xs" aria-hidden />
          <h3 className="ws-inbox-title">
            {icon}
            {title}
            <span className="ws-inbox-count">{entries.length}</span>
          </h3>
        </summary>
        {action}
        <ul className="ws-inbox-list">
          {entries.map(({ project, investigation: inv }) => (
            <InboxRow
              key={`${project.id}/${inv.id}`}
              investigation={inv}
              title={content(inv.title)}
              projectName={project.name}
              current={project.id === currentProjectId && inv.id === currentInvestigationId}
              badge={badge(inv, project)}
              {...handlersFor(project, inv)}
            />
          ))}
        </ul>
      </details>
    );

  return (
    <div className="ws-inbox">
      {section('human', t.awaitingHuman.sectionTitle, <Hand className="icon-xs ws-inbox-icon is-your-turn" strokeWidth={2.5} aria-hidden />, yourTurn, (inv, project) => (
        <span className="ws-ask-badges">
          <AskChangeMarks changes={askChanges.get(investigationKey(project.id, inv.id))} />
          <AwaitingCount count={inv.awaitingHumanCount ?? 0} />
        </span>
      ), yourTurn.some(({ project, investigation }) => askChanges.has(investigationKey(project.id, investigation.id))) && (
        <button
          type="button"
          className="since-seen-btn ws-inbox-seen"
          aria-label={t.since.markSeen}
          title={t.since.markSeen}
          onClick={() => {
            // A KPI record only: marking as seen must work on a server that keeps none.
            for (const project of projects) {
              const counts = project.investigations.map((inv) => askChanges.get(`${project.id}/${inv.id}`));
              const sum = (key: keyof AskChanges) => counts.reduce((n, c) => n + (c?.[key] ?? 0), 0);
              const body: AsksSeenRequest = { projectId: project.id, added: sum('added'), replaced: sum('replaced') };
              postJson(ASKS_SEEN_API_PATH, body).catch(() => {});
            }
            markAsksSeen(openAsksOf(projects));
          }}
        >
          <CheckCheck className="icon-xs" aria-hidden />
        </button>
      ))}
      {section('review', t.awaitingHuman.reviewSectionTitle, <CircleCheck className="icon-xs ws-inbox-icon inv-status-done" strokeWidth={2.5} aria-hidden />, inReview, () => null)}
      {section('drafts', t.drafts.sectionTitle, <Send className="icon-xs ws-inbox-icon is-drafts" strokeWidth={2.5} aria-hidden />, unsent, (inv) => (
        <span className="ws-draft-pill" title={t.drafts.button(inv.draftCount!)}>
          <Send className="icon-xs" strokeWidth={2.5} aria-hidden />
          {t.drafts.pill(inv.draftCount!)}
        </span>
      ))}
      {section(
        'agent',
        t.awaitingHuman.answeredSectionTitle,
        <MessageSquareReply className="icon-xs ws-inbox-icon is-agent-turn" strokeWidth={2.5} aria-hidden />,
        agentTurn,
        (inv) => (
          <>
            <HerdrAgentBadge investigation={inv} />
            <WaitPill kind="agent" since={inv.agentTurnSince!} now={now} compact unread={isStalled(inv)} />
          </>
        ),
      )}
      {section(
        'next',
        t.awaitingHuman.nextStepSectionTitle,
        <MessageSquareMore className="icon-xs ws-inbox-icon is-next-step" strokeWidth={2.5} aria-hidden />,
        nextStep,
        // No agent badge: every row here has a finished agent, and the pill says so.
        (inv) => <WaitPill kind="next" since={since.get(inv)!} now={now} compact />,
      )}
      {section(
        'stalled',
        t.awaitingHuman.stalledSectionTitle,
        <Hourglass className="icon-xs ws-inbox-icon" strokeWidth={2.5} aria-hidden />,
        stalled,
        (inv) => (
          <>
            <HerdrAgentBadge investigation={inv} />
            <WaitPill kind="stalled" since={since.get(inv)!} now={now} compact />
          </>
        ),
      )}
      {section('stopped', t.herdr.stoppedPill, <StopStateIcon terminated={false} />, stoppedEntries, (inv) => (
        // The section holds terminated ones too, so each row says which.
        <span
          className="ws-stop-state"
          role="img"
          aria-label={inv.stopped?.terminated ? t.herdr.terminatedPill : t.herdr.stoppedPill}
          title={inv.stopped?.terminated ? t.herdr.terminatedPill : t.herdr.stoppedPill}
        >
          <StopStateIcon terminated={inv.stopped?.terminated !== undefined} />
        </span>
      ))}
      {section('pinned', t.workspace.pinnedSection, <Pin className="icon-xs ws-inbox-icon" strokeWidth={2.5} aria-hidden />, pinnedEntries, () => null)}
    </div>
  );
}

/** Opens a `project/investigation` from a summary's `waitingOn`. */
function selectWaitRef(actions: WorkspaceActions, ref: string, afterNavigate: () => void) {
  const [projectId, investigationId] = ref.split('/');
  if (!projectId || !investigationId) return;
  actions.select({ projectId, investigationId });
  afterNavigate();
}

/** A row of the waiting lists: the same investigation as in the tree below, so it opens the same menu on right-click. */
function InboxRow({
  investigation,
  title,
  projectName,
  current,
  badge,
  ...handlers
}: InvestigationHandlers & {
  investigation: InvestigationSummary;
  title: string;
  projectName: string;
  current: boolean;
  badge: ReactNode;
}) {
  const { t } = useI18n();
  const row = useInvestigationRow(investigation, title, handlers);

  if (row.form) return <li>{row.form}</li>;

  return (
    <li className="ws-inbox-item" onContextMenu={row.onContextMenu}>
      <button
        type="button"
        className={`ws-inbox-row${current ? ' is-current' : ''}`}
        aria-current={current ? 'true' : undefined}
        title={`${projectName} / ${title}`}
        onClick={handlers.onSelect}
      >
        <span className="ws-inbox-row-title">{title}</span>
        {badge}
      </button>
      {isPokeable(investigation) && (
        <IconButton size="xs" className="ws-icon-btn ws-inbox-poke" label={t.herdr.poke} disabled={row.sending === 'poke'} aria-busy={row.sending === 'poke'} onClick={row.poke}>
          <BellRing className="icon-xs" aria-hidden />
        </IconButton>
      )}
      {/* Only the touch stylesheet shows it: a tap has no right-click, so the menu needs its own button. */}
      {row.moreButton('ws-icon-btn ws-inbox-more')}
      {row.menu}
    </li>
  );
}
