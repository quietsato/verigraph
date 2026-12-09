import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  Archive,
  ArchiveRestore,
  BellRing,
  Check,
  ChevronRight,
  Ellipsis,
  Hourglass,
  Pencil,
  Plus,
  RefreshCw,
  Hand,
  Play,
} from 'lucide-react';
import { type AgentUsage, displayStatus, isArchived, type InvestigationSummary, type ProjectSummary } from '../domain/workspace.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { openMenuAt } from './CopyIdsMenu.tsx';
import { formatRelativeTime } from '../i18n/relativeTime.ts';
import {
  loadWorkspaceGroupByProject,
  loadWorkspaceSort,
  saveWorkspaceGroupByProject,
  saveWorkspaceSort,
} from '../layout/panelPrefs.ts';
import {
  WORKSPACE_SORT_ORDERS,
  flattenInvestigations,
  movedOnItsOwn,
  projectDagUpdatedAt,
  sortProjects,
  type RowPlace,
  type WorkspaceSortOrder,
} from '../layout/workspaceSort.ts';
import { HerdrAgentBadge, HerdrAgentCounts, StopStateIcon, isStalled, primaryAgent } from './HerdrAgentBadge.tsx';
import { waitingOn, type WaitKind } from '../domain/waiting.ts';
import { IconButton } from './IconButton.tsx';
import { AwaitingCount, WaitPill, useMinuteClock } from './WaitPill.tsx';
import { InlineRenameForm } from './InlineRenameForm.tsx';
import { PanelResizeHandle } from './PanelResizeHandle.tsx';
import type { WorkspacesResult } from '../sse/useWorkspaces.ts';
import { InvestigationSelectionProvider, SelectionBar, selectionKey, useInvestigationSelection, WithoutInvestigationSelection } from './InvestigationSelection.tsx';
import { InvestigationStatusIcon } from './InvestigationStatusIcon.tsx';
import { Inbox, useInvestigationHandlers } from './Inbox.tsx';
import { QuickTaskInput } from './QuickTaskInput.tsx';
import { InlineForm } from './InlineForm.tsx';
import { LaunchSettings, LaunchSummary, launchOutcome, launchWithDefaults, recordLaunch, startedOutcome, useLaunchDefaults, type LaunchSettingsValue } from './AgentPicker.tsx';
import { showToast } from './CopyIdsMenu.tsx';
import { UI_USE_API_PATH, workspacePaths, type UiUseRequest } from '../sse/protocol.ts';
import { postJson } from '../sse/http.ts';
import { closeMenuThen, isPokeable, useInvestigationRow, type InvestigationHandlers } from './InvestigationRow.tsx';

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
  const runAndClose = (action: () => void) => closeMenuThen(menuRef, action);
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
  /** Opens the new investigation form of a project from outside the list; a new object opens it again. */
  newInvestigationRequest?: NewInvestigationRequest | null;
}

export interface NewInvestigationRequest {
  projectId: string;
  /** Runs when this form creates the investigation. */
  onCreated: () => void;
}

/** Counts each investigation opened, and each time its row then moves while the user changed neither the view nor a status. */
function useRowMoves(rows: readonly RowPlace[], open: { projectId: string; investigationId: string } | null, view: string, visible: boolean) {
  const last = useRef<{ rows: readonly RowPlace[]; key: string; view: string } | null>(null);
  const key = open ? `${open.projectId}/${open.investigationId}` : '';
  useEffect(() => {
    const before = last.current;
    last.current = { rows, key, view };
    if (!open || !visible) return;
    const record = (action: UiUseRequest['action']) => {
      const body: UiUseRequest = { ...open, variant: 'row-moved', action };
      postJson(UI_USE_API_PATH, body).catch(() => {});
    };
    if (before?.key !== key) record('open');
    else if (before.view === view && movedOnItsOwn(before.rows, rows, key)) record('use');
  }, [rows, key, view, visible]);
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
  newInvestigationRequest,
}: WorkspaceSidebarProps) {
  const { t, content, locale } = useI18n();
  const { snapshot, state, project, investigation, actions, error } = workspaces;
  const rawProjects = snapshot?.projects ?? [];
  const [sortOrder, setSortOrder] = useState<WorkspaceSortOrder>(loadWorkspaceSort);
  const [groupByProject, setGroupByProject] = useState<boolean>(loadWorkspaceGroupByProject);
  const { pinnedKeys, handlersFor } = useInvestigationHandlers(workspaces, () => afterNavigate());
  const projects = useMemo(() => sortProjects(rawProjects, sortOrder, locale), [rawProjects, sortOrder, locale]);
  const flatInvestigations = useMemo(
    () => (groupByProject ? [] : flattenInvestigations(rawProjects, sortOrder, locale)),
    [groupByProject, rawProjects, sortOrder, locale],
  );
  const [flatLive, flatArchived] = splitArchived(flatInvestigations, (e) => isArchived(e.project, e.investigation));
  const [liveProjects, archivedProjects] = splitArchived(projects, (p) => p.archived === true);
  const rowPlaces = useMemo(() => {
    const place = (p: ProjectSummary, inv: InvestigationSummary): RowPlace => ({
      key: `${p.id}/${inv.id}`,
      status: isArchived(p, inv) ? 'archived' : inv.status,
      label: `${p.name}\n${inv.title}`,
    });
    return groupByProject
      ? [...liveProjects, ...archivedProjects].flatMap((p) => p.investigations.map((inv) => place(p, inv)))
      : [...flatLive, ...flatArchived].map((e) => place(e.project, e.investigation));
    // The split arrays are rebuilt each render; these are what they derive from.
  }, [groupByProject, projects, flatInvestigations]);
  useRowMoves(
    rowPlaces,
    project && investigation ? { projectId: project.id, investigationId: investigation.id } : null,
    `${sortOrder}:${groupByProject}:${locale}`,
    open,
  );
  const renderProject = (p: ProjectSummary) => (
    <ProjectNode
      key={p.id}
      project={p}
      expanded={!collapsed.has(p.id)}
      isCurrentProject={p.id === project?.id}
      currentInvestigationId={p.id === project?.id ? (investigation?.id ?? null) : null}
      adding={addingTo === p.id}
      canLaunch={snapshot?.linkableAgents !== undefined}
      actions={actions}
      handlersFor={handlersFor}
      onToggle={() => toggleProject(p.id)}
      onStartAdding={() => startInvestigation(p.id)}
      onStopAdding={() => {
        requestRef.current = null;
        setAddingTo(null);
      }}
      onCreated={() => {
        if (requestRef.current?.projectId === p.id) requestRef.current.onCreated();
      }}
      formKey={requestCount}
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

  const treeRef = useRef<HTMLDivElement>(null);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const [creatingProject, setCreatingProject] = useState(false);
  const [addingTo, setAddingTo] = useState<string | null>(null);
  // The request that opened the form on screen, if one did.
  const requestRef = useRef<NewInvestigationRequest | null>(null);
  // Remounts the form for each request, so one already open takes the focus again.
  const [requestCount, setRequestCount] = useState(0);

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

  const expandProject = (projectId: string) =>
    setCollapsed((prev) => {
      if (!prev.has(projectId)) return prev;
      const next = new Set(prev);
      next.delete(projectId);
      return next;
    });

  const startInvestigation = (projectId: string) => {
    requestRef.current = null;
    expandProject(projectId);
    setAddingTo((prev) => (prev === projectId ? null : projectId));
  };

  // The form lives in the project's row, so a flat list switches to projects to show it.
  useEffect(() => {
    if (!newInvestigationRequest) return;
    requestRef.current = newInvestigationRequest;
    if (!groupByProject) {
      setGroupByProject(true);
      saveWorkspaceGroupByProject(true);
    }
    expandProject(newInvestigationRequest.projectId);
    setAddingTo(newInvestigationRequest.projectId);
    setRequestCount((n) => n + 1);
    // Only a new request opens the form; switching the grouping later must not reopen it.
  }, [newInvestigationRequest]);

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
        <InvestigationSelectionProvider treeRef={treeRef}>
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

        <QuickTaskInput workspaces={workspaces} />

        <div className="ws-tree" ref={treeRef}>
          {snapshot && (
            <WithoutInvestigationSelection>
              <Inbox
                projects={rawProjects}
                pinnedKeys={pinnedKeys}
                currentProjectId={project?.id ?? null}
                currentInvestigationId={investigation?.id ?? null}
                handlersFor={handlersFor}
              />
            </WithoutInvestigationSelection>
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
        <SelectionBar actions={actions} />
        </InvestigationSelectionProvider>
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
  /** herdr can start agents, so the new investigation form starts one with it. */
  canLaunch: boolean;
  actions: WorkspacesResult['actions'];
  handlersFor: (project: ProjectSummary, investigation: InvestigationSummary) => InvestigationHandlers;
  onToggle: () => void;
  onStartAdding: () => void;
  onStopAdding: () => void;
  onCreated: () => void;
  formKey: number;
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
    if (isArchived(project, inv)) continue;
    const waiting = waitingOn(inv, now);
    if (!waiting || waiting.kind === 'human') continue;
    const current = oldest[waiting.kind];
    if (!current || waiting.since < current) oldest[waiting.kind] = waiting.since;
  }
  return oldest;
}

/** Sum of unanswered requests in the project's investigations, none of them while the project is archived. */
function projectAwaitingHumanCount(project: ProjectSummary): number {
  let count = 0;
  for (const inv of project.investigations) if (!isArchived(project, inv)) count += inv.awaitingHumanCount ?? 0;
  return count;
}

function ProjectNode({
  project,
  expanded,
  isCurrentProject,
  currentInvestigationId,
  adding,
  canLaunch,
  actions,
  handlersFor,
  onToggle,
  onStartAdding,
  onStopAdding,
  onCreated,
  formKey,
  onNavigate,
}: ProjectNodeProps) {
  const { t, content, locale } = useI18n();
  const [renaming, setRenaming] = useState(false);
  // The menu closes as Archive runs, so the project's ⋯ spins until the server answers.
  const [archiving, setArchiving] = useState(false);
  const listId = `ws-tree-project-${project.id}`;
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = `ws-project-menu-${project.id}`;
  const updatedRelative = formatRelativeTime(projectDagUpdatedAt(project), locale);
  const now = useMinuteClock();
  const oldestWaits = projectOldestWaits(project, now);
  const awaitingHumanCount = projectAwaitingHumanCount(project);
  const [live, archived] = splitArchived(project.investigations, (inv) => inv.status === 'archived');
  // Lives with the form, so each opening starts from the project's defaults.
  const [settings, setSettings] = useState<LaunchSettingsValue | null>(null);
  // What the launch options first showed, to tell a changed launch from one with the defaults.
  const defaults = useRef<LaunchSettingsValue | null>(null);
  // Read when the form opens, so a missing path shows before Start rather than failing after it.
  const launch = useLaunchDefaults(adding && canLaunch ? workspacePaths.launchDefaults(project.id) : null, (loaded) => {
    defaults.current = loaded;
    setSettings(loaded);
  });
  // Each opening starts from the project's defaults, however the form was closed.
  useEffect(() => {
    if (!adding) setSettings(null);
  }, [adding]);
  const needsSettings = !!launch.error || (!!settings && !settings.cwd.trim().startsWith('/'));
  const create = async (text: string, launch: boolean) => {
    const created = await actions.createInvestigation(project.id, text, t.agentRequest.objectiveFromTextAsk);
    if (!created) return false;
    onCreated();
    onStopAdding();
    onNavigate();
    const record = { projectId: project.id, investigationId: created.id, via: 'create' } as const;
    if (!launch) {
      // Only a choice of Create when Start was offered; a page that cannot start agents would only lower the rate.
      if (canLaunch) recordLaunch({ ...record, outcome: 'skipped' });
      return true;
    }
    const custom = !!settings && JSON.stringify(settings) !== JSON.stringify(defaults.current);
    // The investigation stays when this fails, so its menu can start the agent with the full form.
    launchWithDefaults(workspacePaths.launchAgent(project.id, created.id), locale, t, settings)
      .then((r) => {
        recordLaunch({ ...record, outcome: startedOutcome(r), custom });
        showToast(t.herdr.launched(r.name, r.blocked));
      })
      .catch((error: unknown) => {
        recordLaunch({ ...record, outcome: launchOutcome(error) });
        showToast(`${t.workspace.quickTask.launchFailed}: ${error instanceof Error ? error.message : String(error)}`, 'error');
      });
    return true;
  };
  const renderInvestigation = (inv: InvestigationSummary) => (
    <InvestigationNode
      key={inv.id}
      investigation={inv}
      title={content(inv.title)}
      current={inv.id === currentInvestigationId}
      {...handlersFor(project, inv)}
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
            <AwaitingCount count={awaitingHumanCount} />
            {oldestWaits.agent && (
              <WaitPill
                kind="agent"
                since={oldestWaits.agent}
                now={now}
                iconOnly
                unread={project.investigations.some((inv) => !isArchived(project, inv) && isStalled(inv))}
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
            aria-busy={archiving}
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
            onArchive={(archived) => {
              if (archiving) return;
              setArchiving(true);
              void actions.updateProject(project.id, { archived }).finally(() => setArchiving(false));
            }}
          />
        </div>
      )}

      {expanded && (
        <div id={listId} className="ws-tree-children">
          {adding && (
            <div className="ws-tree-create">
              <InlineForm
                key={formKey}
                label={t.workspace.newInvestigation}
                placeholder={t.workspace.investigationTitlePlaceholder}
                multiline
                onCancel={onStopAdding}
                {...(canLaunch
                  ? {
                      submitLabel: t.workspace.startWithAgent,
                      submitIcon: <Play className="icon-xs" aria-hidden />,
                      submitDisabled: !settings,
                      onSubmit: (text: string) => create(text, true),
                      secondary: { label: t.workspace.createOnly, onSubmit: (text: string) => create(text, false) },
                      details: {
                        label: t.workspace.agentSettings,
                        content: <LaunchSettings targets={launch.targets} error={launch.error} value={settings} onChange={setSettings} />,
                        summary: settings && <LaunchSummary value={settings} />,
                        open: needsSettings,
                      },
                    }
                  : { submitLabel: t.workspace.startInvestigation, onSubmit: (text: string) => create(text, false) })}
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

function InvestigationNode({
  investigation,
  title,
  projectName,
  current,
  ...handlers
}: InvestigationHandlers & {
  investigation: InvestigationSummary;
  title: string;
  projectName?: string;
  current: boolean;
}) {
  const { t, locale } = useI18n();
  const row = useInvestigationRow(investigation, title, handlers);
  const selection = useInvestigationSelection();
  const key = selectionKey(investigation.projectId, investigation.id);
  const selected = selection?.keys.has(key) ?? false;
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

  if (row.form) return <li className={`ws-tree-inv is-renaming ${current ? 'is-current' : ''}`}>{row.form}</li>;

  return (
    <li className={`ws-tree-inv ${current ? 'is-current' : ''}${selected ? ' is-selected' : ''}`} data-inv-key={selection ? key : undefined} onContextMenu={row.onContextMenu}>
      <button
        type="button"
        className="ws-tree-inv-btn"
        aria-current={current ? 'true' : undefined}
        aria-pressed={selection && selection.keys.size > 0 ? selected : undefined}
        title={tooltip}
        onKeyDown={(e) => selection?.handleKey(key, e)}
        onClick={(e) => {
          if (selection?.handleClick(key, e)) return;
          selection?.clear();
          handlers.onSelect();
        }}
        onDoubleClick={row.startRename}
      >
        <InvestigationStatusIcon status={status} />
        <span className="ws-tree-inv-body">
          {projectName && <span className="ws-inv-project">{projectName}</span>}
          <span className="ws-tree-inv-title">{title}</span>
          {(agent || investigation.stopped) && (
            // The badge moves here from the row's end, so the title gets the full width.
            // Stopped replaces the agent's own status, which no longer says whether anything will run.
            <span className="ws-inv-agent">
              {investigation.stopped ? (
                <>
                  <StopStateIcon terminated={investigation.stopped.terminated !== undefined} />
                  <span aria-hidden>{investigation.stopped.terminated ? t.herdr.terminatedPill : t.herdr.stoppedPill}</span>
                </>
              ) : (
                agent && (
                  <>
                    <HerdrAgentBadge investigation={investigation} />
                    <span aria-hidden>{t.herdr.status[agent.status]}</span>
                  </>
                )
              )}
              {agent?.name && <span className="ws-inv-agent-name">{agent.name}</span>}
              {/* The model stays whole; a long agent name gives way first. */}
              {agent?.usage?.model && (
                <span className="ws-inv-agent-model" title={agent.usage.model}>
                  · {modelLabel(agent.usage.model)}
                </span>
              )}
            </span>
          )}
          {agent?.usage && <AgentUsageText usage={agent.usage} />}
        </span>
        <span className="visually-hidden">{statusLabel}</span>
        {updatedWhileArchived && (
          <span className="ws-archived-updated" aria-label={updatedWhileArchived}>
            <RefreshCw className="icon-xs" strokeWidth={2.5} aria-hidden />
          </span>
        )}
        {investigation.stewardOptOut && (
          <span className="ws-steward-optout" title={t.herdr.stewardOptedOut}>
            <Hand className="icon-xs" strokeWidth={2.5} aria-hidden />
            <span className="visually-hidden">{t.herdr.stewardOptedOutShort}</span>
          </span>
        )}
        <AwaitingCount count={awaiting} />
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
              handlers.onOpenWaitTarget(investigation.waitingOn![0]!);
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
        <button type="button" className="ws-icon-btn ws-tree-inv-more" aria-label={t.herdr.poke} title={t.herdr.poke} disabled={row.sending === 'poke'} aria-busy={row.sending === 'poke'} onClick={row.poke}>
          <BellRing className="icon-xs" aria-hidden />
        </button>
      )}
      {row.moreButton('ws-icon-btn ws-tree-inv-more')}
      {row.menu}
    </li>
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
  const runAndClose = (action: () => void) => closeMenuThen(menuRef, action);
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

/** `claude-opus-5-5` as "Opus 5.5", the way Claude Code names it; an id of another shape as it is. */
export function modelLabel(id: string): string {
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(id);
  const [, family, major, minor] = m ?? [];
  if (!family) return id;
  return `${family.charAt(0).toUpperCase()}${family.slice(1)} ${major}${minor ? `.${minor}` : ''}`;
}

/** The agent's context and tokens, on a line under its status: "ctx 41% · 計 1.23M tok"; the tooltip spells out the context. */
function AgentUsageText({ usage }: { usage: AgentUsage }) {
  const { t, locale } = useI18n();
  const percent = usage.contextPercent !== undefined ? Math.round(usage.contextPercent) : undefined;
  // k and M in every locale: developers read token counts that way.
  const tokens = usage.tokens !== undefined ? t.herdr.tokens(new Intl.NumberFormat('en', { notation: 'compact', maximumSignificantDigits: 3 }).format(usage.tokens)) : undefined;
  const title = t.herdr.usageTitle(percent !== undefined ? `${percent}%` : '-', usage.tokens !== undefined ? new Intl.NumberFormat(locale).format(usage.tokens) : '-', usage.model ?? '-');
  return (
    <span className="ws-inv-agent-usage" title={title}>
      {/* Only the context turns amber: the total does not run out, and the row's other amber means a wait. */}
      {percent !== undefined && <span className={percent >= 80 ? 'is-warn' : undefined}>{t.herdr.context(percent)}</span>}
      {percent !== undefined && tokens && ' · '}
      {/* A narrow row moves the total to its own line rather than cutting it. */}
      {tokens && <span>{tokens}</span>}
    </span>
  );
}
