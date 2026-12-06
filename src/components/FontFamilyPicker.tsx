import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Check, ChevronDown, HardDriveDownload } from 'lucide-react';
import type { FontFamilyKind } from '../layout/panelPrefs.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { isImeKey } from './keys.ts';

/** Faces worth offering when installed; only the ones this machine has are listed. */
const CANDIDATES: Record<FontFamilyKind, readonly string[]> = {
  sans: [
    'Hiragino Sans',
    'Hiragino Kaku Gothic ProN',
    'BIZ UDPGothic',
    'Noto Sans JP',
    'Noto Sans CJK JP',
    'Source Han Sans JP',
    'IBM Plex Sans JP',
    'M PLUS 1p',
    'Zen Kaku Gothic New',
    'Yu Gothic',
    'Meiryo',
    'Inter',
    'SF Pro Text',
    'Helvetica Neue',
    'Segoe UI',
  ],
  mono: [
    'JetBrains Mono',
    'SF Mono',
    'Menlo',
    'Monaco',
    'Consolas',
    'Cascadia Code',
    'Fira Code',
    'Source Code Pro',
    'IBM Plex Mono',
    'HackGen',
    'HackGen Console NF',
    'PlemolJP',
    'UDEV Gothic',
    'Moralerspace Neon',
    'Cica',
    'Osaka-Mono',
    'BIZ UDGothic',
  ],
};

const SAMPLE = 'あア亜 Aa 0O1l';
const PROBE = 'mmmmmmmmmmlli あア亜漢字 0O1l';

let probeContext: CanvasRenderingContext2D | null | undefined;

/**
 * Whether `family` is installed: text set in it measures differently from every generic fallback.
 * `document.fonts.check` is no help here because it reports true for faces that do not exist.
 */
function isInstalled(family: string): boolean {
  if (probeContext === undefined) probeContext = document.createElement('canvas').getContext('2d');
  const ctx = probeContext;
  if (!ctx) return true;
  return ['monospace', 'serif', 'sans-serif'].some((generic) => {
    ctx.font = `72px ${generic}`;
    const base = ctx.measureText(PROBE).width;
    ctx.font = `72px "${family}", ${generic}`;
    return ctx.measureText(PROBE).width !== base;
  });
}

/** Local Font Access API (Chromium only, asks for permission). */
type QueryLocalFonts = () => Promise<Array<{ family: string }>>;
const queryLocalFonts = (globalThis as { queryLocalFonts?: QueryLocalFonts }).queryLocalFonts;

interface FontFamilyPickerProps {
  kind: FontFamilyKind;
  label: string;
  value: string;
  onChange: (family: string) => void;
}

/**
 * Combobox for one font family: type any family or stack, or pick from the faces this machine has,
 * each option drawn in its own face. Empty means the default stack.
 */
export function FontFamilyPicker({ kind, label, value, onChange }: FontFamilyPickerProps) {
  const { t } = useI18n();
  const s = t.settings;
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState(value);
  const [active, setActive] = useState(0);
  const [installed, setInstalled] = useState<readonly string[]>([]);
  const [allLocal, setAllLocal] = useState<readonly string[] | null>(null);

  useEffect(() => setQuery(value), [value]);
  // Probe once on first open; measuring a few dozen strings is cheap but not free.
  useEffect(() => {
    if (open && installed.length === 0) setInstalled(CANDIDATES[kind].filter(isInstalled));
  }, [open, installed.length, kind]);

  const options = useMemo(() => {
    const pool = allLocal ?? installed;
    const q = query.trim().toLowerCase();
    // While the field still shows the current choice, list everything instead of only that one face.
    if (q === '' || query === value) return ['', ...pool];
    // While filtering, drop the default row so Enter takes the best match, or the text as typed when nothing matches.
    return pool.filter((f) => f.toLowerCase().includes(q));
  }, [allLocal, installed, query, value]);

  const commit = (family: string) => {
    onChange(family);
    setQuery(family);
    setOpen(false);
  };

  const loadAllLocal = async () => {
    if (!queryLocalFonts) return;
    try {
      const fonts = await queryLocalFonts();
      setAllLocal([...new Set(fonts.map((f) => f.family))].sort((a, b) => a.localeCompare(b)));
    } catch {
      // Permission denied: keep the probed list.
    }
    inputRef.current?.focus();
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (isImeKey(e)) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) return setOpen(true);
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setActive((i) => (i + step + options.length) % options.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      commit(open ? (options[active] ?? query) : query);
    } else if (e.key === 'Escape' && open) {
      e.preventDefault();
      setQuery(value);
      setOpen(false);
    }
  };

  return (
    <div className="font-picker">
      <label className="settings-row-label" htmlFor={`${listId}-input`}>
        {label}
      </label>
      <div className="font-picker-field" aria-expanded={open}>
        <input
          ref={inputRef}
          id={`${listId}-input`}
          className="font-picker-input"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open ? `${listId}-${active}` : undefined}
          autoComplete="off"
          spellCheck={false}
          placeholder={s.fontFamilyDefault}
          value={query}
          style={{ fontFamily: `var(--font-${kind})` }}
          onFocus={() => setOpen(true)}
          onBlur={(e) => {
            // Clicks inside the list commit themselves; anything else keeps what was typed.
            if (e.relatedTarget instanceof Node && e.currentTarget.parentElement?.contains(e.relatedTarget)) return;
            setOpen(false);
            if (query.trim() !== value) onChange(query.trim());
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
            setOpen(true);
          }}
          onKeyDown={onKeyDown}
        />
        <ChevronDown className="font-picker-chevron" strokeWidth={2} aria-hidden />
        {open && (
          <div className="font-picker-popup">
            <ul id={listId} role="listbox" aria-label={label} className="font-picker-list">
              {options.map((family, i) => (
                <li
                  key={family || '(default)'}
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={family === value}
                  className={`font-picker-option${i === active ? ' is-active' : ''}`}
                  onMouseEnter={() => setActive(i)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    commit(family);
                  }}
                >
                  <span className="font-picker-check">{family === value && <Check strokeWidth={2.4} />}</span>
                  <span className="font-picker-name">{family || s.fontFamilyDefault}</span>
                  <span
                    className="font-picker-sample"
                    style={{ fontFamily: family ? `"${family}", var(--font-${kind}-default)` : `var(--font-${kind}-default)` }}
                  >
                    {SAMPLE}
                  </span>
                </li>
              ))}
              {options.length === 0 && <li className="font-picker-empty">{s.fontFamilyNoMatch}</li>}
            </ul>
            {queryLocalFonts && allLocal === null && (
              <button type="button" className="font-picker-more" onMouseDown={(e) => e.preventDefault()} onClick={loadAllLocal}>
                <HardDriveDownload strokeWidth={2} />
                {s.fontFamilyLoadAll}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
