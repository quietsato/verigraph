import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { KeyRound, SquareTerminal } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext.tsx';
import { agentAuthRefusal, forgetPassword, rememberPassword, storedPassword } from '../sse/agentAuth.ts';
import { requestJson } from '../sse/http.ts';
import { agentViewPasswordHeaders, workspacePaths, type AgentScreenResponse } from '../sse/protocol.ts';

const POLL_MS = 2000;

type ScreenState =
  | { kind: 'loading' }
  | { kind: 'screen'; screen: AgentScreenResponse }
  | { kind: 'password'; wrong: boolean }
  | { kind: 'locked'; retryAfterSec: number }
  | { kind: 'disabled' }
  | { kind: 'no-agent' }
  | { kind: 'error'; message: string };

export async function readScreen(projectId: string, investigationId: string, password: string | undefined): Promise<ScreenState> {
  try {
    const screen = await requestJson<AgentScreenResponse>(workspacePaths.agentScreen(projectId, investigationId), {
      cache: 'no-store',
      headers: { Accept: 'application/json', ...agentViewPasswordHeaders(password) },
    });
    return { kind: 'screen', screen };
  } catch (error) {
    const refusal = agentAuthRefusal(error);
    if (refusal) return refusal.kind === 'password' ? { kind: 'password', wrong: password !== undefined } : refusal;
    const { code } = error as { code?: string };
    if (code === 'NO_ASSIGNEE' || code === 'AGENT_NOT_RUNNING') return { kind: 'no-agent' };
    return { kind: 'error', message: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * The assignee's terminal as plain text, read again every two seconds while
 * the tab is open and the browser tab is visible. Read only: nothing is sent
 * to the agent.
 */
export function AgentScreenPanel({ projectId, investigationId }: { projectId: string; investigationId: string }) {
  const { t } = useI18n();
  const [state, setState] = useState<ScreenState>({ kind: 'loading' });
  const [draft, setDraft] = useState('');
  // Bumped to read again at once, e.g. after the password is entered.
  const [attempt, setAttempt] = useState(0);
  const preRef = useRef<HTMLPreElement>(null);
  const rootRef = useRef<HTMLElement>(null);
  // Follows new output only while the user has not scrolled up to read something.
  const stickRef = useRef(true);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Visibility of the window the panel is in, which may not be this tab.
    const doc = rootRef.current?.ownerDocument ?? document;
    const poll = async () => {
      if (doc.hidden) return;
      let next: ScreenState;
      try {
        next = await readScreen(projectId, investigationId, storedPassword());
      } catch (error) {
        next = { kind: 'error', message: error instanceof Error ? error.message : String(error) };
      }
      if (cancelled) return;
      // A stored password that stopped working (the server restarted with another) is dropped.
      if (next.kind === 'password') forgetPassword();
      setState(next);
      // Waiting on the user or on the server's settings: polling would only repeat the answer.
      if (next.kind === 'screen' || next.kind === 'no-agent' || next.kind === 'error') timer = setTimeout(() => void poll(), POLL_MS);
      if (next.kind === 'locked') timer = setTimeout(() => void poll(), next.retryAfterSec * 1000);
    };
    const onVisible = () => {
      if (doc.hidden) return;
      clearTimeout(timer);
      void poll();
    };
    void poll();
    doc.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      doc.removeEventListener('visibilitychange', onVisible);
    };
  }, [projectId, investigationId, attempt]);

  const text = state.kind === 'screen' ? state.screen.text : undefined;
  useLayoutEffect(() => {
    const pre = preRef.current;
    if (pre && stickRef.current) pre.scrollTop = pre.scrollHeight;
  }, [text]);

  const submit = () => {
    if (!draft) return;
    rememberPassword(draft);
    setDraft('');
    setState({ kind: 'loading' });
    setAttempt((n) => n + 1);
  };

  return (
    <section ref={rootRef} className="agent-screen" aria-label={t.agentScreen.title}>
      <h3 className="panel-eyebrow">
        <SquareTerminal className="icon-xs" />
        {t.agentScreen.title}
        {state.kind === 'screen' && (
          <span className="agent-screen-pane">
            {t.agentScreen.readOnly} · {state.screen.paneId}
          </span>
        )}
      </h3>
      {state.kind === 'screen' ? (
        <pre
          ref={preRef}
          className="agent-screen-text"
          tabIndex={0}
          aria-label={t.agentScreen.textLabel}
          onScroll={(e) => {
            const el = e.currentTarget;
            stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
          }}
        >
          {state.screen.text}
        </pre>
      ) : state.kind === 'password' ? (
        <form
          className="agent-screen-form"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <p className="agent-screen-note">{state.wrong ? t.agentScreen.wrongPassword : t.agentScreen.needPassword}</p>
          <div className="agent-screen-form-row">
            <input
              type="password"
              className="objective-input"
              aria-label={t.agentScreen.passwordLabel}
              autoComplete="current-password"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
            />
            <button type="submit" className="awaiting-resolve" disabled={!draft}>
              <KeyRound size={12} aria-hidden />
              {t.agentScreen.submit}
            </button>
          </div>
        </form>
      ) : (
        <p className="agent-screen-note">
          {state.kind === 'loading'
            ? t.agentScreen.loading
            : state.kind === 'disabled'
              ? t.agentScreen.disabled
              : state.kind === 'no-agent'
                ? t.agentScreen.noAgent
                : state.kind === 'locked'
                  ? t.agentScreen.locked(state.retryAfterSec)
                  : t.agentScreen.failed(state.message)}
        </p>
      )}
    </section>
  );
}
