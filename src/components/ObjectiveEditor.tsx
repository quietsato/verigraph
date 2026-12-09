import { useId, useState } from 'react';
import { Check, Pencil, Plus } from 'lucide-react';
import type { ObjectiveDraft } from '../domain/graphStore.ts';
import type { ObjectiveNode } from '../domain/types.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { KIND_META } from './presentation.ts';
import { MarkdownSummary } from './MarkdownSummary.tsx';
import { useNodeRefs } from './NodeRefContext.tsx';
import { useNodePreview } from './NodePreviewPopover.tsx';
import { isImeKey, isSubmitChord } from './keys.ts';


/** The node's fields normalized like a submitted form, so an untouched field compares equal. */
export function draftOf(node: ObjectiveNode): ObjectiveDraft {
  return {
    title: node.title.trim(),
    summary: (node.summary ?? '').trim(),
    doneWhen: (node.doneWhen ?? '').trim(),
    constraints: parseConstraints((node.constraints ?? []).join('\n')),
  };
}

/** Fields the user changed since `base`, so a save does not overwrite what others changed meanwhile. A cleared field stays in as `''` or `[]`. */
export function changedFields(base: ObjectiveDraft, draft: ObjectiveDraft): Partial<ObjectiveDraft> {
  const patch: Partial<ObjectiveDraft> = {};
  if (draft.title !== base.title) patch.title = draft.title;
  if (draft.summary !== base.summary) patch.summary = draft.summary;
  if (draft.doneWhen !== base.doneWhen) patch.doneWhen = draft.doneWhen;
  if (draft.constraints.join('\n') !== base.constraints.join('\n')) patch.constraints = draft.constraints;
  return patch;
}

/** One constraint per non-blank line. */
export function parseConstraints(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

/** Add or edit form. Cmd/Ctrl+Enter submits from any field, Esc cancels. */
export function ObjectiveForm({
  initial,
  onSubmit,
  onCancel,
}: {
  initial?: ObjectiveDraft;
  onSubmit: (draft: ObjectiveDraft) => Promise<boolean>;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const [title, setTitle] = useState(initial?.title ?? '');
  const [doneWhen, setDoneWhen] = useState(initial?.doneWhen ?? '');
  const [constraints, setConstraints] = useState((initial?.constraints ?? []).join('\n'));
  const [summary, setSummary] = useState(initial?.summary ?? '');
  const [busy, setBusy] = useState(false);
  const canSubmit = title.trim().length > 0 && !busy;

  const submit = () => {
    if (!canSubmit) return;
    setBusy(true);
    void onSubmit({
      title: title.trim(),
      summary: summary.trim(),
      doneWhen: doneWhen.trim(),
      constraints: parseConstraints(constraints),
    })
      .then((ok) => {
        if (ok) onCancel();
      })
      .finally(() => setBusy(false));
  };

  return (
    <form
      className="objective-form"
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
          onCancel();
        }
      }}
    >
      <label className="objective-field" htmlFor={`${id}-title`}>
        {t.objective.title}
      </label>
      <input
        id={`${id}-title`}
        className="objective-input"
        placeholder={t.objective.titlePlaceholder}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        autoFocus
        required
      />
      <label className="objective-field" htmlFor={`${id}-done`}>
        {t.objective.doneWhen}
      </label>
      <textarea
        id={`${id}-done`}
        className="objective-input"
        placeholder={t.objective.doneWhenPlaceholder}
        rows={2}
        value={doneWhen}
        onChange={(e) => setDoneWhen(e.target.value)}
      />
      <label className="objective-field" htmlFor={`${id}-constraints`}>
        {t.objective.constraints}
      </label>
      <textarea
        id={`${id}-constraints`}
        className="objective-input"
        placeholder={t.objective.constraintsPlaceholder}
        rows={3}
        value={constraints}
        onChange={(e) => setConstraints(e.target.value)}
      />
      <label className="objective-field" htmlFor={`${id}-summary`}>
        {t.objective.background}
      </label>
      <textarea
        id={`${id}-summary`}
        className="objective-input"
        placeholder={t.objective.backgroundPlaceholder}
        rows={3}
        value={summary}
        onChange={(e) => setSummary(e.target.value)}
      />
      <div className="awaiting-banner-foot">
        <span className="submit-hint">{t.submitHint}</span>
        <span className="dag-node-spacer" />
        <button type="button" className="awaiting-secondary" disabled={busy} onClick={onCancel}>
          {t.objective.cancel}
        </button>
        <button type="submit" className="awaiting-resolve" disabled={!canSubmit} aria-busy={busy}>
          <Check className="icon-xs" aria-hidden />
          {initial ? t.objective.save : t.objective.create}
        </button>
      </div>
    </form>
  );
}

/** Done-when and constraints of one objective, shared by the overview and the node details. */
export function ObjectiveTerms({ node }: { node: ObjectiveNode }) {
  const { t } = useI18n();
  return (
    <>
      {node.doneWhen && (
        <div className="objective-term" data-field="doneWhen">
          <span className="objective-field">{t.objective.doneWhen}</span>
          <MarkdownSummary text={node.doneWhen} variant="compact" placement="left" />
        </div>
      )}
      {node.constraints && node.constraints.length > 0 && (
        <div className="objective-term">
          <span className="objective-field">{t.objective.constraints}</span>
          <ul className="objective-constraints">
            {node.constraints.map((c, i) => (
              <li key={i}>{c}</li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

/**
 * Overview section pinned above everything else: what the investigation is
 * for. Shown even with no objective yet when the user can add one.
 */
export function Objectives({
  nodes,
  visibleIds,
  selectedId,
  onAdd,
}: {
  nodes: readonly ObjectiveNode[];
  visibleIds: ReadonlySet<string>;
  selectedId?: string | null;
  onAdd?: (draft: ObjectiveDraft) => Promise<boolean>;
}) {
  const { t } = useI18n();
  const [adding, setAdding] = useState(false);
  if (nodes.length === 0 && !onAdd) return null;
  const Icon = KIND_META.objective.icon;
  return (
    <section className="key-objectives" aria-label={t.objective.sectionTitle}>
      <h3 className="panel-eyebrow">
        <Icon className="icon-xs" />
        {t.objective.sectionTitle}
      </h3>
      {nodes.length > 0 ? (
        <ol className="key-objective-list">
          {nodes.map((node) => (
            <li key={node.id}>
              <ObjectiveRow node={node} hidden={!visibleIds.has(node.id)} selected={selectedId === node.id} />
            </li>
          ))}
        </ol>
      ) : (
        !adding && <p className="objective-empty">{t.objective.emptyHint}</p>
      )}
      {onAdd &&
        (adding ? (
          <ObjectiveForm onSubmit={onAdd} onCancel={() => setAdding(false)} />
        ) : (
          <button type="button" className="objective-add" onClick={() => setAdding(true)}>
            <Plus className="icon-xs" aria-hidden />
            {t.objective.add}
          </button>
        ))}
    </section>
  );
}

function ObjectiveRow({ node, hidden, selected }: { node: ObjectiveNode; hidden: boolean; selected: boolean }) {
  const { jumpTo } = useNodeRefs();
  const { triggerProps, popover, close } = useNodePreview(node.id, 'left');
  return (
    <div className={`key-objective${hidden ? ' is-hidden' : ''}${selected ? ' is-selected' : ''}`}>
      <button
        type="button"
        className="key-objective-head"
        aria-current={selected ? 'true' : undefined}
        onClick={() => {
          close();
          jumpTo(node.id);
        }}
        {...triggerProps}
      >
        <span className="node-ref-tag variant-inline kind-objective">{node.id}</span>
        <span className="key-objective-title">{node.title}</span>
      </button>
      {popover}
      <ObjectiveTerms node={node} />
    </div>
  );
}

/** Node-details block for an objective: its terms, and the edit form when the user may edit. */
export function ObjectiveDetails({
  node,
  onUpdate,
}: {
  node: ObjectiveNode;
  onUpdate?: (nodeId: string, patch: Partial<ObjectiveDraft>) => Promise<boolean>;
}) {
  const { t } = useI18n();
  // The node as it was when editing began; later updates from others must not count as the user's edits.
  const [base, setBase] = useState<ObjectiveDraft | null>(null);
  if (base && onUpdate) {
    return (
      <ObjectiveForm
        initial={base}
        onSubmit={(draft) => onUpdate(node.id, changedFields(base, draft))}
        onCancel={() => setBase(null)}
      />
    );
  }
  return (
    <div className="objective-details">
      <ObjectiveTerms node={node} />
      {onUpdate && (
        <button type="button" className="objective-add" onClick={() => setBase(draftOf(node))}>
          <Pencil className="icon-xs" aria-hidden />
          {t.objective.edit}
        </button>
      )}
    </div>
  );
}
