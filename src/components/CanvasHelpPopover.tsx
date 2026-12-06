import { useEffect, useRef } from 'react';
import { MousePointerClick } from 'lucide-react';
import { NODE_KINDS, type EdgeRelation, type HypothesisStatus } from '../domain/types.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { KIND_META, RELATION_META } from './presentation.ts';
import { isImeKey } from './keys.ts';

/** Class on the `?` control button, so a click on it toggles instead of counting as an outside click. */
export const HELP_TOGGLE_CLASS = 'help-toggle';

/** Signal-colored relations first: evidential ones, then the conclusion and next-action flow. */
const LEGEND_RELATIONS: readonly EdgeRelation[] = ['supports', 'refutes', 'concludes', 'proposes', 'suggests', 'derives'];
/** Concluded first, then active, then open and rejected. */
const LEGEND_STATUSES: readonly HypothesisStatus[] = ['validated', 'investigating', 'inconclusive', 'pending', 'invalidated'];

interface CanvasHelpPopoverProps {
  id: string;
  onClose: () => void;
}

/** Node kinds, edge legend, hypothesis statuses and interaction tips, floating beside the canvas controls. */
export function CanvasHelpPopover({ id, onClose }: CanvasHelpPopoverProps) {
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
        <h3 className="panel-eyebrow">{t.canvas.kinds}</h3>
        <ul className="canvas-help-kinds">
          {NODE_KINDS.map((k) => {
            const Icon = KIND_META[k].icon;
            return (
              <li key={k} className={`kind-${k}`}>
                <Icon className="icon-xs" strokeWidth={2} aria-hidden />
                <span className="canvas-help-kind-label">{t.kind[k]}</span>
                <span className="canvas-help-hint">{t.canvas.kindHint[k]}</span>
              </li>
            );
          })}
        </ul>
      </section>
      <section className="canvas-help-section">
        <h3 className="panel-eyebrow">{t.canvas.legend}</h3>
        <ul className="legend">
          {LEGEND_RELATIONS.flatMap((r) => {
            const row = (
              <li key={r} className={`relation-${r}`}>
                <span className={`legend-line ${RELATION_META[r].dashed ? 'is-dashed' : ''}`} />
                <span className="legend-label">{t.relation[r]}</span>
                <span className="canvas-help-hint">{t.canvas.relationHint[r]}</span>
              </li>
            );
            if (r !== 'concludes') return [row];
            return [
              row,
              <li key="concludes-ruled-out" className="relation-concludes is-ruled-out">
                <span className="legend-line is-dashed" />
                <span className="legend-label">{t.relationConcludesRuledOut}</span>
                <span className="canvas-help-hint">{t.canvas.relationHintRuledOut}</span>
              </li>,
              <li key="concludes-inconclusive" className="relation-concludes is-inconclusive">
                <span className="legend-line is-dashed" />
                <span className="legend-label">{t.relationConcludesInconclusive}</span>
                <span className="canvas-help-hint">{t.canvas.relationHintInconclusive}</span>
              </li>,
            ];
          })}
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
          <MousePointerClick className="icon-xs" aria-hidden />
          {t.canvas.tipsText}
        </p>
      </section>
    </div>
  );
}
