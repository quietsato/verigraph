import { useEffect, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { ChevronDown, ChevronRight, X } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext.tsx';
import { isImeKey, isSubmitChord } from './keys.ts';
import { IconButton } from './IconButton.tsx';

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
  submitIcon,
  submitDisabled = false,
  secondary,
  details,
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
  submitIcon?: ReactNode;
  /** The main button cannot do its work now; the secondary one still can. */
  submitDisabled?: boolean;
  /** A second way to submit, beside the main one; the keyboard submits with the main one. */
  secondary?: { label: string; onSubmit: (value: string) => Promise<boolean> };
  /**
   * Fields shown under the buttons on demand, such as how the main button does its work. `summary`
   * sits beside the label while they are hidden, and `open` shows them, and keeps them shown, while they need filling in.
   */
  details?: { label: string; content: ReactNode; summary?: ReactNode; open?: boolean };
  maxLength?: number;
  onSubmit: (value: string) => Promise<boolean>;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const [value, setValue] = useState(initialValue);
  // Which button started the request: both wait, only that one spins.
  const [busy, setBusy] = useState<'submit' | 'secondary' | null>(null);
  const pending = busy !== null;
  const [open, setOpen] = useState(false);
  const mustOpen = !!details?.open;
  // Stays open once filled in, so the fields do not vanish under the user's typing.
  useEffect(() => {
    if (mustOpen) setOpen(true);
  }, [mustOpen]);
  // Unmounted fields are not checked, so they cannot be folded away while they block the main button.
  const shown = open || mustOpen;

  const submit = async (e: Pick<FormEvent, 'preventDefault'>, handler = onSubmit, key: 'submit' | 'secondary' = 'submit') => {
    e.preventDefault();
    // A password's spaces are part of it.
    const trimmed = type === 'password' ? value : value.trim();
    if (!trimmed || pending) return;
    setBusy(key);
    try {
      if (await handler(trimmed)) setValue('');
    } finally {
      setBusy(null);
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (isImeKey(e)) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (!pending && (!multiline || !value.trim())) onCancel();
    } else if (multiline && isSubmitChord(e)) {
      // Through the form, so its required fields are checked as a click on the button would.
      e.preventDefault();
      if (!pending && value.trim() && !submitDisabled) e.currentTarget.form?.requestSubmit();
    }
  };
  const fieldProps = {
    autoFocus: true,
    value,
    placeholder,
    'aria-label': label,
    'aria-invalid': invalid || undefined,
    spellCheck: multiline,
    // Read-only rather than disabled, so the field keeps focus and the user can retry after a failure.
    readOnly: pending,
    onKeyDown,
  };

  return (
    <form className={`ws-create${multiline ? ' is-multiline' : ''}${secondary ? ' has-secondary' : ''}`} onSubmit={(e) => void submit(e)}>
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
      {/* Above the buttons, so the fields are filled before the button that uses them. */}
      {details && (
        <button type="button" className="ws-create-details-toggle" aria-expanded={shown} onClick={() => setOpen(mustOpen || !open)}>
          {shown ? <ChevronDown className="icon-xs" aria-hidden /> : <ChevronRight className="icon-xs" aria-hidden />}
          <span className="ws-create-details-label">{details.label}</span>
          {!shown && details.summary && (
            <>
              {' '}
              <span className="ws-create-details-summary">{details.summary}</span>
            </>
          )}
        </button>
      )}
      {details && shown && (
        <fieldset className="ws-agent-launch ws-create-details" disabled={pending}>
          <legend className="visually-hidden">{details.label}</legend>
          {details.content}
        </fieldset>
      )}
      {/* With two buttons the hint would push the primary onto its own row anyway, so it moves into the primary's tooltip. */}
      {multiline && !secondary && <span className="submit-hint">{t.submitHint}</span>}
      <button
        type="submit"
        className="btn btn-primary ws-create-submit"
        disabled={!value.trim() || pending || submitDisabled}
        aria-busy={busy === 'submit'}
        {...(multiline && secondary ? { title: t.submitHint, 'aria-keyshortcuts': 'Meta+Enter Control+Enter' } : {})}
      >
        {submitIcon}
        {submitLabel ?? t.workspace.create}
      </button>
      {secondary && (
        <button type="button" className="btn ws-create-submit ws-create-secondary" disabled={!value.trim() || pending} aria-busy={busy === 'secondary'} onClick={(e) => void submit(e, secondary.onSubmit, 'secondary')}>
          {secondary.label}
        </button>
      )}
      <IconButton className="ws-icon-btn" label={t.workspace.cancel} onClick={onCancel}>
        <X className="icon-xs" />
      </IconButton>
    </form>
  );
}
