import { CheckCheck, ChevronDown, ChevronUp, History, LocateFixed } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { GraphNode } from '../domain/types.ts';
import type { SinceChange } from '../graph/changesSince.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { ChangedFields } from './FieldDiff.tsx';

/** Ids listed before the rest folds into a count; the canvas marks every one of them anyway. */
const MAX_CHIPS = 14;

interface Props {
  changes: ReadonlyMap<string, SinceChange>;
  /** The graph's nodes by id, for the titles and the current text. */
  nodes: Readonly<Record<string, GraphNode>>;
  onMarkSeen: () => void;
  onSelect: (id: string) => void;
  /** The reader opened the list. */
  onListOpen?: () => void;
  /** Shown while the list is open, between the buttons and the list. */
  feedback?: ReactNode;
}

/** Which nodes changed since the reader last marked the investigation as seen, over the canvas. Nothing when none did. */
export function SinceBar({ onListOpen, ...props }: Props) {
  const [open, setOpen] = useState(false);
  const toggle = () => {
    if (!open) onListOpen?.();
    setOpen(!open);
  };
  return <SinceBarView {...props} open={open} onToggle={toggle} />;
}

/** The bar itself. Closed, it lists the changed ids; open, it lists every change with its title and diff, so they read in one place. */
export function SinceBarView({ changes, nodes, onMarkSeen, onSelect, open, onToggle, feedback }: Omit<Props, 'onListOpen'> & { open: boolean; onToggle: () => void }) {
  const { t } = useI18n();
  if (changes.size === 0) return null;
  // Added first, as the counts read.
  const isAdded = (id: string) => changes.get(id)!.kind === 'added';
  const ids = [...[...changes.keys()].filter(isAdded), ...[...changes.keys()].filter((id) => !isAdded(id))];
  const added = ids.filter(isAdded).length;
  /** What a chip says before it is opened: the title, and which fields changed. */
  const hint = (id: string) => {
    const change = changes.get(id)!;
    const what = change.kind === 'added' ? t.since.addedOne : change.fields.map((f) => t.since.field[f]).join(', ');
    return [nodes[id]?.title, what].filter(Boolean).join(' · ');
  };
  return (
    <div className={`since-bar${open ? ' is-open' : ''}`} role="group" aria-label={t.since.region} title={t.since.region}>
      {/* Its own row, so it stays in place while the list under it scrolls. */}
      <div className="since-head">
        <History className="icon-xs" aria-hidden />
        <span className="since-count">
          {added > 0 && <span className="since-added">{t.since.added(added)}</span>}
          {ids.length - added > 0 && <span className="since-updated">{t.since.updated(ids.length - added)}</span>}
        </span>
        {!open && (
          <span className="since-chips">
            {ids.slice(0, MAX_CHIPS).map((id) => (
              <button key={id} type="button" className={`since-chip is-${changes.get(id)!.kind}`} title={hint(id)} onClick={() => onSelect(id)}>
                {id}
              </button>
            ))}
            {ids.length > MAX_CHIPS && <span className="since-more">+{ids.length - MAX_CHIPS}</span>}
          </span>
        )}
        {/* One group, so the two buttons keep their place at the right edge and wrap together. */}
        <span className="since-actions">
          <button type="button" className="since-seen-btn" aria-expanded={open} onClick={onToggle}>
            {open ? <ChevronUp className="icon-xs" aria-hidden /> : <ChevronDown className="icon-xs" aria-hidden />}
            {open ? t.since.hideList : t.since.showList}
          </button>
          <button type="button" className="since-seen-btn" onClick={onMarkSeen}>
            <CheckCheck className="icon-xs" aria-hidden />
            {t.since.markSeen}
          </button>
        </span>
      </div>
      {open && feedback}
      {open && (
        // An empty title, so the bar's own tooltip does not sit over the text being read.
        <ul className="since-list" title="">
          {ids.map((id) => {
            const change = changes.get(id)!;
            const node = nodes[id];
            return (
              <li key={id} className={`since-item is-${change.kind}`}>
                <button type="button" className="since-item-head" title={t.since.showNode} onClick={() => onSelect(id)}>
                  <span className="since-item-id">{id}</span>
                  <span className="since-item-title">{node?.title}</span>
                  <LocateFixed className="icon-xs since-item-go" aria-hidden />
                </button>
                {change.kind === 'updated' && node ? (
                  <ChangedFields change={change} node={node} keep={40} />
                ) : (
                  <div className="since-before-label">{t.since.addedOne}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
