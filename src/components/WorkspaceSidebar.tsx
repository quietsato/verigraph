import { useEffect, useMemo, useState, type CSSProperties, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import {
  Archive,
  ArchiveRestore,
  MessageSquareReply,
  ArrowUpDown,
  ChevronRight,
  CircleCheck,
  FolderTree,
  Hourglass,
  PanelLeftClose,
  Pencil,
  Pin,
  PinOff,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { HYPOTHESIS_STATUSES } from '../domain/types.ts';
import type { InvestigationStatus, InvestigationSummary, ProjectSummary } from '../domain/workspace.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { formatElapsed, formatRelativeTime } from '../i18n/relativeTime.ts';
import {
  loadWorkspaceGroupByProject,
  loadWorkspaceSort,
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
import { InlineRenameForm } from './InlineRenameForm.tsx';
import { PanelResizeHandle } from './PanelResizeHandle.tsx';
import type { WorkspacesResult } from '../sse/useWorkspaces.ts';
import { InvestigationStatusIcon } from './InvestigationStatusIcon.tsx';

export const WORKSPACE_SIDEBAR_ID = 'workspace-sidebar';

/** Below this width even a pinned sidebar floats over the canvas, so picking an investigation closes it. */
const OVERLAY_QUERY = '(max-width: 820px)';

/** Moves focus to the shown investigation's row, once the sidebar is interactive again. */
export function focusCurrentInvestigation(): void {
  requestAnimationFrame(() => {
    const row = document.querySelector<HTMLElement>(`#${WORKSPACE_SIDEBAR_ID} .ws-tree-inv-btn[aria-current="true"]`);
    row?.scrollIntoView({ block: 'nearest' });
    row?.focus({ preventScroll: true });
  });
}

/** Docks the sidebar beside the canvas, or lets it float over the canvas again. */
export function SidebarPinToggle({ pinned, label, onToggle }: { pinned: boolean; label: string; onToggle: () => void }) {
  return (
    <button
      type="button"
      className={`ws-icon-btn ws-pin-toggle ${pinned ? 'is-active' : ''}`}
      aria-label={label}
      title={label}
      aria-pressed={pinned}
      onClick={onToggle}
    >
      {pinned ? <PinOff /> : <Pin />}
    </button>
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
}: WorkspaceSidebarProps) {
  const { t, content, locale } = useI18n();
  const { snapshot, state, project, investigation, actions, error } = workspaces;
  const rawProjects = snapshot?.projects ?? [];
  const [sortOrder, setSortOrder] = useState<WorkspaceSortOrder>(loadWorkspaceSort);
  const [groupByProject, setGroupByProject] = useState<boolean>(loadWorkspaceGroupByProject);
  const projects = useMemo(() => sortProjects(rawProjects, sortOrder, locale), [rawProjects, sortOrder, locale]);
  const flatInvestigations = useMemo(
    () => (groupByProject ? [] : flattenInvestigations(rawProjects, sortOrder, locale)),
    [groupByProject, rawProjects, sortOrder, locale],
  );
  const [flatLive, flatArchived] = splitArchived(flatInvestigations, (e) => e.investigation);
  const renderFlat = ({ project: p, investigation: inv }: (typeof flatInvestigations)[number]) => (
    <InvestigationNode
      key={`${p.id}/${inv.id}`}
      investigation={inv}
      title={content(inv.title)}
      projectName={p.name}
      current={p.id === project?.id && inv.id === investigation?.id}
      onSelect={() => {
        actions.select({ projectId: p.id, investigationId: inv.id });
        afterNavigate();
      }}
      onStatus={(status) => void actions.updateInvestigation(p.id, inv.id, { status })}
      onRename={(title) => actions.updateInvestigation(p.id, inv.id, { title })}
      onDelete={() => {
        if (window.confirm(t.workspace.confirmDeleteInvestigation(content(inv.title)))) {
          void actions.deleteInvestigation(p.id, inv.id);
        }
      }}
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
    if (!pinned || window.matchMedia?.(OVERLAY_QUERY).matches) onCollapse();
  };

  // Escape dismisses the overlay, unless an inline form or a dialog takes the key first.
  const formActive = creatingProject || addingTo !== null;
  useEffect(() => {
    if (!open || pinned || formActive) return;
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]')) return;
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
          <label className="ws-sort-select" title={t.workspace.sortLabel}>
            <ArrowUpDown className="icon-xs" aria-hidden />
            <span className="visually-hidden">{t.workspace.sortLabel}</span>
            <select value={sortOrder} onChange={(e) => handleSortChange(e.target.value as WorkspaceSortOrder)}>
              {WORKSPACE_SORT_ORDERS.map((order) => (
                <option key={order} value={order}>
                  {t.workspace.sortOrder[order]}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className={`ws-icon-btn ws-group-toggle ${groupByProject ? 'is-active' : ''}`}
            aria-label={t.workspace.groupByProject}
            title={t.workspace.groupByProject}
            aria-pressed={groupByProject}
            onClick={toggleGroupByProject}
          >
            <FolderTree />
          </button>
          <button
            type="button"
            className={`ws-icon-btn ${creatingProject ? 'is-active' : ''}`}
            aria-label={t.workspace.newProject}
            title={t.workspace.newProject}
            aria-pressed={creatingProject}
            disabled={!snapshot}
            onClick={() => setCreatingProject((v) => !v)}
          >
            <Plus />
          </button>
          {onTogglePin && (
            <SidebarPinToggle
              pinned={pinned}
              label={pinned ? t.layout.unpinLeftSidebar : t.layout.pinLeftSidebar}
              onToggle={onTogglePin}
            />
          )}
          <button
            type="button"
            className="ws-icon-btn"
            aria-label={t.layout.closeLeftSidebar}
            title={t.layout.closeLeftSidebar}
            aria-controls={WORKSPACE_SIDEBAR_ID}
            aria-expanded={open}
            onClick={onCollapse}
          >
            <PanelLeftClose strokeWidth={2} />
          </button>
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
          {!snapshot ? (
            <p className="ws-empty">{state === 'error' ? t.workspace.unavailable : t.workspace.loading}</p>
          ) : groupByProject ? (
            <ul className="ws-tree-projects">
              {projects.map((p) => (
                <ProjectNode
                  key={p.id}
                  project={p}
                  expanded={!collapsed.has(p.id)}
                  isCurrentProject={p.id === project?.id}
                  currentInvestigationId={p.id === project?.id ? (investigation?.id ?? null) : null}
                  deletable={projects.length > 1}
                  adding={addingTo === p.id}
                  actions={actions}
                  onToggle={() => toggleProject(p.id)}
                  onStartAdding={() => startInvestigation(p.id)}
                  onStopAdding={() => setAddingTo(null)}
                  onNavigate={afterNavigate}
                />
              ))}
            </ul>
          ) : flatInvestigations.length === 0 ? (
            <p className="ws-empty">{t.workspace.noInvestigations}</p>
          ) : (
            <>
              <ul className="ws-tree-investigations ws-tree-flat">{flatLive.map(renderFlat)}</ul>
              <ArchivedSection
                count={flatArchived.length}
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
  deletable: boolean;
  adding: boolean;
  actions: WorkspacesResult['actions'];
  onToggle: () => void;
  onStartAdding: () => void;
  onStopAdding: () => void;
  onNavigate: () => void;
}

/** Archived investigations leave the list for a collapsed section at its end. */
function splitArchived<T>(items: readonly T[], investigationOf: (item: T) => InvestigationSummary) {
  const live: T[] = [];
  const archived: T[] = [];
  for (const item of items) (investigationOf(item).status === 'archived' ? archived : live).push(item);
  return [live, archived] as const;
}

function ArchivedSection({
  count,
  open,
  flat = false,
  children,
}: {
  count: number;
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
        {t.workspace.archivedInvestigations(count)}
      </summary>
      <ul className={`ws-tree-investigations${flat ? ' ws-tree-flat' : ''}`}>{children}</ul>
    </details>
  );
}

/** Earliest `agentTurnSince` among the project's non-archived investigations: the longest the agent has left answers unpicked. */
function projectAgentTurnSince(project: ProjectSummary): string | undefined {
  let oldest: string | undefined;
  for (const inv of project.investigations) {
    if (inv.status === 'archived' || !inv.agentTurnSince) continue;
    if (!oldest || inv.agentTurnSince < oldest) oldest = inv.agentTurnSince;
  }
  return oldest;
}

/** "Agent's turn 12 min", re-rendered every minute so the time keeps growing while nobody picks the answers up. */
function AgentTurnPill({ since, compact = false }: { since: string; compact?: boolean }) {
  const { t, locale } = useI18n();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);
  const elapsed = formatElapsed(since, locale, now);
  const label = t.awaitingHuman.agentTurnFor(elapsed);
  return (
    <span className="ws-agent-turn-pill" title={`${label} · ${new Date(since).toLocaleString(locale)}`}>
      <MessageSquareReply className="icon-xs" strokeWidth={2.5} aria-hidden />
      {compact ? <span aria-label={label}>{elapsed}</span> : label}
    </span>
  );
}

function ProjectNode({
  project,
  expanded,
  isCurrentProject,
  currentInvestigationId,
  deletable,
  adding,
  actions,
  onToggle,
  onStartAdding,
  onStopAdding,
  onNavigate,
}: ProjectNodeProps) {
  const { t, content, locale } = useI18n();
  const [renaming, setRenaming] = useState(false);
  const listId = `ws-tree-project-${project.id}`;
  const updatedRelative = formatRelativeTime(projectDagUpdatedAt(project), locale);
  const agentTurnSince = projectAgentTurnSince(project);
  const [live, archived] = splitArchived(project.investigations, (inv) => inv);
  const renderInvestigation = (inv: InvestigationSummary) => (
    <InvestigationNode
      key={inv.id}
      investigation={inv}
      title={content(inv.title)}
      current={inv.id === currentInvestigationId}
      onSelect={() => {
        actions.select({ projectId: project.id, investigationId: inv.id });
        onNavigate();
      }}
      onStatus={(status) => void actions.updateInvestigation(project.id, inv.id, { status })}
      onRename={(title) => actions.updateInvestigation(project.id, inv.id, { title })}
      onDelete={() => {
        if (window.confirm(t.workspace.confirmDeleteInvestigation(content(inv.title)))) {
          void actions.deleteInvestigation(project.id, inv.id);
        }
      }}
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
        <div className="ws-tree-project-row">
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
            {agentTurnSince && <AgentTurnPill since={agentTurnSince} compact />}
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
          {deletable && (
            <button
              type="button"
              className="ws-icon-btn ws-tree-delete"
              aria-label={t.workspace.deleteProject(project.name)}
              title={t.workspace.deleteProject(project.name)}
              onClick={() => {
                if (window.confirm(t.workspace.confirmDeleteProject(project.name))) void actions.deleteProject(project.id);
              }}
            >
              <Trash2 className="icon-xs" />
            </button>
          )}
        </div>
      )}

      {expanded && (
        <div id={listId} className="ws-tree-children">
          {project.investigations.length === 0 && !adding ? (
            <p className="ws-empty ws-tree-empty">{t.workspace.noInvestigations}</p>
          ) : (
            <>
              <ul className="ws-tree-investigations">{live.map(renderInvestigation)}</ul>
              <ArchivedSection count={archived.length} open={archived.some((inv) => inv.id === currentInvestigationId)}>
                {archived.map(renderInvestigation)}
              </ArchivedSection>
            </>
          )}
          {adding && (
            <div className="ws-tree-create">
              <InlineForm
                label={t.workspace.newInvestigation}
                placeholder={t.workspace.investigationTitlePlaceholder}
                onCancel={onStopAdding}
                onSubmit={async (title) => {
                  const created = await actions.createInvestigation(project.id, title);
                  if (!created) return false;
                  onStopAdding();
                  onNavigate();
                  return true;
                }}
              />
            </div>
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
  onSelect,
  onStatus,
  onRename,
  onDelete,
}: {
  investigation: InvestigationSummary;
  title: string;
  projectName?: string;
  current: boolean;
  onSelect: () => void;
  onStatus: (status: InvestigationStatus) => void;
  onRename: (title: string) => Promise<void>;
  onDelete: () => void;
}) {
  const { t, locale } = useI18n();
  const [renaming, setRenaming] = useState(false);
  const sessions = investigation.activeSessions.length;
  const statusLabel = t.workspace.status[investigation.status];
  const archived = investigation.status === 'archived';
  const resolved = investigation.status === 'resolved';
  const toggleLabel = t.workspace.changeStatus(t.workspace.status[resolved ? 'active' : 'resolved']);
  const archiveLabel = archived ? t.workspace.unarchive : t.workspace.archive;
  const updatedRelative = formatRelativeTime(investigation.updatedAt, locale);
  const statuses = investigation.hypothesisStatuses;
  const totalHypotheses = statuses
    ? HYPOTHESIS_STATUSES.reduce((sum, s) => sum + (statuses[s] ?? 0), 0)
    : 0;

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

  return (
    <li className={`ws-tree-inv ${current ? 'is-current' : ''}`}>
      <div className="status-distribution ws-inv-topline" aria-label={t.inspector.distribution}>
        {statuses &&
          totalHypotheses > 0 &&
          HYPOTHESIS_STATUSES.map((s) =>
            (statuses[s] ?? 0) > 0 ? (
              <span
                key={s}
                className={`status-segment status-${s}`}
                style={{ flexGrow: (statuses[s] ?? 0) / totalHypotheses }}
                title={t.status[s]}
              />
            ) : null,
          )}
      </div>
      <button
        type="button"
        className="ws-tree-inv-btn"
        aria-current={current ? 'true' : undefined}
        title={`${projectName ? `${projectName} / ` : ''}${title} · ${statusLabel} · ${t.workspace.lastDagUpdate(updatedRelative)}`}
        onClick={onSelect}
        onDoubleClick={() => setRenaming(true)}
      >
        <InvestigationStatusIcon status={investigation.status} />
        <span className="ws-tree-inv-body">
          {projectName && <span className="ws-inv-project">{projectName}</span>}
          <span className="ws-tree-inv-title">{title}</span>
          <span className="ws-tree-inv-meta">
            <span className="visually-hidden">{statusLabel}</span>
            {investigation.isDemo && <span className="ws-tag">{t.workspace.demo}</span>}
            <span className="ws-count">{t.workspace.nodeCount(investigation.nodeCount)}</span>
            <span className="ws-updated">{updatedRelative}</span>
            {(investigation.awaitingHumanCount ?? 0) > 0 && (
              <span className="ws-awaiting-pill">{t.awaitingHuman.count(investigation.awaitingHumanCount!)}</span>
            )}
            {investigation.agentTurnSince && <AgentTurnPill since={investigation.agentTurnSince} />}
            {investigation.waitingOn && (
              <span className="ws-agent-turn-pill is-waiting" title={investigation.waitingOn.join('\n')}>
                <Hourglass className="icon-xs" strokeWidth={2.5} aria-hidden />
                {t.awaitingHuman.waitingOn(
                  investigation.waitingOn.map((ref) => ref.slice(ref.indexOf('/') + 1)).join(', '),
                )}
              </span>
            )}
            {sessions > 0 && <span className="ws-session-pill">{t.sessions.count(sessions)}</span>}
          </span>
        </span>
      </button>
      <div className="ws-tree-inv-actions">
        <button
          type="button"
          className="ws-icon-btn"
          aria-label={t.rename.investigation}
          title={t.rename.investigation}
          onClick={() => setRenaming(true)}
        >
          <Pencil className="icon-xs" />
        </button>
        {!archived && (
          <button
            type="button"
            className="ws-icon-btn"
            aria-label={toggleLabel}
            title={toggleLabel}
            onClick={() => onStatus(resolved ? 'active' : 'resolved')}
          >
            {resolved ? <RotateCcw className="icon-xs" /> : <CircleCheck className="icon-xs" />}
          </button>
        )}
        <button
          type="button"
          className="ws-icon-btn"
          aria-label={archiveLabel}
          title={archiveLabel}
          onClick={() => onStatus(archived ? 'active' : 'archived')}
        >
          {archived ? <ArchiveRestore className="icon-xs" /> : <Archive className="icon-xs" />}
        </button>
        <button
          type="button"
          className="ws-icon-btn ws-tree-delete-inv"
          aria-label={t.workspace.deleteInvestigation(title)}
          title={t.workspace.deleteInvestigation(title)}
          onClick={onDelete}
        >
          <Trash2 className="icon-xs" />
        </button>
      </div>
    </li>
  );
}

/** One-line create form: Enter submits, Escape cancels. */
function InlineForm({
  label,
  placeholder,
  onSubmit,
  onCancel,
}: {
  label: string;
  placeholder: string;
  onSubmit: (value: string) => Promise<boolean>;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const [value, setValue] = useState('');
  const [pending, setPending] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = value.trim();
    if (!trimmed || pending) return;
    setPending(true);
    const ok = await onSubmit(trimmed);
    setPending(false);
    if (ok) setValue('');
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // Escape during IME composition cancels the conversion, not the form. keyCode 229 covers Safari.
    if (e.key === 'Escape' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      e.stopPropagation();
      onCancel();
    }
  };

  return (
    <form className="ws-create" onSubmit={(e) => void submit(e)}>
      <input
        autoFocus
        type="text"
        value={value}
        placeholder={placeholder}
        aria-label={label}
        maxLength={120}
        spellCheck={false}
        autoComplete="off"
        disabled={pending}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={onKeyDown}
      />
      <button type="submit" className="btn btn-primary ws-create-submit" disabled={!value.trim() || pending}>
        {t.workspace.create}
      </button>
      <button type="button" className="ws-icon-btn" aria-label={t.workspace.cancel} title={t.workspace.cancel} onClick={onCancel}>
        <X className="icon-xs" />
      </button>
    </form>
  );
}
