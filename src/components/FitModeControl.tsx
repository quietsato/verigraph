import { useEffect, useRef, useState } from 'react';
import { Maximize2, MoveHorizontal, MoveVertical, type LucideIcon } from 'lucide-react';
import { useMessages } from '../i18n/I18nContext.tsx';
import { FIT_MODES, type CanvasFitMode } from '../layout/panelPrefs.ts';
import { useInputMode } from './InputModeContext.tsx';

const FIT_ICON: Record<CanvasFitMode, LucideIcon> = {
  all: Maximize2,
  width: MoveHorizontal,
  height: MoveVertical,
};

interface FitModeControlProps {
  /** The last picked mode; the main button shows and applies it. */
  mode: CanvasFitMode;
  /** Applies `mode` to the canvas. Picking from the flyout also makes it the new main mode. */
  onPick: (mode: CanvasFitMode) => void;
}

/**
 * Quick-fit button for the canvas controls. The main button repeats the last
 * picked fit; hovering or focusing it reveals the other two modes to its
 * right, and picking one swaps it into the main button. A tap cannot hover,
 * so in touch mode the main button only opens the flyout, which then lists all
 * three modes with the current one marked.
 */
export function FitModeControl({ mode, onPick }: FitModeControlProps) {
  const t = useMessages();
  // After a pick the flyout stays closed until the pointer leaves, so it never lingers under the cursor.
  const [dismissed, setDismissed] = useState(false);
  const touch = useInputMode().mode === 'touch';
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  // A tap anywhere else closes the flyout, as moving the pointer away does in mouse mode.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [open]);
  const MainIcon = FIT_ICON[mode];
  return (
    <div
      ref={wrapRef}
      className={`fit-control-wrap${dismissed ? ' is-dismissed' : ''}${touch && open ? ' is-open' : ''}`}
      onMouseLeave={() => setDismissed(false)}
      onFocus={() => setDismissed(false)}
    >
      <button
        type="button"
        className="react-flow__controls-button fit-control-main"
        data-fit-mode={mode}
        title={t.canvas.fitModeTitle[mode]}
        aria-label={t.canvas.fitModeTitle[mode]}
        aria-expanded={touch ? open : undefined}
        onClick={() => (touch ? setOpen(!open) : onPick(mode))}
      >
        <MainIcon aria-hidden="true" />
      </button>
      <div className="fit-control-flyout" role="group" aria-label={t.canvas.fitModesLabel}>
        {FIT_MODES.filter((m) => touch || m !== mode).map((m) => {
          const Icon = FIT_ICON[m];
          return (
            <button
              key={m}
              type="button"
              className={`fit-control-option${m === mode ? ' is-current' : ''}`}
              data-fit-mode={m}
              aria-pressed={touch ? m === mode : undefined}
              title={t.canvas.fitModeTitle[m]}
              aria-label={t.canvas.fitModeTitle[m]}
              onClick={() => {
                setDismissed(true);
                setOpen(false);
                onPick(m);
              }}
            >
              <Icon className="icon-xs" aria-hidden="true" />
              <span className="fit-control-option-label">{t.canvas.fitMode[m]}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
