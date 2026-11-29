import type { CSSProperties } from 'react';
import { X } from 'lucide-react';
import type { GraphEvent } from '../domain/events';
import { useI18n } from '../i18n/I18nContext';
import { formatEventTime, summarizeEvent } from './eventSummary';
import { EVENT_TYPE_META } from './presentation';

interface EventLogProps {
  /** Newest first. */
  events: readonly GraphEvent[];
  received: number;
  ignored: number;
  selectedId: string | null;
  onSelectNode: (id: string) => void;
  onClose: () => void;
}

export function EventLog({ events, received, ignored, selectedId, onSelectNode, onClose }: EventLogProps) {
  const { t, content: localize } = useI18n();
  return (
    <section className="event-log" aria-label={t.eventLog.region}>
      <header className="event-log-header">
        <span className="event-log-title">{t.eventLog.title}</span>
        <span className="event-log-meta">
          {t.eventLog.meta(received, ignored, events.length)}
        </span>
        <button type="button" className="icon-btn" onClick={onClose} aria-label={t.eventLog.close}>
          <X size={14} />
        </button>
      </header>
      {events.length === 0 ? (
        <p className="event-log-empty">{t.eventLog.empty}</p>
      ) : (
        <ol className="event-log-list">
          {events.map((event) => {
            const { text, nodeId } = summarizeEvent(event, t, localize);
            const meta = EVENT_TYPE_META[event.type];
            const content = (
              <>
                <span className="event-seq">#{event.seq}</span>
                <span className="event-pill" style={{ '--pill-color': meta.color } as CSSProperties}>
                  {meta.label}
                </span>
                <span className="event-target">{text}</span>
                <time className="event-time" dateTime={event.timestamp}>
                  {formatEventTime(event.timestamp)}
                </time>
              </>
            );
            return (
              <li key={event.id}>
                {nodeId ? (
                  <button
                    type="button"
                    className={`event-row is-clickable ${nodeId === selectedId ? 'is-selected' : ''}`}
                    onClick={() => onSelectNode(nodeId)}
                    title={t.eventLog.select(nodeId)}
                  >
                    {content}
                  </button>
                ) : (
                  <div className="event-row">{content}</div>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
