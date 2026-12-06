import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { SquareTerminal } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext.tsx';
import { agentAuthRefusal } from '../sse/agentAuth.ts';
import { AgentLoginForm } from './AgentLoginForm.tsx';
import { requestJson } from '../sse/http.ts';
import { workspacePaths, type AgentScreenResponse } from '../sse/protocol.ts';

const POLL_MS = 2000;

type ScreenState =
  | { kind: 'loading' }
  | { kind: 'screen'; screen: AgentScreenResponse }
  | { kind: 'password' }
  | { kind: 'locked'; retryAfterSec: number }
  | { kind: 'disabled' }
  | { kind: 'no-agent' }
  | { kind: 'error'; message: string };

export async function readScreen(projectId: string, investigationId: string): Promise<ScreenState> {
  try {
    const screen = await requestJson<AgentScreenResponse>(workspacePaths.agentScreen(projectId, investigationId));
    return { kind: 'screen', screen };
  } catch (error) {
    const refusal = agentAuthRefusal(error);
    if (refusal) return refusal.kind === 'password' ? { kind: 'password' } : refusal;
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
  // Bumped to read again at once, e.g. after logging in.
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
        next = await readScreen(projectId, investigationId);
      } catch (error) {
        next = { kind: 'error', message: error instanceof Error ? error.message : String(error) };
      }
      if (cancelled) return;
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

  return (
    <section ref={rootRef} className="agent-screen" aria-label={t.agentScreen.title}>
      <h3 className="panel-eyebrow">
        <SquareTerminal className="icon-xs" />
        {t.agentScreen.title}
        {state.kind === 'screen' && (
          <span className="agent-screen-pane">
            {t.agentScreen.readOnly}
            {state.screen.visibleOnly && ` · ${t.agentScreen.visibleOnly}`} · {state.screen.paneId}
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
        <>
          <p className="agent-screen-note">{t.agentScreen.needPassword}</p>
          <AgentLoginForm
            onLoggedIn={() => {
              setState({ kind: 'loading' });
              setAttempt((n) => n + 1);
            }}
          />
        </>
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
