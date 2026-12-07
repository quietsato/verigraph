import { CheckCheck, Clock, Eye, History, Zap } from 'lucide-react';
import { SINCE_MODES, type SinceChange, type SinceMode } from '../graph/changesSince.ts';
import { useI18n } from '../i18n/I18nContext.tsx';

const MODE_ICON = { seen: Eye, burst: Zap, window: Clock } as const;
/** Ids listed before the rest folds into a count; the canvas marks every one of them anyway. */
const MAX_CHIPS = 14;

/**
 * Spike: which nodes changed since the baseline, over the canvas. The mode
 * switch picks the baseline so the three ways can be compared in real use.
 */
export function SinceBar({
  mode,
  onModeChange,
  changes,
  onMarkSeen,
  onSelect,
}: {
  mode: SinceMode;
  onModeChange: (mode: SinceMode) => void;
  changes: ReadonlyMap<string, SinceChange>;
  onMarkSeen: () => void;
  onSelect: (id: string) => void;
}) {
  const { t } = useI18n();
  // Added first, as the counts read.
  const isAdded = (id: string) => changes.get(id)!.kind === 'added';
  const ids = [...[...changes.keys()].filter(isAdded), ...[...changes.keys()].filter((id) => !isAdded(id))];
  const added = ids.filter(isAdded).length;
  return (
    <div className="since-bar" role="group" aria-label={t.since.region}>
      <History className="icon-xs" aria-hidden />
      <div className="since-modes">
        {SINCE_MODES.map((m) => {
          const Icon = MODE_ICON[m];
          return (
            <button
              key={m}
              type="button"
              className={`since-mode ${m === mode ? 'is-active' : ''}`}
              aria-pressed={m === mode}
              title={t.since.modeTitle[m]}
              onClick={() => onModeChange(m)}
            >
              <Icon className="icon-xs" aria-hidden />
              {t.since.mode[m]}
            </button>
          );
        })}
      </div>
      {ids.length === 0 ? (
        <span className="since-none">{t.since.none}</span>
      ) : (
        <>
          <span className="since-count">
            {added > 0 && <span className="since-added">{t.since.added(added)}</span>}
            {ids.length - added > 0 && <span className="since-updated">{t.since.updated(ids.length - added)}</span>}
          </span>
          <span className="since-chips">
            {ids.slice(0, MAX_CHIPS).map((id) => (
              <button key={id} type="button" className={`since-chip is-${changes.get(id)!.kind}`} onClick={() => onSelect(id)}>
                {id}
              </button>
            ))}
            {ids.length > MAX_CHIPS && <span className="since-more">+{ids.length - MAX_CHIPS}</span>}
          </span>
        </>
      )}
      {mode === 'seen' && ids.length > 0 && (
        <button type="button" className="since-seen-btn" onClick={onMarkSeen}>
          <CheckCheck className="icon-xs" aria-hidden />
          {t.since.markSeen}
        </button>
      )}
    </div>
  );
}
