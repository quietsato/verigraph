import { CheckCheck, History } from 'lucide-react';
import type { SinceChange } from '../graph/changesSince.ts';
import { useI18n } from '../i18n/I18nContext.tsx';

/** Ids listed before the rest folds into a count; the canvas marks every one of them anyway. */
const MAX_CHIPS = 14;

/** Which nodes changed since the reader last marked the investigation as seen, over the canvas. Nothing when none did. */
export function SinceBar({
  changes,
  onMarkSeen,
  onSelect,
}: {
  changes: ReadonlyMap<string, SinceChange>;
  onMarkSeen: () => void;
  onSelect: (id: string) => void;
}) {
  const { t } = useI18n();
  if (changes.size === 0) return null;
  // Added first, as the counts read.
  const isAdded = (id: string) => changes.get(id)!.kind === 'added';
  const ids = [...[...changes.keys()].filter(isAdded), ...[...changes.keys()].filter((id) => !isAdded(id))];
  const added = ids.filter(isAdded).length;
  return (
    <div className="since-bar" role="group" aria-label={t.since.region} title={t.since.region}>
      <History className="icon-xs" aria-hidden />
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
      <button type="button" className="since-seen-btn" onClick={onMarkSeen}>
        <CheckCheck className="icon-xs" aria-hidden />
        {t.since.markSeen}
      </button>
    </div>
  );
}
