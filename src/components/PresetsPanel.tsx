import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Bot, Check, Pencil, Plus, ScrollText, Trash2, X } from 'lucide-react';
import type { Preset, PresetInput } from '../domain/presets.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import type { PresetsState } from '../sse/usePresets.ts';
import { isSubmitChord } from './ObjectiveEditor.tsx';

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
  | { mode: 'edit'; id: string; text: string; when: string; projects: string[] };

/** What the presets tab needs from the app. */
export interface PresetsTabProps {
  state: PresetsState;
  projects: readonly ProjectChoice[];
  currentProjectId: string | undefined;
}

const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x) => b.includes(x));

/** True when the draft differs from what it started from. */
export function isDraftDirty(draft: PresetDraft | null, presets: readonly Preset[] | null): boolean {
  if (!draft) return false;
  const base = draft.mode === 'edit' ? presets?.find((p) => p.id === draft.id) : undefined;
  return draft.text !== (base?.text ?? '') || draft.when !== (base?.when ?? '') || !sameSet(draft.projects, base?.projects ?? []);
}

const appliesTo = (preset: Preset, projectId: string | undefined) =>
  projectId === undefined || preset.projects.length === 0 || preset.projects.includes(projectId);

/** The tab's count: enabled presets that reach agents in the open project (every enabled one when none is open). */
export function activePresetCount(presets: readonly Preset[] | null, projectId: string | undefined): number {
  return (presets ?? []).filter((p) => p.enabled && appliesTo(p, projectId)).length;
}

/**
 * The side panel's presets tab: the user's standing instructions to agents,
 * saved on the server. Presets that reach the open project come first.
 */
export function PresetsPanel({
  state,
  projects,
  currentProjectId,
  draft,
  onDraftChange,
}: PresetsTabProps & { draft: PresetDraft | null; onDraftChange: (draft: PresetDraft | null) => void }) {
  const { t } = useI18n();
  const p = t.presets;
  const [confirmingDelete, setConfirmingDelete] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<string | null>(null);

  useEffect(() => {
    if (!highlight) return;
    const timer = setTimeout(() => setHighlight(null), 1500);
    return () => clearTimeout(timer);
  }, [highlight]);

  const { presets } = state;
  if (presets === null) {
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

  const currentProject = projects.find((project) => project.id === currentProjectId);
  const matching = presets.filter((preset) => appliesTo(preset, currentProject?.id));
  const other = presets.filter((preset) => !appliesTo(preset, currentProject?.id));
  const split = currentProject !== undefined && other.length > 0;
  const dirty = isDraftDirty(draft, presets);
  const closeForm = () => onDraftChange(null);
  const startAdd = () => onDraftChange({ mode: 'add', text: '', when: '', projects: [] });

  const renderPreset = (preset: Preset) =>
    draft?.mode === 'edit' && draft.id === preset.id ? (
      <li key={preset.id} className="presets-span">
        <PresetForm
          draft={draft}
          dirty={dirty}
          projects={projects}
          currentProjectId={currentProjectId}
          onChange={onDraftChange}
          onCancel={closeForm}
          onSubmit={async (input) => {
            if (!(await state.update(preset.id, input))) return false;
            closeForm();
            return true;
          }}
        />
      </li>
    ) : (
      <li key={preset.id}>
        <PresetCard
          preset={preset}
          projects={projects}
          currentProjectId={currentProjectId}
          highlighted={highlight === preset.id}
          editDisabled={draft !== null}
          confirming={confirmingDelete === preset.id}
          onEdit={() => {
            setConfirmingDelete(null);
            onDraftChange({ mode: 'edit', id: preset.id, text: preset.text, when: preset.when, projects: [...preset.projects] });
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
      </li>
    );

  const addForm = draft?.mode === 'add' && (
    <li className="presets-span">
      <PresetForm
        draft={draft}
        dirty={dirty}
        projects={projects}
        currentProjectId={currentProjectId}
        onChange={onDraftChange}
        onCancel={closeForm}
        onSubmit={async (input) => {
          const created = await state.create(input);
          if (!created) return false;
          closeForm();
          setHighlight(created.id);
          return true;
        }}
      />
    </li>
  );

  const enabledCount = presets.filter((preset) => preset.enabled).length;
  return (
    <div
      className="presets"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && confirmingDelete) {
          e.preventDefault();
          e.stopPropagation();
          setConfirmingDelete(null);
        }
      }}
    >
      <p className="presets-notice">
        <Bot className="icon-xs" aria-hidden />
        <span>{p.serverNotice}</span>
      </p>

      {banner && (
        <div className="presets-error" role="alert">
          <AlertCircle className="icon-sm" aria-hidden />
          <span>{banner}</span>
          <button type="button" className="presets-icon-btn" aria-label={p.dismissError} title={p.dismissError} onClick={() => setBanner(null)}>
            <X className="icon-sm" />
          </button>
        </div>
      )}

      {presets.length === 0 && draft === null ? (
        <div className="presets-empty">
          <ScrollText className="presets-empty-icon" aria-hidden />
          <p className="presets-empty-title">{p.emptyTitle}</p>
          <p className="presets-empty-text">{p.emptyDescription}</p>
          <button type="button" className="btn btn-primary presets-add" onClick={startAdd}>
            <Plus size={13} aria-hidden />
            {p.emptyCta}
          </button>
        </div>
      ) : (
        <>
          <div className="presets-toolbar">
            <span className="presets-count">
              {split
                ? p.activeSummary(matching.filter((preset) => preset.enabled).length, presets.length)
                : p.countSummary(enabledCount, presets.length)}
            </span>
            <button type="button" className="btn btn-primary presets-add" disabled={draft !== null} onClick={startAdd}>
              <Plus size={13} aria-hidden />
              {p.add}
            </button>
          </div>
          {split ? (
            <>
              <h4 className="panel-eyebrow presets-section">{p.thisProject(currentProject.name)}</h4>
              <ol className="presets-list">
                {addForm}
                {matching.map(renderPreset)}
              </ol>
              {matching.length === 0 && !addForm && <p className="presets-hint">{p.noneForProject}</p>}
              <h4 className="panel-eyebrow presets-section">{p.otherProjects}</h4>
              <ol className="presets-list">{other.map(renderPreset)}</ol>
            </>
          ) : (
            <ol className="presets-list">
              {addForm}
              {presets.map(renderPreset)}
            </ol>
          )}
        </>
      )}
    </div>
  );
}

function PresetCard({
  preset,
  projects,
  currentProjectId,
  highlighted,
  editDisabled,
  confirming,
  onEdit,
  onAskDelete,
  onCancelDelete,
  onDelete,
  onToggle,
}: {
  preset: Preset;
  projects: readonly ProjectChoice[];
  currentProjectId: string | undefined;
  highlighted: boolean;
  editDisabled: boolean;
  confirming: boolean;
  onEdit: () => void;
  onAskDelete: () => void;
  onCancelDelete: () => void;
  onDelete: () => Promise<void>;
  onToggle: () => Promise<void>;
}) {
  const { t } = useI18n();
  const p = t.presets;
  const [deleting, setDeleting] = useState(false);
  const [toggling, setToggling] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (confirming) cancelRef.current?.focus();
  }, [confirming]);
  const classes = ['preset-card', preset.enabled ? '' : 'is-paused', highlighted ? 'is-new' : ''].filter(Boolean).join(' ');

  return (
    <article className={classes} aria-label={preset.id}>
      <div className="preset-card-head">
        <div className="preset-card-tags">
          <span className="preset-id">{preset.id}</span>
          {preset.projects.length === 0 ? (
            <span className="preset-pill">{p.allProjects}</span>
          ) : (
            preset.projects.map((id) => {
              const name = projects.find((project) => project.id === id)?.name ?? id;
              return (
                <span key={id} className={`preset-pill is-project ${id === currentProjectId ? 'is-current' : ''}`} title={name}>
                  {name}
                </span>
              );
            })
          )}
          {!preset.when && <span className="preset-pill">{p.always}</span>}
          {!preset.enabled && <span className="preset-pill is-muted">{p.paused}</span>}
        </div>
        <div className="preset-card-actions">
          <button type="button" className="presets-icon-btn" aria-label={p.edit} title={p.edit} disabled={editDisabled || confirming} onClick={onEdit}>
            <Pencil size={13} />
          </button>
          <button type="button" className="presets-icon-btn is-danger" aria-label={p.delete} title={p.delete} disabled={confirming} onClick={onAskDelete}>
            <Trash2 size={13} />
          </button>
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
        </div>
      </div>
      <p className="preset-text">{preset.text}</p>
      {preset.when && (
        <div className="preset-when">
          <span className="preset-when-label">{p.whenLabel}</span>
          <span className="preset-when-value">{preset.when}</span>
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
    </article>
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
        if (!ok) setError(p.saveFailed);
      })
      .finally(() => setSaving(false));
  };

  const textId = `preset-text-${editId ?? 'new'}`;
  const whenId = `preset-when-${editId ?? 'new'}`;
  const heading = editId ? p.editHeading(editId) : p.newHeading;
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
        } else if (e.key === 'Escape') {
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
              {editId ? (saving ? p.submittingEdit : p.submitEdit) : saving ? p.submittingAdd : p.submitAdd}
            </button>
          </span>
        </div>
      )}
    </form>
  );
}
