import { useEffect, useRef } from 'react';
import { MousePointerClick } from 'lucide-react';
import type { EdgeRelation, HypothesisStatus } from '../domain/types';
import { useI18n } from '../i18n/I18nContext';
import { RELATION_META } from './presentation';

/** Class on the `?` control button, so a click on it toggles instead of counting as an outside click. */
export const HELP_TOGGLE_CLASS = 'help-toggle';

/** Evidential relations first: they carry the signal colors. */
const LEGEND_RELATIONS: readonly EdgeRelation[] = ['supports', 'refutes', 'suggests', 'derives'];
/** Concluded first, then active, then open and rejected. */
const LEGEND_STATUSES: readonly HypothesisStatus[] = ['validated', 'investigating', 'inconclusive', 'pending', 'invalidated'];

interface CanvasHelpPopoverProps {
  id: string;
  onClose: () => void;
}

/** Edge legend, hypothesis statuses and interaction tips, floating beside the canvas controls. */
export function CanvasHelpPopover({ id, onClose }: CanvasHelpPopoverProps) {
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target;
      if (!(target instanceof Element)) return;
      if (ref.current?.contains(target) || target.closest(`.${HELP_TOGGLE_CLASS}`)) return;
      onClose();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [onClose]);

  return (
    <div ref={ref} id={id} className="canvas-help" role="dialog" aria-modal="false" aria-label={t.canvas.help}>
      <section className="canvas-help-section">
        <h3 className="panel-eyebrow">{t.canvas.legend}</h3>
        <ul className="legend">
          {LEGEND_RELATIONS.map((r) => (
            <li key={r} className={`relation-${r}`}>
              <span className={`legend-line ${RELATION_META[r].dashed ? 'is-dashed' : ''}`} />
              <span>{t.relation[r]}</span>
            </li>
          ))}
        </ul>
      </section>
      <section className="canvas-help-section">
        <h3 className="panel-eyebrow">{t.canvas.statuses}</h3>
        <ul className="canvas-help-statuses">
          {LEGEND_STATUSES.map((s) => (
            <li key={s} className={`status-${s}`}>
              <span className="status-dot" aria-hidden />
              <span className="canvas-help-status-label">{t.status[s]}</span>
            </li>
          ))}
        </ul>
      </section>
      <section className="canvas-help-section">
        <h3 className="panel-eyebrow">{t.canvas.tips}</h3>
        <p className="canvas-help-tip">
          <MousePointerClick size={12} aria-hidden />
          {t.canvas.tipsText}
        </p>
      </section>
    </div>
  );
}
