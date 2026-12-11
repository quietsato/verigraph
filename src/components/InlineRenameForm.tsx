import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type SyntheticEvent } from 'react';
import { Check, X } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext.tsx';
import { isImeKey } from './keys.ts';

interface InlineRenameFormProps {
  /** Current name; prefilled and selected on mount. */
  initialValue: string;
  /** Accessible name of the text input. */
  label: string;
  /**
   * Persists a trimmed, changed name. Resolves to false on failure, which
   * keeps the form open with an error note; on success the caller closes it.
   */
  onSubmit: (value: string) => Promise<boolean>;
  onCancel: () => void;
  /** `title` for the inspector heading, `compact` for sidebar rows. */
  size?: 'title' | 'compact';
  maxLength?: number;
  /** Lets an empty value be saved, for a field where nothing is a valid answer. */
  allowEmpty?: boolean;
  placeholder?: string;
}

const stop = (e: SyntheticEvent) => e.stopPropagation();

/**
 * One-line rename editor shared by node titles, project names and
 * investigation titles. Enter saves, Escape cancels; an unchanged name exits
 * without a request. Pointer and key events stay inside the form so clicking
 * the input never toggles or navigates the row behind it.
 */
export function InlineRenameForm({ initialValue, label, onSubmit, onCancel, size = 'compact', maxLength = 200, allowEmpty = false, placeholder }: InlineRenameFormProps) {
  const { t } = useI18n();
  const [value, setValue] = useState(initialValue);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    const input = inputRef.current;
    input?.focus();
    input?.select();
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const trimmed = value.trim();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if ((!trimmed && !allowEmpty) || saving) return;
    if (trimmed === initialValue.trim()) {
      onCancel();
      return;
    }
    setSaving(true);
    setFailed(false);
    let ok = false;
    try {
      ok = await onSubmit(trimmed);
    } catch {
      ok = false;
    }
    if (!mountedRef.current) return;
    setSaving(false);
    if (!ok) {
      setFailed(true);
      inputRef.current?.focus();
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    e.stopPropagation();
    if (e.key === 'Escape' && !isImeKey(e)) {
      e.preventDefault();
      onCancel();
    }
  };

  return (
    <form
      className={`inline-rename-form size-${size}`}
      onSubmit={(e) => void submit(e)}
      onClick={stop}
      onDoubleClick={stop}
      onMouseDown={stop}
      onPointerDown={stop}
    >
      <div className="inline-rename-row">
        <input
          ref={inputRef}
          type="text"
          className="inline-rename-input"
          value={value}
          aria-label={label}
          placeholder={placeholder}
          aria-invalid={failed || undefined}
          maxLength={maxLength}
          spellCheck={false}
          autoComplete="off"
          disabled={saving}
          onChange={(e) => {
            setValue(e.target.value);
            if (failed) setFailed(false);
          }}
          onKeyDown={onKeyDown}
        />
        <button
          type="submit"
          className="inline-rename-btn is-save"
          aria-label={t.rename.save}
          title={t.rename.save}
          disabled={(!trimmed && !allowEmpty) || saving}
          aria-busy={saving}
        >
          <Check className={size === 'title' ? undefined : 'icon-xs'} strokeWidth={2.4} />
        </button>
        <button
          type="button"
          className="inline-rename-btn"
          aria-label={t.rename.cancel}
          title={t.rename.cancel}
          disabled={saving}
          onClick={onCancel}
        >
          <X className={size === 'title' ? undefined : 'icon-xs'} strokeWidth={2.2} />
        </button>
      </div>
      {failed && (
        <p className="inline-rename-error" role="alert">
          {t.rename.failed}
        </p>
      )}
    </form>
  );
}
