import { Check, ChevronDown, ClockArrowDown, Funnel, ListFilter, Milestone, RefreshCw, Users } from 'lucide-react';
import { useState } from 'react';
import { GRAPH_EVENT_TYPES, type GraphEvent, type GraphEventType } from '../domain/events.ts';
import type { GraphEdge, GraphNode } from '../domain/types.ts';
import { CHANGED_FIELDS, type ChangedField } from '../graph/changesSince.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { actorLabel } from '../graph/filter.ts';
import { loadEventsOldestFirst, saveEventsOldestFirst } from '../layout/panelPrefs.ts';
import { addedEdges, eventDay, eventTouches, filterEvents, foldOutdated, formatEventTime, onlyOutdatedMark, shownWrites, summarizeEvent, type Fold } from './eventSummary.ts';
import { EVENT_TYPE_META, REQUEST_KIND_META } from './presentation.ts';
import { FieldDiff } from './FieldDiff.tsx';
import type { RequestKind } from './eventSummary.ts';
import { RichNodeText } from './RichNodeText.tsx';

interface EventLogProps {
  /** Newest first. */
  events: readonly GraphEvent[];
  received: number;
  ignored: number;
  version: number;
  lastSeq: number;
  /** The node as it read just before each `node_updated` and `status_changed`, by event id; updates missing here list only the changed field names, and status changes show no diff. */
  before: ReadonlyMap<string, GraphNode>;
  selectedId: string | null;
  onSelectNode: (id: string) => void;
  /** Opens a changed field of a node in its details; absent leaves the field names as plain text. */
  onSelectField?: (nodeId: string, field: ChangedField) => void;
  /** Shows only this node's events, without the header, as the history in its details. */
  nodeId?: string;
}

/** The node at the far end of a link event from `id`, if the event is one. */
function otherEnd(event: GraphEvent, id: string, edges: ReadonlyMap<string, GraphEdge>): string | undefined {
  const edge = event.type === 'edge_added' ? event.payload.edge : event.type === 'edge_removed' ? edges.get(event.payload.edgeId) : undefined;
  if (!edge) return undefined;
  return edge.source === id ? edge.target : edge.source;
}

/** The event stream, shown full height in the side panel's events tab. */
/** Rows that take back a draft or a wait read struck through, like a removed link, since their text is what was taken back. */
const WITHDRAWN: ReadonlySet<RequestKind> = new Set(['answer_discarded', 'agent_draft_discarded', 'wait_cancelled']);

export function EventLog({
  events,
  received,
  ignored,
  version,
  lastSeq,
  before,
  selectedId,
  onSelectNode,
  onSelectField,
  nodeId: fixedId,
}: EventLogProps) {
  const { t, locale, content: localize } = useI18n();
  const read = (node: GraphNode, field: string): string => {
    const value = (node as unknown as Record<string, string | undefined>)[field] ?? '';
    if (field !== 'status') return value;
    return (t.status as Record<string, string>)[value] ?? (t.actionStatus as Record<string, string>)[value] ?? value;
  };
  const edges = addedEdges(events);
  const [type, setType] = useState<GraphEventType | ''>('');
  const [actorId, setActorId] = useState('');
  const [onlySelected, setOnlySelected] = useState(false);
  const types = GRAPH_EVENT_TYPES.filter((ty) => events.some((e) => e.type === ty));
  const actors = [...new Map(events.flatMap((e) => (e.actor ? [[e.actor.sessionId, e.actor] as const] : []))).values()];
  const focusId = fixedId ?? (onlySelected ? selectedId : null);
  const [milestones, setMilestones] = useState(false);
  const [storedOldest, setOldest] = useState(loadEventsOldestFirst);
  // A node's history has no header to switch it, so it keeps the default order.
  const oldest = !fixedId && storedOldest;
  const filtered = filterEvents(events, { type, actorId, nodeId: focusId }, edges);
  const writes = shownWrites(filtered, before, { milestones, oldest });
  const shown = writes.flat();
  /** One event; `sub` rows belong to the write above and drop its time and actor. */
  const row = (event: GraphEvent, sub: boolean, fold?: Fold) => {
    const override = fold?.text;
    const prev = event.type === 'node_updated' || event.type === 'status_changed' ? before.get(event.id) : undefined;
    const summary = summarizeEvent(event, t, localize, edges, prev);
    const meta = summary.kind ? REQUEST_KIND_META[summary.kind] : EVENT_TYPE_META[event.type];
    const Icon = fold ? (fold.set ? RefreshCw : Check) : meta.icon;
    const typeName = summary.kind ? t.events.update[summary.kind] : t.eventType[event.type];
    const text = override ?? summary.text;
    // In a node's history, rows about that node lead nowhere new: a link row leads to its other end instead.
    const nodeId = !fixedId || summary.nodeId !== fixedId ? summary.nodeId : otherEnd(event, fixedId, edges);
    const tone = fold ? (fold.set ? 'amber' : 'muted') : meta.tone;
    const actor = event.actor ? actorLabel(event.actor) : null;
    // A status change carries the summary every time and the details when it replaced them, so compare to keep what really changed; the status itself is in the text.
    const after = event.type === 'node_updated' ? event.payload.node : event.type === 'status_changed' && prev ? ({ ...prev, ...event.payload } as GraphNode) : undefined;
    const fields: readonly ChangedField[] = event.type === 'node_updated' ? CHANGED_FIELDS.filter((f) => f in event.payload.patch) : ['summary', 'detail'];
    const changed = prev && after ? fields.filter((f) => read(prev, f) !== read(after, f)) : [];
    // The row is a plain container so the NodeRefTag buttons inside stay valid,
    // individually focusable HTML. Clicking elsewhere on the row is a mouse shortcut.
    return (
      <div
        key={event.id}
        data-request={summary.kind}
        data-diff={changed.length > 0 ? '' : undefined}
        className={`event-row ${sub ? 'is-sub' : ''} ${event.type === 'edge_removed' || (summary.kind && WITHDRAWN.has(summary.kind)) ? 'is-removed' : ''} ${nodeId ? 'is-clickable' : ''} ${selectedId && !focusId && (fold ? fold.ids.includes(selectedId) : eventTouches(event, selectedId, edges)) ? 'is-selected' : ''}`}
        onClick={nodeId ? () => onSelectNode(nodeId) : undefined}
        title={nodeId ? t.eventLog.select(nodeId) : undefined}
      >
        <span className="event-seq">{fold?.seq ?? `#${event.seq}`}</span>
        <span className={`event-pill tone-${tone}`} title={`${typeName} · ${event.type}`} role="img" aria-label={typeName}>
          <Icon className="icon-xs" strokeWidth={2.25} aria-hidden />
        </span>
        <span className="event-target">
          {/* Only node-scoped events carry IDs; edge IDs and snapshot counts stay plain. */}
          {nodeId ? <RichNodeText text={text} placement="left" /> : text}
        </span>
        {!sub && (
          <span className="event-meta">
            {actor && (
              <span className="actor-chip" title={t.eventLog.actorTitle(actor)}>
                {actor}
              </span>
            )}
            <time className="event-time" dateTime={event.timestamp}>
              {formatEventTime(event.timestamp)}
            </time>
          </span>
        )}
        {prev && after && changed.length > 0 && (
          <div className="event-diff">
            {changed.map((field) => (
              <div key={field} className="event-diff-field">
                {onSelectField ? (
                  <button
                    type="button"
                    className="event-diff-label"
                    title={t.eventLog.showField(t.since.field[field])}
                    aria-label={t.eventLog.showField(t.since.field[field])}
                    onClick={(e) => {
                      // The row would select the node only; the field does that and more.
                      e.stopPropagation();
                      if (summary.nodeId) onSelectField(summary.nodeId, field);
                    }}
                  >
                    {t.since.field[field]}
                  </button>
                ) : (
                  <span className="event-diff-label">{t.since.field[field]}</span>
                )}
                <FieldDiff field={field} before={read(prev, field)} after={read(after, field)} keep={40} />
              </div>
            ))}
          </div>
        )}
      </div>
    );
  };
  return (
    <section
      className={`event-log ${fixedId ? 'is-node-history' : ''}`}
      data-milestones={milestones ? '' : undefined}
      data-oldest={oldest ? '' : undefined}
      aria-label={fixedId ? t.eventLog.nodeHistory : t.eventLog.region}>
      {!fixedId && (
        <header className="event-log-header">
          <div className="event-log-heading">
            <span className="event-log-title">{t.eventLog.title}</span>
            <span className="event-log-cursor">
              v{version} · seq {lastSeq}
            </span>
          </div>
          <span className="event-log-meta">
            {t.eventLog.meta(received, ignored, events.length)}
            {shown.length < events.length && ` · ${t.eventLog.filtered(shown.length, events.length)}`}
          </span>
          {events.length > 0 && (
            <div className="event-log-filters">
              <label className={`session-select ${type ? 'is-filtered' : ''}`}>
                <ListFilter className="icon-xs" aria-hidden />
                <span className="visually-hidden">{t.eventLog.typeFilter}</span>
                <select value={type} onChange={(e) => setType(e.target.value as GraphEventType | '')}>
                  <option value="">{t.eventLog.allTypes}</option>
                  {types.map((ty) => (
                    <option key={ty} value={ty}>
                      {t.eventType[ty]}
                    </option>
                  ))}
                </select>
                <ChevronDown className="icon-xs" aria-hidden />
              </label>
              {(actors.length >= 2 || actorId) && (
                <label className={`session-select ${actorId ? 'is-filtered' : ''}`}>
                  <Users className="icon-xs" aria-hidden />
                  <span className="visually-hidden">{t.filter.session}</span>
                  <select value={actorId} onChange={(e) => setActorId(e.target.value)}>
                    <option value="">{t.filter.allSessions}</option>
                    {actors.map((a) => (
                      <option key={a.sessionId} value={a.sessionId}>
                        {actorLabel(a)}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="icon-xs" aria-hidden />
                </label>
              )}
              <button
                type="button"
                className={`event-log-only-selected ${focusId ? 'is-filtered' : ''}`}
                aria-pressed={onlySelected}
                disabled={!selectedId}
                title={t.eventLog.selectedOnly(selectedId)}
                aria-label={t.eventLog.selectedOnly(selectedId)}
                onClick={() => setOnlySelected((v) => !v)}
              >
                <Funnel className="icon-xs" aria-hidden />
                {focusId}
              </button>
              <button
                type="button"
                className={`event-log-only-selected event-log-milestones ${milestones ? 'is-filtered' : ''}`}
                aria-pressed={milestones}
                title={t.eventLog.milestones}
                aria-label={t.eventLog.milestones}
                onClick={() => setMilestones((v) => !v)}
              >
                <Milestone className="icon-xs" aria-hidden />
              </button>
              <button
                type="button"
                className={`event-log-only-selected event-log-order ${oldest ? 'is-filtered' : ''}`}
                aria-pressed={oldest}
                title={t.eventLog.oldestFirst}
                aria-label={t.eventLog.oldestFirst}
                onClick={() => {
                  saveEventsOldestFirst(!oldest);
                  setOldest(!oldest);
                }}
              >
                <ClockArrowDown className="icon-xs" aria-hidden />
              </button>
            </div>
          )}
        </header>
      )}
      {events.length === 0 ? (
        <p className="event-log-empty">{t.eventLog.empty}</p>
      ) : shown.length === 0 ? (
        <p className="event-log-empty">{t.eventLog.noMatch}</p>
      ) : (
        <ol className="event-log-list">
          {writes.map((write, index) => {
            // A day heading opens each run of writes from the same local day, in either order.
            const lead = write[0]!;
            const day = eventDay(lead.timestamp, locale);
            const previousDay = index > 0 ? eventDay(writes[index - 1]![0]!.timestamp, locale) : null;
            const showDay = day !== null && day.key !== previousDay?.key;
            // Updates that only move the outdated mark fold into one line per direction.
            const marks = write.length > 1 ? write.filter((e) => onlyOutdatedMark(e, before.get(e.id))) : [];
            const rows = write.filter((e) => !(marks as readonly GraphEvent[]).includes(e));
            const folded = foldOutdated(marks, before, t.events);
            return (
              <li key={lead.id} className={write.length > 1 ? 'event-write' : undefined}>
                {showDay && <h3 className="event-day">{day.label}</h3>}
                {rows.length > 0
                  ? rows.map((event, i) => row(event, i > 0))
                    : row(lead, false, folded.shift())}
                {folded.map(({ seq, text, set, ids }) => (
                  <div key={text} className={`event-row is-sub is-folded ${selectedId && !focusId && ids.includes(selectedId) ? 'is-selected' : ''}`}>
                    <span className="event-seq">{seq}</span>
                    <span className={`event-pill ${set ? 'tone-amber' : 'tone-muted'}`} aria-hidden>
                      {set ? <RefreshCw className="icon-xs" strokeWidth={2.25} /> : <Check className="icon-xs" strokeWidth={2.25} />}
                    </span>
                    <span className="event-target">
                      <RichNodeText text={text} placement="left" />
                    </span>
                  </div>
                ))}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
