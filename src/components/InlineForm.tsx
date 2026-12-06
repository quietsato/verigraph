import { useState, type FormEvent, type KeyboardEvent } from 'react';
import { X } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext.tsx';
import { isImeKey, isSubmitChord } from './keys.ts';

/** One-line create form: Enter submits, Escape cancels. A multiline one keeps its text on Escape, so only the cancel button drops what was written. */
export function InlineForm({
  label,
  placeholder,
  submitLabel,
  maxLength = 120,
  type = 'text',
  initialValue = '',
  invalid = false,
  multiline = false,
  onSubmit,
  onCancel,
}: {
  label: string;
  /** A text area for a few sentences: Enter adds a line, and Cmd/Ctrl+Enter submits. */
  multiline?: boolean;
  type?: 'text' | 'password';
  initialValue?: string;
  /** The last try was refused, as a wrong password is. */
  invalid?: boolean;
  placeholder: string;
  submitLabel?: string;
  maxLength?: number;
  onSubmit: (value: string) => Promise<boolean>;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const [value, setValue] = useState(initialValue);
  const [pending, setPending] = useState(false);

  const submit = async (e: Pick<FormEvent, 'preventDefault'>) => {
    e.preventDefault();
    // A password's spaces are part of it.
    const trimmed = type === 'password' ? value : value.trim();
    if (!trimmed || pending) return;
    setPending(true);
    const ok = await onSubmit(trimmed);
    setPending(false);
    if (ok) setValue('');
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (isImeKey(e)) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (!multiline || !value.trim()) onCancel();
    } else if (multiline && isSubmitChord(e)) {
      void submit(e);
    }
  };
  const fieldProps = {
    autoFocus: true,
    value,
    placeholder,
    'aria-label': label,
    'aria-invalid': invalid || undefined,
    spellCheck: multiline,
    disabled: pending,
    onKeyDown,
  };

  return (
    <form className={`ws-create${multiline ? ' is-multiline' : ''}`} onSubmit={(e) => void submit(e)}>
      {multiline ? (
        <textarea {...fieldProps} maxLength={4000} onChange={(e) => setValue(e.target.value)} />
      ) : (
        <input
          {...fieldProps}
          type={type}
          maxLength={maxLength}
          autoComplete={type === 'password' ? 'current-password' : 'off'}
          onChange={(e) => setValue(e.target.value)}
        />
      )}
      {multiline && <span className="submit-hint">{t.submitHint}</span>}
      <button type="submit" className="btn btn-primary ws-create-submit" disabled={!value.trim() || pending}>
        {submitLabel ?? t.workspace.create}
      </button>
      <button type="button" className="ws-icon-btn" aria-label={t.workspace.cancel} title={t.workspace.cancel} onClick={onCancel}>
        <X className="icon-xs" />
      </button>
    </form>
  );
}
