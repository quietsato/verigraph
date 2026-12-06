import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  Archive,
  ArchiveRestore,
  BellRing,
  Bot,
  Check,
  ChevronRight,
  CircleCheck,
  Ellipsis,
  Hand,
  Hourglass,
  MessageCircleQuestion,
  MessageSquareMore,
  MessageSquareReply,
  Pencil,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  RotateCcw,
  X,
  OctagonX,
  Play,
  Power,
} from 'lucide-react';
import { canSend, displayStatus, type HerdrAgentStatus, type InvestigationStatus, type InvestigationSummary, type LinkableAgent, type PokeResult, type ProjectSummary } from '../domain/workspace.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import type { Messages } from '../i18n/messages.ts';
import { CopyIdsMenuItems, openMenuAt, showToast } from './CopyIdsMenu.tsx';
import { formatRelativeTime } from '../i18n/relativeTime.ts';
import {
  loadCollapsedInboxSections,
  loadPinnedInvestigations,
  loadWorkspaceGroupByProject,
  loadWorkspaceSort,
  saveCollapsedInboxSections,
  savePinnedInvestigations,
  saveWorkspaceGroupByProject,
  saveWorkspaceSort,
} from '../layout/panelPrefs.ts';
import {
  WORKSPACE_SORT_ORDERS,
  flattenInvestigations,
  projectDagUpdatedAt,
  sortProjects,
  type WorkspaceSortOrder,
} from '../layout/workspaceSort.ts';
import { AgentPicker } from './AgentPicker.tsx';
import { HerdrAgentBadge, HerdrAgentCounts, StopStateIcon, isStalled, primaryAgent } from './HerdrAgentBadge.tsx';
import { waitingOn, type WaitKind } from '../domain/waiting.ts';
import { IconButton } from './IconButton.tsx';
import { WaitPill, useMinuteClock } from './WaitPill.tsx';
import { InlineRenameForm } from './InlineRenameForm.tsx';
import { PanelResizeHandle } from './PanelResizeHandle.tsx';
import type { WorkspaceActions, WorkspacesResult } from '../sse/useWorkspaces.ts';
import { postJson, requestJson } from '../sse/http.ts';
import { agentViewPasswordHeaders, workspacePaths } from '../sse/protocol.ts';
import { PASSWORD_KEY } from './AgentScreenPanel.tsx';
import { InvestigationStatusIcon } from './InvestigationStatusIcon.tsx';
import { isImeKey, isSubmitChord } from './keys.ts';

export const WORKSPACE_SIDEBAR_ID = 'workspace-sidebar';

/** Moves focus to the shown investigation's row, once the sidebar is interactive again. */
export function focusCurrentInvestigation(): void {
  requestAnimationFrame(() => {
    const row = document.querySelector<HTMLElement>(`#${WORKSPACE_SIDEBAR_ID} .ws-tree-inv-btn[aria-current="true"]`);
    row?.scrollIntoView({ block: 'nearest' });
    row?.focus({ preventScroll: true });
  });
}

interface SidebarViewMenuProps {
  sortOrder: WorkspaceSortOrder;
  onSortChange: (order: WorkspaceSortOrder) => void;
  groupByProject: boolean;
  onToggleGroupByProject: () => void;
  pinned: boolean;
  /** Absent where the sidebar cannot be docked; the menu then leaves the item out. */
  onTogglePin?: () => void;
}

/**
 * View settings that are set once and rarely changed: sort order, grouping, and docking.
 * They sit behind one "…" button so the header keeps room for its title.
 */
export function SidebarViewMenu({
  sortOrder,
  onSortChange,
  groupByProject,
  onToggleGroupByProject,
  pinned,
  onTogglePin,
}: SidebarViewMenuProps) {
  const { t } = useI18n();
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const [menuOpen, setMenuOpen] = useState(false);

  const openMenu = (button: HTMLElement) => {
    const menu = menuRef.current;
    if (!menu) return;
    const r = button.getBoundingClientRect();
    menu.style.left = `${r.left}px`;
    menu.style.top = `${r.bottom + 2}px`;
    menu.showPopover();
    const rect = menu.getBoundingClientRect();
    if (rect.right > window.innerWidth - 8) menu.style.left = `${Math.max(8, window.innerWidth - rect.width - 8)}px`;
  };
  const runAndClose = (action: () => void) => () => {
    menuRef.current?.hidePopover();
    action();
  };
  const check = (on: boolean) => (on ? <Check className="icon-xs" aria-hidden /> : <span className="ws-menu-check-space" aria-hidden />);

  return (
    <>
      <IconButton
        className="header-icon-btn"
        label={t.workspace.viewOptions}
        aria-haspopup="menu"
        aria-controls={menuId}
        aria-expanded={menuOpen}
        onClick={(e) => (menuOpen ? menuRef.current?.hidePopover() : openMenu(e.currentTarget))}
      >
        <Ellipsis />
      </IconButton>
      <div
        ref={menuRef}
        id={menuId}
        className="ws-inv-menu"
        role="menu"
        aria-label={t.workspace.viewOptions}
        popover="auto"
        onToggle={(e) => setMenuOpen(e.newState === 'open')}
      >
        <div className="ws-menu-label" role="presentation">
          {t.workspace.sortLabel}
        </div>
        {WORKSPACE_SORT_ORDERS.map((order) => (
          <button
            key={order}
            type="button"
            role="menuitemradio"
            aria-checked={order === sortOrder}
            className="ws-inv-menu-item"
            onClick={runAndClose(() => onSortChange(order))}
          >
            {check(order === sortOrder)}
            {t.workspace.sortOrder[order]}
          </button>
        ))}
        <div className="ws-menu-separator" role="separator" />
        <button
          type="button"
          role="menuitemcheckbox"
          aria-checked={groupByProject}
          className="ws-inv-menu-item"
          onClick={runAndClose(onToggleGroupByProject)}
        >
          {check(groupByProject)}
          {t.workspace.groupByProject}
        </button>
        {onTogglePin && (
          <button
            type="button"
            role="menuitemcheckbox"
            aria-checked={pinned}
            className="ws-inv-menu-item"
            onClick={runAndClose(onTogglePin)}
          >
            {check(pinned)}
            {t.layout.pinLeftSidebar}
          </button>
        )}
      </div>
    </>
  );
}

interface WorkspaceSidebarProps {
  workspaces: WorkspacesResult;
  open: boolean;
  width: number;
  onResize: (width: number, commit: boolean) => void;
  onResetWidth: () => void;
  onCollapse: () => void;
  /** Docked beside the canvas. Unpinned, the sidebar floats over the canvas and closes after navigation. */
  pinned?: boolean;
  onTogglePin?: () => void;
  /** Runs after an investigation is opened from the list, in place of collapsing it. */
  onNavigate?: () => void;
}

/** Left sidebar: every project with its investigations, sort order, status bar, and resize handle. */
export function WorkspaceSidebar({
  workspaces,
  open,
  width,
  onResize,
  onResetWidth,
  onCollapse,
  pinned = false,
  onTogglePin,
  onNavigate,
}: WorkspaceSidebarProps) {
  const { t, content, locale } = useI18n();
  const { snapshot, state, project, investigation, actions, error } = workspaces;
  const rawProjects = snapshot?.projects ?? [];
  const [sortOrder, setSortOrder] = useState<WorkspaceSortOrder>(loadWorkspaceSort);
  const [groupByProject, setGroupByProject] = useState<boolean>(loadWorkspaceGroupByProject);
  const { pinnedKeys, togglePinned, handlersFor } = useInvestigationHandlers(workspaces, () => afterNavigate());
  const projects = useMemo(() => sortProjects(rawProjects, sortOrder, locale), [rawProjects, sortOrder, locale]);
  const flatInvestigations = useMemo(
    () => (groupByProject ? [] : flattenInvestigations(rawProjects, sortOrder, locale)),
    [groupByProject, rawProjects, sortOrder, locale],
  );
  const [flatLive, flatArchived] = splitArchived(flatInvestigations, (e) => e.investigation.status === 'archived' || e.project.archived === true);
  const [liveProjects, archivedProjects] = splitArchived(projects, (p) => p.archived === true);
  const renderProject = (p: ProjectSummary) => (
    <ProjectNode
      key={p.id}
      project={p}
      expanded={!collapsed.has(p.id)}
      isCurrentProject={p.id === project?.id}
      currentInvestigationId={p.id === project?.id ? (investigation?.id ?? null) : null}
      adding={addingTo === p.id}
      actions={actions}
      linkableAgents={snapshot?.linkableAgents}
      pinnedKeys={pinnedKeys}
      onTogglePinned={togglePinned}
      onToggle={() => toggleProject(p.id)}
      onStartAdding={() => startInvestigation(p.id)}
      onStopAdding={() => setAddingTo(null)}
      onNavigate={afterNavigate}
    />
  );
  const renderFlat = ({ project: p, investigation: inv }: (typeof flatInvestigations)[number]) => (
    <InvestigationNode
      key={`${p.id}/${inv.id}`}
      investigation={inv}
      title={content(inv.title)}
      projectName={p.name}
      current={p.id === project?.id && inv.id === investigation?.id}
      {...handlersFor(p, inv)}
    />
  );

  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const [creatingProject, setCreatingProject] = useState(false);
  const [addingTo, setAddingTo] = useState<string | null>(null);

  const handleSortChange = (next: WorkspaceSortOrder) => {
    setSortOrder(next);
    saveWorkspaceSort(next);
  };

  const toggleGroupByProject = () => {
    setGroupByProject((prev) => {
      const next = !prev;
      saveWorkspaceGroupByProject(next);
      return next;
    });
  };

  const toggleProject = (id: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const startInvestigation = (projectId: string) => {
    setCollapsed((prev) => {
      if (!prev.has(projectId)) return prev;
      const next = new Set(prev);
      next.delete(projectId);
      return next;
    });
    setAddingTo((prev) => (prev === projectId ? null : projectId));
  };

  const afterNavigate = () => {
    if (onNavigate) onNavigate();
    else if (!pinned) onCollapse();
  };

  // Escape dismisses the overlay, unless an inline form or a dialog takes the key first.
  const formActive = creatingProject || addingTo !== null;
  useEffect(() => {
    if (!open || pinned || formActive) return;
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]')) return;
      // An open menu in the sidebar takes this Escape for itself.
      if (document.querySelector(`#${WORKSPACE_SIDEBAR_ID} [popover]:popover-open`)) return;
      onCollapse();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, pinned, formActive, onCollapse]);

  const style = { '--left-sidebar-width': `${width}px` } as CSSProperties;

  return (
    <aside
      id={WORKSPACE_SIDEBAR_ID}
      className={`ws-sidebar ${pinned ? 'is-pinned' : 'is-overlay'}${open ? ' is-open' : ''}`}
      style={style}
      aria-label={t.workspace.projects}
      aria-hidden={!open}
      inert={!open}
    >
      <div className="ws-sidebar-inner">
        <div className="ws-sidebar-header">
          <h2 className="ws-sidebar-title">{groupByProject ? t.workspace.projects : t.workspace.investigations}</h2>
          <IconButton
            className="header-icon-btn"
            label={t.workspace.newProject}
            aria-pressed={creatingProject}
            disabled={!snapshot}
            onClick={() => setCreatingProject((v) => !v)}
          >
            <Plus />
          </IconButton>
          <SidebarViewMenu
            sortOrder={sortOrder}
            onSortChange={handleSortChange}
            groupByProject={groupByProject}
            onToggleGroupByProject={toggleGroupByProject}
            pinned={pinned}
            onTogglePin={onTogglePin}
          />
        </div>

        {creatingProject && (
          <div className="ws-sidebar-create">
            <InlineForm
              label={t.workspace.newProject}
              placeholder={t.workspace.projectNamePlaceholder}
              onCancel={() => setCreatingProject(false)}
              onSubmit={async (name) => {
                const created = await actions.createProject(name);
                if (!created) return false;
                setCreatingProject(false);
                if (!groupByProject) {
                  setGroupByProject(true);
                  saveWorkspaceGroupByProject(true);
                }
                setAddingTo(created.id);
                return true;
              }}
            />
          </div>
        )}

        {error && (
          <p className="ws-sidebar-error" role="alert">
            {error}
          </p>
        )}

        <div className="ws-tree">
          {snapshot && (
            <Inbox
              projects={rawProjects}
              pinnedKeys={pinnedKeys}
              currentProjectId={project?.id ?? null}
              currentInvestigationId={investigation?.id ?? null}
              handlersFor={handlersFor}
            />
          )}
          {!snapshot ? (
            <p className="ws-empty">{state === 'error' ? t.workspace.unavailable : t.workspace.loading}</p>
          ) : groupByProject ? (
            <>
              <ul className="ws-tree-projects">{liveProjects.map(renderProject)}</ul>
              <ArchivedSection
                count={archivedProjects.length}
                updated={0}
                open={archivedProjects.some((p) => p.id === project?.id)}
                projects
              >
                {archivedProjects.map(renderProject)}
              </ArchivedSection>
            </>
          ) : flatInvestigations.length === 0 ? (
            <p className="ws-empty">{t.workspace.noInvestigations}</p>
          ) : (
            <>
              <ul className="ws-tree-investigations ws-tree-flat">{flatLive.map(renderFlat)}</ul>
              <ArchivedSection
                count={flatArchived.length}
                updated={flatArchived.filter((e) => e.investigation.updatedWhileArchivedAt).length}
                open={flatArchived.some(
                  (e) => e.project.id === project?.id && e.investigation.id === investigation?.id,
                )}
                flat
              >
                {flatArchived.map(renderFlat)}
              </ArchivedSection>
            </>
          )}
        </div>
      </div>
      {open && <PanelResizeHandle side="left" width={width} onResize={onResize} onReset={onResetWidth} />}
    </aside>
  );
}

interface ProjectNodeProps {
  project: ProjectSummary;
  expanded: boolean;
  isCurrentProject: boolean;
  currentInvestigationId: string | null;
  adding: boolean;
  actions: WorkspacesResult['actions'];
  linkableAgents: readonly LinkableAgent[] | undefined;
  pinnedKeys: readonly string[];
  onTogglePinned: (key: string) => void;
  onToggle: () => void;
  onStartAdding: () => void;
  onStopAdding: () => void;
  onNavigate: () => void;
}

/** Archived items leave the list for a collapsed section at its end. */
function splitArchived<T>(items: readonly T[], isArchived: (item: T) => boolean) {
  const live: T[] = [];
  const archived: T[] = [];
  for (const item of items) (isArchived(item) ? archived : live).push(item);
  return [live, archived] as const;
}

function ArchivedSection({
  count,
  updated,
  open,
  flat = false,
  projects = false,
  children,
}: {
  count: number;
  /** Holds project rows instead of investigation rows. */
  projects?: boolean;
  /** Archived investigations written to since they were archived. */
  updated: number;
  open: boolean;
  flat?: boolean;
  children: ReactNode;
}) {
  const { t } = useI18n();
  if (count === 0) return null;
  return (
    <details className="ws-archived" open={open || undefined}>
      <summary className="ws-archived-summary">
        <ChevronRight className="ws-tree-chevron icon-xs" aria-hidden />
        {projects ? t.workspace.archivedProjects(count) : t.workspace.archivedInvestigations(count)}
        {updated > 0 && (
          <span className="ws-archived-updated" title={t.workspace.archivedUpdatedCount(updated)}>
            <RefreshCw className="icon-xs" strokeWidth={2.5} aria-hidden />
            {updated}
            <span className="visually-hidden">{t.workspace.archivedUpdatedCount(updated)}</span>
          </span>
        )}
      </summary>
      <ul className={projects ? 'ws-tree-projects' : `ws-tree-investigations${flat ? ' ws-tree-flat' : ''}`}>{children}</ul>
    </details>
  );
}

/** Earliest start of each kind of wait among the project's investigations but the user's turn: the longest each has gone on. */
function projectOldestWaits(project: ProjectSummary, now: number): Partial<Record<Exclude<WaitKind, 'human'>, string>> {
  const oldest: Partial<Record<Exclude<WaitKind, 'human'>, string>> = {};
  for (const inv of project.investigations) {
    const waiting = waitingOn(inv, now);
    if (!waiting || waiting.kind === 'human') continue;
    const current = oldest[waiting.kind];
    if (!current || waiting.since < current) oldest[waiting.kind] = waiting.since;
  }
  return oldest;
}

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
    onStatus: (status) => void actions.updateInvestigation(p.id, inv.id, { status }),
    onRename: (title) => actions.updateInvestigation(p.id, inv.id, { title }),
    linkableAgents: snapshot?.linkableAgents,
    onAssign: (assignee) => void actions.updateInvestigation(p.id, inv.id, { assignee }),
  });
  return { pinnedKeys, togglePinned, handlersFor };
}

/** Key of a pinned investigation in localStorage. Ids cannot contain `/`, so it is unambiguous. */
const investigationKey = (projectId: string, investigationId: string) => `${projectId}/${investigationId}`;

type InboxEntry = { project: ProjectSummary; investigation: InvestigationSummary };

/**
 * What is waiting, across every project: first what waits on the user, then
 * answers the agent has not picked up yet, oldest first. The list below stays
 * quiet, so these are the only badges in the sidebar.
 */
export function Inbox({
  projects,
  pinnedKeys,
  currentProjectId,
  currentInvestigationId,
  handlersFor,
}: {
  projects: readonly ProjectSummary[];
  pinnedKeys: readonly string[];
  currentProjectId: string | null;
  currentInvestigationId: string | null;
  handlersFor: (project: ProjectSummary, investigation: InvestigationSummary) => InvestigationHandlers;
}) {
  const { t, content } = useI18n();
  const now = useMinuteClock();
  const [collapsed, setCollapsed] = useState<readonly string[]>(loadCollapsedInboxSections);
  const setSectionOpen = (key: string, open: boolean) =>
    setCollapsed((prev) => {
      if (prev.includes(key) !== open) return prev;
      const next = open ? prev.filter((k) => k !== key) : [...prev, key];
      saveCollapsedInboxSections(next);
      return next;
    });
  const yourTurn: InboxEntry[] = [];
  const agentTurn: InboxEntry[] = [];
  const stalled: (InboxEntry & { since: string })[] = [];
  const nextStep: (InboxEntry & { since: string })[] = [];
  const pinned = new Map<string, InboxEntry>();
  const stoppedEntries: InboxEntry[] = [];
  for (const project of projects) {
    for (const investigation of project.investigations) {
      if (investigation.status === 'archived') continue;
      if (investigation.stopped) stoppedEntries.push({ project, investigation });
      if ((investigation.awaitingHumanCount ?? 0) > 0) yourTurn.push({ project, investigation });
      if (investigation.agentTurnSince) agentTurn.push({ project, investigation });
      const waiting = waitingOn(investigation, now);
      if (waiting?.kind === 'stalled') stalled.push({ project, investigation, since: waiting.since });
      if (waiting?.kind === 'next') nextStep.push({ project, investigation, since: waiting.since });
      const key = investigationKey(project.id, investigation.id);
      if (pinnedKeys.includes(key)) pinned.set(key, { project, investigation });
    }
  }
  agentTurn.sort((a, b) => a.investigation.agentTurnSince!.localeCompare(b.investigation.agentTurnSince!));
  stalled.sort((a, b) => a.since.localeCompare(b.since));
  nextStep.sort((a, b) => a.since.localeCompare(b.since));
  const since = new Map([...stalled, ...nextStep].map((e) => [e.investigation, e.since]));
  // Pin order, not tree order: the user decides what comes first.
  const pinnedEntries = pinnedKeys.flatMap((key) => pinned.get(key) ?? []);
  if (yourTurn.length + agentTurn.length + nextStep.length + stalled.length + stoppedEntries.length + pinnedEntries.length === 0) return null;

  // The icons match the node pills: a hand for the user's turn, a reply for the agent's, an ellipsis for the next step, an hourglass for a stall.
  const section = (
    key: string,
    title: string,
    icon: ReactNode,
    entries: InboxEntry[],
    badge: (inv: InvestigationSummary) => ReactNode,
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
        <ul className="ws-inbox-list">
          {entries.map(({ project, investigation: inv }) => (
            <InboxRow
              key={`${project.id}/${inv.id}`}
              investigation={inv}
              title={content(inv.title)}
              projectName={project.name}
              current={project.id === currentProjectId && inv.id === currentInvestigationId}
              badge={badge(inv)}
              {...handlersFor(project, inv)}
            />
          ))}
        </ul>
      </details>
    );

  return (
    <div className="ws-inbox">
      {section('human', t.awaitingHuman.sectionTitle, <Hand className="icon-xs ws-inbox-icon is-your-turn" strokeWidth={2.5} aria-hidden />, yourTurn, (inv) => (
        <span className="ws-awaiting-pill" aria-label={t.awaitingHuman.count(inv.awaitingHumanCount!)}>
          {inv.awaitingHumanCount}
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
        <span className="ws-stop-state" aria-label={inv.stopped?.terminated ? t.herdr.terminatedPill : t.herdr.stoppedPill}>
          <StopStateIcon terminated={inv.stopped?.terminated !== undefined} />
        </span>
      ))}
      {section('pinned', t.workspace.pinnedSection, <Pin className="icon-xs ws-inbox-icon" strokeWidth={2.5} aria-hidden />, pinnedEntries, () => null)}
    </div>
  );
}

/** Sum of unanswered requests in the project's non-archived investigations. */
function projectAwaitingHumanCount(project: ProjectSummary): number {
  let count = 0;
  for (const inv of project.investigations) if (inv.status !== 'archived') count += inv.awaitingHumanCount ?? 0;
  return count;
}

function ProjectNode({
  project,
  expanded,
  isCurrentProject,
  currentInvestigationId,
  adding,
  actions,
  linkableAgents,
  pinnedKeys,
  onTogglePinned,
  onToggle,
  onStartAdding,
  onStopAdding,
  onNavigate,
}: ProjectNodeProps) {
  const { t, content, locale } = useI18n();
  const [renaming, setRenaming] = useState(false);
  const listId = `ws-tree-project-${project.id}`;
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = `ws-project-menu-${project.id}`;
  const updatedRelative = formatRelativeTime(projectDagUpdatedAt(project), locale);
  const now = useMinuteClock();
  const oldestWaits = projectOldestWaits(project, now);
  const awaitingHumanCount = projectAwaitingHumanCount(project);
  const [live, archived] = splitArchived(project.investigations, (inv) => inv.status === 'archived');
  const renderInvestigation = (inv: InvestigationSummary) => (
    <InvestigationNode
      key={inv.id}
      investigation={inv}
      title={content(inv.title)}
      current={inv.id === currentInvestigationId}
      pinned={pinnedKeys.includes(investigationKey(project.id, inv.id))}
      onTogglePin={() => onTogglePinned(investigationKey(project.id, inv.id))}
      onSelect={() => {
        actions.select({ projectId: project.id, investigationId: inv.id });
        onNavigate();
      }}
      onOpenWaitTarget={(ref) => selectWaitRef(actions, ref, onNavigate)}
      onStatus={(status) => void actions.updateInvestigation(project.id, inv.id, { status })}
      onRename={(title) => actions.updateInvestigation(project.id, inv.id, { title })}
      linkableAgents={linkableAgents}
      onAssign={(assignee) => void actions.updateInvestigation(project.id, inv.id, { assignee })}
    />
  );
  return (
    <li className={`ws-tree-project ${isCurrentProject ? 'is-current' : ''}`}>
      {renaming ? (
        <div className="ws-tree-project-row is-renaming">
          <InlineRenameForm
            initialValue={project.name}
            label={t.rename.projectInput}
            maxLength={120}
            onCancel={() => setRenaming(false)}
            onSubmit={async (name) => {
              // Failures surface in the sidebar error banner.
              await actions.updateProject(project.id, { name });
              setRenaming(false);
              return true;
            }}
          />
        </div>
      ) : (
        <div
          className="ws-tree-project-row"
          onContextMenu={(e) => {
            e.preventDefault();
            if (menuRef.current) openMenuAt(menuRef.current, e.clientX, e.clientY);
          }}
        >
          <button
            type="button"
            className="ws-tree-project-btn"
            aria-expanded={expanded}
            aria-controls={listId}
            title={`${expanded ? t.workspace.collapseProject(project.name) : t.workspace.expandProject(project.name)} · ${t.workspace.lastDagUpdate(updatedRelative)}`}
            onClick={onToggle}
            onDoubleClick={() => setRenaming(true)}
          >
            <ChevronRight className={`ws-tree-chevron ${expanded ? 'is-open' : ''}`} aria-hidden />
            <span className="ws-tree-project-name">{project.name}</span>
            {awaitingHumanCount > 0 && (
              <span className="ws-awaiting-pill" aria-label={t.awaitingHuman.count(awaitingHumanCount)}>
                {awaitingHumanCount}
              </span>
            )}
            {oldestWaits.agent && (
              <WaitPill
                kind="agent"
                since={oldestWaits.agent}
                now={now}
                iconOnly
                unread={project.investigations.some((inv) => inv.status !== 'archived' && isStalled(inv))}
              />
            )}
            {oldestWaits.next && <WaitPill kind="next" since={oldestWaits.next} now={now} iconOnly />}
            {oldestWaits.stalled && <WaitPill kind="stalled" since={oldestWaits.stalled} now={now} iconOnly />}
            <HerdrAgentCounts project={project} />
            <span className="ws-tree-count">{project.investigations.length}</span>
          </button>
          <button
            type="button"
            className="ws-icon-btn ws-tree-rename"
            aria-label={t.rename.project}
            title={t.rename.project}
            onClick={() => setRenaming(true)}
          >
            <Pencil className="icon-xs" />
          </button>
          {/* Adding would quietly restore the project; restoring is the menu's job. */}
          {!project.archived && (
            <button
              type="button"
              className={`ws-icon-btn ws-tree-add ${adding ? 'is-active' : ''}`}
              aria-label={t.workspace.newInvestigationIn(project.name)}
              title={t.workspace.newInvestigationIn(project.name)}
              aria-pressed={adding}
              onClick={onStartAdding}
            >
              <Plus />
            </button>
          )}
          <button
            type="button"
            className="ws-icon-btn ws-tree-project-more"
            aria-label={t.workspace.moreActions(project.name)}
            title={t.workspace.moreActions(project.name)}
            aria-haspopup="menu"
            aria-controls={menuId}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              if (menuRef.current) openMenuAt(menuRef.current, r.left, r.bottom + 2);
            }}
          >
            <Ellipsis className="icon-xs" />
          </button>
          <ProjectMenu
            menuRef={menuRef}
            menuId={menuId}
            project={project}
            onStartRename={() => setRenaming(true)}
            onArchive={(archived) => void actions.updateProject(project.id, { archived })}
          />
        </div>
      )}

      {expanded && (
        <div id={listId} className="ws-tree-children">
          {adding && (
            <div className="ws-tree-create">
              <InlineForm
                label={t.workspace.newInvestigation}
                placeholder={t.workspace.investigationTitlePlaceholder}
                submitLabel={t.workspace.startInvestigation}
                multiline
                onCancel={onStopAdding}
                onSubmit={async (text) => {
                  const created = await actions.createInvestigation(project.id, text, t.agentRequest.objectiveFromTextAsk);
                  if (!created) return false;
                  onStopAdding();
                  onNavigate();
                  return true;
                }}
              />
            </div>
          )}
          {project.investigations.length === 0 && !adding ? (
            <p className="ws-empty ws-tree-empty">{t.workspace.noInvestigations}</p>
          ) : (
            <>
              <ul className="ws-tree-investigations">{live.map(renderInvestigation)}</ul>
              <ArchivedSection
                count={archived.length}
                updated={archived.filter((inv) => inv.updatedWhileArchivedAt).length}
                open={archived.some((inv) => inv.id === currentInvestigationId)}>
                {archived.map(renderInvestigation)}
              </ArchivedSection>
            </>
          )}
        </div>
      )}
    </li>
  );
}

/** What a row can do to its investigation: open it, and everything its menu offers. */
/** Opens a `project/investigation` from a summary's `waitingOn`. */
function selectWaitRef(actions: WorkspaceActions, ref: string, afterNavigate: () => void) {
  const [projectId, investigationId] = ref.split('/');
  if (!projectId || !investigationId) return;
  actions.select({ projectId, investigationId });
  afterNavigate();
}

interface InvestigationHandlers {
  pinned: boolean;
  onTogglePin: () => void;
  onSelect: () => void;
  /** Opens an investigation this one waits on, given as `project/investigation`. */
  onOpenWaitTarget: (ref: string) => void;
  onStatus: (status: InvestigationStatus) => void;
  onRename: (title: string) => Promise<void>;
  /** herdr agents no investigation has; absent without herdr, which hides the link items. */
  linkableAgents: readonly LinkableAgent[] | undefined;
  onAssign: (conversationId: string | null) => void;
}

/** A row of the waiting lists: the same investigation as in the tree below, so it opens the same menu on right-click. */
function InboxRow({
  investigation,
  title,
  projectName,
  current,
  badge,
  pinned,
  onTogglePin,
  onSelect,
  onStatus,
  onRename,
  linkableAgents,
  onAssign,
}: InvestigationHandlers & {
  investigation: InvestigationSummary;
  title: string;
  projectName: string;
  current: boolean;
  badge: ReactNode;
}) {
  const { t } = useI18n();
  const [renaming, setRenaming] = useState(false);
  const agentSend = useAgentSend(investigation);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  if (agentSend.form) return <li>{agentSend.form}</li>;

  if (renaming) {
    return (
      <li>
        <InlineRenameForm
          initialValue={title}
          label={t.rename.investigationInput}
          maxLength={120}
          onCancel={() => setRenaming(false)}
          onSubmit={async (nextTitle) => {
            // Failures surface in the sidebar error banner.
            await onRename(nextTitle);
            setRenaming(false);
            return true;
          }}
        />
      </li>
    );
  }

  return (
    <li
      className="ws-inbox-item"
      onContextMenu={(e) => {
        e.preventDefault();
        if (menuRef.current) openMenuAt(menuRef.current, e.clientX, e.clientY);
      }}
    >
      <button
        type="button"
        className={`ws-inbox-row${current ? ' is-current' : ''}`}
        aria-current={current ? 'true' : undefined}
        title={`${projectName} / ${title}`}
        onClick={onSelect}
      >
        <span className="ws-inbox-row-title">{title}</span>
        {badge}
      </button>
      {isPokeable(investigation) && (
        <button type="button" className="ws-icon-btn ws-inbox-poke" aria-label={t.herdr.poke} title={t.herdr.poke} onClick={agentSend.poke}>
          <BellRing className="icon-xs" aria-hidden />
        </button>
      )}
      {/* Only the touch stylesheet shows it: a tap has no right-click, so the menu needs its own button. */}
      <button
        type="button"
        className="ws-icon-btn ws-inbox-more"
        aria-label={t.workspace.moreActions(title)}
        title={t.workspace.moreActions(title)}
        aria-haspopup="menu"
        aria-controls={menuId}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          if (menuRef.current) openMenuAt(menuRef.current, r.left, r.bottom + 2);
        }}
      >
        <Ellipsis className="icon-xs" />
      </button>
      <InvestigationMenu
        menuRef={menuRef}
        menuId={menuId}
        investigation={investigation}
        pinned={pinned}
        onTogglePin={onTogglePin}
        onStartRename={() => setRenaming(true)}
        onStartAsk={agentSend.startAsk}
        onPoke={agentSend.poke}
        agentSend={agentSend}
        onStatus={onStatus}
        linkableAgents={linkableAgents}
        onAssign={onAssign}
      />
    </li>
  );
}

function InvestigationNode({
  investigation,
  title,
  projectName,
  current,
  pinned,
  onTogglePin,
  onSelect,
  onOpenWaitTarget,
  onStatus,
  onRename,
  linkableAgents,
  onAssign,
}: InvestigationHandlers & {
  investigation: InvestigationSummary;
  title: string;
  projectName?: string;
  current: boolean;
}) {
  const { t, locale } = useI18n();
  const [renaming, setRenaming] = useState(false);
  const agentSend = useAgentSend(investigation);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const sessions = investigation.activeSessions.length;
  const awaiting = investigation.awaitingHumanCount ?? 0;
  const now = useMinuteClock();
  const waiting = waitingOn(investigation, now);
  const agent = primaryAgent(investigation.agents ?? []);
  const status = displayStatus(investigation);
  const statusLabel = t.workspace.status[status];
  const archived = investigation.status === 'archived';
  const updatedRelative = formatRelativeTime(investigation.updatedAt, locale);
  const updatedWhileArchived =
    archived && investigation.updatedWhileArchivedAt
      ? t.workspace.updatedWhileArchived(formatRelativeTime(investigation.updatedWhileArchivedAt, locale))
      : null;
  // Node count, update time and the rest live in the tooltip so each row stays one line; only the waiting badges stay visible.
  const tooltip = [
    `${projectName ? `${projectName} / ` : ''}${title}`,
    statusLabel,
    investigation.isDemo ? t.workspace.demo : null,
    t.workspace.nodeCount(investigation.nodeCount),
    t.workspace.lastDagUpdate(updatedRelative),
    updatedWhileArchived,
    sessions > 0 ? t.sessions.count(sessions) : null,
  ]
    .filter(Boolean)
    .join(' · ');

  if (renaming) {
    return (
      <li className={`ws-tree-inv is-renaming ${current ? 'is-current' : ''}`}>
        <InlineRenameForm
          initialValue={title}
          label={t.rename.investigationInput}
          maxLength={120}
          onCancel={() => setRenaming(false)}
          onSubmit={async (nextTitle) => {
            // Failures surface in the sidebar error banner.
            await onRename(nextTitle);
            setRenaming(false);
            return true;
          }}
        />
      </li>
    );
  }

  if (agentSend.form) return <li className={`ws-tree-inv is-renaming ${current ? 'is-current' : ''}`}>{agentSend.form}</li>;

  /** Opens the menu at (x, y): under the ⋯ button, or at the pointer on right-click. */
  const openMenu = (x: number, y: number) => {
    if (menuRef.current) openMenuAt(menuRef.current, x, y);
  };

  return (
    <li
      className={`ws-tree-inv ${current ? 'is-current' : ''}`}
      onContextMenu={(e) => {
        e.preventDefault();
        openMenu(e.clientX, e.clientY);
      }}
    >
      <button
        type="button"
        className="ws-tree-inv-btn"
        aria-current={current ? 'true' : undefined}
        title={tooltip}
        onClick={onSelect}
        onDoubleClick={() => setRenaming(true)}
      >
        <InvestigationStatusIcon status={status} />
        <span className="ws-tree-inv-body">
          {projectName && <span className="ws-inv-project">{projectName}</span>}
          <span className="ws-tree-inv-title">{title}</span>
          {investigation.stopped ? (
            // Stopped replaces the agent's own status, which no longer says whether anything will run.
            <span className="ws-inv-agent">
              <StopStateIcon terminated={investigation.stopped.terminated !== undefined} />
              <span aria-hidden>{investigation.stopped.terminated ? t.herdr.terminatedPill : t.herdr.stoppedPill}</span>
              {agent?.name && <span className="ws-inv-agent-name">{agent.name}</span>}
            </span>
          ) : (
            agent && (
              // The badge moves here from the row's end, so the title gets the full width.
              <span className="ws-inv-agent">
                <HerdrAgentBadge investigation={investigation} />
                <span aria-hidden>{t.herdr.status[agent.status]}</span>
                {agent.name && <span className="ws-inv-agent-name">{agent.name}</span>}
              </span>
            )
          )}
        </span>
        <span className="visually-hidden">{statusLabel}</span>
        {updatedWhileArchived && (
          <span className="ws-archived-updated" aria-label={updatedWhileArchived}>
            <RefreshCw className="icon-xs" strokeWidth={2.5} aria-hidden />
          </span>
        )}
        {awaiting > 0 && (
          <span className="ws-awaiting-pill" aria-label={t.awaitingHuman.count(awaiting)}>
            {awaiting}
          </span>
        )}
        {waiting && waiting.kind !== 'human' && (
          <WaitPill
            kind={waiting.kind}
            since={waiting.since}
            now={now}
            compact
            unread={waiting.kind === 'agent' && isStalled(investigation)}
          />
        )}
        {investigation.waitingOn && (
          // The row is a button, so the pill cannot be one; it takes the click with the mouse, and the
          // keyboard reaches the same target through the wait pill on the node.
          <span
            className="ws-agent-turn-pill is-waiting is-link"
            title={investigation.waitingOn.join('\n')}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onOpenWaitTarget(investigation.waitingOn![0]!);
            }}
          >
            <Hourglass className="icon-xs" strokeWidth={2.5} aria-hidden />
            {t.awaitingHuman.waitingOn(
              investigation.waitingOn.map((ref) => ref.slice(ref.indexOf('/') + 1)).join(', '),
            )}
          </span>
        )}
      </button>
      {/* Shown and hidden with the ⋯ beside it. */}
      {isPokeable(investigation) && (
        <button type="button" className="ws-icon-btn ws-tree-inv-more" aria-label={t.herdr.poke} title={t.herdr.poke} onClick={agentSend.poke}>
          <BellRing className="icon-xs" aria-hidden />
        </button>
      )}
      <button
        type="button"
        className="ws-icon-btn ws-tree-inv-more"
        aria-label={t.workspace.moreActions(title)}
        title={t.workspace.moreActions(title)}
        aria-haspopup="menu"
        aria-controls={menuId}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          openMenu(r.left, r.bottom + 2);
        }}
      >
        <Ellipsis className="icon-xs" />
      </button>
      <InvestigationMenu
        menuRef={menuRef}
        menuId={menuId}
        investigation={investigation}
        pinned={pinned}
        onTogglePin={onTogglePin}
        onStartRename={() => setRenaming(true)}
        onStartAsk={agentSend.startAsk}
        onPoke={agentSend.poke}
        agentSend={agentSend}
        onStatus={onStatus}
        linkableAgents={linkableAgents}
        onAssign={onAssign}
      />
    </li>
  );
}

function showError(error: unknown) {
  showToast(error instanceof Error ? error.message : String(error), 'error');
}

type SendOutcome = 'sent' | 'password' | 'failed';

/** What the row sends: a question (null only opens its form), a plain poke, or an emergency stop or resume. */
type AgentRequest = { question: string | null | undefined } | { action: AgentAction };
type AgentAction = 'stop' | 'terminate' | 'resume';

/**
 * Tells the agents whose turn it is to read the graph, then toasts how many got it. A `question` is saved as
 * a memo first; null only checks that this page may send, which the question form does before it opens.
 * An `action` stops, ends or resumes the agents instead.
 * Another machine sends the agent view password, kept for the tab once the server accepts it; without a
 * right one the outcome is 'password'. Sending is checked before the memo, so a refused page saves none.
 */
async function sendToAgents(investigation: InvestigationSummary, t: Messages, request: AgentRequest, password: string | undefined): Promise<SendOutcome> {
  const headers = agentViewPasswordHeaders(password);
  try {
    if ('action' in request) {
      const r = await postJson<Partial<PokeResult> & { restarted?: boolean }>(
        workspacePaths.agentControl(investigation.projectId, investigation.id, request.action),
        undefined,
        headers,
      );
      if (password !== undefined) sessionStorage.setItem(PASSWORD_KEY, password);
      if (request.action === 'resume') showToast(t.herdr.resumed(r.restarted === true), 'sent');
      else showToast(t.herdr.stopped(r.sent?.length ?? 0, (r.skipped ?? []).map((s) => s.reason)), 'sent');
      return 'sent';
    }
    const { question } = request;
    const path = workspacePaths.poke(investigation.projectId, investigation.id);
    if (question !== undefined) await requestJson(path, { cache: 'no-store', headers: { Accept: 'application/json', ...headers } });
    if (password !== undefined) sessionStorage.setItem(PASSWORD_KEY, password);
    if (question === null) return 'sent';
    if (question !== undefined) {
      await postJson(workspacePaths.graph(investigation.projectId, investigation.id, '/memos'), { text: t.herdr.askMemo(question) });
    }
    const r = await postJson<PokeResult>(path, undefined, headers);
    const message = question !== undefined ? t.herdr.asked : t.herdr.poked;
    showToast(message(r.sent.length, r.skipped.map((s) => t.herdr.status[s.reason as HerdrAgentStatus] ?? s.reason)), r.sent.length > 0 ? 'sent' : 'unsent');
    return 'sent';
  } catch (error) {
    const { code, retryAfterSec } = error as { code?: string; retryAfterSec?: number };
    switch (code) {
      case 'PASSWORD_REQUIRED':
        sessionStorage.removeItem(PASSWORD_KEY);
        if (password !== undefined) showToast(t.herdr.sendWrongPassword, 'error');
        return 'password';
      case 'TOO_MANY_ATTEMPTS':
        showToast(t.agentScreen.locked(retryAfterSec ?? 60), 'error');
        return 'failed';
      case 'AGENT_SCREEN_DISABLED':
        showToast(t.herdr.sendLocalOnly, 'error');
        return 'failed';
      default:
        showError(error);
        return 'failed';
    }
  }
}

/** The row's question form, its confirmation before ending an agent, or its password form when another machine has to send the password first. */
function useAgentSend(investigation: InvestigationSummary) {
  const { t } = useI18n();
  // The question being written, null while the form is closed; kept when the password form cancels back to it.
  const [draft, setDraft] = useState<string | null>(null);
  const [confirmingTerminate, setConfirmingTerminate] = useState(false);
  // What waits for the password. Each try remounts an empty field.
  const [awaitingPassword, setAwaitingPassword] = useState<{ request: AgentRequest; tries: number } | null>(null);

  const send = async (request: AgentRequest, password = sessionStorage.getItem(PASSWORD_KEY) ?? undefined): Promise<boolean> => {
    const outcome = await sendToAgents(investigation, t, request, password);
    if (outcome === 'password') {
      setDraft(null);
      setConfirmingTerminate(false);
      setAwaitingPassword((prev) => ({ request, tries: (prev?.tries ?? 0) + 1 }));
    } else if (outcome === 'sent') {
      setAwaitingPassword(null);
      setConfirmingTerminate(false);
      setDraft('question' in request && request.question === null ? '' : null);
    }
    return outcome === 'sent';
  };

  const form = awaitingPassword ? (
    <InlineForm
      key={`password-${awaitingPassword.tries}`}
      type="password"
      label={t.herdr.sendPassword}
      placeholder={t.agentScreen.passwordLabel}
      submitLabel={t.herdr.sendPasswordSubmit}
      invalid={awaitingPassword.tries > 1}
      onCancel={() => {
        setAwaitingPassword(null);
        const { request } = awaitingPassword;
        if ('question' in request && typeof request.question === 'string') setDraft(request.question);
      }}
      onSubmit={(password) => send(awaitingPassword.request, password)}
    />
  ) : confirmingTerminate ? (
    <ConfirmBar
      message={t.herdr.terminateConfirm}
      submitLabel={t.herdr.terminateSubmit}
      onCancel={() => setConfirmingTerminate(false)}
      onConfirm={() => send({ action: 'terminate' })}
    />
  ) : draft !== null ? (
    <InlineForm
      key="ask"
      label={t.herdr.askInput}
      placeholder={t.herdr.askPlaceholder}
      submitLabel={t.herdr.askSubmit}
      maxLength={2000}
      initialValue={draft}
      onCancel={() => setDraft(null)}
      onSubmit={(question) => send({ question })}
    />
  ) : null;

  return {
    form,
    startAsk: () => void send({ question: null }),
    poke: () => void send({ question: undefined }),
    stop: () => void send({ action: 'stop' }),
    startTerminate: () => setConfirmingTerminate(true),
    resume: () => void send({ action: 'resume' }),
  };
}

/** Asks before a step that cannot be undone from here; Escape cancels. */
function ConfirmBar({ message, submitLabel, onConfirm, onCancel }: { message: string; submitLabel: string; onConfirm: () => Promise<boolean>; onCancel: () => void }) {
  const { t } = useI18n();
  const [pending, setPending] = useState(false);
  return (
    <div
      className="ws-confirm"
      role="alertdialog"
      aria-label={message}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || isImeKey(e)) return;
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      }}
    >
      <span className="ws-confirm-text">{message}</span>
      <span className="ws-confirm-actions">
        <button type="button" className="btn" autoFocus disabled={pending} onClick={onCancel}>
          {t.workspace.cancel}
        </button>
        <button
          type="button"
          className="btn presets-danger"
          disabled={pending}
          onClick={() => {
            setPending(true);
            void onConfirm().finally(() => setPending(false));
          }}
        >
          {submitLabel}
        </button>
      </span>
    </div>
  );
}

/** Projects are only archived, never deleted, so no click loses an investigation. */
function ProjectMenu({
  menuRef,
  menuId,
  project,
  onStartRename,
  onArchive,
}: {
  menuRef: RefObject<HTMLDivElement | null>;
  menuId: string;
  project: ProjectSummary;
  onStartRename: () => void;
  onArchive: (archived: boolean) => void;
}) {
  const { t } = useI18n();
  const archived = project.archived === true;
  const runAndClose = (action: () => void) => () => {
    menuRef.current?.hidePopover();
    action();
  };
  return (
    <div ref={menuRef} id={menuId} className="ws-inv-menu ws-project-menu" role="menu" popover="auto">
      <button type="button" role="menuitem" className="ws-inv-menu-item" onClick={runAndClose(onStartRename)}>
        <Pencil className="icon-xs" aria-hidden />
        {t.rename.investigation}
      </button>
      <button type="button" role="menuitem" className="ws-inv-menu-item" onClick={runAndClose(() => onArchive(!archived))}>
        {archived ? <ArchiveRestore className="icon-xs" aria-hidden /> : <Archive className="icon-xs" aria-hidden />}
        {archived ? t.workspace.unarchive : t.workspace.archive}
      </button>
    </div>
  );
}

/** An idle agent whose turn it is, or the assignee even with nothing new, on a herdr server the user lets Verigraph send to. */
function isPokeable(investigation: InvestigationSummary): boolean {
  if (investigation.stopped) return false;
  return (investigation.turnAgents?.some(canSend) ?? false) || (investigation.agents?.some((agent) => agent.send) ?? false);
}

/** Some agent of the investigation runs on a herdr server the user lets Verigraph type into, so Esc reaches it. */
function canStop(investigation: InvestigationSummary): boolean {
  return (investigation.turnAgents?.some((agent) => agent.send) ?? false) || (investigation.agents?.some((agent) => agent.send) ?? false);
}

/** The menu's notify and stop items as buttons of their own, or resume while stopped, with a form in their place while one is needed. */
export function PokeButton({ investigation, className }: { investigation: InvestigationSummary; className: string }) {
  const { t } = useI18n();
  const agentSend = useAgentSend(investigation);
  if (agentSend.form) return agentSend.form;
  if (investigation.stopped) {
    // Where the stop button was, at its size; the line above the title says it is stopped.
    const label = `${t.herdr.stoppedTitle(investigation.stopped.terminated !== undefined)} ${t.herdr.resume}`;
    return (
      <button type="button" className={className} aria-label={label} title={label} onClick={agentSend.resume}>
        <Play className="icon-xs" aria-hidden />
      </button>
    );
  }
  return (
    <>
      {isPokeable(investigation) && (
        <button type="button" className={className} aria-label={t.herdr.poke} title={t.herdr.poke} onClick={agentSend.poke}>
          <BellRing className="icon-xs" aria-hidden />
        </button>
      )}
      {canStop(investigation) && (
        <button type="button" className={`${className} is-danger`} aria-label={t.herdr.stop} title={t.herdr.stop} onClick={agentSend.stop}>
          <OctagonX className="icon-xs" aria-hidden />
        </button>
      )}
    </>
  );
}

/** Right-click and ⋯ menu of an investigation, shared by the tree rows and the waiting lists above them. */
function InvestigationMenu({
  menuRef,
  menuId,
  investigation,
  pinned,
  onTogglePin,
  onStartRename,
  onStartAsk,
  onPoke,
  agentSend,
  onStatus,
  linkableAgents,
  onAssign,
}: {
  menuRef: RefObject<HTMLDivElement | null>;
  menuId: string;
  investigation: InvestigationSummary;
  pinned: boolean;
  onTogglePin: () => void;
  onStartRename: () => void;
  onStartAsk: () => void;
  onPoke: () => void;
  agentSend: Pick<ReturnType<typeof useAgentSend>, 'stop' | 'startTerminate' | 'resume'>;
  onStatus: (status: InvestigationStatus) => void;
  linkableAgents: readonly LinkableAgent[] | undefined;
  onAssign: (conversationId: string | null) => void;
}) {
  const { t } = useI18n();
  const pokeable = isPokeable(investigation);
  const archived = investigation.status === 'archived';
  const resolved = investigation.status === 'resolved';
  const toggleLabel = t.workspace.changeStatus(t.workspace.status[resolved ? 'active' : 'resolved']);
  const archiveLabel = archived ? t.workspace.unarchive : t.workspace.archive;
  const runAndClose = (action: () => void) => () => {
    menuRef.current?.hidePopover();
    action();
  };
  // Where the agent picker opens, at the menu's own corner, and whether on the start form; null while it is closed.
  const [pickerAt, setPickerAt] = useState<{ x: number; y: number; launch: boolean } | null>(null);
  const openPicker = (launch: boolean) => () => {
    const r = menuRef.current?.getBoundingClientRect();
    menuRef.current?.hidePopover();
    if (r) setPickerAt({ x: r.left, y: r.top, launch });
  };
  const assigneeName = investigation.assignee ? primaryAgent(investigation.agents ?? [])?.name : undefined;
  return (
    <>
      <div ref={menuRef} id={menuId} className="ws-inv-menu" role="menu" popover="auto">
        {/* The row shows no mark, so the menu says it first: the way back, with what the stop holds back under it. */}
        {investigation.stopped && (
          <>
            <button type="button" role="menuitem" className="ws-inv-menu-item has-value" onClick={runAndClose(agentSend.resume)}>
              <Play className="icon-xs" aria-hidden />
              <span className="ws-inv-menu-text">
                {t.herdr.resume}
                <span className="ws-inv-menu-value is-prose">{t.herdr.stoppedTitle(investigation.stopped.terminated !== undefined)}</span>
              </span>
            </button>
            <hr className="ws-inv-menu-sep" />
          </>
        )}
        {!archived && (
          <button type="button" role="menuitem" className="ws-inv-menu-item" onClick={runAndClose(onTogglePin)}>
            {pinned ? <PinOff className="icon-xs" aria-hidden /> : <Pin className="icon-xs" aria-hidden />}
            {pinned ? t.workspace.unpinInvestigation : t.workspace.pinInvestigation}
          </button>
        )}
        {pokeable && (
          <button type="button" role="menuitem" className="ws-inv-menu-item" onClick={runAndClose(onPoke)}>
            <BellRing className="icon-xs" aria-hidden />
            {t.herdr.poke}
          </button>
        )}
        {!investigation.stopped &&
          canStop(investigation) && (
            <button type="button" role="menuitem" className="ws-inv-menu-item is-danger" onClick={runAndClose(agentSend.stop)}>
              <OctagonX className="icon-xs" aria-hidden />
              {t.herdr.stop}
            </button>
          )}
        {/* Only the assignee's process is ended, so the item needs it on a server Verigraph types into. */}
        {!investigation.stopped?.terminated && investigation.assignee && investigation.agents?.some((agent) => agent.send) && (
          <button type="button" role="menuitem" className="ws-inv-menu-item is-danger" onClick={runAndClose(agentSend.startTerminate)}>
            <Power className="icon-xs" aria-hidden />
            {`${t.herdr.terminate}…`}
          </button>
        )}
        {!investigation.stopped && investigation.agents?.some((agent) => agent.send) && (
          <button type="button" role="menuitem" className="ws-inv-menu-item" onClick={runAndClose(onStartAsk)}>
            <MessageCircleQuestion className="icon-xs" aria-hidden />
            {t.herdr.ask}
          </button>
        )}
        <button type="button" role="menuitem" className="ws-inv-menu-item" onClick={runAndClose(onStartRename)}>
          <Pencil className="icon-xs" aria-hidden />
          {t.rename.investigation}
        </button>
        {!archived && (
          <button
            type="button"
            role="menuitem"
            className="ws-inv-menu-item"
            aria-label={toggleLabel}
            onClick={runAndClose(() => onStatus(resolved ? 'active' : 'resolved'))}
          >
            {resolved ? <RotateCcw className="icon-xs" aria-hidden /> : <CircleCheck className="icon-xs" aria-hidden />}
            {toggleLabel}
          </button>
        )}
        {/* Nobody in charge: starting one is a step, not a detour through the picker. The server decides on open whether this page may. */}
        {linkableAgents && !archived && !investigation.assignee && (
          <button type="button" role="menuitem" className="ws-inv-menu-item" aria-haspopup="dialog" onClick={openPicker(true)}>
            <Plus className="icon-xs" aria-hidden />
            {`${t.herdr.launchAgent}…`}
          </button>
        )}
        {linkableAgents && !archived && (
          <button
            type="button"
            role="menuitem"
            className={`ws-inv-menu-item${assigneeName ? ' has-value' : ''}`}
            aria-haspopup="listbox"
            onClick={openPicker(false)}
          >
            <Bot className="icon-xs" aria-hidden />
            <span className="ws-inv-menu-text">
              {`${investigation.assignee ? t.herdr.switchAgent : t.herdr.linkAgent}…`}
              {assigneeName && <span className="ws-inv-menu-value is-prose">{t.herdr.currentAgent(assigneeName)}</span>}
            </span>
          </button>
        )}
        <hr className="ws-inv-menu-sep" />
        <CopyIdsMenuItems
          target={{ projectId: investigation.projectId, investigationId: investigation.id }}
          onDone={() => menuRef.current?.hidePopover()}
        />
        <hr className="ws-inv-menu-sep" />
        <button
          type="button"
          role="menuitem"
          className="ws-inv-menu-item"
          aria-label={archiveLabel}
          onClick={runAndClose(() => onStatus(archived ? 'active' : 'archived'))}
        >
          {archived ? <ArchiveRestore className="icon-xs" aria-hidden /> : <Archive className="icon-xs" aria-hidden />}
          {archiveLabel}
        </button>
      </div>
      {pickerAt && linkableAgents && (
        <AgentPicker
          at={pickerAt}
          agents={linkableAgents}
          assigned={investigation.assignee !== undefined}
          onAssign={onAssign}
          launchPath={archived ? undefined : workspacePaths.launchAgent(investigation.projectId, investigation.id)}
          onLaunched={(r) => showToast(t.herdr.launched(r.name, r.blocked))}
          startLaunching={pickerAt.launch}
          onClose={() => setPickerAt(null)}
        />
      )}
    </>
  );
}

/** One-line create form: Enter submits, Escape cancels. A multiline one keeps its text on Escape, so only the cancel button drops what was written. */
function InlineForm({
  label,
  placeholder,
  submitLabel,
  maxLength = 120,
  type = 'text',
  initialValue = '',
  invalid = false,
  multiline = false,
  onSubmit,
  onCancel,
}: {
  label: string;
  /** A text area for a few sentences: Enter adds a line, and Cmd/Ctrl+Enter submits. */
  multiline?: boolean;
  type?: 'text' | 'password';
  initialValue?: string;
  /** The last try was refused, as a wrong password is. */
  invalid?: boolean;
  placeholder: string;
  submitLabel?: string;
  maxLength?: number;
  onSubmit: (value: string) => Promise<boolean>;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const [value, setValue] = useState(initialValue);
  const [pending, setPending] = useState(false);

  const submit = async (e: Pick<FormEvent, 'preventDefault'>) => {
    e.preventDefault();
    // A password's spaces are part of it.
    const trimmed = type === 'password' ? value : value.trim();
    if (!trimmed || pending) return;
    setPending(true);
    const ok = await onSubmit(trimmed);
    setPending(false);
    if (ok) setValue('');
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (isImeKey(e)) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (!multiline || !value.trim()) onCancel();
    } else if (multiline && isSubmitChord(e)) {
      void submit(e);
    }
  };
  const fieldProps = {
    autoFocus: true,
    value,
    placeholder,
    'aria-label': label,
    'aria-invalid': invalid || undefined,
    spellCheck: multiline,
    disabled: pending,
    onKeyDown,
  };

  return (
    <form className={`ws-create${multiline ? ' is-multiline' : ''}`} onSubmit={(e) => void submit(e)}>
      {multiline ? (
        <textarea {...fieldProps} maxLength={4000} onChange={(e) => setValue(e.target.value)} />
      ) : (
        <input
          {...fieldProps}
          type={type}
          maxLength={maxLength}
          autoComplete={type === 'password' ? 'current-password' : 'off'}
          onChange={(e) => setValue(e.target.value)}
        />
      )}
      {multiline && <span className="submit-hint">{t.submitHint}</span>}
      <button type="submit" className="btn btn-primary ws-create-submit" disabled={!value.trim() || pending}>
        {submitLabel ?? t.workspace.create}
      </button>
      <button type="button" className="ws-icon-btn" aria-label={t.workspace.cancel} title={t.workspace.cancel} onClick={onCancel}>
        <X className="icon-xs" />
      </button>
    </form>
  );
}
