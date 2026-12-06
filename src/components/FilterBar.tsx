import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, EyeOff, RotateCcw, Search, SlidersHorizontal, Users, X } from 'lucide-react';
import {
  HYPOTHESIS_STATUSES,
  NODE_KINDS,
  type HypothesisStatus,
  type NodeKind,
} from '../domain/types.ts';
import type { ActorMeta } from '../domain/workspace.ts';
import {
  actorLabel,
  clearActiveFilter,
  isDefaultFilter,
  listActiveFilters,
  selectFilterOption,
  type ActiveFilter,
  type GraphFilter,
  type GraphStats,
} from '../graph/filter.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { KIND_META } from './presentation.ts';
import { isImeKey } from './keys.ts';

interface FilterBarProps {
  filter: GraphFilter;
  stats: GraphStats;
  visibleCount: number;
  /** Sessions that wrote nodes in this graph; the session filter only appears for two or more. */
  sessions: readonly ActorMeta[];
  onFilterChange: (filter: GraphFilter) => void;
  onReset: () => void;
}

/**
 * Floating toolbar over the canvas: search, a filters popover, a one-click
 * toggle for invalidated hypotheses, and summary chips only while something is filtered.
 */
export function FilterBar({ filter, stats, visibleCount, sessions, onFilterChange, onReset }: FilterBarProps) {
  const { t } = useI18n();
  const [popoverOpen, setPopoverOpen] = useState(false);
  const closePopover = useCallback(() => setPopoverOpen(false), []);
  const popoverId = useId();

  const active = listActiveFilters(filter);
  const filtered = !isDefaultFilter(filter);
  const totalNodes = NODE_KINDS.reduce((sum, k) => sum + stats.kinds[k], 0);
  const invalidatedHidden = !filter.statuses.invalidated;
  const showInvalidatedToggle = stats.statuses.invalidated > 0 || invalidatedHidden;
  // The quick toggle already shows this restriction, so the summary does not repeat it.
  const summary = active.filter((a) => !(a.type === 'status' && a.status === 'invalidated' && showInvalidatedToggle));

  const toggleStatus = (status: HypothesisStatus) =>
    onFilterChange({ ...filter, statuses: { ...filter.statuses, [status]: !filter.statuses[status] } });

  const activeLabel = (a: ActiveFilter): string => {
    switch (a.type) {
      case 'kind':
        return t.filter.hiddenChip(t.kind[a.kind]);
      case 'status':
        return t.filter.hiddenChip(t.status[a.status]);
      case 'session': {
        const actor = sessions.find((s) => s.sessionId === a.sessionId);
        return t.filter.sessionChip(actor ? actorLabel(actor) : a.sessionId);
      }
    }
  };

  return (
    <div className="canvas-toolbar-layer">
      <div className="filter-bar" role="toolbar" aria-label={t.filter.toolbar}>
        <label className="search-box">
          <Search aria-hidden />
          <input
            type="search"
            spellCheck={false}
            placeholder={t.filter.searchPlaceholder}
            value={filter.search}
            onChange={(e) => onFilterChange({ ...filter, search: e.target.value })}
            aria-label={t.filter.searchLabel}
          />
          {filter.search && (
            <button
              type="button"
              className="search-clear"
              aria-label={t.filter.clearSearch}
              onClick={() => onFilterChange({ ...filter, search: '' })}
            >
              <X className="icon-xs" />
            </button>
          )}
        </label>

        <div className="filter-popover-anchor">
          <button
            type="button"
            className={`btn btn-quiet filter-toggle ${FILTER_TOGGLE_CLASS} ${popoverOpen || active.length > 0 ? 'is-active' : ''}`}
            aria-haspopup="dialog"
            aria-expanded={popoverOpen}
            aria-controls={popoverOpen ? popoverId : undefined}
            title={t.filter.filtersTitle}
            onClick={() => setPopoverOpen((v) => !v)}
          >
            <SlidersHorizontal aria-hidden />
            {t.filter.openFilters}
            {active.length > 0 && (
              <span className="filter-count-badge" aria-label={t.filter.activeCount(active.length)}>
                {active.length}
              </span>
            )}
          </button>
          {popoverOpen && (
            <FilterPopover
              id={popoverId}
              filter={filter}
              stats={stats}
              sessions={sessions}
              filtered={filtered}
              onFilterChange={onFilterChange}
              onReset={onReset}
              onClose={closePopover}
            />
          )}
        </div>

        {showInvalidatedToggle && (
          <button
            type="button"
            className={`chip status-invalidated quick-toggle ${invalidatedHidden ? 'is-on' : ''}`}
            aria-pressed={invalidatedHidden}
            disabled={!filter.kinds.hypothesis}
            onClick={() => toggleStatus('invalidated')}
            title={invalidatedHidden ? t.filter.showInvalidatedTitle : t.filter.hideInvalidatedTitle}
          >
            <EyeOff className="icon-xs" aria-hidden />
            <span className="chip-label">{t.filter.hideInvalidated}</span>
            <span className="chip-count">{stats.statuses.invalidated}</span>
          </button>
        )}

        {summary.length > 0 && (
          <ul className="filter-summary" aria-label={t.filter.activeCount(active.length)}>
            {summary.map((a) => {
              const label = activeLabel(a);
              return (
                <li key={`${a.type}:${a.type === 'kind' ? a.kind : a.type === 'status' ? a.status : a.sessionId}`}>
                  <button
                    type="button"
                    className="filter-summary-chip"
                    onClick={() => onFilterChange(clearActiveFilter(filter, a))}
                    aria-label={t.filter.removeFilter(label)}
                    title={t.filter.removeFilter(label)}
                  >
                    <span className="filter-summary-label">{label}</span>
                    <X className="icon-xs" aria-hidden />
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        {filtered && (
          <button type="button" className="btn btn-quiet filter-reset" onClick={onReset} title={t.filter.resetTitle}>
            <RotateCcw className="icon-xs" aria-hidden />
            {t.filter.reset}
          </button>
        )}

        <span className="visible-count" title={t.filter.visibleTitle}>
          {visibleCount}/{totalNodes}
        </span>
      </div>
    </div>
  );
}

/** Class on the filters button, so a click on it toggles instead of counting as an outside click. */
const FILTER_TOGGLE_CLASS = 'filter-popover-toggle';

interface FilterPopoverProps {
  id: string;
  filter: GraphFilter;
  stats: GraphStats;
  sessions: readonly ActorMeta[];
  filtered: boolean;
  onFilterChange: (filter: GraphFilter) => void;
  onReset: () => void;
  onClose: () => void;
}

type ClickModifiers = Pick<MouseEvent, 'metaKey' | 'ctrlKey' | 'shiftKey'>;
const additive = (e: ClickModifiers) => e.metaKey || e.ctrlKey || e.shiftKey;

/** Kind, hypothesis status and session filters, anchored below the filters button. */
function FilterPopover({ id, filter, stats, sessions, filtered, onFilterChange, onReset, onClose }: FilterPopoverProps) {
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Ignore Escape that cancels an IME conversion, e.g. in the search box.
      if (e.key === 'Escape' && !isImeKey(e)) onClose();
    };
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target;
      if (!(target instanceof Element)) return;
      if (ref.current?.contains(target) || target.closest(`.${FILTER_TOGGLE_CLASS}`)) return;
      onClose();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [onClose]);

  const selectKind = (kind: NodeKind, e: ClickModifiers) =>
    onFilterChange({ ...filter, kinds: selectFilterOption(filter.kinds, kind, additive(e)) });
  const selectStatus = (status: HypothesisStatus, e: ClickModifiers) =>
    onFilterChange({ ...filter, statuses: selectFilterOption(filter.statuses, status, additive(e)) });

  return (
    <div ref={ref} id={id} className="filter-popover" role="dialog" aria-modal="false" aria-label={t.filter.filtersTitle}>
      <div className="filter-popover-head">
        <span className="filter-popover-title">{t.filter.openFilters}</span>
        {filtered && (
          <button type="button" className="btn btn-quiet" onClick={onReset} title={t.filter.resetTitle}>
            <RotateCcw className="icon-xs" aria-hidden />
            {t.filter.reset}
          </button>
        )}
      </div>

      <section className="filter-popover-section">
        <h3 className="panel-eyebrow">{t.filter.kind}</h3>
        <div className="filter-group" role="group" aria-label={t.filter.kind}>
          {NODE_KINDS.map((kind) => {
            const Icon = KIND_META[kind].icon;
            const on = filter.kinds[kind];
            return (
              <button
                key={kind}
                type="button"
                className={`chip kind-${kind} ${on ? 'is-on' : 'is-off'}`}
                aria-pressed={on}
                onClick={(e) => selectKind(kind, e)}
                title={t.filter.onlyChip(t.kind[kind])}
              >
                <Icon className="icon-xs" strokeWidth={2} aria-hidden />
                <span className="chip-label">{t.kind[kind]}</span>
                <span className="chip-count">{stats.kinds[kind]}</span>
              </button>
            );
          })}
        </div>
      </section>

      <section className="filter-popover-section">
        <h3 className="panel-eyebrow">{t.filter.hypothesisStatus}</h3>
        <div className="filter-group" role="group" aria-label={t.filter.hypothesisStatus}>
          {HYPOTHESIS_STATUSES.map((status) => {
            const on = filter.statuses[status];
            return (
              <button
                key={status}
                type="button"
                className={`chip status-${status} ${on ? 'is-on' : 'is-off'}`}
                aria-pressed={on}
                onClick={(e) => selectStatus(status, e)}
                disabled={!filter.kinds.hypothesis}
                title={t.filter.onlyChip(t.status[status])}
              >
                <span className="status-dot" />
                <span className="chip-label">{t.status[status]}</span>
                <span className="chip-count">{stats.statuses[status]}</span>
              </button>
            );
          })}
        </div>
      </section>

      {(sessions.length >= 2 || filter.sessionId !== null) && (
        <section className="filter-popover-section">
          <h3 className="panel-eyebrow">{t.filter.session}</h3>
          <label className={`session-select ${filter.sessionId !== null ? 'is-filtered' : ''}`}>
            <Users className="icon-xs" aria-hidden />
            <span className="visually-hidden">{t.filter.session}</span>
            <select
              value={filter.sessionId ?? ''}
              onChange={(e) => onFilterChange({ ...filter, sessionId: e.target.value || null })}
            >
              <option value="">{t.filter.allSessions}</option>
              {sessions.map((actor) => (
                <option key={actor.sessionId} value={actor.sessionId}>
                  {actorLabel(actor)}
                </option>
              ))}
            </select>
            <ChevronDown className="icon-xs" aria-hidden />
          </label>
        </section>
      )}
    </div>
  );
}
