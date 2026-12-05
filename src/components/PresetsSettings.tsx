import { useEffect, useRef, useState, type RefObject } from 'react';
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
 * Lets the settings dialog ask the open form or delete confirmation to handle
 * Esc or a close request first. Each returns true when it consumed the request.
 */
export interface PresetsGuard {
  escape: () => boolean;
  close: () => boolean;
}

type Editing = { mode: 'add' } | { mode: 'edit'; id: string } | null;

const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

/**
 * The presets tab of the settings dialog: the user's standing instructions
 * to agents, saved on the server. One add or edit form is open at a time,
 * in place of the card it edits.
 */
export function PresetsSettings({
  state,
  projects,
  currentProjectId,
  guardRef,
}: {
  state: PresetsState;
  projects: readonly ProjectChoice[];
  currentProjectId: string | undefined;
  guardRef: RefObject<PresetsGuard | null>;
}) {
  const { t } = useI18n();
  const p = t.presets;
  const [editing, setEditing] = useState<Editing>(null);
  const [confirmingDelete, setConfirmingDelete] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<string | null>(null);
  const formGuard = useRef<PresetsGuard | null>(null);

  useEffect(() => {
    if (!highlight) return;
    const timer = setTimeout(() => setHighlight(null), 1500);
    return () => clearTimeout(timer);
  }, [highlight]);

  guardRef.current = {
    escape: () => {
      if (confirmingDelete) {
        setConfirmingDelete(null);
        return true;
      }
      return formGuard.current?.escape() ?? false;
    },
    close: () => formGuard.current?.close() ?? false,
  };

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

  const enabledCount = presets.filter((preset) => preset.enabled).length;
  const closeForm = () => setEditing(null);
  const formProps = { projects, currentProjectId, guardRef: formGuard, onCancel: closeForm };

  return (
    <div className="presets">
      <div className="presets-notice">
        <Bot className="icon-sm" aria-hidden />
        <p>{p.serverNotice}</p>
      </div>

      {banner && (
        <div className="presets-error" role="alert">
          <AlertCircle className="icon-sm" aria-hidden />
          <span>{banner}</span>
          <button type="button" className="presets-icon-btn" aria-label={p.dismissError} title={p.dismissError} onClick={() => setBanner(null)}>
            <X className="icon-sm" />
          </button>
        </div>
      )}

      {presets.length === 0 && editing === null ? (
        <div className="presets-empty">
          <ScrollText className="presets-empty-icon" aria-hidden />
          <p className="presets-empty-title">{p.emptyTitle}</p>
          <p className="presets-empty-text">{p.emptyDescription}</p>
          <button type="button" className="btn btn-primary" onClick={() => setEditing({ mode: 'add' })}>
            <Plus size={14} aria-hidden />
            {p.emptyCta}
          </button>
        </div>
      ) : (
        <>
          <div className="presets-toolbar">
            <span className="presets-count">{p.countSummary(enabledCount, presets.length)}</span>
            <button type="button" className="btn btn-primary" disabled={editing !== null} onClick={() => setEditing({ mode: 'add' })}>
              <Plus size={14} aria-hidden />
              {p.add}
            </button>
          </div>
          <ol className="presets-list">
            {editing?.mode === 'add' && (
              <li>
                <PresetForm
                  {...formProps}
                  onSubmit={async (input) => {
                    const created = await state.create(input);
                    if (!created) return false;
                    closeForm();
                    setHighlight(created.id);
                    return true;
                  }}
                />
              </li>
            )}
            {presets.map((preset) =>
              editing?.mode === 'edit' && editing.id === preset.id ? (
                <li key={preset.id}>
                  <PresetForm
                    {...formProps}
                    preset={preset}
                    onSubmit={async (input) => {
                      const saved = await state.update(preset.id, input);
                      if (!saved) return false;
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
                    highlighted={highlight === preset.id}
                    editDisabled={editing !== null}
                    confirming={confirmingDelete === preset.id}
                    onEdit={() => {
                      setConfirmingDelete(null);
                      setEditing({ mode: 'edit', id: preset.id });
                    }}
                    onAskDelete={() => setConfirmingDelete(preset.id)}
                    onCancelDelete={() => setConfirmingDelete(null)}
                    onDelete={async () => {
                      const ok = await state.remove(preset.id);
                      if (ok) setConfirmingDelete(null);
                      else setBanner(p.deleteFailed);
                    }}
                    onToggle={async () => {
                      if (!(await state.setEnabled(preset.id, !preset.enabled))) setBanner(p.toggleFailed);
                    }}
                  />
                </li>
              ),
            )}
          </ol>
        </>
      )}
    </div>
  );
}

function projectName(projects: readonly ProjectChoice[], id: string): string {
  return projects.find((project) => project.id === id)?.name ?? id;
}

function PresetCard({
  preset,
  projects,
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
  const classes = ['preset-card', preset.enabled ? '' : 'is-paused', highlighted ? 'is-new' : ''].filter(Boolean).join(' ');

  return (
    <article className={classes} aria-label={preset.id}>
      <div className="preset-card-head">
        <div className="preset-card-tags">
          <span className="preset-id">{preset.id}</span>
          {preset.projects.length === 0 ? (
            <span className="preset-pill">{p.allProjects}</span>
          ) : (
            preset.projects.map((id) => (
              <span key={id} className="preset-pill is-project">
                {projectName(projects, id)}
              </span>
            ))
          )}
          {!preset.when && <span className="preset-pill">{p.always}</span>}
          {!preset.enabled && <span className="preset-pill is-muted">{p.paused}</span>}
        </div>
        <div className="preset-card-actions">
          {confirming ? (
            <>
              <span className="preset-confirm">{p.confirmDelete}</span>
              <button type="button" className="btn" disabled={deleting} onClick={onCancelDelete}>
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
            </>
          ) : (
            <>
              <button type="button" className="presets-icon-btn" aria-label={p.edit} title={p.edit} disabled={editDisabled} onClick={onEdit}>
                <Pencil size={14} />
              </button>
              <button type="button" className="presets-icon-btn is-danger" aria-label={p.delete} title={p.delete} onClick={onAskDelete}>
                <Trash2 size={14} />
              </button>
              <button
                type="button"
                role="switch"
                className="preset-switch"
                aria-checked={preset.enabled}
                aria-label={p.toggleLabel(preset.id)}
                title={p.toggleLabel(preset.id)}
                disabled={toggling}
                onClick={() => {
                  setToggling(true);
                  void onToggle().finally(() => setToggling(false));
                }}
              >
                <span className="preset-switch-knob" />
              </button>
            </>
          )}
        </div>
      </div>
      <p className="preset-text">{preset.text}</p>
      {preset.when && (
        <div className="preset-when">
          <span className="preset-when-label">{p.whenLabel}</span>
          <span className="preset-when-value">{preset.when}</span>
        </div>
      )}
    </article>
  );
}

function PresetForm({
  preset,
  projects,
  currentProjectId,
  guardRef,
  onSubmit,
  onCancel,
}: {
  preset?: Preset;
  projects: readonly ProjectChoice[];
  currentProjectId: string | undefined;
  guardRef: RefObject<PresetsGuard | null>;
  onSubmit: (input: PresetInput) => Promise<boolean>;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const p = t.presets;
  const [text, setText] = useState(preset?.text ?? '');
  const [when, setWhen] = useState(preset?.when ?? '');
  const [selected, setSelected] = useState<string[]>(preset?.projects ?? []);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [guarding, setGuarding] = useState(false);
  const textRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => textRef.current?.focus(), []);

  const initialProjects = preset?.projects ?? [];
  const dirty =
    text !== (preset?.text ?? '') ||
    when !== (preset?.when ?? '') ||
    selected.length !== initialProjects.length ||
    selected.some((id) => !initialProjects.includes(id));

  const requestLeave = (): boolean => {
    if (!dirty) {
      onCancel();
      return true;
    }
    setGuarding(true);
    return true;
  };
  useEffect(() => {
    guardRef.current = { escape: requestLeave, close: () => (dirty ? (setGuarding(true), true) : false) };
    return () => {
      guardRef.current = null;
    };
  });

  // The current project first, then the rest; ids no project has any more stay visible while selected.
  const known = [...projects].sort((a, b) => Number(b.id === currentProjectId) - Number(a.id === currentProjectId));
  const orphans = selected.filter((id) => !projects.some((project) => project.id === id));
  const choices: ProjectChoice[] = [...known, ...orphans.map((id) => ({ id, name: id }))];

  const toggleProject = (id: string) =>
    setSelected((current) => (current.includes(id) ? current.filter((x) => x !== id) : [...current, id]));

  const submit = () => {
    if (saving) return;
    if (!text.trim()) {
      setError(p.textRequired);
      textRef.current?.focus();
      return;
    }
    setSaving(true);
    setError(null);
    void onSubmit({ text: text.trim(), when: when.trim(), projects: selected })
      .then((ok) => {
        if (!ok) setError(p.saveFailed);
      })
      .finally(() => setSaving(false));
  };

  const textId = `preset-text-${preset?.id ?? 'new'}`;
  const whenId = `preset-when-${preset?.id ?? 'new'}`;
  return (
    <form
      className="preset-form"
      aria-label={preset ? p.editHeading(preset.id) : p.newHeading}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      onKeyDown={(e) => {
        if (isSubmitChord(e)) {
          e.preventDefault();
          submit();
        }
      }}
    >
      <h4 className="preset-form-title">{preset ? p.editHeading(preset.id) : p.newHeading}</h4>

      <label className="preset-field-label" htmlFor={textId}>
        {p.textLabel}
      </label>
      <textarea
        id={textId}
        ref={textRef}
        className="objective-input preset-textarea"
        rows={3}
        placeholder={p.textPlaceholder}
        value={text}
        onChange={(e) => setText(e.target.value)}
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
        value={when}
        onChange={(e) => setWhen(e.target.value)}
      />
      <p className="preset-helper">{p.whenHelper}</p>

      <span className="preset-field-label">{p.projectsLabel}</span>
      <div className="preset-chips" role="group" aria-label={p.projectsLabel}>
        <button
          type="button"
          className="preset-chip"
          aria-pressed={selected.length === 0}
          disabled={choices.length === 0}
          onClick={() => setSelected([])}
        >
          {selected.length === 0 && <Check size={12} aria-hidden />}
          {p.allProjects}
        </button>
        {choices.map((project) => (
          <button
            key={project.id}
            type="button"
            className="preset-chip"
            aria-pressed={selected.includes(project.id)}
            onClick={() => toggleProject(project.id)}
          >
            {selected.includes(project.id) && <Check size={12} aria-hidden />}
            {project.name}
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
          <span className="dag-node-spacer" />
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
        </div>
      ) : (
        <div key="foot" className="preset-form-foot">
          <span className="submit-hint">{IS_MAC ? p.shortcutMac : p.shortcutOther}</span>
          <span className="dag-node-spacer" />
          <button type="button" className="btn" onClick={onCancel}>
            {p.cancel}
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving || !text.trim()}>
            {preset ? (saving ? p.submittingEdit : p.submitEdit) : saving ? p.submittingAdd : p.submitAdd}
          </button>
        </div>
      )}
    </form>
  );
}
