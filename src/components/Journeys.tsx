import { useEffect, useId, useState } from 'react';
import { Archive, ArchiveRestore, ArchiveX, ArrowDown, ArrowUp, ChevronDown, ChevronRight, CircleDashed, Pencil, Plus, TriangleAlert } from 'lucide-react';
import { JOURNEY_BODY_MAX, JOURNEY_LIMIT, JOURNEY_TITLE_MAX, type Journey, type JourneyInput } from '../domain/journeys.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { requestJson, sendJson } from '../sse/http.ts';
import { INSPECT_METRICS, JOURNEYS_API_PATH, type InspectMetric, type JourneysInfo, type KpiReport } from '../sse/protocol.ts';
import { IconButton } from './IconButton.tsx';
import { MarkdownSummary } from './MarkdownSummary.tsx';

// Metrics are left out, so the server keeps them: a list read a while ago must not undo what an agent tied since.
const asInput = ({ id, title, body, archived }: Journey): JourneyInput => ({ id, title, body, ...(archived ? { archived: true } : {}) });

const isKnown = (name: string): name is InspectMetric => (INSPECT_METRICS as readonly string[]).includes(name);

/** The metrics the code counts that no journey in use is measured by. */
export const untied = (items: readonly Journey[]): InspectMetric[] => INSPECT_METRICS.filter((m) => !items.some((j) => !j.archived && j.metrics?.includes(m)));

/** `items` with the journey at `index` moved one place up or down among those shown with it; the same list at either end. */
export function moved(items: readonly Journey[], index: number, by: -1 | 1): Journey[] {
  const target = index + by;
  if (target < 0 || target >= items.length) return [...items];
  const next = [...items];
  [next[index], next[target]] = [next[target]!, next[index]!];
  return next;
}

/** The title and body fields of one journey, for a new one or an existing one. */
function JourneyForm({ journey, busy, onSave, onCancel }: { journey?: Journey; busy: boolean; onSave: (title: string, body: string, metrics: string[]) => void; onCancel: () => void }) {
  const { t } = useI18n();
  const j = t.journeys;
  const [title, setTitle] = useState(journey?.title ?? '');
  const [body, setBody] = useState(journey?.body ?? '');
  const [metrics, setMetrics] = useState<readonly string[]>(journey?.metrics ?? []);
  // A name the code dropped is still offered, so it can be unticked.
  const offered = [...INSPECT_METRICS, ...(journey?.metrics ?? []).filter((name) => !isKnown(name))];
  const titleId = useId();
  const bodyId = useId();
  return (
    <form
      className="journey-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (title.trim()) onSave(title.trim(), body, [...metrics]);
      }}
    >
      <h4>{journey ? j.editHeading(journey.id) : j.newHeading}</h4>
      <label htmlFor={titleId}>{j.titleLabel}</label>
      <input id={titleId} value={title} maxLength={JOURNEY_TITLE_MAX} placeholder={j.titlePlaceholder} onChange={(e) => setTitle(e.target.value)} autoFocus required />
      <label htmlFor={bodyId}>{j.bodyLabel}</label>
      <textarea id={bodyId} value={body} maxLength={JOURNEY_BODY_MAX} rows={8} placeholder={j.bodyPlaceholder} onChange={(e) => setBody(e.target.value)} />
      <fieldset className="journey-form-metrics">
        <legend>{j.metricsLabel}</legend>
        {offered.map((name) => (
          <label key={name} className={isKnown(name) ? undefined : 'is-unknown'}>
            <input type="checkbox" checked={metrics.includes(name)} onChange={(e) => setMetrics(e.target.checked ? [...metrics, name] : metrics.filter((m) => m !== name))} />
            {!isKnown(name) && <TriangleAlert aria-hidden />}
            {isKnown(name) ? t.kpis.inspectMetrics[name] : j.unknownMetric(name)}
          </label>
        ))}
      </fieldset>
      <div className="journey-form-actions">
        <button type="button" onClick={onCancel}>
          {j.cancel}
        </button>
        <button type="submit" className="is-primary" disabled={busy || !title.trim()} aria-busy={busy}>
          {j.save}
        </button>
      </div>
    </form>
  );
}

export interface JourneysViewProps {
  /** The list, `error` when it could not be loaded, nothing while it loads. */
  items: Journey[] | 'error' | undefined;
  use?: KpiReport['journeys'];
  /** Each metric's chances and uses in the period shown. */
  metrics?: KpiReport['metrics'];
  /** Ids of the journeys whose body is shown. */
  open: ReadonlySet<string>;
  /** A journey's id while it is edited, `new` while one is added. */
  editing?: string;
  busy: boolean;
  /** The last save did not go through. */
  failed: boolean;
  onToggle: (id: string) => void;
  onEdit: (id: string | undefined) => void;
  onSave: (next: JourneyInput[]) => void;
}

/** What the journeys section shows for a given state; the state itself lives in `Journeys`. */
export function JourneysView({ items, use, metrics, open, editing, busy, failed, onToggle, onEdit, onSave }: JourneysViewProps) {
  const { t, locale } = useI18n();
  const j = t.journeys;
  const headingId = useId();
  const list = Array.isArray(items) ? items : [];
  const save = (next: JourneyInput[]) => onSave(next);
  const change = (id: string, patch: Partial<JourneyInput>) => save(list.map((item) => (item.id === id ? { ...asInput(item), ...patch } : asInput(item))));
  /** Archived journeys sit below the ones in use, so the order above them stays the order of importance. */
  const archive = (id: string, archived: boolean) => {
    const next = list.map((item) => (item.id === id ? { ...asInput(item), archived } : asInput(item)));
    save([...next.filter((item) => !item.archived), ...next.filter((item) => item.archived)]);
  };
  const inUse = list.filter((item) => !item.archived).length;
  const toggle = onToggle;
  const setEditing = onEdit;
  const when = (at: string) => new Date(at).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' });

  return (
    <section className="journeys" aria-labelledby={headingId}>
      <div className="journeys-head">
        <h3 className="kpi-sub" id={headingId}>
          {j.title}
        </h3>
        {Array.isArray(items) && editing === undefined && list.length < JOURNEY_LIMIT && (
          <IconButton className="header-icon-btn" size="xs" label={j.add} onClick={() => setEditing('new')}>
            <Plus />
          </IconButton>
        )}
      </div>
      <p className="kpi-note">{j.note}</p>
      {use && (use.reads > 0 || use.agentWrites > 0 || use.humanWrites > 0 || use.investigations > 0 || use.inspections > 0) && (
        <p className="kpi-note">{j.use(use.reads, use.agentWrites, use.humanWrites, use.investigations, use.inspections)}</p>
      )}
      {items === 'error' && (
        <p className="kpi-empty" role="alert">
          {j.loadFailed}
        </p>
      )}
      {failed && (
        <p className="kpi-empty" role="alert">
          {j.saveFailed}
        </p>
      )}
      {Array.isArray(items) && list.length === 0 && editing !== 'new' && (
        <div className="journeys-empty">
          <p className="kpi-empty">{j.empty}</p>
          <button type="button" onClick={() => setEditing('new')}>
            <Plus aria-hidden />
            {j.add}
          </button>
        </div>
      )}
      <ol className="journey-list">
        {list.map((item, index) => {
          const expanded = open.has(item.id);
          return (
            <li key={item.id} className={`journey${item.archived ? ' is-archived' : ''}`}>
              {editing === item.id ? (
                <JourneyForm journey={item} busy={busy} onCancel={() => setEditing(undefined)} onSave={(title, body, tied) => change(item.id, { title, body, metrics: tied })} />
              ) : (
                <>
                  <div className="journey-row">
                    <button type="button" className="journey-title" aria-expanded={expanded} onClick={() => toggle(item.id)}>
                      {expanded ? <ChevronDown aria-hidden /> : <ChevronRight aria-hidden />}
                      <span className="journey-id">{item.id}</span>
                      {item.archived && (
                        <span className="journey-mark" role="img" title={j.archived} aria-label={j.archived}>
                          <ArchiveX aria-hidden />
                        </span>
                      )}
                      <span>{item.title}</span>
                    </button>
                    <div className="journey-actions">
                      <IconButton className="header-icon-btn" size="xs" label={j.up} disabled={busy || item.archived || index === 0} onClick={() => save(moved(list, index, -1).map(asInput))}>
                        <ArrowUp />
                      </IconButton>
                      <IconButton className="header-icon-btn" size="xs" label={j.down} disabled={busy || item.archived || index >= inUse - 1} onClick={() => save(moved(list, index, 1).map(asInput))}>
                        <ArrowDown />
                      </IconButton>
                      <IconButton className="header-icon-btn" size="xs" label={j.edit} disabled={busy} onClick={() => setEditing(item.id)}>
                        <Pencil />
                      </IconButton>
                      <IconButton className="header-icon-btn" size="xs" label={item.archived ? j.restore : j.archive} disabled={busy} onClick={() => archive(item.id, !item.archived)}>
                        {item.archived ? <ArchiveRestore /> : <Archive />}
                      </IconButton>
                    </div>
                  </div>
                  {!item.archived && (
                    <ul className="journey-metrics">
                      {(item.metrics ?? []).length === 0 && (
                        <li className="is-none">
                          <CircleDashed aria-hidden />
                          {j.notMeasured}
                        </li>
                      )}
                      {(item.metrics ?? []).map((name) =>
                        isKnown(name) ? (
                          <li key={name}>
                            {t.kpis.inspectMetrics[name]}
                            <span className="journey-metric-value">{metrics ? j.metricUse(metrics[name].uses, metrics[name].opportunities) : '—'}</span>
                          </li>
                        ) : (
                          <li key={name} className="is-unknown">
                            <TriangleAlert aria-hidden />
                            {j.unknownMetric(name)}
                          </li>
                        ),
                      )}
                    </ul>
                  )}
                  {expanded && (
                    <div className="journey-body">
                      {item.body ? <MarkdownSummary text={item.body} plainRefs /> : <p className="kpi-empty">{j.noBody}</p>}
                      <p className="kpi-note">{j.updated(item.updatedBy === 'human' ? j.byYou : item.updatedBy, when(item.updatedAt))}</p>
                    </div>
                  )}
                </>
              )}
            </li>
          );
        })}
      </ol>
      {inUse > 0 && untied(list).length > 0 && <p className="kpi-note">{j.untied(untied(list).map((m) => t.kpis.inspectMetrics[m]))}</p>}
      {editing === 'new' && <JourneyForm busy={busy} onCancel={() => setEditing(undefined)} onSave={(title, body, tied) => save([...list.filter((item) => !item.archived).map(asInput), { title, body, metrics: tied }, ...list.filter((item) => item.archived).map(asInput)])} />}
    </section>
  );
}

/** The project's critical user journeys inside the KPI panel: read, add, edit, reorder and archive. */
export function Journeys({ projectId, use, metrics }: { projectId: string; use?: KpiReport['journeys']; metrics?: KpiReport['metrics'] }) {
  const [items, setItems] = useState<Journey[] | 'error' | undefined>();
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [editing, setEditing] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const url = `${JOURNEYS_API_PATH}?${new URLSearchParams({ project: projectId })}`;

  useEffect(() => {
    let live = true;
    setItems(undefined);
    requestJson<JourneysInfo>(url).then(
      (info) => live && setItems(info.journeys),
      () => live && setItems('error'),
    );
    return () => {
      live = false;
    };
  }, [url]);

  const save = async (next: JourneyInput[]) => {
    setBusy(true);
    setFailed(false);
    try {
      setItems((await sendJson<JourneysInfo>('PUT', url, { journeys: next })).journeys);
      setEditing(undefined);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  const toggle = (id: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  return <JourneysView items={items} use={use} metrics={metrics} open={open} editing={editing} busy={busy} failed={failed} onToggle={toggle} onEdit={setEditing} onSave={(next) => void save(next)} />;
}
