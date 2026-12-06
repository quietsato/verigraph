import { useEffect, useId, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { FileText, Search, StickyNote } from 'lucide-react';
import { parseSearchQuery, searchMatchRanges, type SearchHit, type SearchResult } from '../graph/search.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { requestJson } from '../sse/http.ts';
import { SEARCH_API_PATH } from '../sse/protocol.ts';
import type { WorkspaceTarget } from '../sse/workspaceTarget.ts';
import { IconButton } from './IconButton.tsx';
import { InvestigationStatusIcon } from './InvestigationStatusIcon.tsx';
import { KIND_META } from './presentation.ts';

const DEBOUNCE_MS = 150;

type Row = { target: WorkspaceTarget; hit: SearchHit };

/** `text` with every query term wrapped in `<mark>`. */
function Highlighted({ text, terms }: { text: string; terms: readonly string[] }) {
  const parts = [];
  let from = 0;
  for (const [start, end] of searchMatchRanges(text, terms)) {
    if (start > from) parts.push(text.slice(from, start));
    parts.push(<mark key={start}>{text.slice(start, end)}</mark>);
    from = end;
  }
  parts.push(text.slice(from));
  return <>{parts}</>;
}

/**
 * Header button and `⌘K` / `Ctrl+K` dialog searching every investigation through `/api/search`.
 * Picking a row hands the investigation and the hit to `onOpen`, which navigates.
 */
export function SearchDialog({ onOpen }: { onOpen: (target: WorkspaceTarget, hit: SearchHit) => void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <>
      <IconButton className="header-icon-btn" label={t.search.open} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <Search />
      </IconButton>
      {open && (
        <SearchPanel
          onClose={() => setOpen(false)}
          onOpen={(target, hit) => {
            setOpen(false);
            onOpen(target, hit);
          }}
        />
      )}
    </>
  );
}

function SearchPanel({ onClose, onOpen }: { onClose: () => void; onOpen: (target: WorkspaceTarget, hit: SearchHit) => void }) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [result, setResult] = useState<SearchResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const listId = useId();
  const terms = parseSearchQuery(query);
  const trimmed = query.trim();

  // Hand focus back to whatever had it when the dialog closes.
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => previous?.focus();
  }, []);

  useEffect(() => {
    if (!trimmed) {
      setResult(null);
      setError(null);
      return;
    }
    const abort = new AbortController();
    const timer = setTimeout(() => {
      requestJson<SearchResult>(`${SEARCH_API_PATH}?q=${encodeURIComponent(trimmed)}`, { signal: abort.signal })
        .then((next) => {
          setResult(next);
          setError(null);
          setActive(0);
        })
        .catch((e: unknown) => {
          if (!abort.signal.aborted) setError(e instanceof Error ? e.message : String(e));
        });
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [trimmed]);

  const rows: Row[] = (result?.investigations ?? []).flatMap((inv) =>
    inv.hits.map((hit) => ({ target: { projectId: inv.projectId, investigationId: inv.investigationId }, hit })),
  );
  const optionId = (i: number) => `${listId}-${i}`;

  useEffect(() => {
    document.getElementById(optionId(active))?.scrollIntoView({ block: 'nearest' });
  });

  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (rows.length > 0) setActive((i) => (i + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length);
    } else if (e.key === 'Enter') {
      const row = rows[active];
      if (row) {
        e.preventDefault();
        onOpen(row.target, row.hit);
      }
    } else if (e.key === 'Tab') {
      // The input is the only stop in the dialog; the arrows move through the results.
      e.preventDefault();
    }
  };

  let index = 0;
  return createPortal(
    <div className="search-backdrop" onClick={onClose}>
      <div
        className="search-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={t.search.title}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
      >
        <div className="search-input-row">
          <Search className="icon-md" aria-hidden />
          <input
            className="search-input"
            type="search"
            role="combobox"
            aria-expanded={rows.length > 0}
            aria-controls={listId}
            aria-activedescendant={rows.length > 0 ? optionId(active) : undefined}
            aria-autocomplete="list"
            autoFocus
            spellCheck={false}
            placeholder={t.search.placeholder}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button type="button" className="search-esc" aria-label={t.search.close} title={t.search.close} onClick={onClose}>
            Esc
          </button>
        </div>
        {error ? (
          <p className="search-message is-error">{error}</p>
        ) : !trimmed ? (
          <p className="search-message">{t.search.hint}</p>
        ) : result && result.query.trim() === trimmed && rows.length === 0 ? (
          <p className="search-message">{t.search.noResults}</p>
        ) : null}
        <p className="visually-hidden" aria-live="polite" aria-atomic="true">
          {trimmed && result ? t.search.resultCount(result.total) : ''}
        </p>
        <ul id={listId} className="search-results" role="listbox" aria-label={t.search.title}>
          {(result?.investigations ?? []).map((inv, g) => (
            <li
              key={`${inv.projectId}/${inv.investigationId}`}
              role="group"
              aria-labelledby={`${listId}-g${g}`}
              className="search-group"
            >
              <div id={`${listId}-g${g}`} className="search-group-head">
                <InvestigationStatusIcon status={inv.status} />
                <span className="search-group-title">{inv.title}</span>
                <span className="search-group-project">{inv.projectName}</span>
                {inv.status === 'archived' && <span className="search-group-badge">{t.workspace.status.archived}</span>}
                {inv.hitCount > inv.hits.length && (
                  <span className="search-group-more">{t.search.moreHits(inv.hitCount - inv.hits.length)}</span>
                )}
              </div>
              <ul role="presentation" className="search-hits">
                {inv.hits.map((hit) => {
                  const i = index++;
                  const Icon = hit.type === 'node' ? KIND_META[hit.kind].icon : hit.type === 'memo' ? StickyNote : FileText;
                  const label =
                    hit.type === 'node' ? t.kind[hit.kind] : hit.type === 'memo' ? t.search.memo : t.search.investigationTitle;
                  return (
                    <li
                      key={hit.type === 'investigation' ? 'title' : `${hit.type}:${hit.id}`}
                      id={optionId(i)}
                      role="option"
                      aria-selected={i === active}
                      className={`search-hit ${i === active ? 'is-active' : ''}`}
                      onMouseMove={() => setActive(i)}
                      onClick={() => onOpen({ projectId: inv.projectId, investigationId: inv.investigationId }, hit)}
                    >
                      <Icon className="search-hit-icon" aria-hidden />
                      {hit.type === 'node' ? (
                        <span className="search-hit-id">
                          <span className="visually-hidden">{label} </span>
                          {hit.id}
                        </span>
                      ) : hit.type === 'memo' ? (
                        <span className="search-hit-id">{label}</span>
                      ) : (
                        <span className="visually-hidden">{label}</span>
                      )}
                      <span className="search-hit-body">
                        {hit.type !== 'memo' && (
                          <span className="search-hit-title">
                            <Highlighted text={hit.title} terms={terms} />
                          </span>
                        )}
                        {hit.type !== 'investigation' && hit.snippet && (
                          <span className={`search-hit-snippet${hit.type === 'memo' ? ' is-memo' : ''}`}>
                            <Highlighted text={hit.snippet} terms={terms} />
                          </span>
                        )}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
        </ul>
        {rows.length > 0 && (
          <div className="search-footer" aria-hidden>
            <span>
              <kbd>↑↓</kbd> {t.search.keyMove}
            </span>
            <span>
              <kbd>Enter</kbd> {t.search.keyOpen}
            </span>
            <span>
              <kbd>Esc</kbd> {t.search.close}
            </span>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
