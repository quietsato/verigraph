import { useId, useState, type FormEvent } from 'react';
import { LogIn } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext.tsx';
import { agentAuthRefusal, logIn } from '../sse/agentAuth.ts';
import { isImeKey } from './keys.ts';

/**
 * The one form another machine logs in with before it reaches agents. A username field and a submit
 * button let the browser's password manager offer to save the password and fill it in next time;
 * the server then keeps this browser logged in for 30 days.
 */
export function AgentLoginForm({ onLoggedIn, onCancel }: { onLoggedIn: () => void; /** Esc gives up, where nothing else closes the form. */ onCancel?: () => void }) {
  const { t } = useI18n();
  const id = useId();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const submit = (e: FormEvent) => {
    e.preventDefault();
    // A password's spaces are part of it.
    if (!password || busy) return;
    setBusy(true);
    logIn(password)
      .then(() => {
        setError(undefined);
        onLoggedIn();
      })
      .catch((failure: unknown) => {
        const refusal = agentAuthRefusal(failure);
        setError(
          refusal?.kind === 'password'
            ? t.agentLogin.wrong
            : refusal?.kind === 'locked'
              ? t.agentScreen.locked(refusal.retryAfterSec)
              : failure instanceof Error
                ? failure.message
                : String(failure),
        );
        setPassword('');
      })
      .finally(() => setBusy(false));
  };

  return (
    <form className="ws-agent-launch agent-login" onSubmit={submit}>
      {/* verigraph has no users; a fixed name gives the password manager something to save the password under. */}
      <input type="text" name="username" autoComplete="username" value="verigraph" readOnly hidden />
      <label className="ws-agent-launch-field" htmlFor={`${id}-password`}>
        {t.agentLogin.label}
      </label>
      <div className="ws-agent-launch-field">
        <input
          id={`${id}-password`}
          className="ws-agent-picker-input"
          type="password"
          name="password"
          required
          autoFocus
          autoComplete="current-password"
          aria-invalid={error !== undefined}
          aria-describedby={`${id}-note`}
          placeholder={t.agentLogin.placeholder}
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            setError(undefined);
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Escape' || !onCancel || isImeKey(e)) return;
            e.preventDefault();
            e.stopPropagation();
            onCancel();
          }}
          // Read-only rather than disabled keeps the focus here for the next try after a wrong one.
          readOnly={busy}
        />
      </div>
      {error && (
        <p className="ws-agent-launch-error" role="alert">
          {error}
        </p>
      )}
      <p className="ws-agent-launch-hint" id={`${id}-note`}>
        {t.agentLogin.note}
      </p>
      <button type="submit" className="btn btn-primary ws-agent-launch-submit" disabled={busy} aria-busy={busy}>
        <LogIn className="icon-xs" aria-hidden />
        {t.agentLogin.submit}
      </button>
    </form>
  );
}
