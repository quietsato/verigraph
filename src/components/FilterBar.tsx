import { ArrowDown, ArrowRight, EyeOff, Maximize, RotateCcw, Search, X } from 'lucide-react';
import {
  HYPOTHESIS_STATUSES,
  NODE_KINDS,
  type HypothesisStatus,
  type NodeKind,
} from '../domain/types';
import type { LayoutDirection } from '../graph/direction';
import { isDefaultFilter, type GraphFilter, type GraphStats } from '../graph/filter';
import { KIND_META, STATUS_META } from './presentation';

interface FilterBarProps {
  filter: GraphFilter;
  stats: GraphStats;
  visibleCount: number;
  direction: LayoutDirection;
  onFilterChange: (filter: GraphFilter) => void;
  onDirectionChange: (direction: LayoutDirection) => void;
  onFitView: () => void;
  onReset: () => void;
}

export function FilterBar({
  filter,
  stats,
  visibleCount,
  direction,
  onFilterChange,
  onDirectionChange,
  onFitView,
  onReset,
}: FilterBarProps) {
  const toggleStatus = (status: HypothesisStatus) =>
    onFilterChange({ ...filter, statuses: { ...filter.statuses, [status]: !filter.statuses[status] } });

  const toggleKind = (kind: NodeKind) =>
    onFilterChange({ ...filter, kinds: { ...filter.kinds, [kind]: !filter.kinds[kind] } });

  const hidingInvalidated = !filter.statuses.invalidated;
  const totalNodes = NODE_KINDS.reduce((sum, k) => sum + stats.kinds[k], 0);

  return (
    <div className="filter-bar" role="toolbar" aria-label="Graph filters">
      <div className="filter-group">
        <span className="filter-label">Kind</span>
        {NODE_KINDS.map((kind) => {
          const Icon = KIND_META[kind].icon;
          return (
            <button
              key={kind}
              type="button"
              className={`chip chip-kind kind-${kind} ${filter.kinds[kind] ? 'is-on' : 'is-off'}`}
              aria-pressed={filter.kinds[kind]}
              onClick={() => toggleKind(kind)}
            >
              <Icon size={12} strokeWidth={2.25} />
              {KIND_META[kind].label}
              <span className="chip-count">{stats.kinds[kind]}</span>
            </button>
          );
        })}
      </div>

      <div className="filter-divider" />

      <div className="filter-group">
        <span className="filter-label">Status</span>
        {HYPOTHESIS_STATUSES.map((status) => (
          <button
            key={status}
            type="button"
            className={`chip chip-status status-${status} ${filter.statuses[status] ? 'is-on' : 'is-off'}`}
            aria-pressed={filter.statuses[status]}
            onClick={() => toggleStatus(status)}
            disabled={!filter.kinds.hypothesis}
          >
            <span className="status-dot" />
            {STATUS_META[status].label}
            <span className="chip-count">{stats.statuses[status]}</span>
          </button>
        ))}
        <button
          type="button"
          className={`btn btn-ghost ${hidingInvalidated ? 'is-active' : ''}`}
          aria-pressed={hidingInvalidated}
          onClick={() => toggleStatus('invalidated')}
          title="Quickly hide ruled-out hypotheses"
        >
          <EyeOff size={13} />
          Hide invalidated
        </button>
      </div>

      <div className="filter-spacer" />

      <div className="filter-group">
        <label className="search-box">
          <Search size={13} />
          <input
            type="search"
            placeholder="Search id, title, summary, query…"
            value={filter.search}
            onChange={(e) => onFilterChange({ ...filter, search: e.target.value })}
            aria-label="Search nodes"
          />
          {filter.search && (
            <button
              type="button"
              className="search-clear"
              aria-label="Clear search"
              onClick={() => onFilterChange({ ...filter, search: '' })}
            >
              <X size={12} />
            </button>
          )}
        </label>

        <div className="segmented" role="group" aria-label="Layout direction">
          <button
            type="button"
            className={direction === 'RIGHT' ? 'is-on' : ''}
            aria-pressed={direction === 'RIGHT'}
            onClick={() => onDirectionChange('RIGHT')}
            title="Left → right"
          >
            <ArrowRight size={13} />
            LR
          </button>
          <button
            type="button"
            className={direction === 'DOWN' ? 'is-on' : ''}
            aria-pressed={direction === 'DOWN'}
            onClick={() => onDirectionChange('DOWN')}
            title="Top → bottom"
          >
            <ArrowDown size={13} />
            TB
          </button>
        </div>

        <button type="button" className="btn" onClick={onFitView} title="Fit graph to view">
          <Maximize size={13} />
          Fit
        </button>
        <button
          type="button"
          className="btn"
          onClick={onReset}
          disabled={isDefaultFilter(filter)}
          title="Reset all filters"
        >
          <RotateCcw size={13} />
          Reset
        </button>
        <span className="visible-count" title="Visible nodes / total nodes">
          {visibleCount}/{totalNodes}
        </span>
      </div>
    </div>
  );
}
