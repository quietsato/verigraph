import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { RotateCcw, X } from 'lucide-react';
import type { LayoutDirection } from '../graph/direction.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { LOCALES, type Locale } from '../i18n/locale.ts';
import {
  DEFAULT_FONT_SCALE,
  FONT_SCALE_PRESETS,
  FONT_SCALE_STEP,
  MAX_FONT_SCALE,
  MIN_FONT_SCALE,
  SLOW_MODE_STEP_PRESETS,
  clampFontScale,
  type FontFamilyKind,
  type SlowModeStepMs,
} from '../layout/panelPrefs.ts';
import { usePresets } from '../sse/usePresets.ts';
import { useTheme } from '../theme/ThemeContext.tsx';
import type { Theme } from '../theme/theme.ts';
import { useCodeWrap } from './CodeWrapContext.tsx';
import { StatusBadge } from './DagNode.tsx';
import { FontFamilyPicker } from './FontFamilyPicker.tsx';
import { PresetsSettings, type PresetsGuard, type ProjectChoice } from './PresetsSettings.tsx';

const THEMES: readonly Theme[] = ['dark', 'light'];
const DIRECTIONS: readonly LayoutDirection[] = ['RIGHT', 'DOWN'];
const LOCALE_NAME: Record<Locale, string> = { ja: '日本語', en: 'English' };

interface SettingsModalProps {
  fontScale: number;
  onFontScaleChange: (scale: number) => void;
  fontFamily: Record<FontFamilyKind, string>;
  onFontFamilyChange: (kind: FontFamilyKind, family: string) => void;
  direction: LayoutDirection;
  onDirectionChange: (direction: LayoutDirection) => void;
  canvasHoverPreview: boolean;
  onCanvasHoverPreviewChange: (enabled: boolean) => void;
  followLatest: boolean;
  onFollowLatestChange: (enabled: boolean) => void;
  slowModeStepMs: SlowModeStepMs;
  onSlowModeStepMsChange: (ms: SlowModeStepMs) => void;
  codeHighlight: boolean;
  onCodeHighlightChange: (enabled: boolean) => void;
  /** Projects a preset can be limited to. */
  projects: readonly ProjectChoice[];
  currentProjectId: string | undefined;
  onClose: () => void;
}

type SettingsTab = 'display' | 'presets';

/** Application settings: font size with a live preview, plus theme, language, graph direction, canvas hover preview, auto-follow, and code highlighting. */
export function SettingsModal({
  fontScale,
  onFontScaleChange,
  fontFamily,
  onFontFamilyChange,
  direction,
  onDirectionChange,
  canvasHoverPreview,
  onCanvasHoverPreviewChange,
  followLatest,
  onFollowLatestChange,
  slowModeStepMs,
  onSlowModeStepMsChange,
  codeHighlight,
  onCodeHighlightChange,
  projects,
  currentProjectId,
  onClose,
}: SettingsModalProps) {
  const { t, locale, setLocale } = useI18n();
  const { theme, setTheme } = useTheme();
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const s = t.settings;
  const p = t.presets;
  const [tab, setTab] = useState<SettingsTab>('display');
  const presets = usePresets();
  // An open preset form or delete confirmation gets the first say on Esc and on closing.
  const presetsGuard = useRef<PresetsGuard | null>(null);
  const requestClose = () => {
    if (tab === 'presets' && presetsGuard.current?.close()) return;
    onClose();
  };
  const requestCloseRef = useRef(requestClose);
  requestCloseRef.current = requestClose;

  // Focus the dialog on open, close on Escape, and hand focus back on close.
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !(e.target instanceof Element && e.target.closest('[aria-expanded="true"]'))) {
        e.preventDefault();
        e.stopPropagation();
        if (presetsGuard.current?.escape()) return;
        requestCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      previous?.focus();
    };
  }, [onClose]);

  // Keep Tab focus inside the dialog while it is open.
  const trapFocus = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Tab' || !dialogRef.current) return;
    const focusable = dialogRef.current.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), textarea:not(:disabled)');
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!first || !last) return;
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const percent = Math.round(fontScale * 100);

  return createPortal(
    <div className="settings-backdrop" onClick={requestClose}>
      <div
        ref={dialogRef}
        className="settings-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={trapFocus}
      >
        <div className="settings-sticky">
          <header className="settings-header">
            <h2 id={titleId} className="settings-title">
              {s.title}
            </h2>
            <button ref={closeRef} type="button" className="settings-close" aria-label={s.close} title={s.close} onClick={requestClose}>
              <X className="icon-md" strokeWidth={2} />
            </button>
          </header>
          <div className="settings-segmented" role="group" aria-label={p.tabsLabel}>
            <SegmentButton on={tab === 'display'} onClick={() => setTab('display')}>
              {p.tabDisplay}
            </SegmentButton>
            <SegmentButton on={tab === 'presets'} onClick={() => setTab('presets')}>
              {p.tabPresets}
              {presets.presets && presets.presets.length > 0 && <span className="settings-tab-count">{presets.presets.length}</span>}
            </SegmentButton>
          </div>
        </div>

        {tab === 'presets' ? (
          <PresetsSettings state={presets} projects={projects} currentProjectId={currentProjectId} guardRef={presetsGuard} />
        ) : (
        <>
        <p className="settings-scope-note">{p.displayScopeNote}</p>

        <section className="settings-section" aria-label={s.fontSection}>
          <div className="settings-section-head">
            <h3 className="settings-section-title">{s.fontSection}</h3>
            <span className="settings-percent" aria-live="polite">
              {percent}%
            </span>
          </div>

          <div className="settings-segmented" role="group" aria-label={s.fontPresetsLabel}>
            {FONT_SCALE_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className={fontScale === preset.scale ? 'is-on' : ''}
                aria-pressed={fontScale === preset.scale}
                onClick={() => onFontScaleChange(preset.scale)}
              >
                {s.fontPreset[preset.id]}
              </button>
            ))}
          </div>

          <div className="settings-slider-row">
            <input
              type="range"
              className="settings-slider"
              min={MIN_FONT_SCALE}
              max={MAX_FONT_SCALE}
              step={FONT_SCALE_STEP}
              value={fontScale}
              aria-label={s.fontSliderLabel}
              aria-valuetext={`${percent}%`}
              onChange={(e) => onFontScaleChange(clampFontScale(Number(e.target.value)))}
            />
            <button
              type="button"
              className="btn settings-reset"
              disabled={fontScale === DEFAULT_FONT_SCALE}
              onClick={() => onFontScaleChange(DEFAULT_FONT_SCALE)}
            >
              <RotateCcw strokeWidth={2} />
              {s.reset}
            </button>
          </div>

          <div className="settings-font-families">
            <FontFamilyPicker
              kind="sans"
              label={s.fontFamilySans}
              value={fontFamily.sans}
              onChange={(family) => onFontFamilyChange('sans', family)}
            />
            <FontFamilyPicker
              kind="mono"
              label={s.fontFamilyMono}
              value={fontFamily.mono}
              onChange={(family) => onFontFamilyChange('mono', family)}
            />
          </div>

          <div className="settings-preview" aria-label={s.previewLabel}>
            <span className="settings-preview-label">{s.previewLabel}</span>
            <div className="settings-preview-card">
              <div className="settings-preview-head">
                <span className="settings-preview-kind">{t.kind.hypothesis}</span>
                <span className="settings-preview-id">H1</span>
                <StatusBadge status="investigating" />
              </div>
              <div className="dag-node-title">{s.previewTitle}</div>
              <p className="settings-preview-summary">{s.previewSummary}</p>
            </div>
          </div>
        </section>

        <section className="settings-section" aria-label={s.displaySection}>
          <h3 className="settings-section-title">{s.displaySection}</h3>
          <SettingRow label={s.themeLabel}>
            {THEMES.map((value) => (
              <SegmentButton key={value} on={theme === value} onClick={() => setTheme(value)}>
                {s.theme[value]}
              </SegmentButton>
            ))}
          </SettingRow>
          <SettingRow label={s.languageLabel}>
            {LOCALES.map((value) => (
              <SegmentButton key={value} on={locale === value} lang={value} onClick={() => setLocale(value)}>
                {LOCALE_NAME[value]}
              </SegmentButton>
            ))}
          </SettingRow>
          <SettingRow label={s.directionLabel}>
            {DIRECTIONS.map((value) => (
              <SegmentButton key={value} on={direction === value} onClick={() => onDirectionChange(value)}>
                {s.direction[value]}
              </SegmentButton>
            ))}
          </SettingRow>
          <SettingRow label={s.canvasHoverPreviewLabel}>
            <SegmentButton on={!canvasHoverPreview} onClick={() => onCanvasHoverPreviewChange(false)}>
              {s.toggle.off}
            </SegmentButton>
            <SegmentButton on={canvasHoverPreview} onClick={() => onCanvasHoverPreviewChange(true)}>
              {s.toggle.on}
            </SegmentButton>
          </SettingRow>
          <FollowLatestSettingRow enabled={followLatest} onChange={onFollowLatestChange} />
          <SettingRow label={s.slowModeStepLabel}>
            {SLOW_MODE_STEP_PRESETS.map((ms) => (
              <SegmentButton key={ms} on={slowModeStepMs === ms} onClick={() => onSlowModeStepMsChange(ms)}>
                {s.slowModeStep[ms]}
              </SegmentButton>
            ))}
          </SettingRow>
          <CodeWrapSettingRow />
          <SettingRow label={s.codeHighlightLabel}>
            <SegmentButton on={!codeHighlight} onClick={() => onCodeHighlightChange(false)}>
              {s.toggle.off}
            </SegmentButton>
            <SegmentButton on={codeHighlight} onClick={() => onCodeHighlightChange(true)}>
              {s.toggle.on}
            </SegmentButton>
          </SettingRow>
        </section>
        </>
        )}
      </div>
    </div>,
    document.body,
  );
}

/** Off / on switch for auto-focusing the latest updated node. */
export function FollowLatestSettingRow({ enabled, onChange }: { enabled: boolean; onChange: (enabled: boolean) => void }) {
  const { t } = useI18n();
  const s = t.settings;
  return (
    <SettingRow label={s.followLatestLabel}>
      <SegmentButton on={!enabled} onClick={() => onChange(false)}>
        {s.toggle.off}
      </SegmentButton>
      <SegmentButton on={enabled} onClick={() => onChange(true)}>
        {s.toggle.on}
      </SegmentButton>
    </SettingRow>
  );
}

/** Off / on switch for the default line wrapping of markdown code blocks. */
function CodeWrapSettingRow() {
  const { t } = useI18n();
  const { codeWrap, setCodeWrap } = useCodeWrap();
  const s = t.settings;
  return (
    <SettingRow label={s.codeWrapLabel}>
      <SegmentButton on={!codeWrap} onClick={() => setCodeWrap(false)}>
        {s.toggle.off}
      </SegmentButton>
      <SegmentButton on={codeWrap} onClick={() => setCodeWrap(true)}>
        {s.toggle.on}
      </SegmentButton>
    </SettingRow>
  );
}

function SettingRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="settings-row">
      <span className="settings-row-label">{label}</span>
      <div className="settings-segmented" role="group" aria-label={label}>
        {children}
      </div>
    </div>
  );
}

function SegmentButton({
  on,
  lang,
  onClick,
  children,
}: {
  on: boolean;
  lang?: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button type="button" lang={lang} className={on ? 'is-on' : ''} aria-pressed={on} onClick={onClick}>
      {children}
    </button>
  );
}
