import { ChevronDown, RotateCcw, Search, Users, X } from 'lucide-react';
import {
  HYPOTHESIS_STATUSES,
  NODE_KINDS,
  type HypothesisStatus,
  type NodeKind,
} from '../domain/types';
import type { ActorMeta } from '../domain/workspace';
import { actorLabel, isDefaultFilter, type GraphFilter, type GraphStats } from '../graph/filter';
import { useI18n } from '../i18n/I18nContext';
import { KIND_META } from './presentation';

interface FilterBarProps {
  filter: GraphFilter;
  stats: GraphStats;
  visibleCount: number;
  /** Sessions that wrote nodes in this graph; the session filter only appears for two or more. */
  sessions: readonly ActorMeta[];
  onFilterChange: (filter: GraphFilter) => void;
  onReset: () => void;
}

/** Row 2: what to show. Viewport controls (fit, direction) live on the canvas. */
export function FilterBar({ filter, stats, visibleCount, sessions, onFilterChange, onReset }: FilterBarProps) {
  const { t } = useI18n();
  const toggleStatus = (status: HypothesisStatus) =>
    onFilterChange({ ...filter, statuses: { ...filter.statuses, [status]: !filter.statuses[status] } });

  const toggleKind = (kind: NodeKind) =>
    onFilterChange({ ...filter, kinds: { ...filter.kinds, [kind]: !filter.kinds[kind] } });

  const totalNodes = NODE_KINDS.reduce((sum, k) => sum + stats.kinds[k], 0);

  return (
    <div className="filter-bar" role="toolbar" aria-label={t.filter.toolbar}>
      <label className="search-box">
        <Search size={12} />
        <input
          type="search"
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
            <X size={11} />
          </button>
        )}
      </label>

      <span className="bar-sep" aria-hidden />

      <div className="filter-group" role="group" aria-label={t.filter.kind}>
        {NODE_KINDS.map((kind) => {
          const Icon = KIND_META[kind].icon;
          const on = filter.kinds[kind];
          return (
            <button
              key={kind}
              type="button"
              className={`chip ${on ? 'is-on' : 'is-off'}`}
              aria-pressed={on}
              onClick={() => toggleKind(kind)}
              title={on ? t.filter.hideChip(t.kind[kind]) : t.filter.showChip(t.kind[kind])}
            >
              <Icon size={12} strokeWidth={2} />
              <span className="chip-label">{t.kind[kind]}</span>
              <span className="chip-count">{stats.kinds[kind]}</span>
            </button>
          );
        })}
      </div>

      <span className="bar-sep" aria-hidden />

      <div className="filter-group" role="group" aria-label={t.filter.status}>
        {HYPOTHESIS_STATUSES.map((status) => {
          const on = filter.statuses[status];
          return (
            <button
              key={status}
              type="button"
              className={`chip status-${status} ${on ? 'is-on' : 'is-off'}`}
              aria-pressed={on}
              onClick={() => toggleStatus(status)}
              disabled={!filter.kinds.hypothesis}
              title={on ? t.filter.hideChip(t.status[status]) : t.filter.showChip(t.status[status])}
            >
              <span className="status-dot" />
              <span className="chip-label">{t.status[status]}</span>
              <span className="chip-count">{stats.statuses[status]}</span>
            </button>
          );
        })}
      </div>

      {(sessions.length >= 2 || filter.sessionId !== null) && (
        <>
          <span className="bar-sep" aria-hidden />
          <label className={`session-select ${filter.sessionId !== null ? 'is-filtered' : ''}`} title={t.filter.session}>
            <Users size={12} aria-hidden />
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
            <ChevronDown size={11} aria-hidden />
          </label>
        </>
      )}

      <div className="bar-spacer" />

      {!isDefaultFilter(filter) && (
        <button type="button" className="btn btn-quiet" onClick={onReset} title={t.filter.resetTitle}>
          <RotateCcw size={12} />
          {t.filter.reset}
        </button>
      )}

      <span className="visible-count" title={t.filter.visibleTitle}>
        {visibleCount}/{totalNodes}
      </span>
    </div>
  );
}
