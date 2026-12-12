import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link2, MousePointer2, Network, Palette, RotateCcw, Search, SquareCode, X, type LucideIcon } from 'lucide-react';
import type { LayoutDirection } from '../graph/direction.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { DEFAULT_LOCALE, LOCALES, type Locale } from '../i18n/locale.ts';
import {
  DEFAULT_CANVAS_HOVER_PREVIEW,
  DEFAULT_CODE_HIGHLIGHT,
  DEFAULT_FOLLOW_LATEST,
  DEFAULT_LAYOUT_DIRECTION,
  DEFAULT_FONT_SCALE,
  DEFAULT_INPUT_MODE,
  DEFAULT_SLOW_MODE_STEP_MS,
  FONT_SCALE_PRESETS,
  FONT_SCALE_STEP,
  INPUT_MODE_PREFS,
  MAX_FONT_SCALE,
  MIN_FONT_SCALE,
  SLOW_MODE_STEP_PRESETS,
  clampFontScale,
  type FontFamilyKind,
  type SlowModeStepMs,
} from '../layout/panelPrefs.ts';
import { useTheme } from '../theme/ThemeContext.tsx';
import { systemTheme, type Theme } from '../theme/theme.ts';
import { IconButton } from './IconButton.tsx';
import { useCodeWrap } from './CodeWrapContext.tsx';
import { useCurrency } from './CurrencyContext.tsx';
import { CURRENCIES, DEFAULT_CURRENCY, DEFAULT_JPY_RATE } from './currency.ts';
import { DEFAULT_CODE_WRAP } from './codeWrap.ts';
import { StatusBadge } from './DagNode.tsx';
import { SettingSwitch } from './SettingSwitch.tsx';
import { FontFamilyPicker } from './FontFamilyPicker.tsx';
import { useInputMode } from './InputModeContext.tsx';
import { HerdrSettingsSection } from './HerdrSettingsSection.tsx';
import { ModelJudgeSettingsSection } from './ModelJudgeSettingsSection.tsx';
import { AlertsSettingsSection } from './AlertsSettingsSection.tsx';
import { InvariantsSettingsSection } from './InvariantsSettingsSection.tsx';
import { BehaviorSettingsSection } from './BehaviorSettingsSection.tsx';
import { QuickTasksSettingsSection } from './QuickTasksSettingsSection.tsx';
import { KpiWatchSettingsSection } from './KpiWatchSettingsSection.tsx';
import { PrGateSettingsSection } from './PrGateSettingsSection.tsx';
import { UsageSettingsSection } from './UsageSettingsSection.tsx';
import { isImeKey } from './keys.ts';

const THEMES: readonly Theme[] = ['dark', 'light'];
const DIRECTIONS: readonly LayoutDirection[] = ['RIGHT', 'DOWN'];
type CategoryId = 'appearance' | 'canvas' | 'input' | 'code' | 'integrations';
const CATEGORIES: readonly { id: CategoryId; Icon: LucideIcon }[] = [
  { id: 'appearance', Icon: Palette },
  { id: 'canvas', Icon: Network },
  { id: 'input', Icon: MousePointer2 },
  { id: 'code', Icon: SquareCode },
  { id: 'integrations', Icon: Link2 },
];
const LOCALE_NAME: Record<Locale, string> = { ja: '日本語', en: 'English' };

interface SettingItem {
  id: string;
  category: CategoryId;
  /** Texts the search matches against. */
  terms: string[];
  node: ReactNode;
  /** True when the value differs from its default; `reset` then shows a button that restores it. */
  modified?: boolean;
  reset?: () => void;
}

interface SettingsModalProps {
  trialSettings?: ReactNode;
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
  onClose: () => void;
}

/** Application settings: font size with a live preview, plus theme, language, graph direction, input mode, canvas hover preview, auto-follow, and code highlighting. */
export function SettingsModal({
  trialSettings,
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
  onClose,
}: SettingsModalProps) {
  const { t, locale, setLocale } = useI18n();
  const { theme, setTheme } = useTheme();
  const { mode: inputMode, pref: inputPref, setPref: setInputPref } = useInputMode();
  const { codeWrap, setCodeWrap } = useCodeWrap();
  const { currency, jpyRate, setCurrency, setJpyRate } = useCurrency();
  // A rate that is not a positive number is rejected and the field shows the saved one again.
  const [rateDraft, setRateDraft] = useState<string | null>(null);
  const commitJpyRate = () => {
    if (rateDraft === null) return;
    const rate = Number(rateDraft);
    if (Number.isFinite(rate) && rate > 0) setJpyRate(rate);
    setRateDraft(null);
  };
  const [category, setCategory] = useState<CategoryId>('appearance');
  const [search, setSearch] = useState('');
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const s = t.settings;

  // Focus the dialog on open, close on Escape, and hand focus back on close.
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      // Escape in a filled search box clears it first; only an empty one closes the dialog.
      if (e.key === 'Escape' && !isImeKey(e) && e.target instanceof HTMLInputElement && e.target.type === 'search' && e.target.value) {
        e.preventDefault();
        e.stopPropagation();
        setSearch('');
        return;
      }
      if (e.key === 'Escape' && !isImeKey(e) && !(e.target instanceof Element && e.target.closest('[aria-expanded="true"]'))) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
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
    const focusable = dialogRef.current.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled)');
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

  const items: SettingItem[] = [
    {
      id: 'language',
      category: 'appearance',
      terms: [s.languageLabel, ...LOCALES.map((value) => LOCALE_NAME[value])],
      modified: locale !== DEFAULT_LOCALE,
      reset: () => setLocale(DEFAULT_LOCALE),
      node: (
        <SettingRow label={s.languageLabel}>
          {LOCALES.map((value) => (
            <SegmentButton key={value} on={locale === value} lang={value} onClick={() => setLocale(value)}>
              {LOCALE_NAME[value]}
            </SegmentButton>
          ))}
        </SettingRow>
      ),
    },
    {
      id: 'theme',
      category: 'appearance',
      terms: [s.themeLabel, s.theme.dark, s.theme.light],
      modified: theme !== systemTheme(),
      reset: () => setTheme(systemTheme()),
      node: (
        <SettingRow label={s.themeLabel}>
          {THEMES.map((value) => (
            <SegmentButton key={value} on={theme === value} onClick={() => setTheme(value)}>
              {s.theme[value]}
            </SegmentButton>
          ))}
        </SettingRow>
      ),
    },
    ...(trialSettings ? [{
      id: 'viewTime',
      category: 'appearance' as const,
      terms: ['閲覧時間', '計測', '試用', 'タブ', '手動切替', 'view time', 'trial', 'measure', 'tab'],
      node: trialSettings,
    }] : []),
    {
      id: 'font',
      category: 'appearance',
      terms: [s.fontSection, s.fontSizeLabel, s.fontFamilySection, s.fontFamilySans, s.fontFamilyMono, s.previewLabel],
      modified: fontScale !== DEFAULT_FONT_SCALE || fontFamily.sans !== '' || fontFamily.mono !== '',
      reset: () => {
        onFontScaleChange(DEFAULT_FONT_SCALE);
        onFontFamilyChange('sans', '');
        onFontFamilyChange('mono', '');
      },
      node: (
        <>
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
        </>
      ),
    },
    {
      id: 'currency',
      category: 'appearance',
      terms: [s.currencyLabel, s.jpyRateLabel, ...CURRENCIES],
      modified: currency !== DEFAULT_CURRENCY || jpyRate !== DEFAULT_JPY_RATE,
      reset: () => {
        setCurrency(DEFAULT_CURRENCY);
        setJpyRate(DEFAULT_JPY_RATE);
      },
      node: (
        <>
          <SettingRow label={s.currencyLabel}>
            {CURRENCIES.map((value) => (
              <SegmentButton key={value} on={currency === value} onClick={() => setCurrency(value)}>
                {value}
              </SegmentButton>
            ))}
          </SettingRow>
          {currency === 'JPY' && (
            <label className="settings-row">
              <span className="settings-row-label">{s.jpyRateLabel}</span>
              <input
                className="settings-quick-input settings-behavior-number"
                type="number"
                min={0.01}
                step="any"
                inputMode="decimal"
                value={rateDraft ?? String(jpyRate)}
                onChange={(e) => setRateDraft(e.target.value)}
                onBlur={commitJpyRate}
                onKeyDown={(e) => e.key === 'Enter' && commitJpyRate()}
              />
            </label>
          )}
        </>
      ),
    },
    {
      id: 'direction',
      category: 'canvas',
      terms: [s.directionLabel, s.direction.RIGHT, s.direction.DOWN],
      modified: direction !== DEFAULT_LAYOUT_DIRECTION,
      reset: () => onDirectionChange(DEFAULT_LAYOUT_DIRECTION),
      node: (
        <SettingRow label={s.directionLabel}>
          {DIRECTIONS.map((value) => (
            <SegmentButton key={value} on={direction === value} onClick={() => onDirectionChange(value)}>
              {s.direction[value]}
            </SegmentButton>
          ))}
        </SettingRow>
      ),
    },
    {
      id: 'followLatest',
      category: 'canvas',
      terms: [s.followLatestLabel],
      modified: followLatest !== DEFAULT_FOLLOW_LATEST,
      reset: () => onFollowLatestChange(DEFAULT_FOLLOW_LATEST),
      node: <FollowLatestSettingRow enabled={followLatest} onChange={onFollowLatestChange} />,
    },
    {
      id: 'slowMode',
      category: 'canvas',
      terms: [s.slowModeStepLabel, ...Object.values(s.slowModeStep)],
      modified: slowModeStepMs !== DEFAULT_SLOW_MODE_STEP_MS,
      reset: () => onSlowModeStepMsChange(DEFAULT_SLOW_MODE_STEP_MS),
      node: (
        <SettingRow label={s.slowModeStepLabel}>
          {SLOW_MODE_STEP_PRESETS.map((ms) => (
            <SegmentButton key={ms} on={slowModeStepMs === ms} onClick={() => onSlowModeStepMsChange(ms)}>
              {s.slowModeStep[ms]}
            </SegmentButton>
          ))}
        </SettingRow>
      ),
    },
    {
      id: 'inputMode',
      category: 'input',
      terms: [s.inputModeLabel, ...Object.values(s.inputMode)],
      node: <InputModeSettingRow />,
      modified: inputPref !== DEFAULT_INPUT_MODE,
      reset: () => setInputPref(DEFAULT_INPUT_MODE),
    },
    // Touch mode never shows the preview, so the switch would do nothing there.
    ...(inputMode === 'mouse'
      ? [
          {
            id: 'hoverPreview',
            category: 'input' as const,
            terms: [s.canvasHoverPreviewLabel],
      modified: canvasHoverPreview !== DEFAULT_CANVAS_HOVER_PREVIEW,
      reset: () => onCanvasHoverPreviewChange(DEFAULT_CANVAS_HOVER_PREVIEW),
            node: <SettingSwitch label={s.canvasHoverPreviewLabel} checked={canvasHoverPreview} onChange={onCanvasHoverPreviewChange} />,
          },
        ]
      : []),
    {
      id: 'codeWrap',
      category: 'code',
      terms: [s.codeWrapLabel],
      node: <CodeWrapSettingRow />,
      modified: codeWrap !== DEFAULT_CODE_WRAP,
      reset: () => setCodeWrap(DEFAULT_CODE_WRAP),
    },
    {
      id: 'codeHighlight',
      category: 'code',
      terms: [s.codeHighlightLabel],
      modified: codeHighlight !== DEFAULT_CODE_HIGHLIGHT,
      reset: () => onCodeHighlightChange(DEFAULT_CODE_HIGHLIGHT),
      node: <SettingSwitch label={s.codeHighlightLabel} checked={codeHighlight} onChange={onCodeHighlightChange} />,
    },
    { id: 'herdr', category: 'integrations', terms: [s.herdr.section, ...Object.values(s.herdr.mode)], node: <HerdrSettingsSection /> },
    { id: 'usage', category: 'integrations', terms: [s.usage.section, s.usage.label], node: <UsageSettingsSection /> },
    { id: 'modelJudge', category: 'integrations', terms: [s.modelJudge.section, s.modelJudge.label], node: <ModelJudgeSettingsSection /> },
    {
      id: 'behavior',
      category: 'integrations',
      terms: [s.behavior.section, s.behavior.autoPokeMinutes.label, s.behavior.nextStepAskMinutes.label, s.behavior.presetExtractHours.label, s.behavior.invariantsMode.label, s.behavior.resourceKpiProject.label],
      node: <BehaviorSettingsSection />,
    },
    { id: 'alerts', category: 'integrations', terms: [s.alerts.section, s.alerts.notifications, s.alerts.speech], node: <AlertsSettingsSection /> },
    { id: 'quickTasks', category: 'integrations', terms: [s.quickTasks.section, s.quickTasks.add], node: <QuickTasksSettingsSection /> },
    { id: 'kpiWatch', category: 'integrations', terms: [s.kpiWatch.section, s.kpiWatch.target], node: <KpiWatchSettingsSection /> },
    { id: 'prGate', category: 'integrations', terms: [s.prGate.section, s.prGate.enabled, s.prGate.structureDiff], node: <PrGateSettingsSection /> },
    { id: 'invariants', category: 'integrations', terms: [s.invariants.section, s.invariants.enabled], node: <InvariantsSettingsSection /> },
  ];
  const query = search.trim().toLowerCase();
  // A search looks across every category; otherwise only the chosen one shows.
  const shown = items.filter((item) => (query ? item.terms.some((term) => term.toLowerCase().includes(query)) : item.category === category));

  return createPortal(
    <div className="settings-backdrop" onClick={onClose}>
      <div
        ref={dialogRef}
        className="settings-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={trapFocus}
      >
        <header className="settings-header">
          <h2 id={titleId} className="settings-title">
            {s.title}
          </h2>
          <IconButton ref={closeRef} className="header-icon-btn" label={s.close} onClick={onClose}>
            <X className="icon-md" aria-hidden />
          </IconButton>
        </header>

        <div className="settings-layout">
          <div className="settings-side">
          <label className="settings-search">
            <Search className="icon-sm" aria-hidden />
            <input type="search" value={search} placeholder={s.searchPlaceholder} aria-label={s.searchLabel} onChange={(e) => setSearch(e.target.value)} />
          </label>
          <nav className="settings-nav" aria-label={s.categoriesLabel}>
            {CATEGORIES.map(({ id, Icon }) => (
              <button
                key={id}
                type="button"
                className={!query && category === id ? 'is-on' : ''}
                aria-current={!query && category === id ? 'page' : undefined}
                onClick={() => {
                  setSearch('');
                  setCategory(id);
                }}
              >
                <Icon className="icon-sm" aria-hidden />
                {s.category[id]}
              </button>
            ))}
          </nav>
          </div>
          <div className="settings-content">
            {query && shown.length === 0 && <p className="settings-note" role="status">{s.searchEmpty}</p>}
            {query
              ? CATEGORIES.map(({ id }) => {
                  const hits = shown.filter((item) => item.category === id);
                  return (
                    hits.length > 0 && (
                      <section key={id} className="settings-section" aria-label={s.category[id]}>
                        <h3 className="settings-section-title">{s.category[id]}</h3>
                        {hits.map((item) => (
                          <SettingItemView key={item.id} item={item} resetLabel={s.resetItem} />
                        ))}
                      </section>
                    )
                  );
                })
              : shown.map((item) => (
                  <SettingItemView key={item.id} item={item} resetLabel={s.resetItem} />
                ))}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Off / on switch for auto-focusing the latest updated node. */
export function FollowLatestSettingRow({ enabled, onChange }: { enabled: boolean; onChange: (enabled: boolean) => void }) {
  const { t } = useI18n();
  return <SettingSwitch label={t.settings.followLatestLabel} checked={enabled} onChange={onChange} />;
}

/** Auto, touch or mouse: auto follows the primary pointer, the others override it on this device. */
function InputModeSettingRow() {
  const { t } = useI18n();
  const { pref, setPref } = useInputMode();
  const s = t.settings;
  return (
    <SettingRow label={s.inputModeLabel}>
      {INPUT_MODE_PREFS.map((value) => (
        <SegmentButton key={value} on={pref === value} onClick={() => setPref(value)}>
          {s.inputMode[value]}
        </SegmentButton>
      ))}
    </SettingRow>
  );
}

/** Off / on switch for the default line wrapping of markdown code blocks. */
function CodeWrapSettingRow() {
  const { t } = useI18n();
  const { codeWrap, setCodeWrap } = useCodeWrap();
  return <SettingSwitch label={t.settings.codeWrapLabel} checked={codeWrap} onChange={setCodeWrap} />;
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

/** One setting; a reset button appears beside it while its value differs from the default. */
function SettingItemView({ item, resetLabel }: { item: SettingItem; resetLabel: string }) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const label = `${resetLabel}: ${item.terms[0]}`;
  return (
    <div className={`settings-item${item.id === 'font' ? ' is-block' : ''}`}>
      <div ref={bodyRef} className="settings-item-body">
        {item.node}
      </div>
      {item.reset && (
        // Disabled while unchanged, so it also leaves the Tab order; the slot stays to keep rows from shifting.
        <button
          type="button"
          className="settings-item-reset"
          aria-label={label}
          title={label}
          disabled={!item.modified}
          onClick={() => {
            item.reset?.();
            // The button disables itself, so hand focus to the setting it reset.
            bodyRef.current?.querySelector<HTMLElement>('button, input')?.focus();
          }}
        >
          <RotateCcw className="icon-sm" strokeWidth={2} aria-hidden />
        </button>
      )}
    </div>
  );
}
