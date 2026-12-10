import { useEffect, useId, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { FileText, Regex, Search, SpellCheck, StickyNote } from 'lucide-react';
import { compileSearchRegex, SearchQueryError, type MatchRange, type SearchHit, type SearchMode, type SearchResult } from '../graph/search.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { loadSearchMode, saveSearchMode } from '../layout/panelPrefs.ts';
import { requestJson } from '../sse/http.ts';
import { SEARCH_API_PATH } from '../sse/protocol.ts';
import type { WorkspaceTarget } from '../sse/workspaceTarget.ts';
import { IconButton } from './IconButton.tsx';
import { InvestigationStatusIcon } from './InvestigationStatusIcon.tsx';
import { KIND_META } from './presentation.ts';
import { isImeKey } from './keys.ts';

const DEBOUNCE_MS = 150;

const errorCode = (e: unknown): string | undefined => (e as { code?: unknown } | null)?.code as string | undefined;

type Row = { target: WorkspaceTarget; hit: SearchHit };

/** `text` with every range the server marked wrapped in `<mark>`. */
function Highlighted({ text, marks = [] }: { text: string; marks?: readonly MatchRange[] }) {
  const parts = [];
  let from = 0;
  for (const [start, end] of marks) {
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
      if (isImeKey(e) || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'k') return;
      // Only the topmost modal takes keys: search would open beneath a native dialog's top layer,
      // and over another modal its Escape would also close the one behind.
      const modal = document.querySelector('dialog:modal, [aria-modal="true"]');
      if (modal && !modal.classList.contains('search-dialog')) return;
      e.preventDefault();
      setOpen(true);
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
  const [mode, setMode] = useState<SearchMode>(loadSearchMode);
  const listId = useId();
  const trimmed = query.trim();
  // A pattern that does not compile is caught here, before it reaches the server.
  let patternError: string | null = null;
  if (mode === 'regex' && trimmed) {
    try {
      compileSearchRegex(trimmed);
    } catch (e) {
      if (!(e instanceof SearchQueryError)) throw e;
      patternError = t.search.invalidPattern(e.reason);
    }
  }

  /** Turns `next` on, or back to exact matching when it is already on. */
  const toggleMode = (next: SearchMode) => {
    const chosen = mode === next ? 'exact' : next;
    setMode(chosen);
    saveSearchMode(chosen);
  };

  // Hand focus back to whatever had it when the dialog closes.
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => previous?.focus();
  }, []);

  useEffect(() => {
    if (!trimmed || patternError) {
      setResult(null);
      setError(null);
      return;
    }
    const abort = new AbortController();
    const timer = setTimeout(() => {
      const params = new URLSearchParams({ q: trimmed, ...(mode === 'exact' ? {} : { mode }) });
      requestJson<SearchResult>(`${SEARCH_API_PATH}?${params}`, { signal: abort.signal })
        .then((next) => {
          setResult(next);
          setError(null);
          setActive(0);
        })
        .catch((e: unknown) => {
          if (abort.signal.aborted) return;
          setResult(null);
          setError(errorCode(e) === 'TIMEOUT' ? t.search.patternTimeout : e instanceof Error ? e.message : String(e));
        });
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [trimmed, mode, patternError !== null]);

  const rows: Row[] = (result?.investigations ?? []).flatMap((inv) =>
    inv.hits.map((hit) => ({ target: { projectId: inv.projectId, investigationId: inv.investigationId }, hit })),
  );
  const optionId = (i: number) => `${listId}-${i}`;

  useEffect(() => {
    document.getElementById(optionId(active))?.scrollIntoView({ block: 'nearest' });
  });

  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (isImeKey(e)) return;
    const onInput = e.target instanceof HTMLInputElement;
    if (e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey && (e.code === 'KeyF' || e.code === 'KeyR')) {
      // `code`, not `key`: Option+F types `ƒ` on a Mac.
      e.preventDefault();
      toggleMode(e.code === 'KeyF' ? 'fuzzy' : 'regex');
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    } else if (onInput && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      if (rows.length > 0) setActive((i) => (i + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length);
    } else if (onInput && e.key === 'Enter') {
      const row = rows[active];
      if (row) {
        e.preventDefault();
        onOpen(row.target, row.hit);
      }
    } else if (e.key === 'Tab') {
      // Keep focus inside the dialog: the input and the buttons beside it; the arrows move through the results.
      e.preventDefault();
      const stops = [...e.currentTarget.querySelectorAll<HTMLElement>('.search-input-row input, .search-input-row button')];
      const i = stops.indexOf(document.activeElement as HTMLElement);
      stops[(i + (e.shiftKey ? stops.length - 1 : 1)) % stops.length]?.focus();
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
            aria-invalid={patternError !== null}
            aria-describedby={patternError || error ? `${listId}-error` : undefined}
            autoFocus
            spellCheck={false}
            placeholder={t.search.placeholder}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className="search-modes" role="group" aria-label={t.search.modes}>
            <button
              type="button"
              className="search-mode"
              aria-pressed={mode === 'fuzzy'}
              title={t.search.fuzzyTitle}
              onClick={() => toggleMode('fuzzy')}
            >
              <SpellCheck aria-hidden />
              {t.search.fuzzy}
            </button>
            <button
              type="button"
              className="search-mode"
              aria-pressed={mode === 'regex'}
              title={t.search.regexTitle}
              onClick={() => toggleMode('regex')}
            >
              <Regex aria-hidden />
              {t.search.regex}
            </button>
          </div>
          <button type="button" className="search-esc" aria-label={t.search.close} title={t.search.close} onClick={onClose}>
            Esc
          </button>
        </div>
        {patternError || error ? (
          <p id={`${listId}-error`} className="search-message is-error" role="alert">
            {patternError ?? error}
          </p>
        ) : !trimmed ? (
          <p className="search-message">{mode === 'fuzzy' ? t.search.fuzzyHint : mode === 'regex' ? t.search.regexHint : t.search.hint}</p>
        ) : result && result.query.trim() === trimmed && result.mode === mode && rows.length === 0 ? (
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
                <InvestigationStatusIcon status={inv.status} titled />
                <span className="search-group-title">{inv.title}</span>
                <span className="search-group-project">{inv.projectName}</span>
                {inv.status === 'archived' && <span className="search-group-badge" aria-hidden>{t.workspace.status.archived}</span>}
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
                            <Highlighted text={hit.title} marks={hit.titleMarks} />
                          </span>
                        )}
                        {hit.type !== 'investigation' && hit.snippet && (
                          <span className={`search-hit-snippet${hit.type === 'memo' ? ' is-memo' : ''}`}>
                            <Highlighted text={hit.snippet} marks={hit.snippetMarks} />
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
