import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { Locale } from '../i18n/locale.ts';
import { AlertCircle, Archive, ArchiveRestore, Bot, Check, ChevronRight, Clock, ListChecks, Pause, Pencil, Plus, ScrollText, Search, Settings, ShieldAlert, ShieldCheck, Sparkles, Trash2, X, type LucideIcon } from 'lucide-react';
import type { AuditFinding } from '../domain/audit.ts';
import { isActivePreset, type Preset, type PresetExtraction, type PresetInput, type PresetReview, type PresetReviewRun, type PresetSuggestion } from '../domain/presets.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { formatRelativeTime } from '../i18n/relativeTime.ts';
import type { PresetsState } from '../sse/usePresets.ts';
import { isImeKey, isSubmitChord } from './keys.ts';

export interface ProjectChoice {
  id: string;
  name: string;
}

/**
 * The one open add or edit form. It lives in the side panel, above the tab,
 * so switching tabs or collapsing the panel keeps what the user typed.
 */
export type PresetDraft =
  | { mode: 'add'; text: string; when: string; projects: string[] }
  | { mode: 'edit'; id: string; text: string; when: string; projects: string[] }
  /** Editing a suggestion before adopting it; `id` is the suggestion's. */
  | { mode: 'adopt'; id: string; text: string; when: string; projects: string[] };

/** What the presets tab needs from the app. */
export interface PresetsTabProps {
  state: PresetsState;
  projects: readonly ProjectChoice[];
  currentProjectId: string | undefined;
}

type GroupKey = 'current' | 'other' | 'archived';

const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x) => b.includes(x));

/** True when the draft differs from what it started from. */
export function isDraftDirty(
  draft: PresetDraft | null,
  presets: readonly Preset[] | null,
  suggestions: readonly PresetSuggestion[] = [],
): boolean {
  if (!draft) return false;
  const base =
    draft.mode === 'edit'
      ? presets?.find((p) => p.id === draft.id)
      : draft.mode === 'adopt'
        ? suggestions.find((s) => s.id === draft.id)
        : undefined;
  return draft.text !== (base?.text ?? '') || draft.when !== (base?.when ?? '') || !sameSet(draft.projects, base?.projects ?? []);
}

const appliesTo = (preset: Preset, projectId: string | undefined) =>
  projectId === undefined || preset.projects.length === 0 || preset.projects.includes(projectId);

/** The tab's count: enabled presets that reach agents in the open project (every enabled one when none is open). */
export function activePresetCount(presets: readonly Preset[] | null, projectId: string | undefined): number {
  return (presets ?? []).filter((p) => isActivePreset(p) && appliesTo(p, projectId)).length;
}

/** Claude Code's cap on what a SessionStart hook may add to the context, which the presets share. */
export const HOOK_CONTEXT_LIMIT = 10_000;

/** Characters of text and `when` in the presets that reach agents in the project. */
export function deliveredChars(presets: readonly Preset[], projectId: string | undefined): number {
  return presets.filter((p) => isActivePreset(p) && appliesTo(p, projectId)).reduce((sum, p) => sum + p.text.length + p.when.length, 0);
}

/**
 * The side panel's presets tab: the user's standing instructions to agents,
 * saved on the server. Like the left sidebar, each preset is one line that
 * opens in place; presets that reach the open project come first.
 */
export function PresetsPanel({
  state,
  projects,
  currentProjectId,
  draft,
  onDraftChange,
}: PresetsTabProps & { draft: PresetDraft | null; onDraftChange: (draft: PresetDraft | null) => void }) {
  const { t, locale } = useI18n();
  const p = t.presets;
  const [confirmingDelete, setConfirmingDelete] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  // Archived presets stay out of the way until asked for.
  const [collapsed, setCollapsed] = useState<ReadonlySet<GroupKey>>(new Set(['archived']));
  const [banner, setBanner] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<string | null>(null);
  /** Per project: the last review run in this tab, so its result stays in view. */
  const [reviewRuns, setReviewRuns] = useState<Record<string, PresetReviewRun>>({});

  useEffect(() => {
    if (!highlight) return;
    const timer = setTimeout(() => setHighlight(null), 1500);
    return () => clearTimeout(timer);
  }, [highlight]);

  const { presets: all, suggestions } = state;
  if (all === null) {
    return state.loadFailed ? (
      <div className="presets-status" role="alert">
        <AlertCircle className="icon-sm" />
        <span>{p.loadFailed}</span>
        <button type="button" className="btn" onClick={state.reload}>
          {p.retry}
        </button>
      </div>
    ) : (
      <p className="presets-status">{p.loading}</p>
    );
  }

  const presets = all.filter((preset) => !preset.archivedAt);
  const archived = all.filter((preset) => preset.archivedAt);
  const projectName = (id: string) => projects.find((project) => project.id === id)?.name ?? id;
  const currentProject = projects.find((project) => project.id === currentProjectId);
  const matching = presets.filter((preset) => appliesTo(preset, currentProject?.id));
  const other = presets.filter((preset) => !appliesTo(preset, currentProject?.id));
  const split = currentProject !== undefined && other.length > 0;
  const dirty = isDraftDirty(draft, all, suggestions);
  const closeForm = () => onDraftChange(null);
  const startAdd = () => onDraftChange({ mode: 'add', text: '', when: '', projects: [] });

  const formFor = (target: PresetDraft) => (
    <PresetForm
      draft={target}
      dirty={dirty}
      projects={projects}
      currentProjectId={currentProjectId}
      onChange={onDraftChange}
      onCancel={closeForm}
      onSubmit={async (input) => {
        if (target.mode === 'adopt') {
          const adopted = await state.adopt(target.id, input);
          if (!adopted) return false;
          closeForm();
          setHighlight(adopted.id);
          return true;
        }
        if (target.mode === 'edit') {
          if (!(await state.update(target.id, input))) return false;
          closeForm();
          setHighlight(target.id);
          return true;
        }
        const created = await state.create(input);
        if (!created) return false;
        closeForm();
        setHighlight(created.id);
        return true;
      }}
    />
  );

  const renderPreset = (preset: Preset, muted: boolean) =>
    draft?.mode === 'edit' && draft.id === preset.id ? (
      <li key={preset.id} className="preset-form-row">
        {formFor(draft)}
      </li>
    ) : (
      <PresetRow
        key={preset.id}
        preset={preset}
        projectName={projectName}
        currentProjectId={currentProjectId}
        muted={muted}
        expanded={expandedId === preset.id}
        highlighted={highlight === preset.id}
        editDisabled={draft !== null}
        confirming={confirmingDelete === preset.id && Boolean(preset.archivedAt)}
        onToggleExpand={() => setExpandedId(expandedId === preset.id ? null : preset.id)}
        onEdit={() => {
          setConfirmingDelete(null);
          onDraftChange({ mode: 'edit', id: preset.id, text: preset.text, when: preset.when, projects: [...preset.projects] });
        }}
        onArchive={async () => {
          const archiving = !preset.archivedAt;
          if (!(await state.update(preset.id, { archived: archiving }))) setBanner(p.archiveFailed);
          else if (!archiving) setHighlight(preset.id);
        }}
        onAskDelete={() => setConfirmingDelete(preset.id)}
        onCancelDelete={() => setConfirmingDelete(null)}
        onDelete={async () => {
          if (await state.remove(preset.id)) setConfirmingDelete(null);
          else setBanner(p.deleteFailed);
        }}
        onToggle={async () => {
          if (!(await state.setEnabled(preset.id, !preset.enabled))) setBanner(p.toggleFailed);
        }}
      />
    );

  const group = (key: GroupKey, label: string, items: Preset[], hint?: ReactNode) => {
    // A group holding the preset being edited stays open, so the form is never hidden.
    const editing = draft?.mode === 'edit' && items.some((preset) => preset.id === draft.id);
    const open = editing || !collapsed.has(key);
    const toggle = () =>
      setCollapsed((prev) => {
        const next = new Set(prev);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      });
    const listId = `presets-group-${key}`;
    return (
      <section className={`presets-group is-${key}`}>
        <button
          type="button"
          className="presets-group-btn"
          aria-expanded={open}
          aria-controls={listId}
          title={open ? p.collapseGroup(label) : p.expandGroup(label)}
          onClick={toggle}
        >
          <ChevronRight className={`presets-group-chevron icon-xs ${open ? 'is-open' : ''}`} aria-hidden />
          <span className="presets-group-name">{label}</span>
          <span className="presets-group-count">{items.length}</span>
        </button>
        {open && (
          <div id={listId} className="presets-group-children">
            {hint}
            <ol className="presets-list">{items.map((preset) => renderPreset(preset, key !== 'current'))}</ol>
          </div>
        )}
      </section>
    );
  };

  const suggestionSection = suggestions.length > 0 && (
    <section className="presets-suggestions" aria-label={p.suggestionsGroup}>
      <h4 className="presets-suggestions-title">
        <Sparkles className="icon-xs" aria-hidden />
        <span>{p.suggestionsGroup}</span>
        <span className="presets-group-count">{suggestions.length}</span>
      </h4>
      <p className="presets-hint">{p.suggestionsHint}</p>
      <ol className="presets-list">
        {suggestions.map((suggestion) =>
          draft?.mode === 'adopt' && draft.id === suggestion.id ? (
            <li key={suggestion.id} className="preset-form-row">
              {formFor(draft)}
            </li>
          ) : (
            <SuggestionRow
              key={suggestion.id}
              suggestion={suggestion}
              projectName={projectName}
              editDisabled={draft !== null}
              onAdopt={async () => {
                const adopted = await state.adopt(suggestion.id);
                if (adopted) setHighlight(adopted.id);
                else setBanner(p.adoptFailed);
              }}
              onEdit={() =>
                onDraftChange({ mode: 'adopt', id: suggestion.id, text: suggestion.text, when: suggestion.when, projects: [...suggestion.projects] })
              }
              onReject={async () => {
                if (!(await state.reject(suggestion.id))) setBanner(p.rejectFailed);
              }}
            />
          ),
        )}
      </ol>
    </section>
  );

  const reviews = state.reviews.filter((review) => review.projectId === currentProject?.id);
  const reviewSection = reviews.length > 0 && (
    <section className="presets-suggestions presets-reviews" aria-label={p.reviewsGroup}>
      <h4 className="presets-suggestions-title">
        <ListChecks className="icon-xs" aria-hidden />
        <span>{p.reviewsGroup}</span>
        <span className="presets-group-count">{reviews.length}</span>
      </h4>
      <p className="presets-hint">{p.reviewsHint}</p>
      <ol className="presets-list">
        {reviews.map((review) => (
          <ReviewRow
            key={review.id}
            review={review}
            onAdopt={async () => {
              if (await state.adoptReview(review.id)) setHighlight(review.kind === 'merge' ? null : review.presetIds[0]!);
              else setBanner(p.reviewAdoptFailed);
            }}
            onReject={async () => {
              if (!(await state.rejectReview(review.id))) setBanner(p.rejectFailed);
            }}
          />
        ))}
      </ol>
    </section>
  );

  const findings = state.findings.filter((finding) => finding.projectId === currentProject?.id);
  const findingSection = findings.length > 0 && (
    <section className="presets-suggestions presets-reviews" aria-label={p.findingsGroup}>
      <h4 className="presets-suggestions-title">
        <ShieldAlert className="icon-xs" aria-hidden />
        <span>{p.findingsGroup}</span>
        <span className="presets-group-count">{findings.length}</span>
      </h4>
      <p className="presets-hint">{p.findingsHint}</p>
      <ol className="presets-list">
        {findings.map((finding) => (
          <FindingRow
            key={finding.id}
            finding={finding}
            onDismiss={async () => {
              if (!(await state.dismissFinding(finding.id))) setBanner(p.findingDismissFailed);
            }}
          />
        ))}
      </ol>
    </section>
  );

  const enabledCount = presets.filter((preset) => preset.enabled).length;
  const chars = deliveredChars(presets, currentProject?.id);
  const empty = all.length === 0 && draft === null;
  return (
    <div
      className="presets"
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || isImeKey(e)) return;
        if (confirmingDelete) setConfirmingDelete(null);
        else if (expandedId) setExpandedId(null);
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {!empty && (
        <div className="presets-toolbar">
          <span className="presets-count">
            {split
              ? p.activeSummary(matching.filter((preset) => preset.enabled).length, presets.length)
              : p.countSummary(enabledCount, presets.length)}
            <span className={`presets-chars ${chars > HOOK_CONTEXT_LIMIT ? 'is-over' : ''}`} title={p.charsHint(HOOK_CONTEXT_LIMIT)}>
              {p.charsSummary(chars)}
            </span>
          </span>
          <button type="button" className="btn btn-primary presets-add" disabled={draft !== null} onClick={startAdd}>
            <Plus size={12} aria-hidden />
            {p.add}
          </button>
        </div>
      )}

      {banner && (
        <div className="presets-error" role="alert">
          <AlertCircle className="icon-sm" aria-hidden />
          <span>{banner}</span>
          <button type="button" className="presets-icon-btn" aria-label={p.dismissError} title={p.dismissError} onClick={() => setBanner(null)}>
            <X className="icon-sm" />
          </button>
        </div>
      )}

      <div className={`presets-tree ${split ? '' : 'is-flat'}`}>
        {draft?.mode === 'add' && <div className="presets-create">{formFor(draft)}</div>}
        {state.extractions && currentProject && (
          <ExtractBar
            last={state.extractions[currentProject.id]}
            onExtract={async () => {
              if (!(await state.extract(currentProject.id))) setBanner(p.extractFailed);
            }}
            prompt={state.extractPrompts[currentProject.id] ?? ''}
            onSavePrompt={async (text) => {
              const saved = await state.setExtractPrompt(currentProject.id, text);
              if (!saved) setBanner(p.extractPromptFailed);
              return saved;
            }}
          />
        )}
        {state.extractions && currentProject && (
          <RunBar
            {...runStatus(reviewRuns[currentProject.id], locale, p.reviewNever, p.reviewError, (when, run) => p.reviewSummary(when, run.reviewed, run.proposed))}
            hint={p.reviewHint}
            icon={ListChecks}
            label={p.reviewNow}
            busyLabel={p.reviewing}
            onRun={async () => {
              const run = await state.review(currentProject.id);
              if (run) setReviewRuns((runs) => ({ ...runs, [currentProject.id]: run }));
              else setBanner(p.reviewFailed);
            }}
          />
        )}
        {state.extractions && currentProject && (
          <RunBar
            {...runStatus(state.audits[currentProject.id], locale, p.auditNever, p.auditError, (when, run) => p.auditSummary(when, run.judged, run.found))}
            hint={p.auditHint}
            icon={ShieldCheck}
            label={p.auditNow}
            busyLabel={p.auditing}
            onRun={async () => {
              if (!(await state.audit(currentProject.id))) setBanner(p.auditFailed);
            }}
          />
        )}
        {findingSection}
        {reviewSection}
        {suggestionSection}
        {empty ? (
          <div className="presets-empty">
            <ScrollText className="presets-empty-icon" aria-hidden />
            <p className="presets-empty-title">{p.emptyTitle}</p>
            <p className="presets-empty-text">{p.emptyDescription}</p>
            <button type="button" className="btn btn-primary presets-add" onClick={startAdd}>
              <Plus size={12} aria-hidden />
              {p.emptyCta}
            </button>
          </div>
        ) : split ? (
          <>
            {group(
              'current',
              p.thisProject(currentProject.name),
              matching,
              matching.length === 0 && <p className="presets-hint">{p.noneForProject}</p>,
            )}
            {group('other', p.otherProjects, other)}
          </>
        ) : (
          <>
            {presets.length === 0 && <p className="presets-hint">{p.noneForProject}</p>}
            <ol className="presets-list">{presets.map((preset) => renderPreset(preset, false))}</ol>
          </>
        )}
        {archived.length > 0 && group('archived', p.archivedGroup, archived)}
        <p className="presets-notice">
          <Bot className="icon-xs" aria-hidden />
          <span>{p.serverNotice}</span>
        </p>
      </div>
    </div>
  );
}

function PresetRow({
  preset,
  projectName,
  currentProjectId,
  muted,
  expanded,
  highlighted,
  editDisabled,
  confirming,
  onToggleExpand,
  onEdit,
  onArchive,
  onAskDelete,
  onCancelDelete,
  onDelete,
  onToggle,
}: {
  preset: Preset;
  projectName: (id: string) => string;
  currentProjectId: string | undefined;
  /** In "other projects": the text steps back so the open project's rules lead. */
  muted: boolean;
  expanded: boolean;
  highlighted: boolean;
  editDisabled: boolean;
  confirming: boolean;
  onToggleExpand: () => void;
  onEdit: () => void;
  onArchive: () => Promise<void>;
  onAskDelete: () => void;
  onCancelDelete: () => void;
  onDelete: () => Promise<void>;
  onToggle: () => Promise<void>;
}) {
  const { t } = useI18n();
  const p = t.presets;
  const [deleting, setDeleting] = useState(false);
  const [toggling, setToggling] = useState(false);
  const archived = Boolean(preset.archivedAt);
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (confirming) cancelRef.current?.focus();
  }, [confirming]);

  const names = preset.projects.map(projectName);
  const scope = names.length === 0 ? p.allProjects : names.join(', ');
  const tooltip = [preset.text, preset.when && `${p.whenLabel}: ${preset.when}`, scope, !preset.enabled && p.paused].filter(Boolean).join('\n');
  const detailId = `preset-detail-${preset.id}`;
  const classes = [
    'preset-row',
    preset.enabled ? '' : 'is-paused',
    muted ? 'is-muted' : '',
    expanded ? 'is-expanded' : '',
    highlighted ? 'is-new' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <li className={classes} aria-label={preset.id}>
      <div className="preset-row-main">
        <button
          type="button"
          className="preset-row-btn"
          aria-expanded={expanded}
          aria-controls={detailId}
          title={expanded ? p.collapseRow : tooltip}
          onClick={onToggleExpand}
        >
          <span className="preset-id">{preset.id}</span>
          {expanded ? (
            <span className="preset-row-tags">
              {names.length === 0 ? (
                <span className="preset-pill">{p.allProjects}</span>
              ) : (
                preset.projects.map((id) => (
                  <span key={id} className={`preset-pill ${id === currentProjectId ? 'is-current' : ''}`} title={projectName(id)}>
                    {projectName(id)}
                  </span>
                ))
              )}
              {!preset.when && <span className="preset-pill">{p.always}</span>}
              {!preset.enabled && (
                <span className="preset-pill is-muted is-icon" role="img" aria-label={p.paused} title={p.paused}>
                  <Pause className="icon-xs" strokeWidth={1.75} aria-hidden />
                </span>
              )}
            </span>
          ) : (
            <>
              <span className="preset-row-text">{preset.text}</span>
              {(names.length > 0 || preset.when) && (
                <span className="preset-row-meta">
                  {names.length > 0 && (
                    <span className={`preset-row-scope ${currentProjectId && preset.projects.includes(currentProjectId) ? 'is-current' : ''}`}>
                      {names.length > 1 ? `${names[0]} +${names.length - 1}` : names[0]}
                    </span>
                  )}
                  {preset.when && <Clock className="icon-xs" strokeWidth={1.75} aria-hidden />}
                </span>
              )}
              {!preset.enabled && (
                <span className="preset-row-paused" role="img" aria-label={p.paused} title={p.paused}>
                  <Pause className="icon-xs" strokeWidth={1.75} aria-hidden />
                </span>
              )}
            </>
          )}
        </button>
        <div className="preset-row-controls">
          {!archived && (
            <button
              type="button"
              className="presets-icon-btn preset-row-action"
              aria-label={p.edit}
              title={p.edit}
              disabled={editDisabled || confirming || toggling}
              onClick={onEdit}
            >
              <Pencil size={12} />
            </button>
          )}
          <button
            type="button"
            className="presets-icon-btn preset-row-action"
            aria-label={archived ? p.unarchive : p.archive}
            title={archived ? p.unarchive : p.archive}
            disabled={toggling || confirming}
            onClick={() => {
              setToggling(true);
              void onArchive().finally(() => setToggling(false));
            }}
          >
            {archived ? <ArchiveRestore size={12} /> : <Archive size={12} />}
          </button>
          {archived ? (
            <button
              type="button"
              className="presets-icon-btn preset-row-action is-danger preset-row-delete"
              aria-label={p.delete}
              title={p.delete}
              disabled={confirming || toggling}
              onClick={onAskDelete}
            >
              <Trash2 size={12} />
            </button>
          ) : (
            <button
              type="button"
              role="switch"
              className="preset-switch"
              aria-checked={preset.enabled}
              aria-label={p.toggleLabel(preset.id)}
              title={p.toggleLabel(preset.id)}
              disabled={toggling || confirming}
              onClick={() => {
                setToggling(true);
                void onToggle().finally(() => setToggling(false));
              }}
            >
              <span className="preset-switch-knob" />
            </button>
          )}
        </div>
      </div>
      {expanded && (
        <div id={detailId} className="preset-detail">
          <p className="preset-text">{preset.text}</p>
          {preset.when && (
            <div className="preset-when">
              <span className="preset-when-label">{p.whenLabel}</span>
              <span className="preset-when-value">{preset.when}</span>
            </div>
          )}
        </div>
      )}
      {confirming && (
        <div className="preset-confirm-bar" role="alert">
          <span className="preset-confirm">{p.confirmDelete}</span>
          <span className="preset-foot-actions">
            <button ref={cancelRef} type="button" className="btn" disabled={deleting} onClick={onCancelDelete}>
              {p.cancel}
            </button>
            <button
              type="button"
              className="btn presets-danger"
              disabled={deleting}
              onClick={() => {
                setDeleting(true);
                void onDelete().finally(() => setDeleting(false));
              }}
            >
              {deleting ? p.deleting : p.delete}
            </button>
          </span>
        </div>
      )}
    </li>
  );
}

/** When Claude last looked for suggestions in the open project, and a button to look now. */
function ExtractBar({
  last,
  onExtract,
  prompt,
  onSavePrompt,
}: {
  last: PresetExtraction | undefined;
  onExtract: () => Promise<void>;
  /** What the user adds to the built-in instructions for this project; empty when none. */
  prompt: string;
  onSavePrompt: (text: string) => Promise<boolean>;
}) {
  const { t, locale } = useI18n();
  const p = t.presets;
  const [busy, setBusy] = useState(false);
  /** The instructions being edited, or null while the editor is closed. */
  const [editing, setEditing] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const promptId = useId();
  const helperId = useId();
  const formId = useId();
  const gearRef = useRef<HTMLButtonElement>(null);
  const close = () => {
    setEditing(null);
    gearRef.current?.focus();
  };
  const when = last && formatRelativeTime(last.ranAt, locale);
  const status = !last ? p.extractNever : last.error ? p.extractError(when!, last.error) : p.extractSummary(when!, last.read, last.suggested);
  const save = () => {
    if (editing === null || saving) return;
    setSaving(true);
    void onSavePrompt(editing)
      .then((saved) => saved && close())
      .finally(() => setSaving(false));
  };
  return (
    <>
      <div className="presets-extract" title={p.extractHint}>
        <span className={`presets-extract-status ${last?.error ? 'is-error' : ''}`}>{status}</span>
        <span className="presets-extract-actions">
          <button
            ref={gearRef}
            type="button"
            className={`btn presets-extract-btn presets-extract-gear ${prompt ? 'is-set' : ''}`}
            aria-label={prompt ? p.extractPromptOpenSet : p.extractPromptOpen}
            // The saved text in the tooltip, so instructions left from earlier are not forgotten.
            title={prompt ? `${p.extractPromptOpenSet}\n${prompt}` : p.extractPromptOpen}
            aria-expanded={editing !== null}
            aria-controls={editing !== null ? formId : undefined}
            onClick={() => (editing === null ? setEditing(prompt) : close())}
          >
            <Settings size={12} aria-hidden />
            {prompt && <span className="presets-extract-dot" aria-hidden />}
          </button>
          <button
            type="button"
            className="btn presets-extract-btn"
            // Unsaved instructions would not reach this run.
            disabled={busy || (editing !== null && editing.trim() !== prompt)}
            onClick={() => {
              setBusy(true);
              void onExtract().finally(() => setBusy(false));
            }}
          >
            <Search size={12} aria-hidden />
            {busy ? p.extracting : p.extractNow}
          </button>
        </span>
      </div>
      {editing !== null && (
        <form
          id={formId}
          className="preset-form presets-extract-prompt"
          aria-label={p.extractPromptTitle}
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
          onKeyDown={(e) => {
            if (isSubmitChord(e)) {
              e.preventDefault();
              save();
            } else if (e.key === 'Escape' && !isImeKey(e)) {
              e.preventDefault();
              e.stopPropagation();
              close();
            }
          }}
        >
          <label className="preset-field-label" htmlFor={promptId}>
            {p.extractPromptTitle}
            <span className="preset-optional">{p.optional}</span>
          </label>
          <textarea
            id={promptId}
            className="objective-input preset-textarea"
            rows={3}
            autoFocus
            maxLength={4000}
            aria-describedby={helperId}
            placeholder={p.extractPromptPlaceholder}
            value={editing}
            onChange={(e) => setEditing(e.target.value)}
          />
          <p id={helperId} className="preset-helper">
            {p.extractPromptHelper}
          </p>
          <div className="preset-form-foot">
            <span className="submit-hint">{IS_MAC ? p.shortcutMac : p.shortcutOther}</span>
            <span className="preset-foot-actions">
              <button type="button" className="btn" onClick={close}>
                {p.cancel}
              </button>
              <button type="submit" className="btn btn-primary" disabled={saving || editing.trim() === prompt}>
                {p.extractPromptSave}
              </button>
            </span>
          </div>
        </form>
      )}
    </>
  );
}

/** What a run bar says about the last run: never run, failed, or its summary. */
function runStatus<T extends { ranAt: string; error?: string }>(
  last: T | undefined,
  locale: Locale,
  never: string,
  failed: (when: string, message: string) => string,
  summary: (when: string, run: T) => string,
): { status: string; isError: boolean } {
  if (!last) return { status: never, isError: false };
  const when = formatRelativeTime(last.ranAt, locale);
  return last.error ? { status: failed(when, last.error), isError: true } : { status: summary(when, last), isError: false };
}

/** The result of a project's last run of a claude task, and a button to run it now. */
function RunBar({
  status,
  isError,
  hint,
  icon: Icon,
  label,
  busyLabel,
  onRun,
}: {
  status: string;
  isError: boolean;
  hint: string;
  icon: LucideIcon;
  label: string;
  busyLabel: string;
  onRun: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="presets-extract" title={hint}>
      <span className={`presets-extract-status ${isError ? 'is-error' : ''}`}>{status}</span>
      <button
        type="button"
        className="btn presets-extract-btn"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void onRun().finally(() => setBusy(false));
        }}
      >
        <Icon size={12} aria-hidden />
        {busy ? busyLabel : label}
      </button>
    </div>
  );
}

/** One audit finding: what the agent decided, where, and why it looks wrong. */
function FindingRow({ finding, onDismiss }: { finding: AuditFinding; onDismiss: () => Promise<void> }) {
  const { t, locale } = useI18n();
  const p = t.presets;
  const [busy, setBusy] = useState(false);
  return (
    <li className="preset-row suggestion-row" aria-label={finding.id}>
      <div className="preset-detail">
        <span className="preset-row-tags">
          <span className={`preset-pill ${{ violation: 'is-danger', doubtful: 'is-warn', overturned: 'is-current' }[finding.kind]}`}>{p.findingKind[finding.kind]}</span>
          <span className="preset-pill">{p.decisionKind[finding.decisionKind]}</span>
          {finding.presetIds.map((id) => (
            <span key={id} className="preset-pill">
              {id}
            </span>
          ))}
          <span className="preset-pill is-muted">{p.findingWhere(finding.investigationId, finding.nodeId)}</span>
        </span>
        <div className="preset-when">
          <span className="preset-when-label">{p.findingDecision}</span>
          <span className="preset-when-value">{finding.decision}</span>
        </div>
        <div className="preset-when">
          <span className="preset-when-label">{p.rationaleLabel}</span>
          <span className="preset-when-value">{finding.kind === 'overturned' ? p.findingOverturned : finding.reason}</span>
        </div>
      </div>
      <div className="suggestion-actions">
        <span className="preset-id" title={finding.agent}>
          {finding.id} · {formatRelativeTime(finding.decidedAt, locale)}
        </span>
        <span className="preset-foot-actions">
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void onDismiss().finally(() => setBusy(false));
            }}
          >
            <Check size={12} aria-hidden />
            {p.findingDismiss}
          </button>
        </span>
      </div>
    </li>
  );
}

/** One change a review proposed: what it does to which presets, the new wording and why. */
function ReviewRow({ review, onAdopt, onReject }: { review: PresetReview; onAdopt: () => Promise<void>; onReject: () => Promise<void> }) {
  const { t } = useI18n();
  const p = t.presets;
  const [busy, setBusy] = useState(false);
  const run = (action: () => Promise<void>) => {
    setBusy(true);
    void action().finally(() => setBusy(false));
  };
  return (
    <li className="preset-row suggestion-row" aria-label={review.id}>
      <div className="preset-detail">
        <span className="preset-row-tags">
          <span className="preset-pill is-current">{p.reviewKind[review.kind]}</span>
          {review.presetIds.map((id) => (
            <span key={id} className="preset-pill">
              {id}
            </span>
          ))}
        </span>
        <p className="preset-review-effect">{p.reviewEffect(review.kind, review.presetIds)}</p>
        {review.text && (
          <div className="preset-when">
            <span className="preset-when-label">{p.reviewAfter}</span>
            <span className="preset-when-value">{review.text}</span>
          </div>
        )}
        {review.text && review.when && (
          <div className="preset-when">
            <span className="preset-when-label">{p.whenLabel}</span>
            <span className="preset-when-value">{review.when}</span>
          </div>
        )}
        {review.rationale && (
          <div className="preset-when">
            <span className="preset-when-label">{p.rationaleLabel}</span>
            <span className="preset-when-value">{review.rationale}</span>
          </div>
        )}
      </div>
      <div className="suggestion-actions">
        <span className="preset-id">{review.id}</span>
        <span className="preset-foot-actions">
          <button type="button" className="btn" disabled={busy} onClick={() => run(onReject)}>
            <X size={12} aria-hidden />
            {p.reject}
          </button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => run(onAdopt)}>
            <Check size={12} aria-hidden />
            {p.adopt}
          </button>
        </span>
      </div>
    </li>
  );
}

function SuggestionRow({
  suggestion,
  projectName,
  editDisabled,
  onAdopt,
  onEdit,
  onReject,
}: {
  suggestion: PresetSuggestion;
  projectName: (id: string) => string;
  editDisabled: boolean;
  onAdopt: () => Promise<void>;
  onEdit: () => void;
  onReject: () => Promise<void>;
}) {
  const { t } = useI18n();
  const p = t.presets;
  const [busy, setBusy] = useState(false);
  const run = (action: () => Promise<void>) => {
    setBusy(true);
    void action().finally(() => setBusy(false));
  };
  return (
    <li className="preset-row suggestion-row" aria-label={suggestion.id}>
      <div className="preset-detail">
        <p className="preset-text">{suggestion.text}</p>
        {suggestion.when && (
          <div className="preset-when">
            <span className="preset-when-label">{p.whenLabel}</span>
            <span className="preset-when-value">{suggestion.when}</span>
          </div>
        )}
        {suggestion.rationale && (
          <div className="preset-when">
            <span className="preset-when-label">{p.rationaleLabel}</span>
            <span className="preset-when-value">{suggestion.rationale}</span>
          </div>
        )}
        <span className="preset-row-tags">
          {suggestion.projects.length === 0 ? (
            <span className="preset-pill">{p.allProjects}</span>
          ) : (
            suggestion.projects.map((id) => (
              <span key={id} className="preset-pill">
                {projectName(id)}
              </span>
            ))
          )}
          <span className="preset-pill is-muted">{p.suggestedIn(suggestion.source.investigationId)}</span>
        </span>
      </div>
      <div className="suggestion-actions">
        <span className="preset-id">{suggestion.id}</span>
        <span className="preset-foot-actions">
          <button type="button" className="btn" disabled={busy} onClick={() => run(onReject)}>
            <X size={12} aria-hidden />
            {p.reject}
          </button>
          <button type="button" className="btn" disabled={busy || editDisabled} onClick={onEdit}>
            <Pencil size={12} aria-hidden />
            {p.editAndAdopt}
          </button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => run(onAdopt)}>
            <Check size={12} aria-hidden />
            {p.adopt}
          </button>
        </span>
      </div>
    </li>
  );
}

function PresetForm({
  draft,
  dirty,
  projects,
  currentProjectId,
  onChange,
  onSubmit,
  onCancel,
}: {
  draft: PresetDraft;
  dirty: boolean;
  projects: readonly ProjectChoice[];
  currentProjectId: string | undefined;
  onChange: (draft: PresetDraft) => void;
  onSubmit: (input: PresetInput) => Promise<boolean>;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const p = t.presets;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [guarding, setGuarding] = useState(false);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const editId = draft.mode === 'edit' ? draft.id : undefined;
  const adoptId = draft.mode === 'adopt' ? draft.id : undefined;

  useEffect(() => textRef.current?.focus(), []);

  // The current project first, then the rest; ids no project has any more stay visible while selected.
  const known = [...projects].sort((a, b) => Number(b.id === currentProjectId) - Number(a.id === currentProjectId));
  const orphans = draft.projects.filter((id) => !projects.some((project) => project.id === id));
  const choices: ProjectChoice[] = [...known, ...orphans.map((id) => ({ id, name: id }))];
  const toggleProject = (id: string) =>
    onChange({ ...draft, projects: draft.projects.includes(id) ? draft.projects.filter((x) => x !== id) : [...draft.projects, id] });

  const submit = () => {
    if (saving) return;
    if (!draft.text.trim()) {
      setError(p.textRequired);
      textRef.current?.focus();
      return;
    }
    setSaving(true);
    setError(null);
    void onSubmit({ text: draft.text.trim(), when: draft.when.trim(), projects: draft.projects })
      .then((ok) => {
        if (!ok) setError(adoptId ? p.adoptFailed : p.saveFailed);
      })
      .finally(() => setSaving(false));
  };

  const formKey = editId ?? adoptId ?? 'new';
  const textId = `preset-text-${formKey}`;
  const whenId = `preset-when-${formKey}`;
  const heading = editId ? p.editHeading(editId) : adoptId ? p.adoptHeading(adoptId) : p.newHeading;
  const submitLabel = adoptId
    ? saving
      ? p.submittingAdopt
      : p.submitAdopt
    : editId
      ? saving
        ? p.submittingEdit
        : p.submitEdit
      : saving
        ? p.submittingAdd
        : p.submitAdd;
  return (
    <form
      className="preset-form"
      aria-label={heading}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      onKeyDown={(e) => {
        if (isSubmitChord(e)) {
          e.preventDefault();
          submit();
        } else if (e.key === 'Escape' && !isImeKey(e)) {
          e.preventDefault();
          e.stopPropagation();
          if (dirty) setGuarding(true);
          else onCancel();
        }
      }}
    >
      <h4 className="preset-form-title">{heading}</h4>

      <label className="preset-field-label" htmlFor={textId}>
        {p.textLabel}
      </label>
      <textarea
        id={textId}
        ref={textRef}
        className="objective-input preset-textarea"
        rows={3}
        placeholder={p.textPlaceholder}
        value={draft.text}
        onChange={(e) => onChange({ ...draft, text: e.target.value })}
      />

      <label className="preset-field-label" htmlFor={whenId}>
        {p.whenFieldLabel}
        <span className="preset-optional">{p.optional}</span>
      </label>
      <textarea
        id={whenId}
        className="objective-input preset-textarea is-short"
        rows={2}
        placeholder={p.whenPlaceholder}
        value={draft.when}
        onChange={(e) => onChange({ ...draft, when: e.target.value })}
      />
      <p className="preset-helper">{p.whenHelper}</p>

      <span className="preset-field-label">{p.projectsLabel}</span>
      <div className="preset-chips" role="group" aria-label={p.projectsLabel}>
        <button
          type="button"
          className="preset-chip"
          aria-pressed={draft.projects.length === 0}
          disabled={choices.length === 0}
          onClick={() => onChange({ ...draft, projects: [] })}
        >
          {draft.projects.length === 0 && <Check size={12} aria-hidden />}
          {p.allProjects}
        </button>
        {choices.map((project) => (
          <button
            key={project.id}
            type="button"
            className="preset-chip"
            aria-pressed={draft.projects.includes(project.id)}
            title={project.name}
            onClick={() => toggleProject(project.id)}
          >
            {draft.projects.includes(project.id) && <Check size={12} aria-hidden />}
            <span className="preset-chip-name">{project.name}</span>
          </button>
        ))}
      </div>
      {choices.length === 0 && <p className="preset-helper">{p.noProjectsHelper}</p>}

      {error && (
        <div className="presets-error" role="alert">
          <AlertCircle className="icon-sm" aria-hidden />
          <span>{error}</span>
        </div>
      )}

      {/* Separate keys: reusing the keep-editing button as the submit button would submit on that very click. */}
      {guarding ? (
        <div key="guard" className="preset-form-foot is-guard" role="alert">
          <span className="preset-guard-text">{p.unsaved}</span>
          <span className="preset-foot-actions">
            <button type="button" className="btn presets-danger" onClick={onCancel}>
              {p.discard}
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                setGuarding(false);
                textRef.current?.focus();
              }}
            >
              {p.keepEditing}
            </button>
          </span>
        </div>
      ) : (
        <div key="foot" className="preset-form-foot">
          <span className="submit-hint">{IS_MAC ? p.shortcutMac : p.shortcutOther}</span>
          <span className="preset-foot-actions">
            <button
              type="button"
              className="btn"
              onClick={() => {
                if (dirty) setGuarding(true);
                else onCancel();
              }}
            >
              {p.cancel}
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving || !draft.text.trim()}>
              {submitLabel}
            </button>
          </span>
        </div>
      )}
    </form>
  );
}
