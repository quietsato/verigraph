import type { CSSProperties } from 'react';
import type { GraphEvent } from '../domain/events.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { actorLabel } from '../graph/filter.ts';
import { eventDay, formatEventTime, summarizeEvent } from './eventSummary.ts';
import { EVENT_TYPE_META } from './presentation.ts';
import { RichNodeText } from './RichNodeText.tsx';

interface EventLogProps {
  /** Newest first. */
  events: readonly GraphEvent[];
  received: number;
  ignored: number;
  version: number;
  lastSeq: number;
  selectedId: string | null;
  onSelectNode: (id: string) => void;
}

/** The event stream, shown full height in the side panel's events tab. */
export function EventLog({
  events,
  received,
  ignored,
  version,
  lastSeq,
  selectedId,
  onSelectNode,
}: EventLogProps) {
  const { t, locale, content: localize } = useI18n();
  return (
    <section className="event-log" aria-label={t.eventLog.region}>
      <header className="event-log-header">
        <div className="event-log-heading">
          <span className="event-log-title">{t.eventLog.title}</span>
          <span className="event-log-cursor">
            v{version} · seq {lastSeq}
          </span>
        </div>
        <span className="event-log-meta">{t.eventLog.meta(received, ignored, events.length)}</span>
      </header>
      {events.length === 0 ? (
        <p className="event-log-empty">{t.eventLog.empty}</p>
      ) : (
        <ol className="event-log-list">
          {events.map((event, index) => {
            // Newest first: a day heading opens each run of events from the same local day.
            const day = eventDay(event.timestamp, locale);
            const previousDay = index > 0 ? eventDay(events[index - 1]!.timestamp, locale) : null;
            const showDay = day !== null && day.key !== previousDay?.key;
            const { text, nodeId } = summarizeEvent(event, t, localize);
            const meta = EVENT_TYPE_META[event.type];
            const actor = event.actor ? actorLabel(event.actor) : null;
            const content = (
              <>
                <span className="event-seq">#{event.seq}</span>
                <span className="event-pill" style={{ '--pill-color': meta.color } as CSSProperties}>
                  {meta.label}
                </span>
                <span className="event-target">
                  {/* Only node-scoped events carry IDs; edge IDs and snapshot counts stay plain. */}
                  {nodeId ? <RichNodeText text={text} placement="left" /> : text}
                </span>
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
              </>
            );
            // The row is a plain container so the NodeRefTag buttons inside stay valid,
            // individually focusable HTML. Clicking elsewhere on the row is a mouse shortcut.
            return (
              <li key={event.id}>
                {showDay && <h3 className="event-day">{day.label}</h3>}
                <div
                  className={`event-row ${nodeId ? 'is-clickable' : ''} ${nodeId && nodeId === selectedId ? 'is-selected' : ''}`}
                  onClick={nodeId ? () => onSelectNode(nodeId) : undefined}
                  title={nodeId ? t.eventLog.select(nodeId) : undefined}
                >
                  {content}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
