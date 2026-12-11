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
  Check,
  ChevronRight,
  Ellipsis,
  FolderPlus,
  ListFilter,
  Pencil,
  Plus,
  RefreshCw,
  Play,
  Search,
  X,
} from 'lucide-react';
import { displayStatus, isArchived, type InvestigationSummary, type ProjectSummary } from '../domain/workspace.ts';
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
  rowMoveStep,
  projectDagUpdatedAt,
  sortProjects,
  type RowPlace,
  type WorkspaceSortOrder,
} from '../layout/workspaceSort.ts';
import { HerdrAgentCounts, isStalled } from './HerdrAgentBadge.tsx';
import { waitingOn, type WaitKind } from '../domain/waiting.ts';
import { IconButton } from './IconButton.tsx';
import { AwaitingCount, WaitPill, useMinuteClock } from './WaitPill.tsx';
import { InlineRenameForm } from './InlineRenameForm.tsx';
import { PanelResizeHandle } from './PanelResizeHandle.tsx';
import type { WorkspacesResult } from '../sse/useWorkspaces.ts';
import { InvestigationSelectionProvider, SelectionBar, WithoutInvestigationSelection } from './InvestigationSelection.tsx';
import { Inbox, useInvestigationHandlers } from './Inbox.tsx';
import { QuickTaskInput } from './QuickTaskInput.tsx';
import { InlineForm } from './InlineForm.tsx';
import { LaunchSettings, LaunchSummary, launchOutcome, launchWithDefaults, recordLaunch, startedOutcome, useLaunchDefaults, type LaunchSettingsValue } from './AgentPicker.tsx';
import { showToast } from './CopyIdsMenu.tsx';
import { UI_USE_API_PATH, workspacePaths, type UiUseRequest } from '../sse/protocol.ts';
import { postJson, recordUiUse } from '../sse/http.ts';
import { isImeKey } from './keys.ts';
import { closeMenuThen, InvestigationRow, type InvestigationHandlers } from './InvestigationRow.tsx';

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

/** Narrows the list to the picked statuses; the button takes the accent colour while it does. */
function StatusFilterMenu({ statuses, onChange }: { statuses: ReadonlySet<StatusFilter>; onChange: (next: ReadonlySet<StatusFilter>) => void }) {
  const { t } = useI18n();
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const [menuOpen, setMenuOpen] = useState(false);
  const name = (s: StatusFilter) => (s === 'waiting' ? t.awaitingHuman.badge : t.workspace.status[s]);
  const label = t.workspace.statusFilter(STATUS_FILTERS.filter((s) => statuses.has(s)).map(name).join(', '));
  const toggle = (s: StatusFilter) => {
    const next = new Set(statuses);
    if (!next.delete(s)) next.add(s);
    onChange(next);
  };
  return (
    <>
      <IconButton
        className={`ws-icon-btn ws-status-filter${statuses.size > 0 ? ' is-active' : ''}`}
        label={label}
        aria-haspopup="menu"
        aria-controls={menuId}
        aria-expanded={menuOpen}
        onClick={(e) => {
          if (menuOpen) return menuRef.current?.hidePopover();
          const r = e.currentTarget.getBoundingClientRect();
          if (menuRef.current) openMenuAt(menuRef.current, r.left, r.bottom + 2);
        }}
      >
        <ListFilter className="icon-xs" aria-hidden />
        {statuses.size > 0 && <span className="ws-status-filter-count" aria-hidden>{statuses.size}</span>}
      </IconButton>
      <div
        ref={menuRef}
        id={menuId}
        className="ws-inv-menu"
        role="menu"
        aria-label={label}
        popover="auto"
        onToggle={(e) => setMenuOpen(e.newState === 'open')}
      >
        {STATUS_FILTERS.map((s) => (
          <button key={s} type="button" role="menuitemcheckbox" aria-checked={statuses.has(s)} className="ws-inv-menu-item" onClick={() => toggle(s)}>
            {statuses.has(s) ? <Check className="icon-xs" aria-hidden /> : <span className="ws-menu-check-space" aria-hidden />}
            {name(s)}
          </button>
        ))}
        {statuses.size > 0 && (
          <>
            <div className="ws-menu-separator" role="separator" />
            <button type="button" role="menuitem" className="ws-inv-menu-item" onClick={closeMenuThen(menuRef, () => onChange(new Set()))}>
              <X className="icon-xs" aria-hidden />
              {t.workspace.statusFilterAll}
            </button>
          </>
        )}
      </div>
    </>
  );
}

/** The header's way in: pick a project and its row opens the form, even when the list is flat. */
function NewInvestigationMenu({
  projects,
  currentProjectId,
  disabled,
  onPick,
  onNewProject,
}: {
  projects: readonly ProjectSummary[];
  currentProjectId: string | null;
  disabled: boolean;
  onPick: (projectId: string) => void;
  onNewProject: () => void;
}) {
  const { t } = useI18n();
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const [menuOpen, setMenuOpen] = useState(false);
  // Archived projects take no new investigations, and the current one comes first.
  const live = projects.filter((p) => !p.archived);
  const ordered = [...live.filter((p) => p.id === currentProjectId), ...live.filter((p) => p.id !== currentProjectId)];
  return (
    <>
      <IconButton
        className="header-icon-btn ws-new-investigation"
        label={t.workspace.newInvestigation}
        aria-haspopup="menu"
        aria-controls={menuId}
        aria-expanded={menuOpen}
        disabled={disabled}
        onClick={(e) => {
          if (menuOpen) return menuRef.current?.hidePopover();
          const r = e.currentTarget.getBoundingClientRect();
          if (menuRef.current) openMenuAt(menuRef.current, r.left, r.bottom + 2);
        }}
      >
        <Plus />
      </IconButton>
      <div ref={menuRef} id={menuId} className="ws-inv-menu" role="menu" aria-label={t.workspace.newInvestigation} popover="auto" onToggle={(e) => setMenuOpen(e.newState === 'open')}>
        {ordered.map((p) => (
          <button key={p.id} type="button" role="menuitem" className="ws-inv-menu-item" onClick={closeMenuThen(menuRef, () => onPick(p.id))}>
            {p.name}
          </button>
        ))}
        {ordered.length > 0 && <div className="ws-menu-separator" role="separator" />}
        <button type="button" role="menuitem" className="ws-inv-menu-item" onClick={closeMenuThen(menuRef, onNewProject)}>
          <FolderPlus className="icon-xs" aria-hidden />
          {t.workspace.newProject}
        </button>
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
    const action = rowMoveStep(last.current, { rows, key, view }, visible);
    last.current = { rows, key, view };
    if (!open || !action) return;
    const body: UiUseRequest = { ...open, variant: 'row-moved', action };
    postJson(UI_USE_API_PATH, body).catch(() => {});
  }, [rows, key, view, visible]);
}

export const STATUS_FILTERS = ['waiting', 'active', 'done', 'resolved', 'archived'] as const;
export type StatusFilter = (typeof STATUS_FILTERS)[number];

/** Whether the investigation is in one of `statuses`; none picked means every one is. */
function matchesStatus(project: ProjectSummary, inv: InvestigationSummary, statuses: ReadonlySet<StatusFilter>): boolean {
  if (statuses.size === 0) return true;
  if (isArchived(project, inv)) return statuses.has('archived');
  return statuses.has(displayStatus(inv)) || (statuses.has('waiting') && (inv.awaitingHumanCount ?? 0) > 0);
}

/**
 * The projects narrowed to the investigations whose title or project name
 * contains `query`, already lowered, and whose status is in `statuses`; a
 * project whose name matches keeps every investigation of those statuses.
 * Titles only, not node content: ⌘K searches that.
 */
export function filterProjects(
  projects: readonly ProjectSummary[],
  query: string,
  lower: (text: string) => string,
  statuses: ReadonlySet<StatusFilter> = new Set(),
): readonly ProjectSummary[] {
  if (!query && statuses.size === 0) return projects;
  return projects.flatMap((p) => {
    const byName = !!query && lower(p.name).includes(query);
    if (byName && statuses.size === 0) return [p];
    const investigations = p.investigations.filter(
      (inv) => (!query || byName || lower(inv.title).includes(query) || matchesLabel(inv, query, lower)) && matchesStatus(p, inv, statuses),
    );
    return investigations.length > 0 ? [{ ...p, investigations }] : [];
  });
}

/** Whether one of the investigation's labels holds the query. */
export function matchesLabel(inv: Pick<InvestigationSummary, 'labels'>, query: string, lower: (text: string) => string): boolean {
  return query !== '' && (inv.labels ?? []).some((l) => lower(l).includes(query));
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
  const { pinnedKeys, handlersFor: rowHandlersFor } = useInvestigationHandlers(workspaces, () => afterNavigate());
  const [filter, setFilter] = useState('');
  // The label a chip put in the filter; once the text is edited the filter no longer counts as a label search.
  const [pickedLabel, setPickedLabel] = useState<string | null>(null);
  const query = filter.trim().toLocaleLowerCase(locale);
  // Not saved: a filter left on from an earlier visit would hide investigations without saying so.
  const [statuses, setStatuses] = useState<ReadonlySet<StatusFilter>>(() => new Set());
  const changeStatuses = (next: ReadonlySet<StatusFilter>) => {
    if (statuses.size === 0 && next.size > 0) recordUiUse(project && investigation ? { projectId: project.id, investigationId: investigation.id } : null, 'status-filter', 'open');
    setStatuses(next);
  };
  // Either filter narrowing the list: rows open out and the pins step aside as for typing.
  const narrowing = query !== '' || statuses.size > 0;
  const shownProjects = useMemo(
    () => filterProjects(rawProjects, query, (s) => content(s).toLocaleLowerCase(locale), statuses),
    [rawProjects, query, content, locale, statuses],
  );
  const handlersFor = (p: ProjectSummary, inv: InvestigationSummary): InvestigationHandlers => {
    const handlers = rowHandlersFor(p, inv);
    const onPickLabel = (label: string) => {
      if (filter === label) return;
      const scope = project && investigation ? { projectId: project.id, investigationId: investigation.id } : null;
      recordUiUse(scope, 'label-filter', 'open');
      // It starts a filter as typing would, so the filter's own use stays counted against it.
      if (!query) recordUiUse(scope, 'sidebar-filter', 'open');
      setFilter(label);
      setPickedLabel(label);
    };
    if (!narrowing) return { ...handlers, onPickLabel };
    return {
      ...handlers,
      onPickLabel,
      onSelect: () => {
        const scope = { projectId: p.id, investigationId: inv.id };
        if (query) recordUiUse(scope, 'sidebar-filter', 'use');
        if (query && filter === pickedLabel) recordUiUse(scope, 'label-filter', 'use');
        if (statuses.size > 0) recordUiUse(scope, 'status-filter', 'use');
        handlers.onSelect();
      },
    };
  };
  const projects = useMemo(() => sortProjects(shownProjects, sortOrder, locale), [shownProjects, sortOrder, locale]);
  const flatInvestigations = useMemo(
    () => (groupByProject ? [] : flattenInvestigations(shownProjects, sortOrder, locale)),
    [groupByProject, shownProjects, sortOrder, locale],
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
    `${sortOrder}:${groupByProject}:${locale}:${query}:${[...statuses].join(',')}`,
    open,
  );
  const renderProject = (p: ProjectSummary) => (
    <ProjectNode
      key={p.id}
      project={p}
      expanded={narrowing || !collapsed.has(p.id)}
      filtering={narrowing}
      isCurrentProject={p.id === project?.id}
      currentInvestigationId={p.id === project?.id ? (investigation?.id ?? null) : null}
      adding={addingTo === p.id}
      canLaunch={snapshot?.linkableAgents !== undefined}
      actions={actions}
      handlersFor={handlersFor}
      // Filtering shows every match open; a click then would only change how the list looks once it ends.
      onToggle={() => {
        if (!narrowing) toggleProject(p.id);
      }}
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
    <InvestigationRow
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

  // A new project or investigation may match no picked status, so the form would open out of sight.
  useEffect(() => {
    if (addingTo) setStatuses(new Set());
  }, [addingTo]);

  const startInvestigation = (projectId: string) => {
    requestRef.current = null;
    expandProject(projectId);
    setAddingTo((prev) => (prev === projectId ? null : projectId));
  };

  // The form lives in the project's row, so a flat list switches to projects to show it.
  const openRequest = (request: NewInvestigationRequest) => {
    requestRef.current = request;
    // The header lists every project, so a filter could be hiding the row that holds the form.
    setFilter('');
    setPickedLabel(null);
    setStatuses(new Set());
    if (!groupByProject) {
      setGroupByProject(true);
      saveWorkspaceGroupByProject(true);
    }
    expandProject(request.projectId);
    setAddingTo(request.projectId);
    setRequestCount((n) => n + 1);
  };

  useEffect(() => {
    if (newInvestigationRequest) openRequest(newInvestigationRequest);
    // Only a new request opens the form; switching the grouping later must not reopen it.
  }, [newInvestigationRequest]);

  const startFromHeader = (projectId: string) => {
    const scope = project && investigation ? { projectId: project.id, investigationId: investigation.id } : null;
    recordUiUse(scope, 'header-new-investigation', 'open');
    openRequest({ projectId, onCreated: () => recordUiUse(scope, 'header-new-investigation', 'use') });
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
        <InvestigationSelectionProvider treeRef={treeRef}>
        <div className="ws-sidebar-header">
          <h2 className="ws-sidebar-title">{groupByProject ? t.workspace.projects : t.workspace.investigations}</h2>
          <NewInvestigationMenu
            projects={rawProjects}
            currentProjectId={project?.id ?? null}
            disabled={!snapshot}
            onPick={startFromHeader}
            onNewProject={() => setCreatingProject(true)}
          />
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

        {snapshot && (
          <div className="ws-filter-row">
            <label className="ws-filter">
              <Search className="icon-xs" aria-hidden />
              <input
                type="search"
                value={filter}
                placeholder={t.workspace.filterInvestigations}
                aria-label={t.workspace.filterInvestigations}
                onChange={(e) => {
                  const next = e.currentTarget.value;
                  // One record per narrowing, not per key.
                  if (!query && next.trim()) recordUiUse(project && investigation ? { projectId: project.id, investigationId: investigation.id } : null, 'sidebar-filter', 'open');
                  setFilter(next);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape' && filter && !isImeKey(e)) {
                    e.stopPropagation();
                    setFilter('');
                  }
                }}
              />
              {filter && (
                <button
                  type="button"
                  className="search-clear"
                  aria-label={t.filter.clearSearch}
                  onClick={(e) => {
                    setFilter('');
                    (e.currentTarget.previousElementSibling as HTMLInputElement | null)?.focus();
                  }}
                >
                  <X className="icon-xs" />
                </button>
              )}
            </label>
            <StatusFilterMenu statuses={statuses} onChange={changeStatuses} />
          </div>
        )}

        <div className="ws-tree" ref={treeRef}>
          {/* The pins are a shortcut past the filter; while it narrows they would repeat the tree's rows. */}
          {snapshot && !narrowing && (
            <WithoutInvestigationSelection>
              <Inbox
                projects={shownProjects}
                pinnedKeys={pinnedKeys}
                waiting={false}
                currentProjectId={project?.id ?? null}
                currentInvestigationId={investigation?.id ?? null}
                handlersFor={handlersFor}
              />
            </WithoutInvestigationSelection>
          )}
          {!snapshot ? (
            <p className="ws-empty">{state === 'error' ? t.workspace.unavailable : t.workspace.loading}</p>
          ) : narrowing && shownProjects.length === 0 ? (
            <p className="ws-empty">{t.workspace.noFilterMatch}</p>
          ) : groupByProject ? (
            <>
              <ul className="ws-tree-projects">{liveProjects.map(renderProject)}</ul>
              <ArchivedSection
                count={archivedProjects.length}
                updated={0}
                open={narrowing || archivedProjects.some((p) => p.id === project?.id)}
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
                open={narrowing || flatArchived.some(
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
  /** Opens the archived investigations too, so a match among them shows. */
  filtering: boolean;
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
  filtering,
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
    <InvestigationRow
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
          <IconButton
            className="ws-icon-btn ws-tree-rename"
            label={t.rename.project}
            onClick={() => setRenaming(true)}
          >
            <Pencil className="icon-xs" />
          </IconButton>
          {/* Adding would quietly restore the project; restoring is the menu's job. */}
          {!project.archived && (
            <IconButton
              className={`ws-icon-btn ws-tree-add ${adding ? 'is-active' : ''}`}
              label={t.workspace.newInvestigationIn(project.name)}
              aria-pressed={adding}
              onClick={onStartAdding}
            >
              <Plus />
            </IconButton>
          )}
          <IconButton
            className="ws-icon-btn ws-tree-project-more"
            label={t.workspace.moreActions(project.name)}
            aria-haspopup="menu"
            aria-controls={menuId}
            aria-busy={archiving}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              if (menuRef.current) openMenuAt(menuRef.current, r.left, r.bottom + 2);
            }}
          >
            <Ellipsis className="icon-xs" />
          </IconButton>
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
                open={filtering || archived.some((inv) => inv.id === currentInvestigationId)}>
                {archived.map(renderInvestigation)}
              </ArchivedSection>
            </>
          )}
        </div>
      )}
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
